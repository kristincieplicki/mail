import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";

export type StaffRole = "admin" | "operator";
export type OrgRole = "owner" | "admin" | "member";
export type MailboxRole = "manager" | "responder" | "viewer";
export type UserStatus = "invited" | "active" | "disabled";
export type MailboxSort =
	| "updated-desc"
	| "updated-asc"
	| "unread-desc"
	| "unread-asc"
	| "name-asc"
	| "name-desc";

export type StaffMe = {
	email: string;
	role: StaffRole | null;
	orgRole: OrgRole | null;
	canManageMailboxes: boolean;
	canManageUsers: boolean;
	displayName: string;
	mailboxSort: MailboxSort;
	mailboxRoles: { mailboxId: string; role: MailboxRole }[];
};

export type StaffList = {
	configured: boolean;
	admins: string[];
	operators: string[];
	updatedAt: string | null;
	updatedBy: string | null;
};

export type IamUser = {
	id: string;
	email: string;
	displayName: string;
	status: UserStatus;
	orgRole: OrgRole;
	hasPassword: boolean;
	createdAt: string;
	updatedAt: string;
	lastLoginAt: string | null;
	mailboxCount?: number;
};

export type UsersList = {
	org: { id: string; name: string };
	users: IamUser[];
	mailboxes: { id: string; email: string }[];
	updatedAt: string;
	updatedBy: string;
};

const staffKeys = {
	me: ["sizesall", "me"] as const,
	staff: ["sizesall", "staff"] as const,
	users: ["sizesall", "users"] as const,
	memberships: (userId: string) => ["sizesall", "memberships", userId] as const,
	defaultPrompt: ["sizesall", "default-prompt"] as const,
};

async function requestJson<T>(url: string, options: RequestInit = {}): Promise<T> {
	const res = await fetch(url, {
		...options,
		credentials: "same-origin",
		headers: {
			"Content-Type": "application/json",
			...(options.headers as Record<string, string>),
		},
	});
	if (!res.ok) {
		const body = (await res.json().catch(() => ({}))) as { error?: string };
		const error = new Error(body.error || `Request failed: ${res.status}`) as Error & { status?: number };
		error.status = res.status;
		throw error;
	}
	return res.json() as Promise<T>;
}

export function useMe() {
	return useQuery<StaffMe>({
		queryKey: staffKeys.me,
		queryFn: () => requestJson<StaffMe>("/api/v1/me"),
		staleTime: 30_000,
		retry: (count, error) => (error as Error & { status?: number }).status === 401 ? false : count < 1,
	});
}

export function useStaff() {
	const me = useMe();
	return useQuery<StaffList>({
		queryKey: staffKeys.staff,
		queryFn: () => requestJson<StaffList>("/api/v1/staff"),
		enabled: me.data?.role === "admin",
	});
}

export function useSaveStaff() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (body: { admins: string[]; operators: string[] }) =>
			requestJson<StaffList>("/api/v1/staff", {
				method: "PUT",
				body: JSON.stringify(body),
			}),
		onSuccess: () => {
			qc.invalidateQueries({ queryKey: staffKeys.staff });
			qc.invalidateQueries({ queryKey: staffKeys.me });
			qc.invalidateQueries({ queryKey: staffKeys.users });
		},
	});
}

export function useUsers() {
	const me = useMe();
	return useQuery<UsersList>({
		queryKey: staffKeys.users,
		queryFn: () => requestJson<UsersList>("/api/v1/users"),
		enabled: me.data?.canManageUsers === true,
	});
}

export function useUserMemberships(userId: string | null) {
	return useQuery<{ userId: string; memberships: { mailboxId: string; role: MailboxRole }[] }>({
		queryKey: staffKeys.memberships(userId || ""),
		queryFn: () => requestJson(`/api/v1/users/${userId}/mailboxes`),
		enabled: !!userId,
	});
}

