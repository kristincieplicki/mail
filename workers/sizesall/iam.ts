// Sizesall IAM. Stored in R2 so official mailbox JSON / wrangler stay untouched.

import type { Env } from "../types";
import {
	ACL_OBJECT_KEY,
	isAclConfigured,
	loadAcl,
	normalizeEmail,
	parseEmailList,
	uniqueEmails,
	type AclDocument,
} from "./acl-store";
import { hashPassword } from "./password";

export const IAM_OBJECT_KEY = "sizesall/iam.json";

export type OrgRole = "owner" | "admin" | "member";
export type MailboxRole = "manager" | "responder" | "viewer";
export type UserStatus = "invited" | "active" | "disabled";
export const MAILBOX_SORTS = [
	"updated-desc",
	"updated-asc",
	"unread-desc",
	"unread-asc",
	"name-asc",
	"name-desc",
] as const;
export type MailboxSort = (typeof MAILBOX_SORTS)[number];
export const DEFAULT_MAILBOX_SORT: MailboxSort = "unread-desc";

export type UserPreferences = {
	mailboxSort?: MailboxSort;
};

export type IamUser = {
	id: string;
	email: string;
	displayName: string;
	passwordHash: string | null;
	status: UserStatus;
	orgRole: OrgRole;
	createdAt: string;
	updatedAt: string;
	lastLoginAt?: string;
	preferences?: UserPreferences;
};

export type MailboxMember = {
	userId: string;
	mailboxId: string;
	role: MailboxRole;
};

export type Organization = {
	id: string;
	name: string;
};

export type IamDocument = {
	version: 1;
	org: Organization;
	users: IamUser[];
	mailboxMembers: MailboxMember[];
	updatedAt: string;
	updatedBy: string;
};

const MAILBOX_RANK: Record<MailboxRole, number> = {
	viewer: 1,
	responder: 2,
	manager: 3,
};

export function emptyIam(actor = "system"): IamDocument {
	const now = new Date().toISOString();
	return {
		version: 1,
		org: { id: "default", name: "Kits ID" },
		users: [],
		mailboxMembers: [],
		updatedAt: now,
		updatedBy: actor,
	};
}

export function isIamConfigured(iam: IamDocument): boolean {
	return iam.users.some((user) => user.status !== "disabled");
}

export async function loadIam(bucket: R2Bucket): Promise<IamDocument | null> {
	const obj = await bucket.get(IAM_OBJECT_KEY);
	if (!obj) return null;
	try {
		const parsed = (await obj.json()) as Partial<IamDocument>;
		if (!parsed || parsed.version !== 1 || !parsed.org || !Array.isArray(parsed.users)) {
			return null;
		}
		return {
			version: 1,
			org: {
				id: parsed.org.id || "default",
				name: parsed.org.name || "Kits ID",
			},
			users: parsed.users.map(normalizeUser),
			mailboxMembers: (parsed.mailboxMembers ?? [])
				.filter((row) => row?.userId && row?.mailboxId && isMailboxRole(row.role))
				.map((row) => ({
					userId: row.userId,
					mailboxId: normalizeEmail(row.mailboxId),
					role: row.role,
				})),
			updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
			updatedBy: typeof parsed.updatedBy === "string" ? parsed.updatedBy : "system",
		};
	} catch {
		return null;
	}
}

export async function saveIam(
	bucket: R2Bucket,
	iam: IamDocument,
	actor: string,
): Promise<IamDocument> {
	const next: IamDocument = {
		...iam,
		version: 1,
		users: iam.users.map(normalizeUser),
		mailboxMembers: iam.mailboxMembers.map((row) => ({
			...row,
			mailboxId: normalizeEmail(row.mailboxId),
		})),
		updatedAt: new Date().toISOString(),
		updatedBy: normalizeEmail(actor) || actor,
	};
	await bucket.put(IAM_OBJECT_KEY, JSON.stringify(next), {
		httpMetadata: { contentType: "application/json" },
	});
	return next;
}

