import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";

// Load the Worker method without constructing a DO or running migrations.
const hooks = registerHooks({
	resolve(specifier, context, next) {
		if (specifier === "cloudflare:workers") {
			return { shortCircuit: true, url: "data:text/javascript,export class DurableObject {}" };
		}
		if (specifier.startsWith(".") && context.parentURL?.includes("/workers/") && !specifier.endsWith(".ts")) {
			return next(`${specifier}.ts`, context);
		}
		return next(specifier, context);
	},
});
const { MailboxDO } = await import("../workers/durableObject/index.ts");
hooks.deregister();

// Read-only CTEs stand in for tables. Count body reads, not wall-clock time:
// the amount of large payload data touched must scale with the page size.
const db = new DatabaseSync(":memory:", { readOnly: true });
let bodyReads = 0;
db.function("message_body", (id) => {
	bodyReads++;
	return `${id}:` + "a".repeat(65536);
});
db.function("message_headers", () => assert.fail("Headers are not used in the list"));
const fixture = `WITH
	folders(id, name) AS (VALUES ('inbox','inbox'), ('sent','sent'), ('draft','draft')),
	seq(i) AS (VALUES (1) UNION ALL SELECT i + 1 FROM seq WHERE i < 226),
	messages(id, folder_id, subject, sender, date, read, thread_id) AS (
		SELECT 'm' || i, 'inbox', 'Topic ' || i, 'incoming', i, 0, 't' || i FROM seq
		UNION ALL VALUES
			('older','inbox','Re: Topic 226','older',0,1,'t226'),
			('sent','sent','Topic 226','outgoing',227,1,'t226'),
			('draft','draft','Topic 225','drafting',228,1,'t225'),
			('legacy','inbox','Legacy','first',229,1,NULL),
			('reply','inbox','Re: Legacy','second',230,0,NULL)
	),
	emails AS NOT MATERIALIZED (
		SELECT *, 'recipient' AS recipient, 0 AS starred, NULL AS in_reply_to,
			NULL AS email_references, message_body(id) AS body, message_headers() AS raw_headers
		FROM messages
	),`;
const sql = {
	exec(query, ...params) {
		const bindings = Object.fromEntries(params.map((value, i) => [i + 1, value]));
		return db.prepare(query.replace(/^WITH\b/, fixture)).all(bindings);
	},
};
const mailbox = Object.assign(Object.create(MailboxDO.prototype), { ctx: { storage: { sql } } });
const first = await mailbox.getThreadedEmails({ folder: "inbox" });
assert.equal(first.length, 25);
assert.equal(bodyReads, 25);
assert.equal(first[0].id, "reply");
assert.equal(first[0].thread_count, 2);
assert.equal(first[0].thread_unread_count, 1);
assert.equal(first[0].needs_reply, true);
assert.equal(first[1].id, "m226");
assert.equal(first[1].thread_count, 3);
assert.equal(first[1].thread_unread_count, 1);
assert.equal(first[1].needs_reply, false);
assert.deepEqual(first[1].participants.split(",").sort(), ["incoming", "older", "outgoing"]);
assert.equal(first[1].snippet, "m226:" + "a".repeat(295));
assert.equal(first[2].has_draft, true);
assert.equal(first[2].thread_count, 2);
assert.equal(await mailbox.countThreadedEmails("inbox"), 227);

const last = await mailbox.getThreadedEmails({ folder: "inbox", page: 10 });
assert.deepEqual(last.map((m) => m.id), ["m2", "m1"]);
assert.equal(bodyReads, 27);
assert.deepEqual(await mailbox.getThreadedEmails({ folder: "inbox", page: 11 }), []);
assert.equal(bodyReads, 27);
db.close();
console.log("Threaded inbox pagination and payload reads passed");
