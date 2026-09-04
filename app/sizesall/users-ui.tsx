import { Badge, Button, Dialog, Field, Input, Pagination, Select, Switch, Table } from "@cloudflare/kumo";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import type { MailboxRole, OrgRole, UserStatus } from "~/sizesall/staff";

export type MailboxOption = { id: string; email: string };

export function formatLastLogin(value: string | null | undefined): string {
	if (!value) return "Never";
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return "Never";
	return date.toLocaleString();
}

export function StatusBadge({ status }: { status: UserStatus }) {
	if (status === "active") return <Badge variant="primary">Active</Badge>;
	if (status === "invited") return <Badge variant="secondary">Invited</Badge>;
	return <Badge variant="outline">Disabled</Badge>;
}

export function OrgRoleBadge({ role }: { role: OrgRole }) {
	if (role === "owner") return <Badge variant="primary">Owner</Badge>;
	if (role === "admin") return <Badge variant="secondary">Admin</Badge>;
	return <Badge variant="outline">Member</Badge>;
}

export function mailboxLabel(box: MailboxOption): string {
	return box.email || box.id;
}

export function MailboxPicker({
	mailboxes,
	selectedIds,
	onChange,
	legend = "Mailboxes",
}: {
	mailboxes: MailboxOption[];
	selectedIds: string[];
	onChange: (ids: string[]) => void;
	legend?: string;
}) {
	const [query, setQuery] = useState("");
	const [page, setPage] = useState(1);
	const perPage = 10;
	const visible = useMemo(() => {
		const needle = query.trim().toLowerCase();
		if (!needle) return mailboxes;
		return mailboxes.filter((box) => mailboxLabel(box).toLowerCase().includes(needle));
	}, [mailboxes, query]);
	const pageCount = Math.max(1, Math.ceil(visible.length / perPage));
	const pageItems = visible.slice((page - 1) * perPage, page * perPage);

	useEffect(() => {
		setPage(1);
	}, [query]);

	useEffect(() => {
		if (page > pageCount) setPage(pageCount);
	}, [page, pageCount]);

	const selectAll = () => onChange([...new Set([...selectedIds, ...visible.map((box) => box.id)])]);
	const clearSelection = () => onChange(selectedIds.filter((id) => !visible.some((box) => box.id === id)));

	if (mailboxes.length === 0) {
		return <p className="text-sm text-kumo-subtle">No mailboxes exist yet. Create one from the mailbox home page.</p>;
	}

	return (
		<div className="space-y-3">
			<div className="flex items-center justify-between gap-3">
				<span className="text-sm font-medium text-kumo-default">{legend}</span>
				<Badge variant="secondary">{selectedIds.length} selected</Badge>
			</div>
			<Input
				aria-label="Filter mailboxes"
				placeholder="Search mailboxes"
				size="sm"
				value={query}
				onChange={(event) => setQuery(event.target.value)}
			/>
			{visible.length === 0 ? (
				<p className="text-sm text-kumo-subtle">No mailboxes match this search.</p>
			) : (
				<>
					<div className="flex items-center justify-between gap-2">
						<div className="flex gap-1">
							<Button size="xs" variant="ghost" onClick={selectAll}>
								Select all
							</Button>
							<Button size="xs" variant="ghost" onClick={clearSelection}>
								Clear
							</Button>
						</div>
						<span className="text-xs text-kumo-subtle">
							{query ? "Current search results" : "All mailboxes"}
						</span>
					</div>
					<div className="overflow-x-auto rounded-lg border border-kumo-line">
						<Table layout="fixed">
							<Table.Header variant="compact">
								<Table.Row>
									<Table.Head>Mailbox</Table.Head>
									<Table.Head className="w-28 text-right">Access</Table.Head>
								</Table.Row>
							</Table.Header>
							<Table.Body>
								{pageItems.map((box) => {
									const selected = selectedIds.includes(box.id);
									return (
										<Table.Row key={box.id} variant={selected ? "selected" : "default"}>
											<Table.Cell className="truncate">{mailboxLabel(box)}</Table.Cell>
											<Table.Cell className="text-right">
												<Switch
													aria-label={`Grant access to ${mailboxLabel(box)}`}
													checked={selected}
													onCheckedChange={(checked) => {
														onChange(
															checked
																? [...new Set([...selectedIds, box.id])]
																: selectedIds.filter((id) => id !== box.id),
														);
													}}
												/>
											</Table.Cell>
										</Table.Row>
									);
								})}
							</Table.Body>
						</Table>
					</div>
					{visible.length > perPage && (
						<Pagination page={page} setPage={setPage} perPage={perPage} totalCount={visible.length}>
							<Pagination.Info />
							<Pagination.Controls controls="simple" />
						</Pagination>
					)}
				</>
			)}
		</div>
	);
}

export function GrantAccessDialog({
	open,
	onOpenChange,
	title,
	description,
	mailboxes,
	loading,
	onGrant,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	title: string;
	description: ReactNode;
	mailboxes: MailboxOption[];
	loading?: boolean;
	onGrant: (mailboxIds: string[], role: MailboxRole) => Promise<void>;
}) {
	const [mailboxIds, setMailboxIds] = useState<string[]>([]);
	const [role, setRole] = useState<MailboxRole>("responder");

	const reset = () => {
		setMailboxIds([]);
		setRole("responder");
	};

	return (
		<Dialog.Root
			open={open}
			onOpenChange={(next) => {
				onOpenChange(next);
				if (!next) reset();
			}}
		>
			<Dialog size="lg" className="p-6">
				<Dialog.Title className="text-base font-semibold mb-2">{title}</Dialog.Title>
				<Dialog.Description className="text-kumo-subtle text-sm mb-5">
					{description}
				</Dialog.Description>
				<div className="space-y-4">
					<MailboxPicker mailboxes={mailboxes} selectedIds={mailboxIds} onChange={setMailboxIds} />
					<Field label="Mailbox role">
						<Select
							aria-label="Mailbox role"
							value={role}
							onValueChange={(value) => {
								if (value === "viewer" || value === "responder" || value === "manager") {
									setRole(value);
								}
							}}
						>
							<Select.Option value="viewer">Viewer</Select.Option>
							<Select.Option value="responder">Responder</Select.Option>
							<Select.Option value="manager">Manager</Select.Option>
						</Select>
					</Field>
					<div className="flex justify-between gap-3 pt-2">
						<span className="text-sm text-kumo-subtle self-center">
							{mailboxIds.length} mailboxes · {role}
						</span>
						<div className="flex gap-2">
							<Dialog.Close
								render={(props) => (
									<Button {...props} variant="secondary" size="sm">
										Cancel
									</Button>
								)}
							/>
							<Button
								variant="primary"
								size="sm"
								loading={loading}
								disabled={mailboxIds.length === 0}
								onClick={async () => {
									await onGrant(mailboxIds, role);
									reset();
								}}
							>
								Grant access
							</Button>
						</div>
					</div>
				</div>
			</Dialog>
		</Dialog.Root>
	);
}
