# Privacy

Jira Trim runs locally in the browser. It has no application server, analytics, telemetry, AI integration, or external runtime dependencies. Page markup is inspected locally to locate user-selected elements. Saved URL scopes, locator rules and element labels live in `chrome.storage.local`; they are not cloud-synced by this extension.

Site access is optional and requested per configured origin. Chrome host permissions operate at origin scope even if a configured base URL contains a narrower path; Jira Trim enforces the narrower path itself.

**Hiding is cosmetic, not redaction.** Hidden values remain in Jira/DOM and are not protected from other scripts, browser tools, screenshots taken before rules apply, or a person who disables the extension. Never use Jira Trim to conceal sensitive data as an access-control mechanism.

Removing the extension removes its local configuration. Jira records and server-side field configuration are never modified. The extension does not alter what teammates see.

Development dependencies are needed only to run tests; they are not shipped in the extension ZIP.
