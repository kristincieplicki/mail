import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export type StaffRole = "admin" | "operator";

export type StaffMe = {
	email: string;
	role: StaffRole | null;
	canManageMailboxes: boolean;
};

export type StaffList = {
	configured: boolean;
	admins: string[];
	operators: string[];
	updatedAt: string | null;
	updatedBy: string | null;
};

const staffKeys = {
	me: ["sizesall", "me"] as const,
	staff: ["sizesall", "staff"] as const,
};

async function requestJson<T>(url: string, options: RequestInit = {}): Promise<T> {
	const res = await fetch(url, {
		...options,
		headers: {
			"Content-Type": "application/json",
			...(options.headers as Record<string, string>),
		},
	});
	if (!res.ok) {
		const body = (await res.json().catch(() => ({}))) as { error?: string };
		throw new Error(body.error || `Request failed: ${res.status}`);
	}
	return res.json() as Promise<T>;
}

export function useMe() {
	return useQuery<StaffMe>({
		queryKey: staffKeys.me,
		queryFn: () => requestJson<StaffMe>("/api/v1/me"),
		staleTime: 30_000,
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
		},
	});
}
