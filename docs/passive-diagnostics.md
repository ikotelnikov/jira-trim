# Passive Compact diagnostics — original 0.3.2 contract

> Historical diagnostic-only acceptance below applies to release 0.3.2. The approved [0.4.0 engine rework](value-focused-engine.md) supersedes its unchanged-engine/starvation requirements, not recorder passivity, privacy or authorization. In 0.4.0 normal field updates continue while recording: requests count relevant scheduling requests, coalescing never resets a deadline (`resets` stays zero), and conservative detector outcomes remain `unknown` rather than verified filled.

## Goal and scope
The user chose **Create a diagnostic-only build first**, not the proposed Compact engine rewrite. Deliver an opt-in recorder to capture the live failure without changing the existing classifier, its 60 ms trailing debounce, hide/apply decisions, modes, saved rules or permissions. This build is not a Compact fix.

The existing Options page is the style reference. Add only an English diagnostics section using its existing labels, select, buttons and status/error treatments; no page/picker redesign.

## Workflow
1. Update the existing unpacked installation in place; reload the extension and Jira tab. Keep existing configuration.
2. Open Settings/Options directly, not the popup: the normal popup queries active state and can force a refresh that masks starvation.
3. Select an already approved Jira tab, start a 30-second recording, return to that tab and reproduce the jumping/missing hides.
4. Return to Options. Stop early or let capture expire, then explicitly download a JSON file for review.

List/start/stop/report must use a separate passive route. They must not call GET_ACTIVE_STATE, GET_CONTEXT, refresh, apply, mode selection or script reinjection. Do not grant new host access. Revalidate the exact tab, current URL, configured scope and existing host permission for each privileged operation.

## Collection and privacy
- Off by default. No diagnostic observers, timers, retained buffers or storage writes until an explicit Start.
- Short bounded recording: 30 seconds, at most 64 anonymous field identities, 400 events and 131072 compact JSON bytes, with explicit truncation metadata. Sampling is every 250 ms and can miss shorter transitions. Disconnect capture resources after stop, expiry, navigation, site disable or permission loss. Keep the same Settings tab open until download; closing/reloading it loses the in-memory capture handle.
- In-memory metadata only; no telemetry, runtime network, Jira API, dependencies or new permissions.
- Collect elapsed timing, mutation categories, scheduler requests/resets/pending age, actual apply timings, anonymous within-record field/type identities, existing classification observations, hidden/visible transitions, stylesheet state, cached mode/allowed state and loaded runtime/module build metadata. Do not force additional classifier work to obtain classification observations.
- Never export field labels/values/text, native values, real field IDs, issue keys, URLs/origins/titles, account identifiers, DOM, config/rules, function source, stack traces or arbitrary errors. Build identifiers may identify the public software build, not a user/device.
- Validate a closed, bounded report schema before export. Arbitrary DOM strings or unknown enum values cannot pass through.
- Download only on an explicit click using local Blob/file delivery. Do not request the downloads permission.

## Acceptance
- Real unpacked Options → approved target → Start → record → Stop/expiry → Download → parse JSON succeeds.
- Start, reads and Stop do not force a hidden-field correction while the known unrelated-mutation heartbeat continues. The existing diagnostic acceptance reproduction must remain RED: this is observability, not an engine repair.
- Decorative non-value churn remains observable as transitions rather than being silently fixed.
- Privacy canaries in labels, values, page URL/title and configuration never occur in the exported JSON.
- Unapproved tabs and page senders cannot start/read capture; revocation/navigation cleanly stop/fence it without regranting or returning another document's report.
- Idle state, resource limits, cleanup, normal rules/modes/undo/CAS/navigation and native shortcut remain covered.
- Inspect real synthetic UI screenshots. Independent review precedes selective commit/push, fresh CI, merge and a CI-built ZIP verified against approved source.

## Boundaries
This does not prove which mutation occurred in the user's Jira. Static private HTML analysis and synthetic live reproductions are separate from the user's eventual recording. The corporate capture is not published or executed with scripts/assets.
