// ACL JSON helpers only. Identity resolution lives in acl.ts so official
// call sites can keep using readAccessEmail / requireStaffRole.

export const ACL_OBJECT_KEY = "sizesall/acl.json";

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
