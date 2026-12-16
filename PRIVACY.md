# Privacy

Jira Trim runs locally in the browser. It has no application server, analytics, telemetry, AI integration, or external runtime dependencies. Page markup is inspected locally to locate user-selected elements. Saved URL scopes, locator rules and element labels live in `chrome.storage.local`; they are not cloud-synced by this extension.

Site access is optional and requested per configured origin. Chrome host permissions operate at origin scope even if a configured base URL contains a narrower path; Jira Trim enforces the narrower path itself.

**Hiding is cosmetic, not redaction.** Hidden values remain in Jira/DOM and are not protected from other scripts, browser tools, screenshots taken before rules apply, or a person who disables the extension. Never use Jira Trim to conceal sensitive data as an access-control mechanism.

Removing the extension removes its local configuration. Jira records and server-side field configuration are never modified. The extension does not alter what teammates see.

## Diagnostic data

Diagnostics are off by default. Opening the recorder creates only the Ready UI; explicit Start enables a maximum 30-second performance window. Numeric observations include extension work and supported page performance APIs. Unsupported metrics, limits, hidden intervals and collection overhead are disclosed rather than treated as a controlled Jira benchmark. Reports and node references are not stored in configuration; the active capture/annotation session expires within five minutes of Start.

One **Send diagnostics** checkbox gates all marked-target evidence: bounded structural/layout information, pseudonymized identifier relationships, eligible literal numeric custom-field keys, user-authored comments and available related JavaScript. Numeric/structural telemetry excludes page text, input values, arbitrary identifiers, issue URLs, cookies, headers, response bodies and saved rules. Comments preserve the user's literal text and language; do not enter secrets. Ordinary metrics-only review does not require the checkbox or debugger attachment.

This diagnostic build requires `storage`, `scripting`, `activeTab` and **`debugger`**. Chrome cannot make `debugger` optional. Host access remains separately optional, and debugger inspection is limited to the selected approved top-frame document, after measurement and explicit review of consented marks. Chrome controls the attachment warning/cancel UI, and organizational policy may prohibit it. The recorder reads eligible already-loaded external source through Chrome; it does not refetch scripts, request source maps, use Jira APIs, read cookies or inspect JavaScript variable/closure values. Unsolicited console/exception events can reach the native protocol; their payloads are ignored, not inspected or retained.

**Included comments and source files are deliberately not anonymous.** Executable JavaScript may contain confidential literals or internal configuration. Source association identifies listener/dispatcher files, not necessarily a specific component or the cause of latency. Whole-file/packet budgets and typed omissions constrain output; a ten-second output deadline does not guarantee settlement of Chrome's native operations. Review/export remain blocked while debugger cleanup is pending or unverified.

The full package is reviewed on a private extension page, not in Jira's DOM and not exposed as a web-accessible resource. A fresh authorization fence precedes downloading the exact immutable reviewed JSON. Consent withdrawal, changed marks, navigation, lost authorization and expiry revoke stale review/export eligibility. There is **no automatic upload or receiving server**: users decide whether to download and manually share a file. Downloaded copies persist outside the recorder and remain the user's responsibility.

The earlier Basic metrics recorder remains available with its original schema-v1 censor; it does not collect source code or target comments. See [the full session contract](docs/session-diagnostics.md) and [the legacy contract](docs/passive-diagnostics.md).

Development dependencies are needed only to run tests; they are not shipped in the extension ZIP.
