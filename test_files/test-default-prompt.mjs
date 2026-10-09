import assert from "node:assert/strict";
import {
	normalizeStoredDefaultPrompt,
	pickSystemPrompt,
} from "../workers/sizesall/default-prompt.ts";

const builtin = "built-in prompt";
const saved = "org default prompt";
const mailbox = "mailbox prompt";

assert.equal(pickSystemPrompt(mailbox, saved, builtin), mailbox);
assert.equal(pickSystemPrompt("  ", saved, builtin), saved);
assert.equal(pickSystemPrompt("", saved, builtin), saved);
assert.equal(pickSystemPrompt(undefined, saved, builtin), saved);
assert.equal(pickSystemPrompt("", "  ", builtin), builtin);
assert.equal(pickSystemPrompt("", "", builtin), builtin);
assert.equal(pickSystemPrompt("  keep  ", "", builtin), "  keep  ");

assert.equal(normalizeStoredDefaultPrompt("  custom  ", builtin), "custom");
assert.equal(normalizeStoredDefaultPrompt(`  ${builtin}  `, builtin), "");
assert.equal(normalizeStoredDefaultPrompt("   ", builtin), "");
assert.equal(normalizeStoredDefaultPrompt(builtin, builtin), "");

console.log("default prompt selection ok");
