import { z } from "zod";
import type { Hono } from "hono";
import type { MailboxContext } from "../lib/mailbox";
import { normalizeEmail, readAccessEmail, requireStaffRole } from "./acl";
import {
	clearSessionCookieHeader,
	createSessionToken,
	requestIsHttps,
	sessionCookieHeader,
} from "./auth";
import { listAssignableMailboxes } from "./remote-inbox";
import {
	bootstrapEmail,
	findUserByEmail,
	findUserById,
	isOrgAdmin,
	legacyStaffRole,
	loadOrCreateIam,
	mailboxCountFor,
	mailboxRoleFor,
	mailboxSortFor,
	MAILBOX_SORTS,
	ownerCount,
	publicUser,
	saveIam,
	upsertMailboxMemberships,
	type IamDocument,
	type IamUser,
	type MailboxRole,
	type OrgRole,
	type UserStatus,
} from "./iam";
import { hashPassword, verifyPassword } from "./password";
import {
	DEFAULT_SYSTEM_PROMPT,
	loadDefaultAgentPrompt,
	saveDefaultAgentPrompt,
} from "./default-prompt";

const LoginBody = z.object({
	email: z.string().email(),
	password: z.string().min(1),
});

const PasswordBody = z.object({
	currentPassword: z.string().min(1),
	newPassword: z.string().min(8),
});

const PatchMeBody = z.object({
	mailboxSort: z.enum(MAILBOX_SORTS),
});

const CreateUserBody = z.object({
	email: z.string().email(),
	displayName: z.string().min(1).optional(),
	orgRole: z.enum(["owner", "admin", "member"]).default("member"),
	password: z.string().min(8).optional(),
});

const PatchUserBody = z.object({
	displayName: z.string().min(1).optional(),
	orgRole: z.enum(["owner", "admin", "member"]).optional(),
	status: z.enum(["invited", "active", "disabled"]).optional(),
	password: z.string().min(8).optional(),
});

const MembershipsBody = z.object({
	memberships: z.array(
		z.object({
			mailboxId: z.string().min(1),
			role: z.enum(["manager", "responder", "viewer"]),
		}),
	),
});

const BatchAccessBody = z.object({
	userIds: z.array(z.string().min(1)).min(1).max(200),
	mailboxIds: z.array(z.string().min(1)).min(1).max(500),
	role: z.enum(["manager", "responder", "viewer"]),
});

const DefaultPromptBody = z.object({
	prompt: z.string().max(20_000),
});

type App = Hono<MailboxContext>;