export function useCreateUser() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (body: { email: string; displayName?: string; orgRole: OrgRole; password?: string }) =>
			requestJson<IamUser>("/api/v1/users", {
				method: "POST",
				body: JSON.stringify(body),
			}),
		onSuccess: () => {
			qc.invalidateQueries({ queryKey: staffKeys.users });
		},
	});
}

export function usePatchMe() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (body: { mailboxSort: MailboxSort }) =>
			requestJson<StaffMe>("/api/v1/me", {
				method: "PATCH",
				body: JSON.stringify(body),
			}),
		onSuccess: (me) => {
			qc.setQueryData(staffKeys.me, me);
		},
	});
}

export function usePatchUser() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({ id, ...body }: { id: string; displayName?: string; orgRole?: OrgRole; status?: UserStatus; password?: string }) =>
			requestJson<IamUser>(`/api/v1/users/${id}`, {
				method: "PATCH",
				body: JSON.stringify(body),
			}),
		onSuccess: () => {
			qc.invalidateQueries({ queryKey: staffKeys.users });
			qc.invalidateQueries({ queryKey: staffKeys.me });
		},
	});
}

export function useDeleteUser() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (userId: string) =>
			requestJson<{ ok: boolean }>(`/api/v1/users/${userId}`, {
				method: "DELETE",
			}),
		onSuccess: () => {
			qc.invalidateQueries({ queryKey: staffKeys.users });
			qc.invalidateQueries({ queryKey: staffKeys.me });
		},
	});
}

export function useSaveMemberships() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (body: { userId: string; memberships: { mailboxId: string; role: MailboxRole }[] }) =>
			requestJson(`/api/v1/users/${body.userId}/mailboxes`, {
				method: "PUT",
				body: JSON.stringify({ memberships: body.memberships }),
			}),
		onSuccess: (_data, vars) => {
			qc.invalidateQueries({ queryKey: staffKeys.memberships(vars.userId) });
			qc.invalidateQueries({ queryKey: staffKeys.users });
		},
	});
}

export type DefaultPromptSettings = {
	prompt: string;
	builtin: string;
	usingBuiltin: boolean;
};

export function useDefaultPrompt() {
	const me = useMe();
	return useQuery<DefaultPromptSettings>({
		queryKey: staffKeys.defaultPrompt,
		queryFn: () => requestJson<DefaultPromptSettings>("/api/v1/settings/default-prompt"),
		enabled: me.data?.canManageUsers === true || me.data?.role === "admin",
	});
}

export function useSaveDefaultPrompt() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (prompt: string) =>
			requestJson<DefaultPromptSettings>("/api/v1/settings/default-prompt", {
				method: "PUT",
				body: JSON.stringify({ prompt }),
			}),
		onSuccess: (data) => {
			qc.setQueryData(staffKeys.defaultPrompt, data);
		},
	});
}

export type BatchAccessResult = {
	granted: number;
	skipped: { userId: string; reason: string }[];
};

export function useGrantMailboxAccess() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (body: { userIds: string[]; mailboxIds: string[]; role: MailboxRole }) =>
			requestJson<BatchAccessResult>("/api/v1/mailbox-access", {
				method: "POST",
				body: JSON.stringify(body),
			}),
		onSuccess: () => {
			qc.invalidateQueries({ queryKey: ["sizesall", "memberships"] });
			qc.invalidateQueries({ queryKey: staffKeys.users });
		},
	});
}

export function useLogin() {
	const qc = useQueryClient();
	const navigate = useNavigate();
	return useMutation({
		mutationFn: (body: { email: string; password: string }) =>
			requestJson<StaffMe>("/api/v1/auth/login", {
				method: "POST",
				body: JSON.stringify(body),
			}),
		onSuccess: (me) => {
			qc.setQueryData(staffKeys.me, me);
			const next = new URLSearchParams(window.location.search).get("next") || "/";
			navigate(next.startsWith("/") ? next : "/");
		},
	});
}

export function useLogout() {
	return useMutation({
		mutationFn: () =>
			requestJson<{ ok: boolean }>("/api/v1/auth/logout", { method: "POST" }),
		onSuccess: () => {
			window.location.replace("/login");
		},
	});
}
