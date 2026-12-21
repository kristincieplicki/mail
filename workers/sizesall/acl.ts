// Sizesall ACL layer. Keep official mailbox JSON and email() unchanged.
// Staff lists live in R2 at sizesall/acl.json so upstream merges stay small.
// Identity now prefers a sizesall session, then Cloudflare Access headers.

import type { Env } from "../types";
import {
	isAclConfigured,
	loadAcl,
	normalizeEmail,
	parseEmailList,
	type AclDocument,
} from "./acl-store";
import { emailFromSessionCookie } from "./auth";
import { remoteInboxUser } from "./remote-inbox";
import {
	findUserByEmail,
	isIamConfigured,
	legacyStaffRole,
	loadOrCreateIam,
} from "./iam";

export {
	ACL_OBJECT_KEY,
	isAclConfigured,
	loadAcl,
	normalizeEmail,
	parseEmailList,
	saveAcl,
	uniqueEmails,
	type AclDocument,
} from "./acl-store";

export type StaffRole = "admin" | "operator";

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

export async function readAccessEmail(
	request: { header: (name: string) => string | undefined },
	env?: Env,
): Promise<string> {
	if (env) {
		const sessionEmail = await emailFromSessionCookie(request, env);
		if (sessionEmail) return sessionEmail;
		const proxiedEmail = remoteInboxUser(request, env);
		if (proxiedEmail) return proxiedEmail;
	}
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
	const iam = await loadOrCreateIam(env);
	if (isIamConfigured(iam)) {
		const role = legacyStaffRole(findUserByEmail(iam, email));
		if (role) return role;
		// Keep the local no-login workflow after bootstrap creates IAM.
		if (import.meta.env.DEV && (!email || email === "dev@localhost")) return "admin";
		return null;
	}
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
