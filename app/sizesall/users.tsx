import { Button, Checkbox, Dialog, Field, Input, Loader, Select, useKumoToastManager } from "@cloudflare/kumo";
import { ArrowLeftIcon, PlusIcon, UsersIcon } from "@phosphor-icons/react";
import { type FormEvent, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import {
	type IamUser,
	type MailboxRole,
	type OrgRole,
	useCreateUser,
	useGrantMailboxAccess,
	useMe,
	useUsers,
} from "~/sizesall/staff";
import {
	formatLastLogin,
	GrantAccessDialog,
	MailboxPicker,
	OrgRoleBadge,
	StatusBadge,
} from "~/sizesall/users-ui";

export function meta() {
	return [{ title: "Users — Kits ID Inbox" }];
}

export default function UsersRoute() {
	const toastManager = useKumoToastManager();
	const navigate = useNavigate();
	const me = useMe();
	const users = useUsers();
	const createUser = useCreateUser();
	const grantAccess = useGrantMailboxAccess();

	const [query, setQuery] = useState("");
	const [selectedIds, setSelectedIds] = useState<string[]>([]);
	const [inviteOpen, setInviteOpen] = useState(false);
	const [grantOpen, setGrantOpen] = useState(false);

	const [email, setEmail] = useState("");
	const [displayName, setDisplayName] = useState("");
	const [orgRole, setOrgRole] = useState<OrgRole>("member");
	const [password, setPassword] = useState("");
	const [inviteMailboxIds, setInviteMailboxIds] = useState<string[]>([]);
	const [inviteMailboxRole, setInviteMailboxRole] = useState<MailboxRole>("responder");

	const list = users.data?.users || [];
	const mailboxes = users.data?.mailboxes || [];
	const filtered = useMemo(() => {
		const needle = query.trim().toLowerCase();
		if (!needle) return list;
		return list.filter((user) =>
			`${user.displayName} ${user.email} ${user.orgRole} ${user.status}`.toLowerCase().includes(needle),
		);
	}, [list, query]);

	const selectedMembers = list.filter((user) => selectedIds.includes(user.id) && user.orgRole === "member");
	const selectedOnPage = filtered.filter((user) => selectedIds.includes(user.id));
	const allVisibleSelected = filtered.length > 0 && selectedOnPage.length === filtered.length;

	if (me.isFetched && !me.data?.canManageUsers) {
		return (
			<div className="min-h-screen bg-kumo-recessed">
				<div className="mx-auto max-w-2xl px-4 py-16">
					<h1 className="text-2xl font-bold text-kumo-default mb-2">Users</h1>
					<p className="text-sm text-kumo-subtle">Admin access required.</p>
					<div className="mt-6">
						<Button
							variant="ghost"
							size="sm"
							icon={<ArrowLeftIcon size={16} />}
							onClick={() => navigate("/")}
						>
							Back to mailboxes
						</Button>
					</div>
				</div>
			</div>
		);
	}

	const resetInvite = () => {
		setEmail("");
		setDisplayName("");
		setPassword("");
		setOrgRole("member");
		setInviteMailboxIds([]);
		setInviteMailboxRole("responder");
	};

	const toggleUser = (userId: string, checked: boolean) => {
		setSelectedIds((current) =>
			checked ? [...new Set([...current, userId])] : current.filter((id) => id !== userId),
		);
	};

	const handleInvite = async (event: FormEvent) => {
		event.preventDefault();
		try {
			const created = await createUser.mutateAsync({
				email,
				displayName: displayName || undefined,
				orgRole,
				password: password || undefined,
			});
			if (created.orgRole === "member" && inviteMailboxIds.length > 0) {
				await grantAccess.mutateAsync({
					userIds: [created.id],
					mailboxIds: inviteMailboxIds,
					role: inviteMailboxRole,
				});
			}
			toastManager.add({
				title: created.orgRole === "member" && inviteMailboxIds.length > 0
					? "User invited with mailbox access"
					: "User invited",
			});
			setInviteOpen(false);
			resetInvite();
		} catch (error) {
			toastManager.add({
				title: error instanceof Error ? error.message : "Failed to invite user",
				variant: "error",
			});
		}
	};

	const handleBatchGrant = async (mailboxIds: string[], role: "manager" | "responder" | "viewer") => {
		if (selectedMembers.length === 0) {
			toastManager.add({
				title: "Select at least one member. Owners and admins already have every mailbox.",
				variant: "error",
			});
			return;
		}
		try {
			const result = await grantAccess.mutateAsync({
				userIds: selectedMembers.map((user) => user.id),
				mailboxIds,
				role,
			});
			toastManager.add({
				title: result.granted > 0
					? `Granted ${result.granted} mailbox assignment${result.granted === 1 ? "" : "s"}`
					: "No mailbox assignments changed",
			});
			setGrantOpen(false);
			setSelectedIds([]);
		} catch (error) {
			toastManager.add({
				title: error instanceof Error ? error.message : "Failed to grant mailbox access",
				variant: "error",
			});
		}
	};

	const accessHint = (user: IamUser) => {
		if (user.orgRole !== "member") return "All mailboxes";
		const count = user.mailboxCount ?? 0;
		return count === 1 ? "1 mailbox" : `${count} mailboxes`;
	};

	return (
		<div className="min-h-screen bg-kumo-recessed">
			<div className="mx-auto max-w-4xl px-4 py-8 md:px-6 md:py-16">
				<div className="mb-6 flex flex-wrap items-start justify-between gap-4">
					<div>
						<h1 className="text-2xl font-bold text-kumo-default">Users</h1>
						<p className="text-sm text-kumo-subtle mt-1">
							{users.data?.org.name || "Organization"} · signed in as {me.data?.email || "…"}
						</p>
					</div>
					<div className="flex items-center gap-2">
						<Button
							variant="ghost"
							size="sm"
							icon={<ArrowLeftIcon size={16} />}
							onClick={() => navigate("/")}
						>
							Back to mailboxes
						</Button>
						<Button
							variant="primary"
							size="sm"
							icon={<PlusIcon size={16} />}
							onClick={() => setInviteOpen(true)}
						>
							Invite user
						</Button>
					</div>
				</div>

				<div className="mb-4 flex flex-wrap items-center gap-3">
					<div className="min-w-56 flex-1">
						<Input
							aria-label="Search users"
							placeholder="Search name or email"
							size="sm"
							value={query}
							onChange={(event) => setQuery(event.target.value)}
						/>
					</div>
					{selectedIds.length > 0 && (
						<div className="flex items-center gap-2">
							<span className="text-sm text-kumo-subtle">{selectedIds.length} selected</span>
							<Button
								size="sm"
								variant="secondary"
								disabled={selectedMembers.length === 0}
								onClick={() => setGrantOpen(true)}
							>
								Grant mailbox access
							</Button>
							<Button size="sm" variant="ghost" onClick={() => setSelectedIds([])}>
								Clear
							</Button>
						</div>
					)}
				</div>

				{!users.isFetched ? (
					<div className="flex justify-center py-20">
						<Loader size="lg" />
					</div>
				) : filtered.length === 0 ? (
					<div className="rounded-xl border border-kumo-line bg-kumo-base py-16 px-6">
						<div className="flex flex-col items-center text-center">
							<UsersIcon size={48} weight="thin" className="text-kumo-subtle mb-4" />
							<h3 className="text-base font-semibold text-kumo-default mb-1.5">
								{list.length === 0 ? "No users yet" : "No matching users"}
							</h3>
							<p className="text-sm text-kumo-subtle max-w-sm mb-5">
								{list.length === 0
									? "Invite a teammate. Members only see mailboxes you assign."
									: "Try a different name or email."}
							</p>
							{list.length === 0 && (
								<Button
									variant="primary"
									size="sm"
									icon={<PlusIcon size={16} />}
									onClick={() => setInviteOpen(true)}
								>
									Invite user
								</Button>
							)}
						</div>
					</div>
				) : (
					<div className="rounded-xl border border-kumo-line bg-kumo-base overflow-hidden">
						<div className="flex items-center gap-4 px-5 py-3 border-b border-kumo-line bg-kumo-tint">
							<Checkbox
								aria-label="Select all users"
								checked={allVisibleSelected}
								indeterminate={selectedOnPage.length > 0 && !allVisibleSelected}
								onCheckedChange={(checked) => {
									const visibleIds = filtered.map((user) => user.id);
									setSelectedIds((current) => {
										if (checked) return [...new Set([...current, ...visibleIds])];
										return current.filter((id) => !visibleIds.includes(id));
									});
								}}
							/>
							<div className="min-w-0 flex-1 text-xs font-medium text-kumo-subtle uppercase tracking-wide">
								User
							</div>
							<div className="hidden w-24 shrink-0 text-xs font-medium text-kumo-subtle uppercase tracking-wide sm:block">
								Role
							</div>
							<div className="hidden w-24 shrink-0 text-xs font-medium text-kumo-subtle uppercase tracking-wide sm:block">
								Status
							</div>
							<div className="hidden w-28 shrink-0 text-xs font-medium text-kumo-subtle uppercase tracking-wide md:block">
								Access
							</div>
							<div className="hidden w-40 shrink-0 text-xs font-medium text-kumo-subtle uppercase tracking-wide lg:block">
								Last login
							</div>
						</div>
						{filtered.map((user, idx) => (
							<div
								key={user.id}
								className={`flex items-center gap-4 px-5 py-4 ${idx > 0 ? "border-t border-kumo-line" : ""}`}
							>
								<Checkbox
									aria-label={`Select ${user.email}`}
									checked={selectedIds.includes(user.id)}
									onCheckedChange={(checked) => toggleUser(user.id, checked)}
								/>
								<button
									type="button"
									className="min-w-0 flex-1 text-left"
									onClick={() => navigate(`/users/${user.id}`)}
								>
									<div className="text-sm font-medium text-kumo-default truncate">{user.displayName}</div>
									<div className="text-sm text-kumo-subtle truncate">{user.email}</div>
								</button>
								<div className="hidden w-24 shrink-0 sm:block">
									<OrgRoleBadge role={user.orgRole} />
								</div>
								<div className="hidden w-24 shrink-0 sm:block">
									<StatusBadge status={user.status} />
								</div>
								<div className="hidden w-28 shrink-0 text-sm text-kumo-subtle md:block">
									{accessHint(user)}
								</div>
								<div className="hidden w-40 shrink-0 text-sm text-kumo-subtle lg:block">
									{formatLastLogin(user.lastLoginAt)}
								</div>
							</div>
						))}
					</div>
				)}
			</div>

			<Dialog.Root
				open={inviteOpen}
				onOpenChange={(open) => {
					setInviteOpen(open);
					if (!open) resetInvite();
				}}
			>
				<Dialog size="lg" className="p-6">
					<Dialog.Title className="text-base font-semibold mb-2">Invite user</Dialog.Title>
					<Dialog.Description className="text-kumo-subtle text-sm mb-5">
						Members only see mailboxes you assign. Owners and admins can open every mailbox.
					</Dialog.Description>
					<form onSubmit={handleInvite} className="space-y-4">
						<div className="grid gap-3 md:grid-cols-2">
							<Input
								label="Email"
								type="email"
								size="sm"
								value={email}
								onChange={(event) => setEmail(event.target.value)}
								required
							/>
							<Input
								label="Display name"
								size="sm"
								value={displayName}
								onChange={(event) => setDisplayName(event.target.value)}
							/>
							<Field label="Organization role">
								<Select
									aria-label="Organization role"
									value={orgRole}
									onValueChange={(value) => {
										if (value === "owner" || value === "admin" || value === "member") {
											setOrgRole(value);
										}
									}}
								>
									<Select.Option value="member">Member</Select.Option>
									<Select.Option value="admin">Admin</Select.Option>
									{me.data?.orgRole === "owner" && <Select.Option value="owner">Owner</Select.Option>}
								</Select>
							</Field>
							<Input
								label="Password (optional)"
								type="password"
								size="sm"
								value={password}
								onChange={(event) => setPassword(event.target.value)}
							/>
						</div>
						{orgRole === "member" && (
							<div className="space-y-4">
								<MailboxPicker
									legend="Mailbox access (optional)"
									mailboxes={mailboxes}
									selectedIds={inviteMailboxIds}
									onChange={setInviteMailboxIds}
								/>
								{inviteMailboxIds.length > 0 && (
									<Field label="Mailbox role">
										<Select
											aria-label="Invite mailbox role"
											value={inviteMailboxRole}
											onValueChange={(value) => {
												if (value === "viewer" || value === "responder" || value === "manager") {
													setInviteMailboxRole(value);
												}
											}}
										>
											<Select.Option value="viewer">Viewer</Select.Option>
											<Select.Option value="responder">Responder</Select.Option>
											<Select.Option value="manager">Manager</Select.Option>
										</Select>
									</Field>
								)}
							</div>
						)}
						<div className="flex justify-end gap-2 pt-2">
							<Dialog.Close
								render={(props) => (
									<Button {...props} variant="secondary" size="sm">
										Cancel
									</Button>
								)}
							/>
							<Button type="submit" variant="primary" size="sm" loading={createUser.isPending || grantAccess.isPending}>
								Invite
							</Button>
						</div>
					</form>
				</Dialog>
			</Dialog.Root>

			<GrantAccessDialog
				open={grantOpen}
				onOpenChange={setGrantOpen}
				title="Grant mailbox access"
				description={
					<>
						Apply the same mailbox role to{" "}
						<strong className="text-kumo-default">
							{selectedMembers.length} member{selectedMembers.length === 1 ? "" : "s"}
						</strong>
						. Existing grants for those mailboxes are updated. Owners and admins in the selection are skipped.
					</>
				}
				mailboxes={mailboxes}
				loading={grantAccess.isPending}
				onGrant={handleBatchGrant}
			/>
		</div>
	);
}
