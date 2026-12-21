import type { Context, Next } from "hono";
import type { Hono } from "hono";
import type { Env } from "../types";
import type { MailboxContext } from "../lib/mailbox";
import { normalizeEmail, readAccessEmail, requireStaffRole } from "./acl";
import { isPasswordAuthEnabled } from "./auth";
import { remoteInboxAcceptsProxy, remoteInboxUser } from "./remote-inbox";
import {
	findUserByEmail,
	hasMailboxRole,
	loadOrCreateIam,
	type MailboxRole,
	visibleMailboxIds,
} from "./iam";

type GateApp = { Bindings: Env; Variables: { skipAccess?: boolean } };

const PUBLIC_EXACT = new Set([
	"/login",
	"/api/v1/auth/login",
	"/api/v1/auth/logout",
	"/favicon.ico",
	"/favicon.svg",
]);

function isPublicPath(path: string): boolean {
	if (PUBLIC_EXACT.has(path)) return true;
	return (
		path.startsWith("/assets/") ||
		path.startsWith("/@") ||
		path.startsWith("/node_modules/") ||
		path.startsWith("/app/") ||
		path.startsWith("/workers/")
	);
}

function pathname(c: Context): string {
	try {
		return new URL(c.req.url).pathname;
	} catch {
		return c.req.path;
	}
}

export async function sizesallGate(c: Context<GateApp>, next: Next) {
	const path = pathname(c);
	// 被主收件箱转发的账号不提供独立登录页，只接受内部转发。
	if (remoteInboxAcceptsProxy(c.env)) {
		const proxiedEmail = remoteInboxUser(c.req, c.env);
		// 目标账号只接受主站转发；成员授权以主站 IAM 为准。
		if (proxiedEmail) {
			c.set("skipAccess", true);
			return next();
		}
		return c.text("Not found", 404);
	}
	if (isPublicPath(path)) {
		c.set("skipAccess", true);
		return next();
	}

	const sessionEmail = await readAccessEmail(c.req, c.env);
	if (sessionEmail && (import.meta.env.DEV || (await requireStaffRole(c.env, sessionEmail, "staff")))) {
		c.set("skipAccess", true);
		return next();
	}

	const proxiedEmail = remoteInboxUser(c.req, c.env);
	if (proxiedEmail && (await requireStaffRole(c.env, proxiedEmail, "staff"))) {
		c.set("skipAccess", true);
		return next();
	}

	if (c.req.header("cf-access-jwt-assertion")) {
		return next();
	}

	if (isPasswordAuthEnabled(c.env) && !import.meta.env.DEV) {
		const isApi = path.startsWith("/api/") || path.startsWith("/mcp") || path.startsWith("/agents/");
		if (isApi) {
			return c.json({ error: "Authentication required" }, 401);
		}
		if (c.req.method === "GET") {
			const nextPath = path === "/" ? "/" : `${path}${new URL(c.req.url).search}`;
			return c.redirect(`/login?next=${encodeURIComponent(nextPath)}`);
		}
		return c.text("Authentication required", 401);
	}

	return next();
}

export function registerMailboxAcl(app: Hono<MailboxContext>) {
	app.use("/api/v1/mailboxes", async (c, next) => {
		// 主站已完成登录和授权，目标账号不再按本地 IAM 拦截转发请求。
		if (remoteInboxUser(c.req, c.env)) return next();
		const email = await readAccessEmail(c.req, c.env);
		if (!(await requireStaffRole(c.env, email, "staff"))) {
			return c.json({ error: "Not authorized" }, 403);
		}
		if (c.req.method === "POST" && !(await requireStaffRole(c.env, email, "admin"))) {
			return c.json({ error: "Admin access required to create mailboxes" }, 403);
		}
		return next();
	});

	app.use("/api/v1/mailboxes/*", async (c, next) => {
		if (remoteInboxUser(c.req, c.env)) return next();
		const email = await readAccessEmail(c.req, c.env);
		if (!(await requireStaffRole(c.env, email, "staff"))) {
			return c.json({ error: "Not authorized" }, 403);
		}
		const path = pathname(c);
		const mailboxId = mailboxIdFromPath(path);
		if (mailboxId) {
			const needed = neededMailboxRole(c.req.method, path);
			if (needed === "org-admin") {
				if (!(await requireStaffRole(c.env, email, "admin"))) {
					return c.json({ error: "Admin access required to delete mailboxes" }, 403);
				}
			} else if (!(await canUseMailbox(c.env, email, mailboxId, needed))) {
				return c.json({ error: "Not authorized" }, 403);
			}
		}
		await next();
	});
}

export async function authorizeAgentPath(env: Env, email: string, path: string): Promise<boolean> {
	if (!(await requireStaffRole(env, email, "staff"))) return false;
	const match = path.match(/\/agents\/[^/]+\/([^/?#]+)/i);
	if (!match?.[1]) return true;
	const mailboxId = decodeURIComponent(match[1]);
	return canUseMailbox(env, email, mailboxId, "viewer");
}

export async function filterMailboxList<T extends { id: string; email?: string }>(
	env: Env,
	email: string,
	list: T[],
): Promise<T[]> {
	const iam = await loadOrCreateIam(env);
	const user = findUserByEmail(iam, email);
	const allowed = visibleMailboxIds(iam, user);
	if (allowed === "all") return list;
	const set = new Set(allowed.map(normalizeEmail));
	return list.filter((item) => set.has(normalizeEmail(item.id)) || set.has(normalizeEmail(item.email || "")));
}

async function canUseMailbox(
	env: Env,
	email: string,
	mailboxId: string,
	needed: MailboxRole,
): Promise<boolean> {
	const iam = await loadOrCreateIam(env);
	return hasMailboxRole(iam, findUserByEmail(iam, email), mailboxId, needed);
}

function mailboxIdFromPath(path: string): string {
	const parts = path.split("/").filter(Boolean);
	if (parts[0] !== "api" || parts[1] !== "v1" || parts[2] !== "mailboxes" || !parts[3]) return "";
	try {
		return decodeURIComponent(parts[3]);
	} catch {
		return parts[3];
	}
}

function neededMailboxRole(method: string, path: string): MailboxRole | "org-admin" {
	const rest = path.split("/").filter(Boolean).slice(4);
	if (method === "DELETE" && rest.length === 0) return "org-admin";
	if (method === "PUT" && rest.length === 0) return "manager";
	if (method === "GET") return "viewer";
	return "responder";
}