export function registerIamRoutes(app: App) {
	app.post("/api/v1/auth/login", async (c) => {
		const body = LoginBody.parse(await c.req.json());
		const iam = await loadOrCreateIam(c.env);
		const user = findUserByEmail(iam, body.email);
		if (!user || user.status === "disabled" || !(await verifyPassword(body.password, user.passwordHash))) {
			return c.json({ error: "Invalid email or password" }, 401);
		}
		if (normalizeEmail(body.email) === bootstrapEmail(c.env)) {
			user.orgRole = "owner";
			user.status = "active";
		}
		if (user.status === "invited") user.status = "active";
		user.lastLoginAt = new Date().toISOString();
		user.updatedAt = user.lastLoginAt;
		await saveIam(c.env.BUCKET, iam, user.email);
		try {
			const token = await createSessionToken(c.env, user.email);
			c.header("Set-Cookie", sessionCookieHeader(token, requestIsHttps(c.req)));
		} catch {
			return c.json({ error: "AUTH_SECRET is not configured" }, 500);
		}
		return c.json(await mePayload(c.env, user.email, iam));
	});

	app.post("/api/v1/auth/logout", (c) => {
		c.header("Set-Cookie", clearSessionCookieHeader(requestIsHttps(c.req)));
		return c.json({ ok: true });
	});

	app.post("/api/v1/auth/password", async (c) => {
		const email = await readAccessEmail(c.req, c.env);
		const iam = await loadOrCreateIam(c.env);
		const user = findUserByEmail(iam, email);
		if (!user || user.status !== "active") return c.json({ error: "Not authorized" }, 403);
		const body = PasswordBody.parse(await c.req.json());
		if (!(await verifyPassword(body.currentPassword, user.passwordHash))) {
			return c.json({ error: "Current password is incorrect" }, 400);
		}
		user.passwordHash = await hashPassword(body.newPassword);
		user.updatedAt = new Date().toISOString();
		await saveIam(c.env.BUCKET, iam, email);
		return c.json({ ok: true });
	});

	app.get("/api/v1/me", async (c) => {
		const email = await readAccessEmail(c.req, c.env);
		const iam = await loadOrCreateIam(c.env);
		return c.json(await mePayload(c.env, email, iam));
	});

	app.patch("/api/v1/me", async (c) => {
		const email = await readAccessEmail(c.req, c.env);
		const iam = await loadOrCreateIam(c.env);
		const user = findUserByEmail(iam, email);
		if (!user || user.status !== "active") return c.json({ error: "Not authorized" }, 403);
		const body = PatchMeBody.parse(await c.req.json());
		user.preferences = {
			...user.preferences,
			mailboxSort: body.mailboxSort,
		};
		user.updatedAt = new Date().toISOString();
		await saveIam(c.env.BUCKET, iam, email);
		return c.json(await mePayload(c.env, email, iam));
	});

	app.get("/api/v1/org", async (c) => {
		const email = await readAccessEmail(c.req, c.env);
		if (!(await requireStaffRole(c.env, email, "staff"))) {
			return c.json({ error: "Not authorized" }, 403);
		}
		const iam = await loadOrCreateIam(c.env);
		return c.json({ id: iam.org.id, name: iam.org.name });
	});

	app.get("/api/v1/users", async (c) => {
		const email = await readAccessEmail(c.req, c.env);
		if (!(await requireStaffRole(c.env, email, "admin"))) {
			return c.json({ error: "Admin access required" }, 403);
		}
		const iam = await loadOrCreateIam(c.env);
		const mailboxes = await listAssignableMailboxes(c.env, email);
		return c.json({
			org: iam.org,
			users: iam.users.map((user) => ({
				...publicUser(user),
				mailboxCount: mailboxCountFor(iam, user.id),
			})),
			mailboxes,
			updatedAt: iam.updatedAt,
			updatedBy: iam.updatedBy,
		});
	});

	app.get("/api/v1/users/:id", async (c) => {
		const email = await readAccessEmail(c.req, c.env);
		if (!(await requireStaffRole(c.env, email, "admin"))) {
			return c.json({ error: "Admin access required" }, 403);
		}
		const iam = await loadOrCreateIam(c.env);
		const user = findUserById(iam, c.req.param("id")!);
		if (!user) return c.json({ error: "User not found" }, 404);
		const mailboxes = await listAssignableMailboxes(c.env, email);
		return c.json({
			user: { ...publicUser(user), mailboxCount: mailboxCountFor(iam, user.id) },
			mailboxes,
		});
	});

	app.post("/api/v1/mailbox-access", async (c) => {
		const email = await readAccessEmail(c.req, c.env);
		if (!(await requireStaffRole(c.env, email, "admin"))) {
			return c.json({ error: "Admin access required" }, 403);
		}
		const iam = await loadOrCreateIam(c.env);
		const body = BatchAccessBody.parse(await c.req.json());
		const result = upsertMailboxMemberships(iam, body.userIds, body.mailboxIds, body.role);
		await saveIam(c.env.BUCKET, iam, email);
		return c.json(result);
	});

	app.post("/api/v1/users", async (c) => {
		const email = await readAccessEmail(c.req, c.env);
		if (!(await requireStaffRole(c.env, email, "admin"))) {
			return c.json({ error: "Admin access required" }, 403);
		}
		const iam = await loadOrCreateIam(c.env);
		const actor = findUserByEmail(iam, email);
		const body = CreateUserBody.parse(await c.req.json());
		if (body.orgRole === "owner" && actor?.orgRole !== "owner") {
			return c.json({ error: "Only an owner can create another owner" }, 403);
		}
		if (findUserByEmail(iam, body.email)) {
			return c.json({ error: "User already exists" }, 409);
		}
		const now = new Date().toISOString();
		const user: IamUser = {
			id: crypto.randomUUID(),
			email: normalizeEmail(body.email),
			displayName: body.displayName?.trim() || body.email.split("@")[0] || body.email,
			passwordHash: body.password ? await hashPassword(body.password) : null,
			status: body.password ? "active" : "invited",
			orgRole: body.orgRole,
			createdAt: now,
			updatedAt: now,
		};
		iam.users.push(user);
		await saveIam(c.env.BUCKET, iam, email);
		return c.json(publicUser(user), 201);
	});

	app.patch("/api/v1/users/:id", async (c) => {
		const email = await readAccessEmail(c.req, c.env);
		if (!(await requireStaffRole(c.env, email, "admin"))) {
			return c.json({ error: "Admin access required" }, 403);
		}
		const iam = await loadOrCreateIam(c.env);
		const actor = findUserByEmail(iam, email);
		const user = findUserById(iam, c.req.param("id")!);
		if (!user) return c.json({ error: "User not found" }, 404);
		const body = PatchUserBody.parse(await c.req.json());
		if ((body.orgRole === "owner" || user.orgRole === "owner") && actor?.orgRole !== "owner" && body.orgRole) {
			return c.json({ error: "Only an owner can change owner role" }, 403);
		}
		if (user.orgRole === "owner" && ownerCount(iam) <= 1) {
			if (body.orgRole && body.orgRole !== "owner") {
				return c.json({ error: "At least one owner is required" }, 400);
			}
			if (body.status === "disabled") {
				return c.json({ error: "Cannot disable the last owner" }, 400);
			}
		}
		if (body.displayName) user.displayName = body.displayName.trim();
		if (body.orgRole) user.orgRole = body.orgRole as OrgRole;
		if (body.status) user.status = body.status as UserStatus;
		if (body.password) {
			user.passwordHash = await hashPassword(body.password);
			if (user.status === "invited") user.status = "active";
		}
		user.updatedAt = new Date().toISOString();
		await saveIam(c.env.BUCKET, iam, email);
		return c.json(publicUser(user));
	});

	app.delete("/api/v1/users/:id", async (c) => {
		const email = await readAccessEmail(c.req, c.env);
		if (!(await requireStaffRole(c.env, email, "admin"))) {
			return c.json({ error: "Admin access required" }, 403);
		}
		const iam = await loadOrCreateIam(c.env);
		const actor = findUserByEmail(iam, email);
		const user = findUserById(iam, c.req.param("id")!);
		if (!user) return c.json({ error: "User not found" }, 404);
		if (user.orgRole === "owner" && actor?.orgRole !== "owner") {
			return c.json({ error: "Only an owner can delete another owner" }, 403);
		}
		if (user.orgRole === "owner" && ownerCount(iam) <= 1) {
			return c.json({ error: "Cannot delete the last owner" }, 400);
		}
		iam.users = iam.users.filter((item) => item.id !== user.id);
		iam.mailboxMembers = iam.mailboxMembers.filter((row) => row.userId !== user.id);
		await saveIam(c.env.BUCKET, iam, email);
		return c.json({ ok: true });
	});

	app.get("/api/v1/users/:id/mailboxes", async (c) => {
		const email = await readAccessEmail(c.req, c.env);
		if (!(await requireStaffRole(c.env, email, "admin"))) {
			return c.json({ error: "Admin access required" }, 403);
		}
		const iam = await loadOrCreateIam(c.env);
		const user = findUserById(iam, c.req.param("id")!);
		if (!user) return c.json({ error: "User not found" }, 404);
		return c.json({
			userId: user.id,
			memberships: iam.mailboxMembers
				.filter((row) => row.userId === user.id)
				.map((row) => ({ mailboxId: row.mailboxId, role: row.role })),
		});
	});

	app.put("/api/v1/users/:id/mailboxes", async (c) => {
		const email = await readAccessEmail(c.req, c.env);
		if (!(await requireStaffRole(c.env, email, "admin"))) {
			return c.json({ error: "Admin access required" }, 403);
		}
		const iam = await loadOrCreateIam(c.env);
		const user = findUserById(iam, c.req.param("id")!);
		if (!user) return c.json({ error: "User not found" }, 404);
		const body = MembershipsBody.parse(await c.req.json());
		iam.mailboxMembers = [
			...iam.mailboxMembers.filter((row) => row.userId !== user.id),
			...body.memberships.map((row) => ({
				userId: user.id,
				mailboxId: normalizeEmail(row.mailboxId),
				role: row.role as MailboxRole,
			})),
		];
		await saveIam(c.env.BUCKET, iam, email);
		return c.json({
			userId: user.id,
			memberships: iam.mailboxMembers
				.filter((row) => row.userId === user.id)
				.map((row) => ({ mailboxId: row.mailboxId, role: row.role })),
		});
	});

	app.get("/api/v1/settings/default-prompt", async (c) => {
		const email = await readAccessEmail(c.req, c.env);
		if (!(await requireStaffRole(c.env, email, "admin"))) {
			return c.json({ error: "Admin access required" }, 403);
		}
		const prompt = await loadDefaultAgentPrompt(c.env.BUCKET);
		return c.json({
			prompt,
			builtin: DEFAULT_SYSTEM_PROMPT,
			usingBuiltin: prompt.trim().length === 0,
		});
	});

	app.put("/api/v1/settings/default-prompt", async (c) => {
		const email = await readAccessEmail(c.req, c.env);
		if (!(await requireStaffRole(c.env, email, "admin"))) {
			return c.json({ error: "Admin access required" }, 403);
		}
		const body = DefaultPromptBody.parse(await c.req.json());
		const prompt = await saveDefaultAgentPrompt(c.env.BUCKET, body.prompt, email);
		return c.json({
			prompt,
			builtin: DEFAULT_SYSTEM_PROMPT,
			usingBuiltin: prompt.length === 0,
		});
	});
}

async function mePayload(env: import("../types").Env, email: string, iam: IamDocument) {
	const user = findUserByEmail(iam, email);
	const role = user ? legacyStaffRole(user) : await fallbackRole(env, email, iam);
	return {
		email: email || "",
		role,
		orgRole: user && user.status === "active" ? user.orgRole : null,
		canManageMailboxes: role === "admin",
		canManageUsers: isOrgAdmin(user),
		displayName: user?.displayName || email || "",
		mailboxSort: mailboxSortFor(user),
		mailboxRoles: user
			? iam.mailboxMembers
				.filter((row) => row.userId === user.id)
				.map((row) => ({ mailboxId: row.mailboxId, role: row.role }))
			: [],
		currentMailboxRole: null as MailboxRole | null,
	};
}

async function fallbackRole(env: import("../types").Env, email: string, iam: IamDocument) {
	if (isOrgAdmin(findUserByEmail(iam, email))) return "admin" as const;
	return requireStaffRole(env, email, "staff");
}

export function mailboxRoleHint(iam: IamDocument, email: string, mailboxId: string): MailboxRole | null {
	return mailboxRoleFor(iam, findUserByEmail(iam, email), mailboxId);
}