export async function loadOrCreateIam(env: Env): Promise<IamDocument> {
	const existing = await loadIam(env.BUCKET);
	if (existing) {
		const snapshot = summarizeUsers(existing);
		const next = await applyBootstrapOwner(env, existing);
		if (JSON.stringify(snapshot) !== JSON.stringify(summarizeUsers(next))) {
			return saveIam(env.BUCKET, next, bootstrapEmail(env) || "system");
		}
		return next;
	}

	let doc = emptyIam();
	const acl = await loadAcl(env.BUCKET);
	if (isAclConfigured(acl)) {
		doc = migrateFromAcl(acl);
	}
	doc = await applyBootstrapOwner(env, doc);
	if (doc.users.length > 0) {
		return saveIam(env.BUCKET, doc, doc.updatedBy || "system");
	}
	return doc;
}

export function findUserByEmail(iam: IamDocument, email: string): IamUser | undefined {
	const who = normalizeEmail(email);
	return iam.users.find((user) => user.email === who);
}

export function findUserById(iam: IamDocument, id: string): IamUser | undefined {
	return iam.users.find((user) => user.id === id);
}

export function isOrgAdmin(user: IamUser | undefined): boolean {
	return !!user && user.status === "active" && (user.orgRole === "owner" || user.orgRole === "admin");
}

export function isActiveMember(user: IamUser | undefined): boolean {
	return !!user && user.status === "active";
}

export function legacyStaffRole(user: IamUser | undefined): "admin" | "operator" | null {
	if (!user || !isActiveMember(user)) return null;
	if (user.orgRole === "owner" || user.orgRole === "admin") return "admin";
	return "operator";
}

export function mailboxRoleFor(
	iam: IamDocument,
	user: IamUser | undefined,
	mailboxId: string,
): MailboxRole | null {
	if (!user || !isActiveMember(user)) return null;
	if (isOrgAdmin(user)) return "manager";
	const box = normalizeEmail(mailboxId);
	return iam.mailboxMembers.find((row) => row.userId === user.id && row.mailboxId === box)?.role ?? null;
}

export function hasMailboxRole(
	iam: IamDocument,
	user: IamUser | undefined,
	mailboxId: string,
	needed: MailboxRole,
): boolean {
	const role = mailboxRoleFor(iam, user, mailboxId);
	if (!role) return false;
	return MAILBOX_RANK[role] >= MAILBOX_RANK[needed];
}

export function visibleMailboxIds(iam: IamDocument, user: IamUser | undefined): string[] | "all" {
	if (!user || !isActiveMember(user)) return [];
	if (isOrgAdmin(user)) return "all";
	return iam.mailboxMembers.filter((row) => row.userId === user.id).map((row) => row.mailboxId);
}

export function ownerCount(iam: IamDocument): number {
	return iam.users.filter((user) => user.status !== "disabled" && user.orgRole === "owner").length;
}

export function mailboxCountFor(iam: IamDocument, userId: string): number {
	return iam.mailboxMembers.filter((row) => row.userId === userId).length;
}

export function upsertMailboxMemberships(
	iam: IamDocument,
	userIds: string[],
	mailboxIds: string[],
	role: MailboxRole,
): { granted: number; skipped: { userId: string; reason: string }[] } {
	const uniqueUsers = [...new Set(userIds)];
	const boxes = [...new Set(mailboxIds.map((id) => normalizeEmail(id)).filter(Boolean))];
	const skipped: { userId: string; reason: string }[] = [];
	let granted = 0;

	for (const userId of uniqueUsers) {
		const user = findUserById(iam, userId);
		if (!user) {
			skipped.push({ userId, reason: "not_found" });
			continue;
		}
		if (user.orgRole !== "member") {
			skipped.push({ userId, reason: "org_role_has_all_access" });
			continue;
		}
		for (const mailboxId of boxes) {
			const existing = iam.mailboxMembers.find(
				(row) => row.userId === userId && row.mailboxId === mailboxId,
			);
			if (existing) existing.role = role;
			else iam.mailboxMembers.push({ userId, mailboxId, role });
			granted += 1;
		}
	}

	return { granted, skipped };
}

export function isMailboxSort(value: string): value is MailboxSort {
	return (MAILBOX_SORTS as readonly string[]).includes(value);
}

