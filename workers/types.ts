// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

export interface Env extends Cloudflare.Env {
	POLICY_AUD: string;
	TEAM_DOMAIN: string;
	BOOTSTRAP_ADMIN_EMAILS?: string;
	// Sizesall password auth. Official Access remains the fallback when unset.
	AUTH_SECRET?: string;
	BOOTSTRAP_ADMIN_EMAIL?: string;
	BOOTSTRAP_ADMIN_PASSWORD?: string;
	// 跨账号收件箱：主站转发，目标站接受内部请求。
	REMOTE_INBOX_ORIGIN?: string;
	REMOTE_INBOX_SECRET?: string;
	REMOTE_INBOX_ACCEPT?: string;
	REMOTE_MAILBOXES?: string;
}
