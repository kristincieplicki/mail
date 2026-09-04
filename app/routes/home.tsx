// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import {
	Badge,
	Button,
	Dialog,
	Empty,
	Input,
	Loader,
	Pagination,
	Select,
	Table,
	Text,
	useKumoToastManager,
} from "@cloudflare/kumo";
import { EnvelopeIcon, GearSixIcon, PlusIcon, SignOutIcon, TrashIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Link as RouterLink, useNavigate } from "react-router";
import api from "~/services/api";
import {
	useCreateMailbox,
	useDeleteMailbox,
	useMailboxes,
} from "~/queries/mailboxes";
import { queryKeys } from "~/queries/keys";
import { type MailboxSort, useLogout, useMe, usePatchMe } from "~/sizesall/staff";

export function meta() {
	return [{ title: "Kits ID Inbox" }];
}

const MAILBOX_SORT_LABELS: Record<MailboxSort, string> = {
	"updated-desc": "Last updated: New to old",
	"updated-asc": "Last updated: Old to new",
	"unread-desc": "Unread: High to low",
	"unread-asc": "Unread: Low to high",
	"name-asc": "Name: A to Z",
	"name-desc": "Name: Z to A",
};

function isMailboxSort(value: string): value is MailboxSort {
	return value in MAILBOX_SORT_LABELS;
}

