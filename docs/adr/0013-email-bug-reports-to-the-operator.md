# Email bug reports to the operator

Status: accepted.

## Why

Signed-in users hit broken screens and had no way to send the support team a description and a screenshot from inside the app. The sibling projects solve this differently: Waycheck sends a plain-text report over Resend's SMTP relay and keeps the screenshot in its database; iCTRL stores uploads in a table and sends no email. SafeOps already has a Platform email provider (Resend among them) with a kill switch, an encrypted key, a retrying worker and an email log, so a report can reuse that path without a new table.

## Decision

- The upstream GitHub "Report an issue" reporter stays unchanged. Report a bug sits beside it.
- Only signed-in users with `feedback.use` see the link. The existing permission is reused; no IAM change.
- The link is always visible under every page at `lg` and up, and at the bottom of the Menu drawer below `lg`.
- The destination is the `BUG_REPORT_EMAIL` environment variable. The link stays hidden while it is empty, or while the platform email kill switch is off or no provider is enabled.
- There is no new table. The email is the report. `/platform/email-log` and the audit log record it.
- The email is HTML and text to the operator with the screenshot attached and Reply-To set to the reporter. It carries the reporter's name, email address and workspace.
- Limits: PNG, JPEG or WebP up to 5 MiB; a 4000-character description; 5 reports per 10 minutes per person.
- The screenshot is decoded and re-encoded through the shared upload optimizer, so the client file name is never used.

## Consequences

- A tenant role without `feedback.use` sees no link.
- Delivery depends on the platform provider. Without one, the link is hidden rather than failing after submit.
- Reporters' names, emails and workspace names leave the tenant for the operator's inbox. The dialog and the guide article say so.
