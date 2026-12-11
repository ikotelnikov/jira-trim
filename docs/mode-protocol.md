# Mode protocol and migration contract

Protocol for the implemented three-mode runtime. Acceptance evidence and release/CI status are separate from this source-level contract.

## Durable schema
Keep `chrome.storage.local.jiraTrimConfig` and use version 2:

```js
{version:2, sites:[{id,baseUrl,enabled,scope,
 profiles:{compact:{rules:[]},custom:{rules:[]}}}]}
```

Show all has no persisted profile. Active mode is never persisted. Preserve each rule through the shared validator, including every currently supported locator/proof shape and absent optional metadata. Limits apply separately to each profile. Reject mixed legacy `rules`/`profiles` records and malformed/future versions rather than silently dropping data.

## Startup and concurrency
Register listeners synchronously. A worker-start readiness barrier in the existing mutation queue sets TRUSTED_CONTEXTS access, reads raw storage, migrates validated v1 or initializes a missing key, and persists the entire v2 replacement in one write. Existing v2 is canonicalized without repeated migration writes. Never call synchronization that awaits readiness while holding that initialization barrier.

Migration copies existing `site.rules` unchanged into Compact and initializes Custom empty. Supplied CAS baselines are never migrated or rebased: settings uses complete v2 `expectedConfig`; a content save uses the complete v2 opening `expectedSite` and replaces both profiles atomically. Compare inside the same serialized mutation queue. Old clients and retired `SAVE_RULES` receive a reload-required incompatibility response, never a partial v2 site masquerading as v1.

## Protocol and authority
Use protocolVersion 2 in requests and validate response/config versions. Content owns transient current mode and document/navigation identity. Background owns authorization and configuration, not a durable mode cache. Editor owns two immutable-opening drafts.

Retain config/context/settings messages with v2 shapes. Use `JIRA_TRIM_SAVE_PROFILES {siteId,expectedSite,profiles}` for atomic editor save. Trusted extension pages can request `JIRA_TRIM_GET_ACTIVE_STATE`, `JIRA_TRIM_SET_MODE {mode}` and `JIRA_TRIM_CYCLE_MODE`. Modes are `compact`, `custom`, `showAll`. Ignore/reject caller-supplied target tabs; bind routed actions to the authorized current active top-frame document/navigation identity. FIFO mode actions compute the next mode at execution, not from stale popup state. Recheck active tab, URL, grant and controller identity before applying. Do not retry an uncertain cycle automatically; reread state.

Configure focuses an existing editor instead of toggle-closing its drafts. Routed mode changes preserve that editor and both drafts. Popup reads authoritative state after actions and fences delayed replies; it must reflect keyboard/editor changes while open. Invalid/old controller or old worker responses require reload. Reinjection cannot upgrade a closed-over old controller in place.

## Page lifecycle and target calculation
New document/new Jira issue/authorized reentry/site identity change starts Compact. Rerenders, harmless settings refresh, reinjection and worker restart preserve the current document mode and drafts. Genuine navigation and authorization loss retain existing session/save fences; restore all markers on disable/remove/revoke/scope exit. No returned save snapshot is installed over fresh authority.

Compact targets are its enabled manual rules union recognized safely wrapped empty fields. Custom has only its manual targets. Show all has no targets. Automatic discovery never creates rules, IDs or storage writes. Reuse the strict Jira field classifier and existing marker reconciliation/observer/input handling; skip unknown or ambiguous content.

## Native command and stable UI contracts
Declare `cycle-mode`, suggested shortcut `Alt+Q`, not global. Route its `chrome.commands.onCommand` callback through the same active-tab FIFO. Display the actual `getAll()` assigned shortcut; empty is Unassigned, not proof of a specific conflict. Settings opens `chrome://extensions/shortcuts` from an explicit button. OS/browser shortcuts may take priority.

Retain current IDs and add on applicable surfaces: `trim-mode-compact`, `trim-mode-custom`, `trim-mode-show-all`, `trim-mode-cycle`, `trim-current-mode`, `trim-mode-hint`, `trim-shortcut`, `trim-shortcuts-settings`. Options profile/rule rows identify site + profile + rule, not rule ID alone. Editor mode controls use tablist/tab and aria-selected. Show all selection carryover is specified in the approved PRD.

## Evidence boundaries
Native shortcut delivery, permissions and real Jira are independent from synthetic command-routing/extension tests. Preserve six existing stale-state race regressions, wrapper/locator drift and SPA editor ordering. Add actual unpacked migration/readback, both lists, draft switches, rapid cycles, two tabs, reload/SPA defaults, and stale old-client writes. Never weaken a failed test with retries, forced clicks or sleeps instead of fixing runtime races.
