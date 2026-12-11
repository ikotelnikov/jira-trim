# Runtime architecture

The directly loadable MV3 runtime lives in `extension/` and has no external runtime dependencies.

- `core.js`: URL scopes, strict rule/profile/schema validation, pure legacy migration. Optional metadata absence remains significant for compare-and-swap snapshots.
- `dom.js`: bounded stable/relative/button-group locators, full target proof and separate wrapper-boundary proof, field value classification and safe automatic empty targets.
- `background.js`: TRUSTED_CONTEXTS startup readiness, atomic v1→v2 migration, serialized durable writes/CAS, separate active-tab routing FIFO, current document/URL/grant checks, registration reconciliation, native command routing and state invalidation broadcasts.
- `content.js`: authoritative transient mode, document token/navigation epoch, marker reconciliation, observer/input handling, fresh-context/session fences and two-draft editor ownership.
- `editor.js`: isolated English toolbar, profile tabs, chronological draft Undo, Show all selection carryover, atomic Done and Cancel-all.
- Popup/options: actual mode and assigned shortcut display, independent profile/site/rule settings, onboarding and native shortcut settings link.

## Storage and protocol

`chrome.storage.local.jiraTrimConfig` stores `{version:2,sites:[{id,baseUrl,enabled,scope,profiles:{compact:{rules:[]},custom:{rules:[]}}}]}`. Legacy `site.rules` moves unchanged into Compact; Custom starts empty. No mode or automatic discovery list is persisted. See [the full mode protocol](mode-protocol.md).

Requests and responses identify protocol 2; responses also identify config version 2. Old/unversioned clients and retired `SAVE_RULES` receive a reload-required rejection. Configuration updates compare complete canonical `expectedConfig` inside the mutation queue. `SAVE_PROFILES` compares complete opening v2 `expectedSite` and replaces both profiles in one transaction. Supplied old CAS baselines are never migrated on a stale client's behalf. No silent merges resurrect removed data.

Mode actions resolve the authorized active tab through a separate FIFO, obtain live controller identity, recheck tab/URL/grant, and bind to document token/navigation epoch. Content validates again and computes cycle successors at execution. Async save/context replies never become current authority by themselves.

## DOM contracts

A rule retains `id`, `enabled`, `label`, `mode`, `locator`, `ancestors`, and optional `condition`/`boundary`. Existing absent conditions stay absent. Stable testid/id, bounded path, scoped relative and closed button-group locator families share one validator. Relative/path proofs include the selected target structure; spacing-wrapper proofs may exclude the stable field subtree. Ambiguity/drift fails open or safely narrows, never blindly promotes to a broader ancestor.

Empty read-view contracts require matching field/label/value/tag-group identities and closed, known structure. Legacy rich-text FORM/None handling remains separate from the observed `Add text` rich-text variant, Due date `Add due date`, and number `Add number` view with its proven reorder affordance. Native LABEL elements, presentation forms, decorative siblings and ordered wrappers are retained in the fixtures. Arbitrary FORM, None, Add text, Add due date, Add number and Drag to reorder content are not globally ignored. Descendant native controls, meaningful headings, typed values/media, active editing and unknown content remain conservative.

## Evidence boundaries

Node/VM and selected browser tests mock Chrome transport where isolation is needed. Actual unpacked-extension tests exercise service worker/content boundaries, old-runtime upgrade through Chrome's Reload UI, storage readback, both profiles, navigation, two tabs and worker restart. Test copies pregrant only ephemeral synthetic origins, never the distributable.

A separate headful/private-Xvfb test injects native Alt+Q via XTest, checks actual mode/layout changes and preserves/discards a live editor draft. Native permission approval and authenticated real Jira remain manual acceptance gates. Screenshots are stamped synthetic; no workplace issue dump is committed.
