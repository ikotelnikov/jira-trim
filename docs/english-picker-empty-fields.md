# English picker and conditional fields — 0.2

## Approved interaction target
Retain the bottom-floating toolbar A. This is a focused update, not a visual redesign. Translate every extension-owned screen, tooltip, accessible name, status and error into English. Do not translate existing Jira field labels or stored site/rule identifiers.

## Exact reported failures
A nested DIV within PagerDuty and the Key details header is selectable, but rule creation fails with an unsafe locator error. Existing locator generation builds a document-root path deeper than the schema allows, even when a unique stable ancestor is available. Tests must reproduce the real nesting and duplicate app heading IDs, not flatten the fixture.

## Acceptance
- Whole PagerDuty app entry can be hidden, including its icon and spacing. Zendesk and Checklist remain; reload/remount preserves the target without accidentally switching to another app after reorder/insertion.
- The entire Key details header row, including General/Build Trace tabs, can be hidden while Description and discussion remain visible.
- A unique stable ancestor plus safe bounded relative location is allowed. Unknown/ambiguous targets fail open. Navigation, application roots, extension UI and unrelated content stay protected. No arbitrary CSS payloads or unbounded deep selectors.
- A field-specific **Hide when empty** checkbox adds a persisted condition. Generic panels cannot use that condition.
- Existing unconditional rules continue to work unchanged. Canonicalizing legacy config must not add optional fields or erase rules and trigger compare-and-swap conflicts.
- Empty ignores labels and decorative controls, whitespace/NBSP/zero-width text, empty rich-text paragraphs and recognized placeholder UI. Zero, false, meaningful text, actual form values and attachments are not empty. Unknown content is handled conservatively.
- Filling an empty hidden field programmatically through a host update restores it; clearing re-hides it. Character-data updates, input/change events, rerenders, reload and SPA navigation re-evaluate conditions.
- Existing rule conditions can be changed as drafts and undone/canceled; Done persists them. Conditional rules that currently match a nonempty field are not mislabeled as currently hidden.
- All six earlier stale-state/wrapper defects remain covered.

## Verification
Use actual unpacked extension tests on clearly labeled synthetic Jira-like pages. Inspect new English screenshots. Preserve private user inputs outside the public repository. Independent review precedes selective commit/push and actual GitHub CI. Native permission approval and authenticated real Jira behavior remain manual acceptance gates.
