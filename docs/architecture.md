# Runtime architecture

The directly loadable MV3 runtime lives in `extension/` and has no external runtime dependencies.

- `core.js`: URL scope policy and canonical schema validation; browser global and CommonJS export for tests.
- `dom.js`: exact stable locators, safe selection bounds, heading resolution and saved wrapper-boundary revalidation.
- `background.js`: trusted-context storage, current-tab/content authorization, serialized writes, permission-aware document-start registration and refresh.
- `content.js`: one controller per top-frame document, scoped hiding/restoration, debounced DOM observer, URL-only SPA detection and lifecycle-fenced editor operations.
- `editor.js`: floating shadow-DOM UI, local drafts/search, snapshot undo and explicit save/cancel.
- `options.js` / `popup.js`: onboarding and scoped permissions, settings/rule management and active-tab editor entry.

## Storage

`chrome.storage.local.jiraTrimConfig` stores `{version:1, sites:[]}`. Each site has `id`, normalized `baseUrl`, `enabled`, `scope` (`issues` or `all`) and `rules`.

A rule has `id`, `enabled`, `label`, `mode` (`block` or `heading`), `locator` (`{kind:'testid'|'id'|'path', value}`), `ancestors` (0..3), and an optional `boundary` string. Labels are display metadata, not match authority. `boundary` records the selected outer container's structural signature, not field values. It is rechecked before any ancestor target is reused. Missing/stale proof safely narrows to the unique anchor instead of blindly climbing parents. Old version-1 ancestor rules without proof remain readable but narrow until recreated.

## Messages

Trusted extension pages:
- `JIRA_TRIM_GET_CONFIG` → `{ok,config}`.
- `JIRA_TRIM_SET_CONFIG` with `{config,expectedConfig}` → `{ok,config}`. Baseline comparison and write occur in the same queue as content saves. A stale baseline returns `{ok:false,conflict:true,error}` without overwriting storage. Settings rereads current state and requires an explicit retry.
- `JIRA_TRIM_EDIT` targets the currently active tab; payload-supplied arbitrary targets are ignored. Out-of-scope pages route to onboarding.

Authorized top-frame content:
- `JIRA_TRIM_GET_CONTEXT` → `{ok,site|null}` after live URL and permission checks.
- `JIRA_TRIM_SAVE_RULES` with `{siteId,expectedSite,rules}` → `{ok,site}` after live URL/permission/site validation. `expectedSite` is the complete canonical site snapshot captured when the editor opened. It is compared inside the serialized mutation queue, so queued content saves cannot restore a rule deleted in settings or overwrite another editor's save. A stale baseline returns `{ok:false,conflict:true,error}` and requires reopening the editor; no merge or write occurs.

Background-to-content `JIRA_TRIM_REFRESH` reconciles current scope, and `JIRA_TRIM_EDIT` toggles setup. Async save completions are not current-page authority: editor/session/URL invalidation discards them, and valid completions reread current context.

Fresh host approval is required for new, reenabled or changed enabled scopes. Retained entries with revoked grants remain dormant; users can disable/delete them without regranting access.

## Evidence boundaries

Node/VM tests check policy and authorization. Browser seam tests deliberately mock Chrome APIs where isolated control is required. Real unpacked-extension journeys and controlled race tests execute the service worker/content boundary and read back durable storage, with only a synthetic localhost origin pregranted in an ephemeral test copy. Neither validates native permission-bubble approval or authenticated real Jira behavior; those remain manual acceptance gates.
