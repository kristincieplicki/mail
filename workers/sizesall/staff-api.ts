import { z } from "zod";
import type { Hono } from "hono";
import type { MailboxContext } from "../lib/mailbox";
import {
	isAclConfigured,
	loadAcl,
	parseEmailList,
	readAccessEmail,
	requireStaffRole,
	resolveStaffRole,
	saveAcl,
} from "./acl";

const StaffBody = z.object({
	admins: z.array(z.string().email()).min(1),
	operators: z.array(z.string().email()),
});

type App = Hono<MailboxContext>;

export function registerStaffRoutes(app: App) {
	app.get("/api/v1/me", async (c) => {
		const email = readAccessEmail(c.req);
		const role = await resolveStaffRole(c.env, email);
		return c.json({
			email,
			role,
			canManageMailboxes: role === "admin",
		});
	});

	app.get("/api/v1/staff", async (c) => {
		const email = readAccessEmail(c.req);
		if (!(await requireStaffRole(c.env, email, "admin"))) {
			return c.json({ error: "Admin access required" }, 403);
		}
		const acl = await loadAcl(c.env.BUCKET);
		const configured = isAclConfigured(acl);
		return c.json({
			configured,
			admins: configured ? acl.admins : parseEmailList(c.env.BOOTSTRAP_ADMIN_EMAILS),
			operators: configured ? acl.operators : [],
			updatedAt: acl.updatedAt ?? null,
			updatedBy: acl.updatedBy ?? null,
		});
	});

	app.put("/api/v1/staff", async (c) => {
		const email = readAccessEmail(c.req);
		if (!(await requireStaffRole(c.env, email, "admin"))) {
			return c.json({ error: "Admin access required" }, 403);
		}
		try {
			const body = StaffBody.parse(await c.req.json());
			const saved = await saveAcl(c.env.BUCKET, body, email);
			return c.json({
				configured: true,
				admins: saved.admins,
				operators: saved.operators,
				updatedAt: saved.updatedAt ?? null,
				updatedBy: saved.updatedBy ?? null,
			});
		} catch (error) {
			const message = error instanceof Error ? error.message : "Invalid staff list";
			return c.json({ error: message }, 400);
		}
	});
}
