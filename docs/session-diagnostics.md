# Session diagnostics — approved diagnostic-release contract

Status: implementation contract, not evidence of a shipped or working recorder.
Supersedes the old proposal's two structure/custom-field checkboxes. Existing
schema-v1 passive diagnostics and saved configuration remain compatibility
boundaries. This release adds observations; it does not repair hiding/layout or
speed up Jira by itself.

## Goal and non-goals

Collect one bounded session that helps investigate whole-Jira slowness, surviving
spacing containers, fields not hidden when empty, and targets rejected by the
normal hiding editor. A marked target may also describe a requested behavior,
such as opening a collapsible section expanded by default.

Never modify Jira business data, click a page control on the user's behalf,
create a hiding rule from a diagnostic mark, change Compact/Custom/Show all
semantics, or treat a comment as an executable instruction. Preserve saved site
approvals, rules, both profiles, shortcut behavior, and extension identity.

## Approved interface

- Use the existing floating-editor visual language and the approved compact
  **bottom dock**, not a side inspector. Use English UI, `lang="en"`, visible
  keyboard focus, native form controls, and contained overflow on small screens.
- Settings selects an approved tab and opens the recorder there. Measurement
  starts from the dock's explicit **Start 30 s recording** button so switching
  from Settings does not silently consume most of the window.
- Show Ready, Recording/countdown, Stopped, Collecting JavaScript, Review, partial,
  unavailable, and error states. Stop is always available during recording.
  Close/Discard cancels active work and releases references and observers.
- Exactly **one** `Send diagnostics` checkbox replaces the two proposed granular
  checks. It gates the full marked-target package: technical structure/geometry,
  eligible numeric custom-field keys and available associated JS sources. No
  second checkbox for keys or scripts. Start unchecked; ordinary performance
  recording does not require marks. Marking and committed comments require consent;
  withdrawal clears the whole marked package, private references and any preview.
  Membership, intent, comment, reselection or consent changes advance revisions and
  invalidate pending source work/review. Rechecking never resurrects old references.
- Mark intents: **Extra space after hiding**, **Empty field stays visible**,
  **Cannot identify this block**, **Other requested behavior**.
- A bounded, optional **Comment** belongs to each mark. Preserve its language and
  text (within clearly displayed character/UTF-8 limits), including multiline
  text. It is intentionally user-authored report content, unlike page-derived
  values. Render as inert text, never HTML, links, scripts or instructions to run.
- Picking highlights bounds using extension-owned overlays, offers Wider/Narrower,
  Add target and Remove, and can inspect a target that normal hide-locator safety
  rejects. It never uses the hide action. Intercept pointer actions only while
  explicitly picking so selecting an Expand button does not expand it. Outside
  picking, native Jira input, undo, focus, clicks and scrolling keep working.
- Never discard an existing unsaved editor draft to open diagnostics. Avoid two
  overlapping extension editors; show a clear instruction to finish/cancel/close
  the current tool. No telemetry or user reports are stored in configuration.
- Review the exact assembled package in a trusted **extension review page**, not
  in Jira's DOM; raw JS/full report bytes never go into the page dock. The separate
  explicit download uses the same immutable serialized artifact that was reviewed,
  after fresh owner/document/consent/revision checks. Clear stale review/export
  eligibility on invalidation. Do not expose the review page as a web-accessible
  resource. Keep the local-file workflow: the user attaches the file to their
  conversation. There is no upload endpoint or automatic server transmission.
- Allow adding/commenting marks after Stop without restarting measurement; record
  those snapshots as post-recording annotations. Thirty seconds must not become a
  time limit for typing several comments. Bound this active annotation/review
  session separately, and release all references on Close/Discard/expiry.

## Recording and attribution

- Maximum 30-second measurement window on one approved top-frame document.
  Use monotonic relative times, no issue key/title, full URL, account identifiers,
  raw page text, input values, cookies, headers, response bodies, native attribute
  values, or JavaScript variable/closure values in numeric/structural telemetry.
- Preserve the existing Trim request/apply/pending/classification observations.
  Starting, reading or stopping diagnostics must not force refresh/apply or alter
  the behavior under investigation. Ignore extension-owned UI mutations in the
  engine/diagnostic structural observation boundary without changing unrelated
  host-mutation behavior.
- Add bounded whole-page numeric observations: rAF gaps, foreground timer lag,
  supported long tasks/long animation frames, event timing, resources, layout
  shifts and mutation counts. Retained navigation/paint timing is explicitly
  pre-recording context, not requests measured inside the window.
