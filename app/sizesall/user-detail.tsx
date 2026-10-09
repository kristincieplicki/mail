import { Button, ClipboardText, Dialog, Field, Input, Loader, Pagination, Select, Table, useKumoToastManager } from "@cloudflare/kumo";
import { ArrowLeftIcon } from "@phosphor-icons/react";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";
import {
	type IamUser,
	type MailboxRole,
	type OrgRole,
	useDeleteUser,
	useGrantMailboxAccess,
	useMe,
	usePatchUser,
	useSaveMemberships,
	useUserMemberships,
	useUsers,
} from "~/sizesall/staff";
import {
	formatLastLogin,
	GrantAccessDialog,
	mailboxLabel,
	OrgRoleBadge,
	StatusBadge,
} from "~/sizesall/users-ui";

export function meta() {
	return [{ title: "User — Kits ID Inbox" }];
}

export default function UserDetailRoute() {
	const { userId } = useParams<{ userId: string }>();
	const navigate = useNavigate();
	const toastManager = useKumoToastManager();
	const me = useMe();
	const users = useUsers();
	const memberships = useUserMemberships(userId || null);
	const patchUser = usePatchUser();
	const saveMemberships = useSaveMemberships();
	const grantAccess = useGrantMailboxAccess();
	const deleteUser = useDeleteUser();

	const user = users.data?.users.find((item) => item.id === userId) || null;
	const mailboxes = users.data?.mailboxes || [];

	const [displayName, setDisplayName] = useState("");
	const [orgRole, setOrgRole] = useState<OrgRole>("member");
	const [password, setPassword] = useState("");
	const [passwordOpen, setPasswordOpen] = useState(false);
	const [disableOpen, setDisableOpen] = useState(false);
	const [grantOpen, setGrantOpen] = useState(false);
	const [removeTarget, setRemoveTarget] = useState<{ mailboxId: string; label: string } | null>(null);
	const [deleteOpen, setDeleteOpen] = useState(false);
	const [deleteEmail, setDeleteEmail] = useState("");
	const [accessQuery, setAccessQuery] = useState("");
	const [accessPage, setAccessPage] = useState(1);

	useEffect(() => {
		if (!user) return;
		setDisplayName(user.displayName);
		setOrgRole(user.orgRole);
	}, [user]);

	const granted = memberships.data?.memberships || [];
	const grantedIds = useMemo(() => new Set(granted.map((row) => row.mailboxId)), [granted]);
	const availableMailboxes = mailboxes.filter((box) => !grantedIds.has(box.id) && !grantedIds.has(box.email));
	const filteredGranted = useMemo(() => {
		const needle = accessQuery.trim().toLowerCase();
		if (!needle) return granted;
		return granted.filter((row) => {
			const box = mailboxes.find((item) => item.id === row.mailboxId || item.email === row.mailboxId);
			return (box ? mailboxLabel(box) : row.mailboxId).toLowerCase().includes(needle);
		});
	}, [accessQuery, granted, mailboxes]);
	const accessPerPage = 10;
	const accessPageCount = Math.max(1, Math.ceil(filteredGranted.length / accessPerPage));
	const paginatedGranted = filteredGranted.slice(
		(accessPage - 1) * accessPerPage,
		accessPage * accessPerPage,
	);

	useEffect(() => {
		setAccessPage(1);
	}, [accessQuery]);

	useEffect(() => {
		if (accessPage > accessPageCount) setAccessPage(accessPageCount);
	}, [accessPage, accessPageCount]);

	if (me.isFetched && !me.data?.canManageUsers) {
		return (
			<div className="min-h-screen bg-kumo-recessed">
				<div className="mx-auto max-w-2xl px-4 py-16">
					<h1 className="text-2xl font-bold text-kumo-default mb-2">Users</h1>
					<p className="text-sm text-kumo-subtle">Admin access required.</p>
				</div>
			</div>
		);
	}

	const toastError = (error: unknown, fallback: string) => {
		toastManager.add({
			title: error instanceof Error ? error.message : fallback,
			variant: "error",
		});
	};

	const handlePatch = async (body: { displayName?: string; orgRole?: OrgRole; status?: IamUser["status"]; password?: string }) => {
		if (!user) return;
		try {
			await patchUser.mutateAsync({ id: user.id, ...body });
			toastManager.add({ title: "User updated" });
		} catch (error) {
			toastError(error, "Failed to update user");
			throw error;
		}
	};

	const handleSaveProfile = async (event: FormEvent) => {
		event.preventDefault();
		if (!user) return;
		try {
			await handlePatch({
				displayName: displayName.trim() || user.displayName,
				orgRole,
			});
		} catch {
			// toast already shown
		}
	};

	const handlePassword = async (event: FormEvent) => {
		event.preventDefault();
		if (!user || password.length < 8) return;
		try {
			await handlePatch({ password });
			setPassword("");
			setPasswordOpen(false);
		} catch {
			// toast already shown
		}
	};

	const handleRoleChange = async (mailboxId: string, role: MailboxRole) => {
		if (!userId) return;
		const next = granted.map((row) => (row.mailboxId === mailboxId ? { ...row, role } : row));
		try {
			await saveMemberships.mutateAsync({ userId, memberships: next });
			toastManager.add({ title: "Mailbox role updated" });
		} catch (error) {
			toastError(error, "Failed to update mailbox role");
		}
	};

	const handleRemove = async () => {
		if (!userId || !removeTarget) return;
		const next = granted.filter((row) => row.mailboxId !== removeTarget.mailboxId);
		try {
			await saveMemberships.mutateAsync({ userId, memberships: next });
			toastManager.add({ title: "Mailbox access removed" });
			setRemoveTarget(null);
		} catch (error) {
			toastError(error, "Failed to remove mailbox access");
		}
	};

	const handleGrant = async (mailboxIds: string[], role: MailboxRole) => {
		if (!userId) return;
		try {
			const result = await grantAccess.mutateAsync({
				userIds: [userId],
				mailboxIds,
				role,
			});
			toastManager.add({
				title: result.granted > 0
					? `Granted ${result.granted} mailbox${result.granted === 1 ? "" : "es"}`
					: "No mailbox assignments changed",
			});
			setGrantOpen(false);
		} catch (error) {
			toastError(error, "Failed to grant mailbox access");
		}
	};

	const handleDeleteUser = async () => {
		if (!user || deleteEmail.trim().toLowerCase() !== user.email) return;
		try {
			await deleteUser.mutateAsync(user.id);
			toastManager.add({ title: "User deleted" });
			navigate("/settings?tab=users", { replace: true });
		} catch (error) {
			toastError(error, "Failed to delete user");
		}
	};

	return (
		<div className="min-h-screen bg-kumo-recessed">
			<div className="mx-auto max-w-3xl px-4 py-8 md:px-6 md:py-16">
				<div className="mb-6">
					<Button
						variant="ghost"
						size="sm"
						icon={<ArrowLeftIcon size={16} />}
						onClick={() => navigate("/settings?tab=users")}
					>
						Back to users
					</Button>
				</div>

				{!users.isFetched ? (
					<div className="flex justify-center py-20">
						<Loader size="lg" />
					</div>
				) : !user ? (
					<div className="rounded-xl border border-kumo-line bg-kumo-base p-6">
						<h1 className="text-2xl font-bold text-kumo-default mb-2">User not found</h1>
						<p className="text-sm text-kumo-subtle">This account may have been removed.</p>
					</div>
				) : (
					<div className="space-y-6">
						<div>
							<h1 className="text-2xl font-bold text-kumo-default">{user.displayName}</h1>
							<p className="text-sm text-kumo-subtle mt-1">{user.email}</p>
							<div className="mt-3 flex flex-wrap items-center gap-2">
								<OrgRoleBadge role={user.orgRole} />
								<StatusBadge status={user.status} />
								<span className="text-sm text-kumo-subtle">Last login {formatLastLogin(user.lastLoginAt)}</span>
							</div>
						</div>

						<form onSubmit={handleSaveProfile} className="rounded-xl border border-kumo-line bg-kumo-base p-5 space-y-4">
							<h2 className="text-sm font-semibold text-kumo-default">Profile</h2>
							<Input
								label="Display name"
								size="sm"
								value={displayName}
								onChange={(event) => setDisplayName(event.target.value)}
							/>
							<Input label="Email" size="sm" value={user.email} disabled />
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
									{(me.data?.orgRole === "owner" || user.orgRole === "owner") && (
										<Select.Option value="owner">Owner</Select.Option>
									)}
								</Select>
							</Field>
							<div className="flex justify-end">
								<Button type="submit" variant="primary" size="sm" loading={patchUser.isPending}>
									Save profile
								</Button>
							</div>
						</form>

						<div className="rounded-xl border border-kumo-line bg-kumo-base p-5 space-y-4">
							<h2 className="text-sm font-semibold text-kumo-default">Security</h2>
							<p className="text-sm text-kumo-subtle">
								{user.hasPassword ? "This user can sign in with a password." : "No password set. They cannot sign in until you set one."}
							</p>
							<div className="flex flex-wrap gap-2">
								<Button size="sm" variant="secondary" onClick={() => setPasswordOpen(true)}>
									Set password
								</Button>
								{user.status !== "disabled" ? (
									<Button size="sm" variant="secondary-destructive" onClick={() => setDisableOpen(true)}>
										Disable user
									</Button>
								) : (
									<Button
										size="sm"
										variant="secondary"
										loading={patchUser.isPending}
										onClick={() => {
											handlePatch({ status: user.hasPassword ? "active" : "invited" }).catch(() => {});
										}}
									>
										Enable user
									</Button>
								)}
								<Button size="sm" variant="destructive" onClick={() => setDeleteOpen(true)}>
									Delete user
								</Button>
							</div>
						</div>

						<div className="rounded-xl border border-kumo-line bg-kumo-base p-5 space-y-4">
							<div className="flex items-start justify-between gap-3">
								<div>
									<h2 className="text-sm font-semibold text-kumo-default">Mailbox access</h2>
									<p className="text-sm text-kumo-subtle mt-1">
										{user.orgRole === "member"
											? "Members only see assigned mailboxes. Grant one or many at once."
											: `This user is ${user.orgRole} and can open every mailbox without an assignment.`}
									</p>
								</div>
								{user.orgRole === "member" && (
									<Button
										size="sm"
										variant="primary"
										disabled={availableMailboxes.length === 0}
										onClick={() => setGrantOpen(true)}
									>
										Add access
									</Button>
								)}
							</div>

							{user.orgRole === "member" && (
								memberships.isFetched ? (
									granted.length === 0 ? (
										<p className="text-sm text-kumo-subtle">No mailbox access yet.</p>
									) : (
										<div className="space-y-3">
											<Input
												aria-label="Search authorized mailboxes"
												placeholder="Search authorized mailboxes"
												size="sm"
												value={accessQuery}
												onChange={(event) => setAccessQuery(event.target.value)}
											/>
											{filteredGranted.length === 0 ? (
												<p className="text-sm text-kumo-subtle">No authorized mailboxes match this search.</p>
											) : (
												<>
													<div className="overflow-x-auto rounded-lg border border-kumo-line">
														<Table layout="fixed">
															<Table.Header variant="compact">
																<Table.Row>
																	<Table.Head>Mailbox</Table.Head>
																	<Table.Head className="w-40">Role</Table.Head>
																	<Table.Head className="w-24 text-right">Action</Table.Head>
																</Table.Row>
															</Table.Header>
															<Table.Body>
																{paginatedGranted.map((row) => {
																	const box = mailboxes.find((item) => item.id === row.mailboxId || item.email === row.mailboxId);
																	const label = box ? mailboxLabel(box) : row.mailboxId;
																	return (
																		<Table.Row key={row.mailboxId}>
																			<Table.Cell className="truncate">{label}</Table.Cell>
																			<Table.Cell>
																				<Select
																					aria-label={`Role for ${label}`}
																					value={row.role}
																					onValueChange={(value) => {
																						if (value === "viewer" || value === "responder" || value === "manager") {
																							handleRoleChange(row.mailboxId, value);
																						}
																					}}
																				>
																					<Select.Option value="viewer">Viewer</Select.Option>
																					<Select.Option value="responder">Responder</Select.Option>
																					<Select.Option value="manager">Manager</Select.Option>
																				</Select>
																			</Table.Cell>
																			<Table.Cell className="text-right">
																				<Button
																					size="sm"
																					variant="ghost"
																					onClick={() => setRemoveTarget({ mailboxId: row.mailboxId, label })}
																				>
																					Remove
																				</Button>
																			</Table.Cell>
																		</Table.Row>
																	);
																})}
															</Table.Body>
														</Table>
													</div>
													{filteredGranted.length > accessPerPage && (
														<Pagination
															page={accessPage}
															setPage={setAccessPage}
															perPage={accessPerPage}
															totalCount={filteredGranted.length}
														>
															<Pagination.Info />
															<Pagination.Controls controls="simple" />
														</Pagination>
													)}
												</>
											)}
										</div>
									)
								) : (
									<div className="flex justify-center py-8">
										<Loader size="sm" />
									</div>
								)
							)}
						</div>
					</div>
				)}
			</div>

			<Dialog.Root
				open={passwordOpen}
				onOpenChange={(open) => {
					setPasswordOpen(open);
					if (!open) setPassword("");
				}}
			>
				<Dialog size="sm" className="p-6">
					<Dialog.Title className="text-base font-semibold mb-2">Set password</Dialog.Title>
					<Dialog.Description className="text-kumo-subtle text-sm mb-5">
						Minimum 8 characters. The user can sign in immediately after you save.
					</Dialog.Description>
					<form onSubmit={handlePassword} className="space-y-4">
						<Input
							label="New password"
							type="password"
							size="sm"
							value={password}
							onChange={(event) => setPassword(event.target.value)}
							required
						/>
						<div className="flex justify-end gap-2">
							<Dialog.Close
								render={(props) => (
									<Button {...props} variant="secondary" size="sm">
										Cancel
									</Button>
								)}
							/>
							<Button type="submit" variant="primary" size="sm" loading={patchUser.isPending} disabled={password.length < 8}>
								Save password
							</Button>
						</div>
					</form>
				</Dialog>
			</Dialog.Root>

			<Dialog.Root
				open={disableOpen}
				onOpenChange={setDisableOpen}
			>
				<Dialog size="sm" className="p-6">
					<Dialog.Title className="text-base font-semibold mb-2">Disable user</Dialog.Title>
					<Dialog.Description className="text-kumo-subtle text-sm mb-5">
						{user?.email} will not be able to sign in until you enable the account again.
					</Dialog.Description>
					<div className="flex justify-end gap-2">
						<Dialog.Close
							render={(props) => (
								<Button {...props} variant="secondary" size="sm">
									Cancel
								</Button>
							)}
						/>
						<Button
							variant="destructive"
							size="sm"
							loading={patchUser.isPending}
							onClick={async () => {
								try {
									await handlePatch({ status: "disabled" });
									setDisableOpen(false);
								} catch {
									// toast already shown
								}
							}}
						>
							Disable
						</Button>
					</div>
				</Dialog>
			</Dialog.Root>

			<Dialog.Root
				open={!!removeTarget}
				onOpenChange={(open) => {
					if (!open) setRemoveTarget(null);
				}}
			>
				<Dialog size="sm" className="p-6">
					<Dialog.Title className="text-base font-semibold mb-2">Remove mailbox access</Dialog.Title>
					<Dialog.Description className="text-kumo-subtle text-sm mb-5">
						Remove access to <strong className="text-kumo-default">{removeTarget?.label}</strong>?
					</Dialog.Description>
					<div className="flex justify-end gap-2">
						<Dialog.Close
							render={(props) => (
								<Button {...props} variant="secondary" size="sm">
									Cancel
								</Button>
							)}
						/>
						<Button
							variant="destructive"
							size="sm"
							loading={saveMemberships.isPending}
							onClick={handleRemove}
						>
							Remove
						</Button>
					</div>
				</Dialog>
			</Dialog.Root>

			<Dialog.Root
				open={deleteOpen}
				onOpenChange={(open) => {
					setDeleteOpen(open);
					if (!open) {
						setDeleteEmail("");
					}
				}}
			>
				<Dialog size="sm" className="p-6">
					<Dialog.Title className="text-base font-semibold mb-2">Delete user</Dialog.Title>
					<Dialog.Description className="text-kumo-subtle text-sm mb-4">
						This permanently deletes the user and all of their mailbox access. This action cannot be undone.
					</Dialog.Description>
					<div className="space-y-4">
						{user && (
							<ClipboardText
								text={user.email}
								size="base"
								tooltip={{ text: "Copy email", copiedText: "Email copied" }}
							/>
						)}
						<Input
							label="Email address"
							placeholder={user?.email || ""}
							type="email"
							size="sm"
							value={deleteEmail}
							onChange={(event) => setDeleteEmail(event.target.value)}
							required
						/>
						<div className="flex justify-end gap-2 pt-2">
							<Dialog.Close
								render={(props) => (
									<Button {...props} variant="secondary" size="sm">
										Cancel
									</Button>
								)}
							/>
							<Button
								variant="destructive"
								size="sm"
								loading={deleteUser.isPending}
								disabled={!user || deleteEmail.trim().toLowerCase() !== user.email}
								onClick={handleDeleteUser}
							>
								Delete user
							</Button>
						</div>
					</div>
				</Dialog>
			</Dialog.Root>

			<GrantAccessDialog
				open={grantOpen}
				onOpenChange={setGrantOpen}
				title="Add mailbox access"
				description="Select one or more mailboxes and apply the same role to all of them."
				mailboxes={availableMailboxes}
				loading={grantAccess.isPending}
				onGrant={handleGrant}
			/>
		</div>
	);
}
