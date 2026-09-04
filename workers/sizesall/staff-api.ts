import { z } from "zod";
import type { Hono } from "hono";
import type { MailboxContext } from "../lib/mailbox";
import { normalizeEmail, readAccessEmail, requireStaffRole } from "./acl";
import {
	isIamConfigured,
	loadOrCreateIam,
	saveIam,
	type IamUser,
	type OrgRole,
} from "./iam";

const StaffBody = z.object({
	admins: z.array(z.string().email()).min(1),
	operators: z.array(z.string().email()),
});

type App = Hono<MailboxContext>;

export function registerStaffRoutes(app: App) {
	app.get("/api/v1/staff", async (c) => {
		const email = await readAccessEmail(c.req, c.env);
		if (!(await requireStaffRole(c.env, email, "admin"))) {
			return c.json({ error: "Admin access required" }, 403);
		}
		const iam = await loadOrCreateIam(c.env);
		const configured = isIamConfigured(iam);
		const admins = iam.users
			.filter((user) => user.status !== "disabled" && (user.orgRole === "owner" || user.orgRole === "admin"))
			.map((user) => user.email);
		const operators = iam.users
			.filter((user) => user.status !== "disabled" && user.orgRole === "member")
			.map((user) => user.email);
		return c.json({
			configured,
			admins,
			operators,
			updatedAt: iam.updatedAt ?? null,
			updatedBy: iam.updatedBy ?? null,
		});
	});

	app.put("/api/v1/staff", async (c) => {
		const email = await readAccessEmail(c.req, c.env);
		if (!(await requireStaffRole(c.env, email, "admin"))) {
			return c.json({ error: "Admin access required" }, 403);
		}
		try {
			const body = StaffBody.parse(await c.req.json());
			const iam = await loadOrCreateIam(c.env);
			const admins = unique(body.admins.map(normalizeEmail));
			const operators = unique(body.operators.map(normalizeEmail)).filter((item) => !admins.includes(item));
			const now = new Date().toISOString();
			const wanted = new Map<string, OrgRole>();
			for (const item of admins) wanted.set(item, "admin");
			for (const item of operators) wanted.set(item, "member");

			for (const user of iam.users) {
				const nextRole = wanted.get(user.email);
				if (!nextRole) {
					if (user.orgRole === "owner") continue;
					user.status = "disabled";
					user.updatedAt = now;
					continue;
				}
				if (user.orgRole !== "owner") user.orgRole = nextRole;
				if (user.status === "disabled") user.status = user.passwordHash ? "active" : "invited";
				user.updatedAt = now;
				wanted.delete(user.email);
			}
			for (const [item, orgRole] of wanted) {
				const user: IamUser = {
					id: crypto.randomUUID(),
					email: item,
					displayName: item.split("@")[0] || item,
					passwordHash: null,
					status: "invited",
					orgRole,
					createdAt: now,
					updatedAt: now,
				};
				iam.users.push(user);
			}
			const saved = await saveIam(c.env.BUCKET, iam, email);
			return c.json({
				configured: true,
				admins: saved.users
					.filter((user) => user.status !== "disabled" && (user.orgRole === "owner" || user.orgRole === "admin"))
					.map((user) => user.email),
				operators: saved.users
					.filter((user) => user.status !== "disabled" && user.orgRole === "member")
					.map((user) => user.email),
				updatedAt: saved.updatedAt ?? null,
				updatedBy: saved.updatedBy ?? null,
			});
		} catch (error) {
			const message = error instanceof Error ? error.message : "Invalid staff list";
			return c.json({ error: message }, 400);
		}
	});
}

function unique(values: string[]): string[] {
	return [...new Set(values.filter(Boolean))];
}
