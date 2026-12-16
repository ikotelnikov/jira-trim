# Jira Trim

An open-source Chrome extension that removes Jira UI clutter **for you**, without changing Jira records or your teammates' views.

**Early release · MIT · Manifest V3 · English UI · local-only · no server, telemetry or runtime dependencies.**

## Install or update

Download and extract the ZIP from [Releases](https://github.com/ikotelnikov/jira-trim/releases). Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and choose the directory containing `manifest.json` (or this repository's `extension/` folder). Add your exact Jira base URL, approve Chrome's site-access prompt, and pin the extension.

**Updating an existing unpacked installation:** replace files in the **same installation folder**, click its **Reload** button in `chrome://extensions`, then reload Jira tabs. Do not remove/reinstall or change the installation path if retaining local identity and rules. Restarting Chrome alone is not the documented update workflow. Keep Developer mode enabled.

Version 0.3 upgrades configuration to v2 once. Existing sites, permissions, rule IDs/labels/locators and optional conditions are preserved. Existing rules move into **Compact**; **Custom starts empty**. Old tabs/settings pages receive a reload instruction instead of being allowed to overwrite the new profiles. Older extension versions cannot operate the new configuration format.

No npm install or build is needed to use the extension. It is not published to the Chrome Web Store.

## Value-focused Compact (0.4.0)

Compact now separates field values from labels, hover controls and spacing wrappers. Recognized empty read views hide; populated or unknown renderers stay visible. This includes the observed user-pinned Sprint variant, and preserves zero, actual saved placeholder words, templates, media and active editing.

Ordinary changes reconcile affected fields with a non-resetting 60 ms scheduling deadline, instead of waiting indefinitely for a quiet page. Unrelated page activity does not trigger a new full-field classification pass. Browser main-thread blocking can still delay execution. Existing manual rules, both profiles, permissions and storage schema are unchanged.

The independent synthetic 40-field regression matrix covers 33 proven empty fields, six populated fields and one conservatively visible unknown. It preserves sanitized native renderer structures; this is not authenticated live Jira acceptance. See [the engine contract](docs/value-focused-engine.md).

## Session diagnostics (0.5.0)

The opt-in recorder observes **whole-page performance as well as Jira Trim work**. It does not repair hiding, implement requested behaviors or speed up Jira by itself. Reports stay in volatile memory during the bounded active session; nothing is uploaded automatically or stored in extension configuration.

**Permission change:** this diagnostic build adds the required Chrome `debugger` permission. Chrome does not allow it to be optional. Attaching also shows Chrome's own warning; enterprise policy or another debugger may prevent source collection. The recorder attaches only after measurement, on explicit review of consented marked targets—not at startup, when opening the dock or during recording.

1. Update in the **same installation folder**, reload the extension in `chrome://extensions`, and reload Jira tabs. Review any Chrome permission notice.
2. Open **Options/Settings directly** from Chrome's extension management or its icon's context menu. Avoid the normal popup during measurement: it can force an apply and mask the behavior under investigation.
3. Under **Session diagnostics**, refresh the approved tab list, select your Jira tab and choose **Open recorder**. The bottom dock opens in Ready; no recording has started yet.
4. In Jira, choose **Start 30 s recording**, reproduce the problem, then **Stop**, or wait for the automatic 30-second limit. Unsupported APIs, hidden intervals and observation limits are reported explicitly. This is an instrumented observation, not a controlled benchmark.
5. For block-specific evidence, check the single **Send diagnostics** checkbox. Choose an investigation intent, **Mark a target**, optionally adjust Wider/Narrower, enter a literal **Comment**, then **Add target**. This can be done after Stop. Selecting a native Expand button does not activate it; a comment requesting expanded-by-default behavior is only an annotation, not a new rule.
6. Choose **Review & export**. With consented marks, the extension attempts bounded post-recording collection of associated already-loaded external JavaScript. Missing, blocked, stale or oversized sources are explicit states; listener association does not establish a cause of slowness or exact React component ownership.
7. A **private extension tab** shows the exact JSON, comments and complete included source files. Review the content, then choose **Download JSON**. The fresh-authorized download uses the same immutable bytes as the preview. Attach `jira-trim-session-diagnostics.json` manually to your conversation if you intend to share it.

Ordinary metrics-only review needs neither the checkbox nor marks and does not attach a debugger. The checkbox gates the complete marked-target package—bounded structure/spacing, eligible literal numeric custom-field keys, comments and available linked JS—not separate technical sub-options. Withdrawing it clears marks and revokes existing review/export eligibility without deleting the stopped numeric measurement.

**Comments and JavaScript are not anonymous.** Source can contain internal names or embedded confidential data. Numeric/structural telemetry excludes page text, input values, arbitrary identifiers, issue URLs and saved rules; this does not censor deliberately supplied comments or source code. There is no upload receiver. Downloaded files remain under your control; do not share secrets.

The active capture/annotation lifetime is at most five minutes from Start. Limits include eight marks, a ten-second source attempt, eight complete files, 4,000,000 UTF-8 bytes per file, 8,000,000 source bytes total and 12,000,000 encoded packet bytes. Oversized files are omitted whole, never presented as complete fragments. A collection result is not proof of detachment: review stays blocked while native debugger cleanup is pending. See [the complete session contract](docs/session-diagnostics.md).

The older schema-v1 **Basic metrics (legacy)** controls remain in Settings, with their original censored timing/anonymous field report and no source collection or target comments. See [the passive diagnostic contract](docs/passive-diagnostics.md). Both recorder paths preserve Compact/Custom/Show all, saved configuration and native editing.

## Three modes

- **1 · Compact:** this mode's manual rules **plus automatic hiding of recognized empty Jira fields**.
- **2 · Custom:** its own independent manual rule list; no automatic empty-field pass.
- **3 · Show all:** restore everything hidden by Jira Trim without deleting either list.

New/reloaded pages and new issues reached through Jira SPA navigation start in **Compact**. Switching affects only the current tab. Rerenders, harmless settings refreshes and worker restarts do not reset that tab's mode.

Click the extension icon to select a mode or press **Alt+Q** repeatedly to cycle Compact → Custom → Show all → Compact. To change it, open **Sites and settings → Change shortcut in Chrome**, which opens `chrome://extensions/shortcuts`. The displayed assignment comes from Chrome; **Unassigned** means no shortcut is bound. OS/browser shortcuts may take priority. It is not a global shortcut outside Chrome.

## Configure both lists

Open an approved issue and select **Configure current mode**. The bottom toolbar has matching mode tabs. Pick a field, panel, native button or safe button group without activating Jira's action.

- **Hide block** hides the complete selected container; **Heading only** preserves values and essential controls.
- **Narrower / Wider** adjusts the safe boundary. For the supplied action-button layout, select a button (its text or icon also works), then use **Wider** until the group outline is correct. Anonymous groups use their unique constituent identities and structural proof, not generated CSS classes or invented group IDs.
- Compact and Custom keep **separate drafts**. Mode changes through the toolbar, popup or shortcut preserve both drafts. Configure focuses an already open editor instead of canceling it.
- **Done** saves both lists atomically. **Cancel** discards both drafts, keeping the chosen display mode. **Ctrl+Z / Cmd+Z** undoes draft edits across the lists, not mode switches; native text Undo remains untouched.
- **Show all** cannot edit a list, but its pointer picker stays active. To configure an auto-hidden field by mouse: choose Show all, select the field, then choose Compact or Custom. The selected safe target carries over.
- **Hide when empty** remains available on individual field rules. Recognized empty rich-text, user, labels, date/custom date, number, single/cascading-select, parent, fix-version, time-tracking and Sprint read views use bounded value/renderer evidence. These are structural contracts, not global text rules; typed placeholder words, zero, false, native values and media are not discarded as blank. Unknown content stays visible.
- Removing or disabling a Compact manual rule does **not** override automatic hiding of an empty field. Choose Custom or Show all to see it; there is no implicit always-show exception.
- Local name search lists mounted recognized fields/Automation, including duplicate names as separate identities. It does not interpret unrestricted natural-language requests.
- Stale saves/settings changes reject visibly instead of merging deleted rules or overwriting another tab's changes. Reopen/retry against fresh settings.

Rule application is cosmetic `display:none`, not physical removal of React-owned nodes. It re-evaluates on DOM/text changes and input/change/focus events, including changes while a field is hidden.

## Screenshots

The images show the **actual unpacked extension on a clearly labeled synthetic Jira-like page**, not authenticated workplace Jira.

### Compact editor and separate mode lists
![Three-mode editor on synthetic Jira](docs/images/editor.png)

### Button group selection
![Anonymous action-button group on synthetic Jira](docs/images/compact.png)

### Popup document
![Actual popup document, synthetic target](docs/images/popup.png)

## Privacy and permissions

Required API permissions are `storage`, `scripting`, `activeTab` and, starting with this diagnostic build, `debugger`. Debugger attachment is explicit, post-measurement and restricted to the approved selected document. HTTP(S) host access remains **optional, requested per configured origin**. Chrome grants origin-wide access; the extension additionally enforces configured path boundaries and page scope. No default all-site grant is shipped.

Rules, site scopes and labels stay in `chrome.storage.local`; there is no Jira API, AI provider, analytics endpoint or backend. Cosmetic hiding is **not redaction or access control**. See [PRIVACY.md](PRIVACY.md).

## Limits and verification boundaries

- Authenticated real Jira acceptance and native site-permission approval remain manual checks. Supplied workplace HTML/screenshots are never committed. Browser test copies pregrant only their synthetic localhost origin.
- The actual **native Alt+Q accelerator** is exercised in headful Linux Chromium under an isolated Xvfb display using XTest—not by calling the command callback or a page key handler. This does not establish behavior under every OS, keyboard layout or shortcut conflict.
- The hiding editor prefers unique stable test IDs/IDs; unsafe/ambiguous hide targets fail open. The diagnostic picker can mark unsafe identifiers for read-only evidence without creating a hiding rule. Anonymous button-group rules are bounded to 2–6 members, six ancestor edges/member and 80 elements; shape/member drift invalidates them.
- Empty detection is conservative and restricted to recognized Jira fields. Unknown custom widget/placeholder structures may stay visible rather than risk hiding data. No global rule interprets every word `None` as blank.
- Cross-origin iframe interiors and closed shadow roots are not traversed. Jira updates can change identities/structure; recreate stale rules where needed.
- Delayed mounts are handled with bounded coalescing; later mutations do not restart the queued deadline. Completely flicker-free first paint is not guaranteed.

## Development

```sh
npm ci
npx playwright install chromium
npm run check
npm test
npm run test:browser
npm run test:e2e
npm run test:native
npm run package
```

Browser commands accept `CHROMIUM_PATH=/absolute/path/to/chrome`. Native testing requires Linux, Python 3, Xvfb and libXtst; run it through `npm run test:native` to get an isolated display. CI pins a Playwright-supported Ubuntu runner and installs those test-only OS dependencies. ZIP packaging uses Python 3's standard library and writes `dist/jira-trim-0.5.0.zip`.

See [architecture](docs/architecture.md), [mode protocol](docs/mode-protocol.md), [approved requirements](docs/modes-and-jira-contracts.md) and [contribution guidance](CONTRIBUTING.md). Jira Trim is independent and is not affiliated with or endorsed by Atlassian.