export default function HomeRoute() {
	const toastManager = useKumoToastManager();
	const navigate = useNavigate();
	const { data: me } = useMe();
	const patchMe = usePatchMe();
	const logout = useLogout();
	const canManageMailboxes = me?.canManageMailboxes === true;
	const {
		data: mailboxes = [],
		error: mailboxesError,
		refetch: refetchMailboxes,
		isError: isMailboxesError,
		isFetched: mailboxesFetched,
	} = useMailboxes();
	const createMailbox = useCreateMailbox();
	const deleteMailbox = useDeleteMailbox();

	const { data: configData } = useQuery({
		queryKey: queryKeys.config,
		queryFn: () => api.getConfig(),
		staleTime: Infinity, // config rarely changes
	});

	const domains = configData?.domains ?? [];
	const emailAddresses = configData?.emailAddresses ?? [];

	const [isCreateOpen, setIsCreateOpen] = useState(false);
	const [newPrefix, setNewPrefix] = useState("");
	const [selectedDomain, setSelectedDomain] = useState("");
	const [newName, setNewName] = useState("");
	const [isCreating, setIsCreating] = useState(false);
	const [createError, setCreateError] = useState<string | null>(null);
	const [isDeleteOpen, setIsDeleteOpen] = useState(false);
	const [mailboxToDelete, setMailboxToDelete] = useState<{
		id: string;
		email: string;
	} | null>(null);
	const [isDeleting, setIsDeleting] = useState(false);
	const [mailboxQuery, setMailboxQuery] = useState("");
	const [mailboxPage, setMailboxPage] = useState(1);
	const [mailboxSort, setMailboxSort] = useState<MailboxSort>("unread-desc");

	useEffect(() => {
		if (me?.mailboxSort && isMailboxSort(me.mailboxSort)) {
			setMailboxSort(me.mailboxSort);
		}
	}, [me?.mailboxSort]);

	const handleMailboxSortChange = (value: string | null) => {
		const next = value && isMailboxSort(value) ? value : "unread-desc";
		setMailboxSort(next);
		if (next === me?.mailboxSort) return;
		patchMe.mutate(
			{ mailboxSort: next },
			{
				onError: (error) => {
					if (me?.mailboxSort && isMailboxSort(me.mailboxSort)) {
						setMailboxSort(me.mailboxSort);
					}
					toastManager.add({
						title: error instanceof Error ? error.message : "Failed to save sort preference",
						variant: "error",
					});
				},
			},
		);
	};

	// Set default domain when config loads
	useEffect(() => {
		if (domains.length > 0 && !selectedDomain) {
			setSelectedDomain(domains[0]);
		}
	}, [domains, selectedDomain]);

	// Auto-create mailboxes from config (run once when both data sources are ready)
	const autoCreateDone = useRef(false);
	useEffect(() => {
		if (autoCreateDone.current) return;
		if (!canManageMailboxes) return;
		if (emailAddresses.length === 0 || !mailboxesFetched) return;
		const existingEmails = new Set(
			mailboxes.map((m) => m.email.toLowerCase()),
		);
		const toCreate = emailAddresses.filter(
			(addr) => !existingEmails.has(addr.toLowerCase()),
		);
		if (toCreate.length === 0) {
			autoCreateDone.current = true;
			return;
		}
		autoCreateDone.current = true;
		let cancelled = false;
		Promise.all(
			toCreate.map((addr) => {
				const localPart = addr.split("@")[0] || addr;
				return api.createMailbox(addr, localPart).catch(() => {});
			}),
		).then(() => { if (!cancelled) refetchMailboxes(); });
		return () => { cancelled = true; };
	}, [canManageMailboxes, emailAddresses, mailboxes, refetchMailboxes]);

	const handleCreate = async (e: FormEvent) => {
		e.preventDefault();
		setCreateError(null);
		if (!newPrefix || !selectedDomain) {
			setCreateError("Please fill in all fields");
			return;
		}
		const email = `${newPrefix}@${selectedDomain}`;
		const name = newName || newPrefix;
		setIsCreating(true);
		try {
			await createMailbox.mutateAsync({ email, name });
			toastManager.add({ title: "Mailbox created successfully!" });
			setIsCreateOpen(false);
			setNewPrefix("");
			setNewName("");
		} catch (err: unknown) {
			const message = (err instanceof Error ? err.message : null) || "Failed to create mailbox";
			setCreateError(message);
		} finally {
			setIsCreating(false);
		}
	};

	const handleDelete = async () => {
		if (!mailboxToDelete) return;
		setIsDeleting(true);
		try {
			await deleteMailbox.mutateAsync(mailboxToDelete.id);
			toastManager.add({ title: "Mailbox deleted" });
			setIsDeleteOpen(false);
			setMailboxToDelete(null);
		} catch {
			toastManager.add({ title: "Failed to delete mailbox", variant: "error" });
		} finally {
			setIsDeleting(false);
		}
	};

	const isConfigured = emailAddresses.length > 0;
	const accounts = useMemo(() => {
		const needle = mailboxQuery.trim().toLowerCase();
		const filtered = !needle
			? mailboxes
			: mailboxes.filter((mailbox) =>
			`${mailbox.name} ${mailbox.email}`.toLowerCase().includes(needle),
		);
		return [...filtered].sort((a, b) => {
			switch (mailboxSort) {
				case "name-asc":
					return a.name.localeCompare(b.name);
				case "name-desc":
					return b.name.localeCompare(a.name);
				case "unread-desc":
					return (b.unreadCount ?? 0) - (a.unreadCount ?? 0);
				case "unread-asc":
					return (a.unreadCount ?? 0) - (b.unreadCount ?? 0);
				case "updated-asc":
					return (a.updatedAt || "").localeCompare(b.updatedAt || "");
				default:
					return (b.updatedAt || "").localeCompare(a.updatedAt || "");
			}
		});
	}, [mailboxes, mailboxQuery, mailboxSort]);
	const mailboxesPerPage = 10;
	const mailboxPageCount = Math.max(1, Math.ceil(accounts.length / mailboxesPerPage));
	const paginatedAccounts = accounts.slice(
		(mailboxPage - 1) * mailboxesPerPage,
		mailboxPage * mailboxesPerPage,
	);

	const isLoading = !configData || !me || !mailboxesFetched;

	useEffect(() => {
		setMailboxPage(1);
	}, [mailboxQuery, mailboxSort]);

	useEffect(() => {
		if (mailboxPage > mailboxPageCount) setMailboxPage(mailboxPageCount);
	}, [mailboxPage, mailboxPageCount]);

	if (me && !me.role) {
		return (
			<div className="min-h-screen bg-kumo-recessed">
				<div className="mx-auto max-w-2xl px-4 py-16">
					<h1 className="text-2xl font-bold text-kumo-default mb-2">Not authorized</h1>
					<p className="text-sm text-kumo-subtle">
						Signed in as {me.email || "unknown"}. Ask an admin to add this email
						on the Users page.
					</p>
				</div>
			</div>
		);
	}

	return (
		<div className="min-h-screen bg-kumo-recessed">
			<div className="mx-auto max-w-2xl px-4 py-8 md:px-6 md:py-16">
				<div className="mb-8">
					<div className="flex items-center justify-between">
						<h1 className="text-2xl font-bold text-kumo-default">Mailboxes</h1>
						<div className="flex items-center gap-2">
							{!isConfigured && canManageMailboxes && (
								<Button
									variant="primary"
									icon={<PlusIcon size={16} />}
									onClick={() => setIsCreateOpen(true)}
								>
									New Mailbox
								</Button>
							)}
							{(me?.canManageUsers || me?.role === "admin") && (
								<Button
									variant="ghost"
									shape="square"
									icon={<GearSixIcon size={20} />}
									aria-label="Users"
									onClick={() => navigate("/users")}
								/>
							)}
							<Button
								variant="ghost"
								shape="square"
								icon={<SignOutIcon size={20} />}
								aria-label="Sign out"
								loading={logout.isPending}
								onClick={() => logout.mutate()}
							/>
						</div>
					</div>
					{domains.length > 0 && (
						<p className="text-sm text-kumo-subtle mt-1">
							{domains.join(", ")}
						</p>
					)}
				</div>

				{isLoading ? (
					<div className="flex justify-center py-20">
						<Loader size="lg" />
					</div>
				) : isMailboxesError ? (
					<div className="rounded-xl border border-kumo-line bg-kumo-base py-16 px-6">
						<div className="flex flex-col items-center text-center">
							<h3 className="text-base font-semibold text-kumo-default mb-1.5">
								Unable to load mailboxes
							</h3>
							<p className="text-sm text-kumo-subtle max-w-sm mb-5">
								{mailboxesError instanceof Error
									? mailboxesError.message
									: "Please try again."}
							</p>
							<Button variant="secondary" size="sm" onClick={() => refetchMailboxes()}>
								Try again
							</Button>
						</div>
					</div>
				) : mailboxes.length > 0 ? (
					<div className="space-y-4">
						<div className="flex flex-wrap items-end gap-3">
							<div className="min-w-56 flex-1">
								<Input
									label="Search"
									placeholder="Search mailboxes"
									size="base"
									value={mailboxQuery}
									onChange={(event) => setMailboxQuery(event.target.value)}
								/>
							</div>
							<div className="w-52">
								<Select
									label="Sort"
									value={mailboxSort}
									renderValue={(value) => MAILBOX_SORT_LABELS[isMailboxSort(String(value)) ? String(value) as MailboxSort : "unread-desc"]}
									onValueChange={(value) => handleMailboxSortChange(value ? String(value) : null)}
								>
									<Select.Option value="updated-desc">Last updated: New to old</Select.Option>
									<Select.Option value="updated-asc">Last updated: Old to new</Select.Option>
									<Select.Option value="unread-desc">Unread: High to low</Select.Option>
									<Select.Option value="unread-asc">Unread: Low to high</Select.Option>
									<Select.Option value="name-asc">Name: A to Z</Select.Option>
									<Select.Option value="name-desc">Name: Z to A</Select.Option>
								</Select>
							</div>
						</div>
						{accounts.length === 0 ? (
							<div className="rounded-xl border border-kumo-line bg-kumo-base py-16 px-6 text-center">
								<h3 className="text-base font-semibold text-kumo-default mb-1.5">No matching mailboxes</h3>
								<p className="text-sm text-kumo-subtle">Try a different name or email address.</p>
							</div>
						) : (
							<>
								<div className="overflow-x-auto rounded-xl border border-kumo-line bg-kumo-base">
									<Table layout="fixed">
										<Table.Header variant="compact">
											<Table.Row>
												<Table.Head>Mailbox</Table.Head>
												<Table.Head className="w-24 text-right">Unread</Table.Head>
												<Table.Head className="w-24 text-right">Action</Table.Head>
											</Table.Row>
										</Table.Header>
										<Table.Body>
											{paginatedAccounts.map((account) => (
												<Table.Row key={account.id}>
													<Table.Cell>
														<RouterLink
															to={`/mailbox/${account.id}`}
															className="block min-w-0 no-underline"
														>
															<div className="text-sm font-medium text-kumo-default truncate">
																{account.name}
															</div>
															<div className="text-sm text-kumo-subtle truncate">
																{account.email}
															</div>
														</RouterLink>
													</Table.Cell>
													<Table.Cell className="text-right">
														{(account.unreadCount ?? 0) > 0 ? (
															<Badge variant="primary">{account.unreadCount}</Badge>
														) : (
															<span className="text-sm text-kumo-subtle">0</span>
														)}
													</Table.Cell>
													<Table.Cell className="text-right">
														{!isConfigured && canManageMailboxes && (
															<Button
																variant="ghost"
																size="sm"
																shape="square"
																icon={<TrashIcon size={16} />}
																aria-label={`Delete mailbox ${account.email}`}
																onClick={() => {
																	setMailboxToDelete({
																		id: account.id,
																		email: account.email,
																	});
																	setIsDeleteOpen(true);
																}}
															/>
														)}
													</Table.Cell>
												</Table.Row>
											))}
										</Table.Body>
									</Table>
								</div>
								{accounts.length > mailboxesPerPage && (
									<Pagination
										page={mailboxPage}
										setPage={setMailboxPage}
										perPage={mailboxesPerPage}
										totalCount={accounts.length}
									>
										<Pagination.Info />
										<Pagination.Controls controls="simple" />
									</Pagination>
								)}
							</>
						)}
					</div>
				) : (
					<div className="rounded-xl border border-kumo-line bg-kumo-base py-16 px-6">
						<div className="flex flex-col items-center text-center">
							<div className="mb-4">
								<EnvelopeIcon
									size={48}
									weight="thin"
									className="text-kumo-subtle"
								/>
							</div>
							<h3 className="text-base font-semibold text-kumo-default mb-1.5">
								No mailboxes yet
							</h3>
							<p className="text-sm text-kumo-subtle max-w-sm mb-5">
								{!canManageMailboxes
									? "You do not have mailbox access yet. Ask an admin to assign one on the Users page."
									: isConfigured
										? "Your email routing is configured but no mailboxes have been created yet. They will appear here automatically."
										: "Create a mailbox to start sending and receiving emails with your domain."}
							</p>
							{!isConfigured && canManageMailboxes && (
								<Button
									variant="primary"
									icon={<PlusIcon size={16} />}
									onClick={() => setIsCreateOpen(true)}
								>
									Create Mailbox
								</Button>
							)}
						</div>
					</div>
				)}
			</div>

			{/* Create Dialog */}
			<Dialog.Root open={isCreateOpen} onOpenChange={setIsCreateOpen}>
				<Dialog size="sm" className="p-6">
					<Dialog.Title className="text-base font-semibold mb-5">
						Create New Mailbox
					</Dialog.Title>
					<form onSubmit={handleCreate} className="space-y-4">
						{createError && (
							<Text variant="error" size="sm">
								{createError}
							</Text>
						)}
						<div>
							<span className="text-sm font-medium text-kumo-default mb-1.5 block">
								Email Address
							</span>
							<div className="flex items-center gap-2">
								<div className="flex-1">
									<Input
										aria-label="Address prefix"
										placeholder="info"
										size="sm"
										value={newPrefix}
										onChange={(e) => setNewPrefix(e.target.value)}
										required
									/>
								</div>
								<span className="text-sm text-kumo-subtle">@</span>
								{domains.length > 1 ? (
									<div className="flex-1">
							<Select
								aria-label="Domain"
								value={selectedDomain}
								onValueChange={(value) => {
									if (value) setSelectedDomain(value);
								}}
							>
											{domains.map((d) => (
												<Select.Option key={d} value={d}>
													{d}
												</Select.Option>
											))}
										</Select>
									</div>
								) : (
									<span className="text-sm text-kumo-subtle">
										{selectedDomain || "no domain"}
									</span>
								)}
							</div>
						</div>
						<Input
							label="Display Name (optional)"
							placeholder="Info"
							size="sm"
							value={newName}
							onChange={(e) => setNewName(e.target.value)}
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
								type="submit"
								variant="primary"
								size="sm"
								loading={isCreating}
								disabled={!selectedDomain}
							>
								Create
							</Button>
						</div>
					</form>
				</Dialog>
			</Dialog.Root>

			{/* Delete Dialog */}
			<Dialog.Root
				open={isDeleteOpen}
				onOpenChange={(open) => {
					setIsDeleteOpen(open);
					if (!open) setMailboxToDelete(null);
				}}
			>
				<Dialog size="sm" className="p-6">
					<Dialog.Title className="text-base font-semibold mb-2">
						Delete Mailbox
					</Dialog.Title>
					<Dialog.Description className="text-kumo-subtle text-sm mb-5">
						Are you sure you want to delete{" "}
						<strong className="text-kumo-default">
							{mailboxToDelete?.email}
						</strong>
						? This action cannot be undone.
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
							loading={isDeleting}
							onClick={handleDelete}
						>
							Delete
						</Button>
					</div>
				</Dialog>
			</Dialog.Root>
		</div>
	);
}
