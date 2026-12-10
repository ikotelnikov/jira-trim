# Jira Trim MVP

## Goal
Let a user remove visual clutter from their own Jira without editing Jira data or changing colleagues' views. Approved UI: compact floating toolbar (variant A).

## Non-goals
No Jira API, account/backend, analytics, AI service, Chrome Web Store publication, or automatic guesses from unrestricted prose. DOM hiding is not security/redaction: page data remains available to Jira and browser developer tools.

## Workflow
1. Install an unpacked MV3 extension. Open setup by default. Allow an exact HTTP(S) base URL, optionally with a path prefix; default to issue pages only. Ask Chrome for access to that origin only.
2. Open a matching issue, press the extension button and start setup.
3. Hover highlights the candidate; click selects it without activating Jira. Choose whole block or heading only. Adjust selected ancestor when needed; never select the document/application shell.
4. Local name search lists candidates for explicit selection. Duplicate names remain distinct.
5. Each hide/restore is reversible with Ctrl+Z (Cmd+Z on macOS), except while typing in an editable control. Cancel discards the session. Done persists rules.
6. Reload and SPA transitions reapply only matching rules. Reopen setup to restore or change any rule. Disabling/removing a site restores its view.

## Acceptance
- Empty configuration never changes a page; first-run setup is available.
- Base URL matching uses parsed origin and path boundaries, not substring matching.
- Block hiding removes the block's layout footprint and its otherwise-empty wrapper where safe; retained siblings rise without blank field rows.
- Heading-only keeps the value and controls visible.
- Stable field identifiers distinguish identically named fields; randomized classes are not the primary locator.
- Repeated mounts, navigation, reload, undo, cancel and site disable are tested.
- UI is isolated from host CSS; local storage only. No page text leaves the browser.
- Save failures keep the editor and draft available.

## Verification limits
Automated browser tests use the real extension in Chromium against a synthetic Jira-like fixture. They are NOT authenticated Jira verification. Private supplied HTML and screenshots must never be committed. Testing on the user's actual Jira remains a separate acceptance step.
