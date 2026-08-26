// Sizesall ACL layer. Keep official mailbox JSON and email() unchanged.
// Staff lists live in R2 at sizesall/acl.json so upstream merges stay small.

import type { Env } from "../types";

export const ACL_OBJECT_KEY = "sizesall/acl.json";

export type StaffRole = "admin" | "operator";

export type AclDocument = {
	admins: string[];
	operators: string[];
	updatedAt?: string;
	updatedBy?: string;
};

export function normalizeEmail(value: string): string {
	return value.trim().toLowerCase();
}

export function parseEmailList(raw: string | undefined): string[] {
	if (!raw) return [];
	return uniqueEmails(raw.split(/[,;\s]+/));
}

export function uniqueEmails(values: string[]): string[] {
	const seen = new Set<string>();
	for (const value of values) {
		const email = normalizeEmail(value);
		if (!email || !email.includes("@")) continue;
		seen.add(email);
	}
	return [...seen];
}

export function isAclConfigured(acl: AclDocument): boolean {
	return acl.admins.length > 0;
}

export async function loadAcl(bucket: R2Bucket): Promise<AclDocument> {
	const obj = await bucket.get(ACL_OBJECT_KEY);
	if (!obj) return { admins: [], operators: [] };
	try {
		const parsed = (await obj.json()) as Partial<AclDocument>;
		return {
			admins: uniqueEmails(parsed.admins ?? []),
			operators: uniqueEmails(parsed.operators ?? []),
			updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : undefined,
			updatedBy: typeof parsed.updatedBy === "string" ? parsed.updatedBy : undefined,
		};
	} catch {
		return { admins: [], operators: [] };
	}
}

export async function saveAcl(
	bucket: R2Bucket,
	acl: Pick<AclDocument, "admins" | "operators">,
	actor: string,
): Promise<AclDocument> {
	const admins = uniqueEmails(acl.admins);
	const operators = uniqueEmails(acl.operators).filter((email) => !admins.includes(email));
	if (admins.length === 0) {
		throw new Error("At least one admin email is required");
	}
	const next: AclDocument = {
		admins,
		operators,
		updatedAt: new Date().toISOString(),
		updatedBy: normalizeEmail(actor),
	};
	await bucket.put(ACL_OBJECT_KEY, JSON.stringify(next), {
		httpMetadata: { contentType: "application/json" },
	});
	return next;
}

export function resolveRole(
	email: string,
	acl: AclDocument,
	bootstrapAdmins: string[],
): StaffRole | null {
	const who = normalizeEmail(email);
	if (!who) return null;
	if (isAclConfigured(acl)) {
		if (acl.admins.includes(who)) return "admin";
		if (acl.operators.includes(who)) return "operator";
		return null;
	}
	if (bootstrapAdmins.length > 0) {
		return bootstrapAdmins.includes(who) ? "admin" : null;
	}
	// No saved ACL and no bootstrap secret: keep Access-wide admin so deploy
	// does not lock the existing inbox. Save Staff once to lock the list.
	return "admin";
}

export function readAccessEmail(request: {
	header: (name: string) => string | undefined;
}): string {
	if (import.meta.env.DEV) {
		return normalizeEmail(request.header("x-dev-email") || "dev@localhost");
	}
	const headerEmail = request.header("cf-access-authenticated-user-email");
	if (headerEmail) return normalizeEmail(headerEmail);
	return emailFromAccessJwt(request.header("cf-access-jwt-assertion"));
}

function emailFromAccessJwt(token: string | undefined): string {
	if (!token) return "";
	try {
		const part = token.split(".")[1];
		if (!part) return "";
		const padded = part.replace(/-/g, "+").replace(/_/g, "/");
		const json = JSON.parse(atob(padded)) as { email?: unknown };
		return typeof json.email === "string" ? normalizeEmail(json.email) : "";
	} catch {
		return "";
	}
}

export async function resolveStaffRole(env: Env, email: string): Promise<StaffRole | null> {
	if (import.meta.env.DEV && !email) return "admin";
	const acl = await loadAcl(env.BUCKET);
	return resolveRole(email, acl, parseEmailList(env.BOOTSTRAP_ADMIN_EMAILS));
}

export async function requireStaffRole(
	env: Env,
	email: string,
	needed: StaffRole | "staff",
): Promise<StaffRole | null> {
	const role = await resolveStaffRole(env, email);
	if (!role) return null;
	if (needed === "admin" && role !== "admin") return null;
	return role;
}
