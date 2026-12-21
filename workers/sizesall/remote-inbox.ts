// 跨账号收件箱：mail.kitsid.com 统一管理，并把指定邮箱转到该域名所在账号。

import type { Env } from "../types";
import { listMailboxes } from "../lib/email-helpers";
import { normalizeEmail } from "./acl-store";

export const REMOTE_INBOX_SECRET_HEADER = "x-remote-inbox-secret";
export const REMOTE_INBOX_USER_HEADER = "x-remote-inbox-user";

export function remoteInboxAcceptsProxy(env: Env): boolean {
	return env.REMOTE_INBOX_ACCEPT === "1" && !!env.REMOTE_INBOX_SECRET;
}

export function remoteInboxOrigin(env: Env): string {
	return (env.REMOTE_INBOX_ORIGIN || "").replace(/\/+$/, "");
}

export function remoteMailboxIds(env: Env): string[] {
	return (env.REMOTE_MAILBOXES || "")
		.split(",")
		.map((item) => normalizeEmail(item))
		.filter(Boolean);
}

export function isRemoteMailbox(env: Env, mailboxId: string): boolean {
	if (!remoteInboxOrigin(env) || !env.REMOTE_INBOX_SECRET) return false;
	return remoteMailboxIds(env).includes(normalizeEmail(mailboxId));
}

export function mailboxIdFromRequestPath(path: string): string {
	const mailbox = path.match(/\/api\/v1\/mailboxes\/([^/]+)/i);
	if (mailbox?.[1]) return decodeURIComponent(mailbox[1]);
	const agent = path.match(/\/agents\/[^/]+\/([^/?#]+)/i);
	if (agent?.[1]) return decodeURIComponent(agent[1]);
	return "";
}

function secretsEqual(left: string, right: string): boolean {
	if (!left || left.length !== right.length) return false;
	let diff = 0;
	for (let i = 0; i < left.length; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
	return diff === 0;
}

export function remoteInboxUser(
	request: { header: (name: string) => string | undefined },
	env: Env,
): string {
	if (!remoteInboxAcceptsProxy(env)) return "";
	const secret = request.header(REMOTE_INBOX_SECRET_HEADER) || "";
	if (!secretsEqual(secret, env.REMOTE_INBOX_SECRET || "")) return "";
	return normalizeEmail(request.header(REMOTE_INBOX_USER_HEADER) || "");
}

// 主站授权页和成员可见列表都要包含跨账号邮箱。
export async function listAssignableMailboxes(
	env: Env,
	userEmail: string,
): Promise<Array<{ id: string; email: string; updatedAt?: string }>> {
	const mailboxes = await listMailboxes(env.BUCKET);
	const seen = new Set(mailboxes.map((mailbox) => mailbox.id.toLowerCase()));
	const remoteMailboxes = await fetchRemoteMailboxes(env, userEmail);
	for (const mailbox of remoteMailboxes) {
		if (!seen.has(mailbox.id)) {
			mailboxes.push({ id: mailbox.id, email: mailbox.email, updatedAt: mailbox.updatedAt || "" });
			seen.add(mailbox.id);
		}
	}
	// 远端列表暂时失败时，仍把已配置的跨账号邮箱交给授权页。
	for (const id of remoteMailboxIds(env)) {
		if (!seen.has(id)) {
			mailboxes.push({ id, email: id, updatedAt: "" });
			seen.add(id);
		}
	}
	return mailboxes;
}

export async function fetchRemoteMailboxes(
	env: Env,
	userEmail: string,
): Promise<Array<{ id: string; email: string; name?: string; updatedAt?: string; unreadCount?: number }>> {
	const origin = remoteInboxOrigin(env);
	if (!origin || !env.REMOTE_INBOX_SECRET || !userEmail) return [];
	const response = await fetch(`${origin}/api/v1/mailboxes`, {
		headers: {
			[REMOTE_INBOX_SECRET_HEADER]: env.REMOTE_INBOX_SECRET,
			[REMOTE_INBOX_USER_HEADER]: userEmail,
		},
	});
	if (!response.ok) {
		console.error("Remote inbox list failed:", response.status);
		return [];
	}
	const rows = (await response.json()) as Array<{ id?: string; email?: string; name?: string; updatedAt?: string; unreadCount?: number }>;
	if (!Array.isArray(rows)) return [];
	const allowed = new Set(remoteMailboxIds(env));
	return rows
		.map((row) => {
			const id = normalizeEmail(row.id || row.email || "");
			return {
				id,
				email: id,
				name: row.name || id,
				updatedAt: row.updatedAt,
				unreadCount: row.unreadCount ?? 0,
			};
		})
		.filter((row) => row.id && allowed.has(row.id));
}

export async function proxyRemoteInbox(request: Request, env: Env, userEmail: string): Promise<Response> {
	const origin = remoteInboxOrigin(env);
	if (!origin || !env.REMOTE_INBOX_SECRET || !userEmail) {
		return Response.json({ error: "Remote inbox is not configured" }, { status: 502 });
	}
	const incoming = new URL(request.url);
	const headers = new Headers(request.headers);
	headers.delete("cookie");
	headers.delete("host");
	headers.delete("cf-access-jwt-assertion");
	headers.set(REMOTE_INBOX_SECRET_HEADER, env.REMOTE_INBOX_SECRET);
	headers.set(REMOTE_INBOX_USER_HEADER, userEmail);
	const init: RequestInit = {
		method: request.method,
		headers,
		redirect: "manual",
	};
	if (request.method !== "GET" && request.method !== "HEAD") {
		init.body = request.body;
		// Workers 转发流式请求体时需要声明 duplex。
		(init as RequestInit & { duplex: "half" }).duplex = "half";
	}
	return fetch(`${origin}${incoming.pathname}${incoming.search}`, init);
}
