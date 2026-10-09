import { Badge, Button, Loader, Tabs, useKumoToastManager } from "@cloudflare/kumo";
import { ArrowCounterClockwiseIcon, ArrowLeftIcon, RobotIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useDefaultPrompt, useMe, useSaveDefaultPrompt } from "~/sizesall/staff";
import UsersRoute from "~/sizesall/users";

export function meta() {
	return [{ title: "Settings — Kits ID Inbox" }];
}

const PROMPT_PLACEHOLDER = "Leave empty to use the built-in default prompt.";

export default function OrgSettingsRoute() {
	const navigate = useNavigate();
	const me = useMe();
	const [searchParams, setSearchParams] = useSearchParams();
	const tab = searchParams.get("tab") === "prompt" ? "prompt" : "users";

	const setTab = (value: string) => {
		if (value === "prompt") {
			setSearchParams({ tab: "prompt" }, { replace: true });
			return;
		}
		setSearchParams({}, { replace: true });
	};

	if (!me.isFetched) {
		return (
			<div className="min-h-screen bg-kumo-recessed">
				<div className="flex justify-center py-20">
					<Loader size="lg" />
				</div>
			</div>
		);
	}

	if (!me.data?.canManageUsers && me.data?.role !== "admin") {
		return (
			<div className="min-h-screen bg-kumo-recessed">
				<div className="mx-auto max-w-2xl px-4 py-16">
					<h1 className="text-2xl font-bold text-kumo-default mb-2">Settings</h1>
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

	return (
		<div className="min-h-screen bg-kumo-recessed">
			<div className="mx-auto max-w-4xl px-4 py-8 md:px-6 md:py-16">
				<div className="mb-6 flex flex-wrap items-start justify-between gap-4">
					<h1 className="text-2xl font-bold text-kumo-default">Settings</h1>
					<Button
						variant="ghost"
						size="sm"
						icon={<ArrowLeftIcon size={16} />}
						onClick={() => navigate("/")}
					>
						Back to mailboxes
					</Button>
				</div>
				<div className="mb-6">
					<Tabs
						variant="underline"
						tabs={[
							{ value: "users", label: "Users" },
							{ value: "prompt", label: "Default prompt" },
						]}
						value={tab}
						onValueChange={setTab}
					/>
				</div>
				{tab === "prompt" ? <DefaultPromptPanel /> : <UsersRoute />}
			</div>
		</div>
	);
}

function DefaultPromptPanel() {
	const toastManager = useKumoToastManager();
	const promptQuery = useDefaultPrompt();
	const savePrompt = useSaveDefaultPrompt();
	const [draft, setDraft] = useState<string | null>(null);

	if (!promptQuery.isFetched) {
		return (
			<div className="flex justify-center py-20">
				<Loader size="lg" />
			</div>
		);
	}

	if (promptQuery.isError || !promptQuery.data) {
		return <p className="text-sm text-kumo-subtle">Unable to load the default prompt.</p>;
	}

	const builtin = promptQuery.data.builtin;
	const saved = promptQuery.data.prompt;
	const value = draft ?? (saved.trim() ? saved : builtin);
	const isCustom = value.trim().length > 0 && value.trim() !== builtin.trim();

	const handleSave = async () => {
		try {
			await savePrompt.mutateAsync(value);
			setDraft(null);
			toastManager.add({ title: "Default prompt saved" });
		} catch (error) {
			toastManager.add({
				title: error instanceof Error ? error.message : "Failed to save default prompt",
				variant: "error",
			});
		}
	};

	return (
		<div className="max-w-2xl rounded-lg border border-kumo-line bg-kumo-base p-5">
			<div className="mb-4 flex items-center justify-between gap-3">
				<div className="flex items-center gap-2">
					<RobotIcon size={16} weight="duotone" className="text-kumo-subtle" />
					<span className="text-sm font-medium text-kumo-default">AI Agent Prompt</span>
					{isCustom ? <Badge variant="primary">Custom</Badge> : <Badge variant="secondary">Default</Badge>}
				</div>
				{isCustom && (
					<Button
						variant="ghost"
						size="xs"
						icon={<ArrowCounterClockwiseIcon size={14} />}
						onClick={() => setDraft(builtin)}
					>
						Reset to built-in
					</Button>
				)}
			</div>
			<p className="mb-3 text-xs text-kumo-subtle">
				Used when a mailbox AI Agent Prompt is empty. A mailbox with its own prompt keeps that prompt.
			</p>
			<textarea
				value={value}
				onChange={(event) => setDraft(event.target.value)}
				placeholder={PROMPT_PLACEHOLDER}
				rows={16}
				className="w-full resize-y rounded-lg border border-kumo-line bg-kumo-recessed px-3 py-2 font-mono text-xs leading-relaxed text-kumo-default placeholder:text-kumo-subtle focus:outline-none focus:ring-1 focus:ring-kumo-ring"
			/>
			<p className="mt-2 text-xs text-kumo-subtle">
				Clear the text and save to restore the built-in default prompt.
			</p>
			<div className="mt-4 flex justify-end">
				<Button variant="primary" onClick={handleSave} loading={savePrompt.isPending}>
					Save
				</Button>
			</div>
		</div>
	);
}