- Mark unsupported APIs, observer limits, hidden intervals and truncation. Never
  label a maximum observed event duration as INP, an unsupported predicate as
  proven filled, or a stack/file association as proof of the cause of slowness.
  Separate instrumentation collection cost and known limitations from Jira work.
- No performance observers, sampling timers or idle buffers before explicit start;
  disconnect/cancel on stop, deadline, discard, pagehide and loss of authorization.

## Marked structure and privacy

- Cap marks at 8. Snapshot a bounded selected subtree, bounded native ancestors
  and bounded nearby sibling context. Capture native tag/role categories,
  geometry, computed spacing/layout properties, child/text-presence booleans,
  locator eligibility/rejection categories, duplicate evidence and field type.
- Pseudonymize arbitrary IDs, classes and test IDs with per-session opaque numeric
  tokens, preserving equality/relationships and coarse generated-ID shapes rather
  than their text. Numeric `customfield_…` keys are the single-consent exception;
  validate and preserve their literal spelling rather than normalizing it.
- Do not serialize outerHTML, DOM text, ARIA labels, href/src values, arbitrary
  attributes, CSS rules, native values or entire documents. All counts, traversals,
  depth, string input and UTF-8 output need explicit code constants and omission
  reasons. Closed reconstruction at every content/background/export boundary;
  unknown nested fields are dropped, not copied with a spread.
- Comments and optionally included JavaScript are deliberately not anonymous.
  Warn that source files may contain internal names or embedded data. Do not
  advertise the whole enhanced report as fully anonymized/censored source code.

## Explicitly approved debugger capability

The user approved declaring the required `debugger` manifest permission and
collecting related loaded JS sources. Chrome does not allow this permission in
`optional_permissions`; its attachment warning/cancel UI remains Chrome-owned.
Keep optional host grants and existing no-network/no-eval CSP restrictions.

- Attach only after the performance measurement has stopped, on explicit Review
  for the consented marked targets. Do not attach at extension startup, on ordinary
  page loads, while recording, or merely when opening the dock.
- Use the actual `chrome.debugger` API. Read the selected original native node via
  an isolated-world nonce-guarded bridge; prove its cross-world DOM identity rather
  than rebinding a matching CSS ID to a replacement. Stale/disconnected nodes are
  unavailable, never silently replaced. A dedicated real-Chrome feasibility probe
  must establish the exact safe context identity and command recipe first.
- Collect only metadata for direct or bounded-ancestor/document delegated event
  listeners and the associated already-loaded eligible external HTTP(S) script
  files from the same top-frame main world. Deduplicate shared files. Label direct,
  ancestor and document/delegated linkage and collection time. React may expose
  only a shared framework handler; no promise of exact component/cause mapping.
- Exclude inline/non-executable config blocks, eval/sourceURL, blob/data/file,
  other extension, iframe, worker and unrelated script dumps. Executable external
  JS can embed configuration or confidential literals; filenames cannot prove it
  anonymous or free of secrets. Do not fetch bundles, source maps, network requests
  or response bodies; existing loaded source access requires no extra CDN grant.
  Missing/blocked/oversize/unsupported sources are explicit report states.
- The actual Chrome 149 feasibility probe established exact own-world origin and
  top-frame metadata authentication (display names are not identity), then native
  `DOM.requestNode` → MAIN `DOM.resolveNode`. Its naive variant emitted raw sibling
  DOM events with attribute witnesses. Production must therefore disable Runtime,
  remove only its own event subscriber and prove exclusive subscriber ownership,
  perform depth-zero DOM mapping **before** Debugger is enabled, disable DOM, then
  restore subscriptions/Runtime and verify both original context uniqueIds. Abort
  rather than remove somebody else's listener. Only after that enable Debugger
  with pause-resume/abort handling and bounded source inspection. Ignore unknown
  Runtime console/exception events by method before accessing their payloads;
  never claim the native CDP transport cannot contain arbitrary unsolicited data.
- Allow only a small audited read-only CDP command set for context/node/listener/
  script-source access and cleanup. No page-handler invocation, stepping, variable
  inspection, breakpoints, input synthesis, DOM writes or Network domain. If our
  debugger activation pauses the page, immediately resume/abort/detach without
  recording call frames. Never leave Jira paused.
- Cap attachment duration, commands, context/metadata buffers, ancestor depth,
  files, individual/aggregate source bytes and encoded package size. Include only
  complete source files that fit; don't call truncated file fragments complete.
  Limits are code constants and omissions are visible.
