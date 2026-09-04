import type { Env } from "../types";
import { normalizeEmail } from "./acl-store";

export const SESSION_COOKIE = "sizesall_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

type SessionPayload = {
	email: string;
	exp: number;
};

function authSecret(env: Env): string {
	if (env.AUTH_SECRET) return env.AUTH_SECRET;
	if (import.meta.env.DEV) return "dev-auth-secret";
	return "";
}

export function isPasswordAuthEnabled(env: Env): boolean {
	return !!env.AUTH_SECRET || !!import.meta.env.DEV;
}

function bytesToB64Url(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64UrlToBytes(value: string): Uint8Array {
	const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
	const binary = atob(padded);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

async function hmac(secret: string, data: string): Promise<string> {
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
	return bytesToB64Url(new Uint8Array(sig));
}

function readCookie(header: string | undefined, name: string): string {
	if (!header) return "";
	for (const part of header.split(";")) {
		const [rawName, ...rest] = part.trim().split("=");
		if (rawName === name) return decodeURIComponent(rest.join("="));
	}
	return "";
}

export async function createSessionToken(env: Env, email: string): Promise<string> {
	const secret = authSecret(env);
	if (!secret) throw new Error("AUTH_SECRET is not configured");
	const payload: SessionPayload = {
		email: normalizeEmail(email),
		exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
	};
	const body = bytesToB64Url(new TextEncoder().encode(JSON.stringify(payload)));
	const sig = await hmac(secret, body);
	return `${body}.${sig}`;
}

export async function emailFromSessionCookie(
	request: { header: (name: string) => string | undefined },
	env: Env,
): Promise<string> {
	const secret = authSecret(env);
	if (!secret) return "";
	const token = readCookie(request.header("Cookie"), SESSION_COOKIE);
	if (!token) return "";
	const [body, sig] = token.split(".");
	if (!body || !sig) return "";
	const expected = await hmac(secret, body);
	if (expected.length !== sig.length) return "";
	let diff = 0;
	for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
	if (diff !== 0) return "";
	try {
		const payload = JSON.parse(new TextDecoder().decode(b64UrlToBytes(body))) as SessionPayload;
		if (!payload.email || payload.exp < Math.floor(Date.now() / 1000)) return "";
		return normalizeEmail(payload.email);
	} catch {
		return "";
	}
}

export function sessionCookieHeader(token: string, secure: boolean): string {
	const parts = [
		`${SESSION_COOKIE}=${encodeURIComponent(token)}`,
		"Path=/",
		`Max-Age=${SESSION_TTL_SECONDS}`,
		"HttpOnly",
		"SameSite=Lax",
	];
	if (secure) parts.push("Secure");
	return parts.join("; ");
}

export function clearSessionCookieHeader(secure: boolean): string {
	const parts = [
		`${SESSION_COOKIE}=`,
		"Path=/",
		"Max-Age=0",
		"HttpOnly",
		"SameSite=Lax",
	];
	if (secure) parts.push("Secure");
	return parts.join("; ");
}

export function requestIsHttps(request: { header: (name: string) => string | undefined; url: string }): boolean {
	if (request.header("x-forwarded-proto") === "https") return true;
	try {
		return new URL(request.url).protocol === "https:";
	} catch {
		return false;
	}
}