export function mailboxSortFor(user: IamUser | undefined): MailboxSort {
	const sort = user?.preferences?.mailboxSort;
	return sort && isMailboxSort(sort) ? sort : DEFAULT_MAILBOX_SORT;
}

export function publicUser(user: IamUser) {
	return {
		id: user.id,
		email: user.email,
		displayName: user.displayName,
		status: user.status,
		orgRole: user.orgRole,
		hasPassword: !!user.passwordHash,
		createdAt: user.createdAt,
		updatedAt: user.updatedAt,
		lastLoginAt: user.lastLoginAt ?? null,
	};
}

function migrateFromAcl(acl: AclDocument): IamDocument {
	const now = new Date().toISOString();
	const users: IamUser[] = [];
	for (const email of uniqueEmails(acl.admins)) {
		users.push(makeUser(email, "admin", now));
	}
	for (const email of uniqueEmails(acl.operators)) {
		if (users.some((user) => user.email === email)) continue;
		users.push(makeUser(email, "member", now));
	}
	return {
		...emptyIam(acl.updatedBy || "system"),
		users,
		mailboxMembers: [],
		updatedAt: acl.updatedAt || now,
		updatedBy: acl.updatedBy || "system",
	};
}

async function applyBootstrapOwner(env: Env, iam: IamDocument): Promise<IamDocument> {
	const email = bootstrapEmail(env);
	const password = env.BOOTSTRAP_ADMIN_PASSWORD;
	if (!email || !password) return iam;

	const now = new Date().toISOString();
	const existing = findUserByEmail(iam, email);
	if (existing) {
		if (!existing.passwordHash) existing.passwordHash = await hashPassword(password);
		existing.status = "active";
		existing.orgRole = "owner";
		existing.updatedAt = now;
		return iam;
	}
	iam.users.unshift({
		...makeUser(email, "owner", now),
		passwordHash: await hashPassword(password),
		status: "active",
	});
	return iam;
}

export function bootstrapEmail(env: Env): string {
	if (env.BOOTSTRAP_ADMIN_EMAIL) return normalizeEmail(env.BOOTSTRAP_ADMIN_EMAIL);
	return parseEmailList(env.BOOTSTRAP_ADMIN_EMAILS)[0] || "";
}

function makeUser(email: string, orgRole: OrgRole, now: string): IamUser {
	const who = normalizeEmail(email);
	return {
		id: crypto.randomUUID(),
		email: who,
		displayName: who.split("@")[0] || who,
		passwordHash: null,
		status: "invited",
		orgRole,
		createdAt: now,
		updatedAt: now,
	};
}

function normalizeUser(user: IamUser): IamUser {
	return {
		...user,
		email: normalizeEmail(user.email),
		displayName: user.displayName?.trim() || user.email,
		status: isUserStatus(user.status) ? user.status : "invited",
		orgRole: isOrgRole(user.orgRole) ? user.orgRole : "member",
		passwordHash: user.passwordHash || null,
		preferences: normalizePreferences(user.preferences),
	};
}

function normalizePreferences(prefs: IamUser["preferences"]): UserPreferences | undefined {
	if (!prefs || typeof prefs !== "object") return undefined;
	const mailboxSort = typeof prefs.mailboxSort === "string" && isMailboxSort(prefs.mailboxSort)
		? prefs.mailboxSort
		: undefined;
	if (!mailboxSort) return undefined;
	return { mailboxSort };
}

function isOrgRole(value: string): value is OrgRole {
	return value === "owner" || value === "admin" || value === "member";
}

function isMailboxRole(value: string): value is MailboxRole {
	return value === "manager" || value === "responder" || value === "viewer";
}

function isUserStatus(value: string): value is UserStatus {
	return value === "invited" || value === "active" || value === "disabled";
}

function iamUsersChanged(before: IamDocument, after: IamDocument): boolean {
	return JSON.stringify(summarizeUsers(before)) !== JSON.stringify(summarizeUsers(after));
}

function summarizeUsers(iam: IamDocument) {
	return iam.users.map((user) => [user.email, user.status, user.orgRole, !!user.passwordHash]);
}

export { ACL_OBJECT_KEY };
