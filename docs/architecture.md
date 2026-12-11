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

Field discovery accepts unpinned, pinned, admin-pinned and user-pinned suffixes, including identities without a separate field key. The source snapshot contains no plain pinned example. Classification returns `empty`, `present` or `unknown` with a fixed reason code. Only proven empty states authorize automatic/conditional hiding. Field-local renderer/value evidence is separate from labels, hover controls and the safe spacing target; cosmetic wrapper changes do not authorize interpreting arbitrary text as blank. Native LABEL elements, presentation forms, decorative siblings and ordered wrappers remain in independently sanitized fixtures. Value walks are capped at 1200 nodes/depth 40; unknown or over-budget structures remain visible. Native values, meaningful zero/false, saved literal placeholder words, media and active editing are preserved.

Ordinary updates maintain a field/identity index, dirty set and automatic-target cache. A non-resetting 60 ms deadline coalesces requests without waiting for a quiet page; only dirty anchors are reclassified. Actual duplicate identities invalidate all affected peers. Spacing-parent and ancestor-safety changes revalidate cached boundaries, while unrelated outside-field churn does not perform global rediscovery/classification. Manual locators are resolved afresh and unioned with automatic targets; unconditional manual intent may hide a populated field. Initial/context/mode/draft actions may perform authoritative full reconciliation. Deactivation/navigation cancel pending batches. See [the complete engine contract](value-focused-engine.md).

The passive recorder uses the existing closed metadata-only schema. Classifier unknowns remain unknown in reports; scheduling requests can coalesce into one apply, and `resets` stays zero because deadlines no longer restart.

## Evidence boundaries

Node/VM and selected browser tests mock Chrome transport where isolation is needed. Actual unpacked-extension tests exercise service worker/content boundaries, old-runtime upgrade through Chrome's Reload UI, storage readback, both profiles, navigation, two tabs and worker restart. Test copies pregrant only ephemeral synthetic origins, never the distributable.

A separate headful/private-Xvfb test injects native Alt+Q via XTest, checks actual mode/layout changes and preserves/discards a live editor draft. Native permission approval and authenticated real Jira remain manual acceptance gates. Screenshots are stamped synthetic; no workplace issue dump is committed.
