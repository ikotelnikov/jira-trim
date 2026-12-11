# Jira Trim 0.3 — approved modes and Jira contracts

## Approval
The user approved the proposed existing-style bottom toolbar with three mode tabs, matching popup controls and Alt+Q cycling. Existing rules migrate into Compact only; Custom starts empty. Visual target: a synthetic, labeled design proposal prepared before implementation. No workplace screenshots or raw dumps belong in the repository.

## Modes
1. **Compact**: apply its own manually configured hide rules plus automatic hiding of every recognized empty Jira field. Preserve old per-rule condition semantics during migration; never silently convert an empty-only legacy rule into unconditional hiding.
2. **Custom**: apply its own separate manual rules. No automatic empty-field pass. Manual rule conditions, if explicitly set, remain meaningful.
3. **Show all**: restore every extension-hidden block without deleting or changing either list.

A newly opened or reloaded matching page starts in Compact. A new Jira issue reached through SPA navigation also starts in Compact. Switching affects only the active tab/document, not other Jira tabs. A harmless settings refresh or DOM rerender must not reset the current mode. Leaving the allowed URL restores the page; reentry starts Compact.

## Editor and persistence
- Reuse the current floating toolbar and styling. Compact/Custom tabs display independent draft rule lists. Show all previews the unhidden page and retains both drafts.
- Drafts survive mode-tab switches. Done saves both lists atomically; Cancel discards both. Ctrl/Cmd+Z continues to undo editor changes, without intercepting text editing.
- Show all keeps the pointer picker active but cannot mutate either list. To configure an automatically hidden field by mouse: choose Show all, select it, then choose Compact or Custom. Preserve the selected connected safe target across that switch and show this instruction explicitly. Removing a Compact manual rule does not override its automatic empty-field pass.
- Outside the editor, cycling changes only display mode, not saved rules. If mode changes while the editor is open, preserve both drafts and update its selected preview; no silent save or loss.
- Persist site configuration and both lists with explicit versioning/canonical validation. Preserve all existing rule IDs, labels, locators, optional metadata, site IDs, URL scopes, enable flags and permission grants.
- Migration must be serialized/idempotent and compatible with current compare-and-swap protection. Reject stale old-version writes actionably; do not strip a profile or recreate deleted data.
- Active mode is transient, not the next-page default. Site disable/removal, permission revocation and scope exit restore all hiding in every mode.

## Popup and keyboard
- Popup shows current mode and offers direct selection of all three modes, cycling, Configure current mode, and Sites/settings.
- Default command: Alt+Q, cycling Compact → Custom → Show all → Compact. Use Chrome extension commands; show the actual assigned shortcut, including an unassigned/conflict state. Settings links to Chrome's extension-shortcut editor so users can change it.
- Commands and popup actions target only the authorized active tab. Unrelated or unapproved sites remain untouched. Repeated changes must be ordered and reflected consistently in the page/editor/popup.

## Confirmed Jira bugs to fix
### Empty rich-text read view
A recognized rich-text field contains its matching `.tag-group`, the `jira.issue-view.common.inline-edit.compact-wrapper-control` wrapper, a presentation form, an empty edit button, and a presentation read-view container marked `data-read-view-fit-container-width=true`. An empty value is a plain placeholder span `None`; a filled value uses `issue-internal-fields.text-area.text-content-area`. The old classifier independently counts FORM and the placeholder as values.

Recognize this strict Jira contract without globally treating FORM or the word None as empty. Typed None, zero, false, media, native values, label-wrapped controls, active editing and unknown content must stay nonempty conservatively. Filling a hidden field restores it; clearing re-hides it.

### Additional empty read views (0.3.1)
The supplied rich-text Add text variant includes an extra decoration sibling, issue.views.field.rich-text identity wrapper, Add-prefixed edit label, and a marked rich-text read container. The Due date read view has its canonical inline-edit container, empty edit button and Add due date placeholder. The number view adds a number container, nested Add number placeholder and a separately identified pinned-reorder control with Drag to reorder text. These are independently verified structural contracts; placeholder strings alone cannot establish emptiness. Fixtures preserve native LABEL tags and all load-bearing wrappers.

Only empty markup was supplied; filled-state mutations are synthetic safety controls, not captured populated Jira DOM. The four review-user fields still require their own markup. No site permission or configuration-schema expansion is part of this fix.

### Buttons and button groups
Allow explicit selection of native buttons by unique stable identities, including clicks on nested SVG paths and spans, without firing host actions. The three supplied action buttons have stable identities; their common wrapper is anonymous and upstream identity is unknown. Use existing boundary controls or approved group selection with bounded, verified identity/structure, not generated CSS or invented Jira group IDs. Preserve root/nav/application/own-UI guards and fail open on ambiguous or drifted boundaries.

## Verification gates
Tight RED→GREEN regressions for each contract; existing concurrency, wrapper-drift, navigation-order and legacy-rule tests remain meaningful. Real unpacked-extension journeys cover migration/readback, both independent lists, editor draft/undo/cancel/save, three-mode cycling, two tabs, reload/SPA defaults, live emptiness, button/group hide, disable/revocation and stale writes. Inspect synthetic screenshots. Independent review precedes selective commit/push, GitHub CI, merge and a CI-built ZIP verified against reviewed source. Native shortcut key delivery/permission prompts and authenticated real Jira remain separately disclosed manual gates if not exercised.