- Revalidate sender/runtime identity, top frame, live URL/site/host permission,
  document/navigation identity, recording token, consent and mark revision before
  and after async operations. Cancel immediately on navigation, close, revoke,
  discard, replacement or Chrome's debugger cancellation; detach in every path,
  including late attach/command completion. Do not block invalidation behind the
  serialized collection queue. Suppress stale bytes before delivery/export.
- Raw JS strings enter the final report only from the trusted background collector,
  never from caller-supplied content/source fields. Keep source text inert during
  review and download. No remote code execution or runtime network APIs.

## Implementation seams

- `diagnostics-performance.js`: independently bounded producer plus closed numeric
  sanitizer; no idle import effects, usable in page/worker/Node. Interface:
  `JiraTrimDiagnosticsPerformance.create(window, {isOwnNode})` returns
  `snapshot()`, `stop()`, `destroy()`; `sanitize(raw)` reconstructs its output.
- Separate pure enhanced-report policy, selected-target snapshot/UI and debugger
  collector modules; freeze the final schemas/bridge protocol after the real Chrome
  probe and before parallel integration writers start.
- Keep transport/config version 2. Use a separate `JIRA_TRIM_SESSION_…` route for
  enhanced operations and leave `JIRA_TRIM_DIAGNOSTICS_…`/schema-v1 sanitizer and
  privacy assertions intact. Bind enhanced BIND/COLLECT to the actual authorized
  top-frame Chrome sender.documentId and exact flat capture tuple (documentToken,
  navigationEpoch, recordingToken), plus consent/mark revisions and a one-shot
  collection nonce. No current-session or legacy-handle fallback for raw sources.
  A fresh worker must obtain a new native-owner BIND + document FENCE; a review
  page's held handle alone cannot restore source/export authority. OPEN is an
  exact-Settings-sender passive operation, distinct from BIND/Start. A zero-mark
  stopped capture uses a separate PREVIEW operation with no debugger nonce,
  collector or consent requirement for anonymous metrics; nonempty marks cannot
  use this path to bypass the approved complete target package. A native-owner
  CHANGED operation immediately revokes old source/review generations on annotation
  or consent edits, while retaining the edited capture and its absolute deadline
  (unlike CANCEL/DISCARD). Review echoes its exact six-field capture/artifact tuple.
- Enhanced invalidation increments its generation synchronously outside any work
  queue, cancels the collector immediately and invalidates review bytes/Blob URLs.
  Old late completions cannot publish or clear a replacement. Review owns one
  immutable serialization and Download freshly fences that artifact, not a reread.
  Native permission/config changes conservatively cancel enhanced captures; the
  legacy queued behavior remains separately compatible.
- Content owns nodes, user interaction and measurement; background owns debugger
  access and final source incorporation; review/download owns an exact immutable
  preview artifact. No raw target references cross normal messaging.

## Release acceptance

1. Strict vertical RED/GREEN tests for new policies, producers and regressions;
   actual unpacked Chrome proves bridge identity, direct/delegated external source,
   stale-node refusal, stop/deadline/cleanup and absence of post-stop observations.
2. Real UI journey: approved site → open bottom dock → start → reproduce slow work →
   mark unsafe/gap/empty/behavior targets with distinct comments → stop → collect
   eligible scripts → exact review → download and parse the actual file.
3. One checkbox only; comments survive per-mark and cannot execute markup; pick
   doesn't click Expand/modify rules; native input/undo works outside picking.
4. Negative privacy canaries distinguish never-collected page values/URLs from
   intentionally included comment/source literals. No real Jira data in repository
   fixtures or screenshots. Synthetic evidence is labeled as synthetic.
5. Actual asynchronous revoke/navigation/tab close/Chrome debugger cancel/late
   completion tests prove no stale export and no remaining attachment. Fresh worker
   ownership and overlapping/competing request cases need explicit coverage.
6. Existing unit, browser, unpacked mode/upgrade and native shortcut gates pass.
   Same-folder upgrade preserves extension ID/config/rules; no uninstall/reinstall.
7. Independently review the frozen full candidate, repair/re-review, selectively
   commit/push, exact-head CI and merge-target CI. Verify the CI runtime archive,
   distributable optional-host/no-test-grant manifest, published release target and
   downloaded asset digest before calling the diagnostic release shipped.
8. Deliver a real implemented screenshot and concise use/upgrade/privacy instructions.
   Local synthetic Chrome coverage is not authenticated Jira acceptance or proof
   that Jira is now faster/the original layout defects are fixed.
