# Jira Trim

An open-source, local-only Chrome extension that removes Jira UI clutter **for you**, without changing Jira records or your teammates' views.

**Early MVP · MIT · Manifest V3 · no server · no telemetry · no runtime dependencies.** UI language: English.

## Install

1. Download the ZIP from [Releases](https://github.com/ikotelnikov/jira-trim/releases) and extract it, or clone this repository.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the extracted directory containing `manifest.json` (or this repository's `extension/` folder).
4. First-run settings open automatically. Add your Jira base URL, such as `https://jira.example.com` or `https://jira.example.com/jira`, and approve Chrome's site-access prompt.
5. Keep the default **All issue pages** scope unless you deliberately want to configure other pages. Pin Jira Trim to your Chrome toolbar.

No npm install or build is needed to use the extension. It is not published to the Chrome Web Store.

## Update without losing rules

For an existing unpacked installation, replace the files **in the same installation folder**, then click the extension's reload button in `chrome://extensions` and reload your Jira tabs. Do not remove/reinstall the extension or load it from a different path if you want to retain its local identity and rules. Existing unconditional rules remain unconditional; enable **Hide when empty** explicitly where wanted.

## Pick what disappears

Open a matching issue and click **Jira Trim → Configure page**.

- Hover to highlight a candidate; click to select it without activating Jira's field editor.
- **Hide block** hides the entire field/panel and its safe padded wrapper. Remaining content moves up.
- **Heading only** hides a label while preserving the field value. Headers containing essential buttons are protected; select a safe text label or hide the block instead.
- **Narrower / Wider** adjusts the selected container within safety bounds.
- Search finds mounted Jira fields/panels by name or identifier locally. Matching results are explicitly selected, not automatically hidden. Identical names remain separate fields.
- **Hide when empty** is available for Jira fields. Enable it before hiding, or change the condition beside an existing field rule in the editor. A rule applies only while the value is empty; adding a value restores the field automatically. Zero, false and attachments count as values. Generic panels cannot use this condition. Condition changes are drafts until **Done**, and support undo/cancel.
- **Ctrl+Z / Cmd+Z** undoes an editor change. Native undo in text inputs is left alone.
- **Done** saves; **Cancel** discards the session. Escape clears a selection; a second Escape cancels.
- Reopen the editor to restore a rule, or use **Settings** to disable/delete rules and sites.
- If another tab changes settings while a settings action is in flight, the stale action is rejected and current settings are shown. Repeat the action explicitly; newly saved rules are not silently overwritten.

Whole app panels and interactive header rows can be picked as blocks: for example, hiding a PagerDuty app entry retains neighboring apps, and hiding the Key details header keeps Description below it. The picker uses unique identities or bounded, revalidated paths under stable ancestors rather than long paths from the document root.

Rules are scoped to the approved base URL and page type, not one issue number. They reapply after reload, SPA navigation and new DOM mounts. The extension uses `display: none` rather than physically detaching React nodes.

## Screenshots

These are **the real unpacked extension on a synthetic Jira-like test page**, not a connection to a real Jira account.

### Visual picker
![Editor on a synthetic page](docs/images/editor.png)

### After hiding PagerDuty and the Key details header
![Compact synthetic page](docs/images/compact.png)

## Permissions and privacy

- **storage:** local URL scopes, locator rules and element labels.
- **scripting:** inject only into explicitly approved origins.
- **activeTab:** identify the page where the extension is invoked.
- **Optional HTTP(S) host access:** requested per configured origin, never all sites at installation. Chrome grants origin-wide access; the extension additionally enforces configured path boundaries.

There is no Jira API, AI provider, analytics endpoint or backend. Page contents are not sent anywhere. Hiding is cosmetic, **not redaction or access control**. See [PRIVACY.md](PRIVACY.md).

## Scope and known limits

- This MVP has not been acceptance-tested on an authenticated real Jira instance. Workplace HTML and screenshots are not included.
- Jira Cloud field identities (`data-testid`) are preferred over generated class names. Admin-pinned, pinned and unpinned fields are supported. Jira updates can change these identities.
- Generic DOM blocks can be picked, but only safe bounded targets are accepted. Saved outer wrappers are structurally revalidated. If their boundary changes, hiding narrows to the exact field anchor rather than expanding into unrelated content; recreate the rule if new spacing remains. Structural fallback rules can become stale if a page layout changes; ambiguous matches are skipped rather than applied broadly.
- Name search currently targets recognized Jira fields and Automation; pick other blocks with the mouse. It does not interpret unrestricted natural-language requests.
- Cross-origin iframe interiors and closed shadow roots are not traversed. A containing panel can sometimes be selected instead.
- Delayed mounts are handled with a debounced observer; the extension does not guarantee a completely flicker-free first paint.
- Native Chrome site-permission approval needs a manual check. Automated post-grant tests pregrant **only a synthetic local origin in an ephemeral extension copy**; the distributable manifest has no default host grants. Request timing/denial are separately tested with mocked Chrome permission APIs.

## Development and verification

```sh
npm ci
npx playwright install chromium
npm run check
npm test
npm run test:browser
npm run test:e2e
npm run package
```

For an already installed Chromium, set `CHROMIUM_PATH=/absolute/path/to/chrome` on the browser-test commands. Some unsupported Linux releases need a supported Playwright platform/container. The ZIP is written to `dist/jira-trim-0.2.0.zip`; packaging uses Python 3's standard library. Runtime source is loaded directly from `extension/`.

Tests cover URL boundaries/schema/auth checks, picking and safe containers, heading preservation, duplicate labels, undo/cancel/save failures, onboarding and rule management, the real service worker/content-script boundary, save readback/reload, remounts, SPA transitions and restoration. See [docs/PRD.md](docs/PRD.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

Jira Trim is independent and is not affiliated with or endorsed by Atlassian.
