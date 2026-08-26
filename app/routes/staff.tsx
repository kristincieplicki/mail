import { Button, Text, useKumoToastManager } from "@cloudflare/kumo";
import { type FormEvent, useEffect, useState } from "react";
import { Link as RouterLink } from "react-router";
import { useMe, useSaveStaff, useStaff } from "~/sizesall/staff";

export function meta() {
	return [{ title: "Staff — Kits ID Inbox" }];
}

function splitEmails(value: string): string[] {
	return value
		.split(/[,;\n]+/)
		.map((item) => item.trim().toLowerCase())
		.filter(Boolean);
}

export default function StaffRoute() {
	const toastManager = useKumoToastManager();
	const me = useMe();
	const staff = useStaff();
	const saveStaff = useSaveStaff();
	const [adminsText, setAdminsText] = useState("");
	const [operatorsText, setOperatorsText] = useState("");

	useEffect(() => {
		if (!staff.data) return;
		setAdminsText(staff.data.admins.join("\n"));
		setOperatorsText(staff.data.operators.join("\n"));
	}, [staff.data]);

	const handleSave = async (event: FormEvent) => {
		event.preventDefault();
		try {
			await saveStaff.mutateAsync({
				admins: splitEmails(adminsText),
				operators: splitEmails(operatorsText),
			});
			toastManager.add({ title: "Staff list saved" });
		} catch (error) {
			toastManager.add({
				title: error instanceof Error ? error.message : "Failed to save staff list",
				variant: "error",
			});
		}
	};

	if (me.isFetched && me.data?.role !== "admin") {
		return (
			<div className="min-h-screen bg-kumo-recessed">
				<div className="mx-auto max-w-2xl px-4 py-16">
					<h1 className="text-2xl font-bold text-kumo-default mb-2">Staff</h1>
					<Text className="text-kumo-subtle">Admin access required.</Text>
					<div className="mt-6">
						<RouterLink to="/" className="text-sm text-kumo-default underline">
							Back to mailboxes
						</RouterLink>
					</div>
				</div>
			</div>
		);
	}

	return (
		<div className="min-h-screen bg-kumo-recessed">
			<div className="mx-auto max-w-2xl px-4 py-8 md:px-6 md:py-16">
				<div className="mb-6 flex items-center justify-between gap-4">
					<div>
						<h1 className="text-2xl font-bold text-kumo-default">Staff</h1>
						<p className="text-sm text-kumo-subtle mt-1">
							Signed in as {me.data?.email || "…"}
						</p>
					</div>
					<RouterLink to="/" className="text-sm text-kumo-default underline">
						Back to mailboxes
					</RouterLink>
				</div>

				{staff.data && !staff.data.configured && (
					<div className="mb-5 rounded-xl border border-kumo-line bg-kumo-base px-5 py-4 text-sm text-kumo-subtle">
						No staff list is saved yet. Every Cloudflare Access user is treated as
						an admin until you save this form. After saving, only listed emails
						can use the app.
					</div>
				)}

				<form onSubmit={handleSave} className="space-y-5 rounded-xl border border-kumo-line bg-kumo-base p-5">
					<p className="text-sm text-kumo-subtle">
						Admins can create and delete mailboxes and edit this list. Operators
						can read and reply in every mailbox, but cannot add or remove mailboxes.
						One email per line.
					</p>
					<label className="block">
						<span className="text-sm font-medium text-kumo-default mb-1.5 block">
							Admin emails
						</span>
						<textarea
							className="w-full min-h-28 rounded-lg border border-kumo-line bg-kumo-base px-3 py-2 text-sm text-kumo-default"
							placeholder="admin@example.com"
							value={adminsText}
							onChange={(event) => setAdminsText(event.target.value)}
						/>
					</label>
					<label className="block">
						<span className="text-sm font-medium text-kumo-default mb-1.5 block">
							Operator emails
						</span>
						<textarea
							className="w-full min-h-28 rounded-lg border border-kumo-line bg-kumo-base px-3 py-2 text-sm text-kumo-default"
							placeholder="ops@example.com"
							value={operatorsText}
							onChange={(event) => setOperatorsText(event.target.value)}
						/>
					</label>
					{staff.data?.updatedAt && (
						<p className="text-xs text-kumo-subtle">
							Last updated {staff.data.updatedAt}
							{staff.data.updatedBy ? ` by ${staff.data.updatedBy}` : ""}
						</p>
					)}
					<div className="flex justify-end">
						<Button
							type="submit"
							variant="primary"
							size="sm"
							loading={saveStaff.isPending}
							disabled={!staff.data}
						>
							Save staff list
						</Button>
					</div>
				</form>
			</div>
		</div>
	);
}
