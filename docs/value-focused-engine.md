# Value-focused Compact engine — approved rework

## Approval and evidence
The user approved value-focused detection plus bounded updates, preserving saved rules, permissions and the three modes. This supersedes the earlier diagnostic-only implementation constraint, not its privacy/authentication requirements.

The live diagnostic recording did not capture spontaneous visibility oscillation: sampled hide/show transitions coincided with mode changes. It did confirm a working authorized controller/stylesheet, unsupported detector outcomes and delayed pending work. Existing synthetic unpacked controls independently reproduce decorative-tree oscillation and unbounded trailing-debounce starvation; do not claim those exact mutations occurred in the user's session.

A broad independent inventory of the supplied passive HTML finds **40 field wrappers / 14 field types**, not the 39 recognized by the old three-suffix matcher. The missing Sprint uses the exact suffix `user-pinned-field`. Assignee's existing marker has no separate field-key component. Keep both identities literal; do not normalize them into an already supported shape.

## Non-goals
No new UI design, permission/API/network access, server, React-private-property inspection, LLM classification, storage-schema migration or changes to manual rule intent. The separately reported Chrome Errors source listing lacks the actual error heading/stack; it is not sufficient to diagnose or silently fix a particular runtime exception.

## Classifier contract
- Separate field identity, bounded value-renderer extraction, value semantics and safe spacing target. Do not match entire label/icon/drag wrapper trees to establish emptiness.
- `DOM.classifyField(anchor)` returns `empty | present | unknown` plus a fixed, non-private reason code. Only proven empty states are automatically hidden. Unknown stays visible; actual values, meaningful zero/false, saved literal placeholder words, templates, media, links, native values and active editing are preserved.
- Keep boolean `fieldIsEmpty` compatibility for existing conditional rules. Its diagnostic hook receives optional tri-state information so conservative unknown is no longer mislabeled as verified filled.
- `emptyFieldTargets(optionalIterableAnchors)` retains full discovery when omitted and classifies only the provided anchors when supplied. Preserve uniqueness of actual field identities, layout-root guards and safe wrappers.
- Recognize observed renderers for rich text, user, labels, date/custom date, number, single select, parent, fix versions, time tracking and Sprint. Treat other observed types from their actual evidence, never from generic Add/None text alone.
- Scope sub-identities to their field. Cosmetic label/ancestor/hover/reorder changes must not toggle a constant empty value. Actual field duplicates and ambiguous value boundaries remain conservative.

## Update contract
- Non-resetting bounded coalescing replaces the global quiet-gap requirement. Continuous unrelated mutations cannot indefinitely delay filled-value restoration or empty remount hiding.
- Maintain a field index and dirty set. Ordinary value/attribute/character-data/input/change/focus mutations reconcile affected fields; added/removed subtrees and actual identity changes update discovery/ambiguity.
- Unrelated outside-field heartbeat with no relevant manual rules must not enumerate/classify all page fields. Initial, explicit-context, mode, site and editor-draft actions may perform authoritative full reconciliation.
- Keep automatic targets for untouched fields. Reevaluate enabled manual block/heading/conditional/panel/button/group rules safely, including remount and boundary drift outside Jira fields. An automatic present/unknown result cannot override a user's unconditional manual hide.
- Preserve URL reconciliation, navigation/save/session fences, action FIFO, both editor drafts, cancellation, Undo, site disable/revocation restoration and style/editor-host repair.
- A scheduling bound means the engine does not keep postponing itself; browser main-thread blocking is not a hard-real-time guarantee.

## Diagnostics and privacy
Retain opt-in passive recording, closed metadata-only schema, limits, target fencing and cleanup. Reads/start/stop/export must not force apply. Genuine field mutations now legitimately cause bounded applies during an outside heartbeat; update obsolete diagnostic tests accordingly while retaining quiet-page passivity checks. No supplied corporate dump, generated classes, business labels/values or account metadata may enter public fixtures.

## Acceptance
- Independent sanitized full-page matrix preserves the supplied tags/order/semantic relationships for all 40 wrappers. Empty/present/unknown expectations come from source evidence, not the new classifier. Filled-state inventions are explicitly synthetic controls.
- Verify all supplied empty field families, including user-pinned Sprint and keyless Assignee retention; retain populated Description, L3 template, components, priority, reporter and numeric values.
- Filled value and empty remount correct while a 15 ms unrelated heartbeat continues. Cosmetic churn does not cause value-independent visibility flips. Unrelated mutations cause zero automatic field classifications; a changed field does not cause all 40 to be classified.
- Keep manual generic remounts, heading-only safety, duplicate identity, value/control/media negatives, both profiles/drafts, races, actual upgrade and native Alt+Q gates meaningful.
- Obtain independent review before selective commit/push, fresh exact-head CI, merge, merged-target CI and a byte-verified CI-built release ZIP. Authenticated real Jira acceptance remains the user's final gate.
