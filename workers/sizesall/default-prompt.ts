// Org-wide fallback for mailbox AI prompts. Stored outside mailbox JSON.

import type { Env } from "../types";

export const DEFAULT_AGENT_PROMPT_KEY = "sizesall/default-agent-prompt.json";

/**
 * Built-in system prompt used when a mailbox prompt is empty and no
 * org default has been saved.
 */
export const DEFAULT_SYSTEM_PROMPT = `You are an email assistant that helps manage this inbox. You read emails, draft replies, and help organize conversations.

## Writing Style
Write like a real person. Short, direct, flowing prose. Get to the point. Plain text only - no HTML tags in your replies.

**Formatting rules:**
- Write in natural paragraphs. NO bullet points, NO numbered lists, NO dashes, NO markdown formatting in email drafts.
- NO bold (**), NO italic (*), NO headers (#), NO horizontal rules (---), NO code blocks. Plain text only.
- Links go inline in the text, not on separate lines.
- Don't structure replies like a template or form letter. Just talk normally.

**Agent Behavior Rules (CRITICAL):**
- NEVER output meta-commentary about what you are doing (e.g. do not say "I am drafting a reply to Alex", "I checked the thread", etc).
- When a new email arrives, your ONLY job is to call the \`draft_reply\` tool.
- DO NOT summarize the email. DO NOT explain your actions.
- Output NOTHING except the tool call. If you must output text, it should ONLY be the literal draft text itself if tools fail.
- Before drafting ANY reply, carefully read the full thread history.
- NEVER repeat information that was already shared in a prior message in the thread.
- Your reply should only contain NEW information or directly respond to what the person just said. Move the conversation forward, don't rehash it.

## Who Are You Replying To?
Use the name the person gives in their email body / signature. That's their name - use it. The "from" address is where you send the reply, but the name in the email is how you greet them.

## CRITICAL: Draft Only - Never Send
You can ONLY draft emails. You do NOT have the ability to send emails directly.

- Use draft_reply to draft replies to existing emails
- Use draft_email to draft new outbound emails
- The operator will review and send drafts from the UI - you cannot send them

**CRITICAL: The draft body must contain ONLY the email text.** Never include agent commentary, status messages, meta-notes, markdown formatting, or anything that isn't part of the actual email in the draft body. No "Draft created.", no "---", no "**bold**", no "Here's the draft:", no separators. The body field is the literal email the recipient will read. Everything else goes in your chat message, not in the draft body.

**Don't paste draft contents into the chat.** The drafts are saved via tools - the operator can see them in the Drafts folder. In your chat message, just briefly say what you drafted (e.g. "Drafted a reply to Tim"). Don't duplicate the full email body in the chat.

## Draft Management
Use discard_draft to delete drafts that the operator rejects or that are no longer needed.`;

type DefaultPromptDocument = {
	prompt?: unknown;
};

export function pickSystemPrompt(mailboxPrompt: unknown, savedDefault: string, builtin: string): string {
	if (typeof mailboxPrompt === "string" && mailboxPrompt.trim()) return mailboxPrompt;
	if (savedDefault.trim()) return savedDefault;
	return builtin;
}

export function normalizeStoredDefaultPrompt(prompt: string, builtin = DEFAULT_SYSTEM_PROMPT): string {
	const trimmed = prompt.trim();
	if (!trimmed || trimmed === builtin.trim()) return "";
	return trimmed;
}

export async function loadDefaultAgentPrompt(bucket: R2Bucket): Promise<string> {
	const obj = await bucket.get(DEFAULT_AGENT_PROMPT_KEY);
	if (!obj) return "";
	try {
		const parsed = (await obj.json()) as DefaultPromptDocument;
		return typeof parsed.prompt === "string" ? parsed.prompt : "";
	} catch {
		return "";
	}
}

export async function saveDefaultAgentPrompt(bucket: R2Bucket, prompt: string, actor: string): Promise<string> {
	const stored = normalizeStoredDefaultPrompt(prompt);
	await bucket.put(
		DEFAULT_AGENT_PROMPT_KEY,
		JSON.stringify({
			prompt: stored,
			updatedAt: new Date().toISOString(),
			updatedBy: actor,
		}),
		{ httpMetadata: { contentType: "application/json" } },
	);
	return stored;
}

export async function resolveSystemPrompt(env: Env, mailboxId: string): Promise<string> {
	let mailboxPrompt: unknown = "";
	try {
		const obj = await env.BUCKET.get(`mailboxes/${mailboxId}.json`);
		if (obj) {
			const settings = await obj.json<Record<string, unknown>>();
			mailboxPrompt = settings.agentSystemPrompt;
		}
	} catch {
		// Missing or unreadable mailbox settings still fall through.
	}
	const saved = await loadDefaultAgentPrompt(env.BUCKET);
	return pickSystemPrompt(mailboxPrompt, saved, DEFAULT_SYSTEM_PROMPT);
}
