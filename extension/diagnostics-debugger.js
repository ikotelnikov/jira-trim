/* Consented, post-recording loaded-source collector. No work occurs at import/create.
 * Sources are intentionally not anonymous: executable files can embed private data.
 * CDP getScriptSource/getEventListeners have no streaming/native allocation bound.
 * Exclusive debugger.onEvent ownership across extension contexts is a prerequisite.
 */
(function (root) {
  'use strict';
  const LIMITS = Object.freeze({wallMs: 10000, marks: 8, ancestors: 4, inventory: 512,
    contexts: 512, scripts: 4096, files: 8, fileBytes: 4000000, totalBytes: 8000000,
    commands: 400, listenersPerNode: 64, links: 256, cleanupMs: 500, detachAttempts: 3});
  const EVENTS = new Set(('click dblclick auxclick contextmenu pointerdown pointerup pointermove pointerover pointerout pointerenter pointerleave pointercancel mousedown mouseup mousemove mouseover mouseout mouseenter mouseleave touchstart touchend touchmove touchcancel keydown keyup keypress input beforeinput change submit reset focus blur focusin focusout wheel scroll scrollend dragstart dragend dragenter dragleave dragover drop load error resize selectionchange compositionstart compositionupdate compositionend').split(' '));
  const failures = new WeakMap();
  const fail = code => { const error = Object.freeze({}); failures.set(error, code); throw error; };
  const ordinal = v => Number.isSafeInteger(v) && v > 0 && v <= 1000000000;
  function cloneRequest(raw) {
    const keys = ['tabId', 'documentId', 'documentToken', 'navigationEpoch', 'recordingToken', 'nonce', 'markRevision', 'consentRevision', 'markIds'];
    if (!raw || typeof raw !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(raw)) || Reflect.ownKeys(raw).length !== keys.length || keys.some(k => !Object.hasOwn(raw, k) || !Object.hasOwn(Object.getOwnPropertyDescriptor(raw, k), 'value'))) fail('INVALID_REQUEST');
    const marks = Object.getOwnPropertyDescriptor(raw, 'markIds').value;
    if (!Array.isArray(marks) || marks.length < 1 || marks.length > LIMITS.marks || Object.getPrototypeOf(marks) !== Array.prototype || Reflect.ownKeys(marks).length !== marks.length + 1 || Array.from({length: marks.length}, (_, i) => Object.getOwnPropertyDescriptor(marks, String(i))).some(d => !d || !Object.hasOwn(d, 'value'))) fail('INVALID_REQUEST');
    if (!Number.isInteger(raw.tabId) || raw.tabId < 0 || !Number.isSafeInteger(raw.tabId) || typeof raw.documentId !== 'string' || !raw.documentId.length || raw.documentId.length > 128) fail('INVALID_REQUEST');
    for (const k of ['documentToken', 'recordingToken', 'nonce']) if (typeof raw[k] !== 'string' || !/^[a-f0-9]{32}$/.test(raw[k])) fail('INVALID_REQUEST');
    for (const k of ['markRevision', 'consentRevision', 'navigationEpoch']) if (!Number.isSafeInteger(raw[k]) || raw[k] < 0) fail('INVALID_REQUEST');
    if (!Array.isArray(raw.markIds) || !raw.markIds.length || raw.markIds.length > LIMITS.marks || !raw.markIds.every(ordinal) || new Set(raw.markIds).size !== raw.markIds.length) fail('INVALID_REQUEST');
    return Object.freeze({tabId: raw.tabId, documentId: raw.documentId, documentToken: raw.documentToken,
      recordingToken: raw.recordingToken, nonce: raw.nonce, markRevision: raw.markRevision,
      consentRevision: raw.consentRevision, navigationEpoch: raw.navigationEpoch, markIds: Object.freeze(raw.markIds.slice())});
  }
  function externalURL(value) {
    if (typeof value !== 'string' || value.length > 4096) return false;
    try { const u = new URL(value); return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password; } catch { return false; }
  }
  function create(chromeApi, {authorize} = {}) {
    const api = chromeApi && chromeApi.debugger;
    let active = null;
    const supported = () => api && typeof api.attach === 'function' && typeof api.sendCommand === 'function' && typeof api.detach === 'function' &&
      ['addListener', 'removeListener', 'hasListeners'].every(k => typeof api.onEvent?.[k] === 'function') &&
      ['addListener', 'removeListener'].every(k => typeof api.onDetach?.[k] === 'function') &&
      typeof authorize === 'function' && typeof chromeApi.runtime?.id === 'string';
    function result(op, code) {
      const base = {ok: !code, phase: 'post-recording', durationMs: Math.max(0, performance.now() - op.started), items: code ? [] : op.items, omissions: code ? [] : op.omissions, truncated: code ? false : op.truncated};
      if (code) base.code = code;
      return base;
    }
    async function run(op) {
      const r = op.request, target = {tabId: r.tabId}, contexts = new Map(), scripts = new Map();
      const group = 'jira-trim-diagnostics-' + r.nonce;
      let attached = false, subscribed = false, privateMapping = false, own, main, frame, documentURL, paused = false, resume = null, resumePending = false;
      const handles = new Set();
      let cleanupPromise = null, pendingEffects = 0, finished = false;
      const clearOwnership = () => { if (finished && !attached && pendingEffects === 0 && active === op) active = null; };
      const track = promise => {
        pendingEffects++;
        return Promise.resolve(promise).finally(() => { pendingEffects--; clearOwnership(); });
      };
      const bounded = promise => new Promise(resolve => {
        const timer = setTimeout(() => resolve(false), LIMITS.cleanupMs);
        Promise.resolve(promise).then(() => { clearTimeout(timer); resolve(true); }, () => { clearTimeout(timer); resolve(false); });
      });
      const cleanupSend = (method, params) => {
        if (++commands > LIMITS.commands) return Promise.resolve(false);
        try { return bounded(track(api.sendCommand(target, method, params))); } catch { return Promise.resolve(false); }
      };
      // A hung native promise cannot be cancelled by JS. Detach proactively, and
      // keep this instance busy until the original operation has actually settled.
      const cleanup = () => {
        if (!attached) return Promise.resolve(true);
        if (cleanupPromise) return cleanupPromise;
        cleanupPromise = (async () => {
          if (resume) await bounded(resume);
          const releases = [];
          for (const objectId of handles) releases.push(cleanupSend('Runtime.releaseObject', {objectId}));
          releases.push(cleanupSend('Runtime.releaseObjectGroup', {objectGroup: group}));
          await Promise.all(releases); handles.clear();
          for (let attempt = 0; attached && attempt < LIMITS.detachAttempts; attempt++) {
            let pending;
            try {
              pending = track(Promise.resolve(api.detach(target)).then(() => { attached = false; clearOwnership(); }));
            } catch { continue; }
            await bounded(pending);
          }
          if (!attached) { unsubscribe(); api.onDetach.removeListener(detached); }
          return !attached;
        })();
        return cleanupPromise;
      };
      op.cleanup = cleanup;
      const omit = (reason, markId) => { if (op.omissions.length < LIMITS.links) op.omissions.push(markId === undefined ? {reason} : {markId, reason}); op.truncated = true; };
      const alive = () => { if (op.code) fail(op.code); if (performance.now() - op.started >= LIMITS.wallMs) fail('DEADLINE'); };
      const check = async () => { alive(); if (await authorize(r) !== true) fail('NOT_AUTHORIZED'); alive(); };
      let commands = 0;
      const send = async (method, params = {}) => {
        await check(); if (++commands > LIMITS.commands - 130) fail('COMMAND_LIMIT');
        if (privateMapping && api.onEvent.hasListeners()) fail('SUBSCRIBER_CONFLICT');
        const value = await api.sendCommand(target, method, params);
        await check(); return value;
      };
      const event = (source, method, params) => {
        if (source.tabId !== r.tabId || source.sessionId) return;
        // Dispatch BEFORE reading params. In particular console/exception and paused
        // payloads (including callframes) are never inspected, copied or logged.
        if (method === 'Debugger.paused') {
          paused = true;
          if (!resumePending && commands < LIMITS.commands) {
            resumePending = true; commands++;
            try { resume = track(api.sendCommand(target, 'Debugger.resume', {})).catch(() => {}).finally(() => { resumePending = false; }); }
            catch { resumePending = false; resume = Promise.resolve(); }
          }
          op.stop('PAUSED'); return;
        }
        if (op.code) return;
        if (method === 'Runtime.executionContextsCleared') { contexts.clear(); if (own) op.stop('CONTEXT_CHANGED'); return; }
        if (method === 'Runtime.executionContextDestroyed') { const id = params.executionContextId; contexts.delete(id); if (id === own?.id || id === main?.id) op.stop('CONTEXT_CHANGED'); return; }
        if (method === 'Runtime.executionContextCreated') {
          if (contexts.size >= LIMITS.contexts) { op.stop('METADATA_LIMIT'); return; }
          const c = params.context, a = c?.auxData;
          if (!Number.isInteger(c?.id) || c.id <= 0 || typeof c.uniqueId !== 'string' || !c.uniqueId.length || c.uniqueId.length > 256 || typeof c.origin !== 'string' || c.origin.length > 4096 || typeof a?.frameId !== 'string' || a.frameId.length > 256) return;
          const original = c.id === own?.id ? own : c.id === main?.id ? main : null;
          if (original && (c.uniqueId !== original.uniqueId || c.origin !== original.origin || a.frameId !== original.frameId || a.isDefault !== original.isDefault || a.type !== original.type)) { op.stop('CONTEXT_CHANGED'); return; }
          contexts.set(c.id, {id: c.id, uniqueId: c.uniqueId, origin: c.origin, frameId: a.frameId, isDefault: a.isDefault, type: a.type}); return;
        }
        if (method === 'Debugger.scriptParsed') {
          if (scripts.size >= LIMITS.scripts) { op.stop('METADATA_LIMIT'); return; }
          if (typeof params.scriptId !== 'string' || params.scriptId.length > 128 || typeof params.url !== 'string' || params.url.length > 4096) return;
          scripts.set(params.scriptId, {id: params.scriptId, context: params.executionContextId, url: params.url, hasSourceURL: params.hasSourceURL === true, line: params.startLine, column: params.startColumn, length: params.length});
        }
      };
      // Successful own API detach resolves without onDetach in native Chrome.
      // A pending own request proves no event provenance: every matching native
      // detach revokes authority, even if our request later succeeds or rejects.
      const detached = source => { if (source.tabId === r.tabId && !source.sessionId) { attached = false; op.stop('DETACHED'); } };
      const subscribe = () => { api.onEvent.addListener(event); subscribed = true; };
      const unsubscribe = () => { if (subscribed) api.onEvent.removeListener(event); subscribed = false; };
      const expression = (method, scope) => 'globalThis.__jiraTrimDiagnosticsBridgeV2.' + method + '(' + [r.recordingToken, r.nonce, r.markRevision, r.consentRevision, ...(scope ? [scope.markId, scope.index] : [])].map(v => JSON.stringify(v)).join(',') + ')';
      const evaluate = async (method, scope) => {
        const response = await send('Runtime.evaluate', {expression: expression(method, scope), contextId: own.id, objectGroup: group, returnByValue: method === 'inspect', silent: true, throwOnSideEffect: false});
        if (response.exceptionDetails) fail('BRIDGE_UNAVAILABLE');
        return response.result;
      };
      const inspect = async () => {
        const value = (await evaluate('inspect'))?.value;
        if (!value || value.ok !== true || !Array.isArray(value.markIds) || value.markIds.length !== r.markIds.length || !value.markIds.every((id, i) => id === r.markIds[i]) || !Array.isArray(value.scopes) || value.scopes.length > r.markIds.length * 6 || !Array.isArray(value.scripts) || value.scripts.length > LIMITS.inventory) fail('BRIDGE_UNAVAILABLE');
        const seen = new Set();
        const scopes = value.scopes.map(s => {
          if (!s || !r.markIds.includes(s.markId) || !Number.isInteger(s.index) || s.index < 0 || s.index > 5 || seen.has(s.markId + ':' + s.index) || s.kind !== (s.index === 0 ? 'target' : s.index === 5 ? 'document' : 'ancestor') || s.depth !== (s.kind === 'ancestor' ? s.index : 0)) fail('BRIDGE_UNAVAILABLE');
          seen.add(s.markId + ':' + s.index); return {markId: s.markId, index: s.index, kind: s.kind, depth: s.depth};
        });
        if (r.markIds.some(id => !seen.has(id + ':0') || !seen.has(id + ':5'))) fail('BRIDGE_UNAVAILABLE');
        const inventory = new Set(value.scripts.filter(externalURL));
        if (value.inventoryTruncated === true) omit('INVENTORY_LIMIT');
        return {scopes, inventory};
      };
      let failure;
      try {
        await check();
        if (api.onEvent.hasListeners()) fail('SUBSCRIBER_CONFLICT');
        api.onDetach.addListener(detached);
        await api.attach(target, '1.3'); attached = true;
        await check(); subscribe();
        const top = (await send('Page.getFrameTree'))?.frameTree?.frame;
        frame = top?.id;
        if (typeof frame !== 'string' || frame.length > 256 || typeof top.url !== 'string') fail('CONTEXT_UNPROVEN');
        // A longer document URL cannot equal any retained (≤4096) script URL.
        documentURL = top.url.length <= 4096 ? top.url : null;
        await send('Runtime.enable');
        const owns = [...contexts.values()].filter(c => c.origin === 'chrome-extension://' + chromeApi.runtime.id && c.frameId === frame && c.isDefault === false && c.type === 'isolated');
        const mains = [...contexts.values()].filter(c => c.frameId === frame && c.isDefault === true && c.type === 'default');
        if (owns.length !== 1 || mains.length !== 1) fail('CONTEXT_UNPROVEN');
        [own] = owns; [main] = mains;
        const {scopes, inventory} = await inspect();
        await send('Runtime.disable'); unsubscribe(); privateMapping = true;
        if (api.onEvent.hasListeners()) fail('SUBSCRIBER_CONFLICT');
        await send('DOM.enable');
        const doc = await send('DOM.getDocument', {depth: 0, pierce: false});
        if (doc.root?.nodeType !== 9 || doc.root.children?.length) fail('UNSAFE_DOM_ROOT');
        const mapped = [];
        for (const scope of scopes) {
          const node = await evaluate('node', scope);
          if (node?.subtype !== 'node' || typeof node.objectId !== 'string') fail('STALE_NODE');
          const requested = await send('DOM.requestNode', {objectId: node.objectId});
          if (!Number.isInteger(requested.nodeId) || requested.nodeId <= 0) fail('STALE_NODE');
          const resolved = await send('DOM.resolveNode', {nodeId: requested.nodeId, executionContextId: main.id, objectGroup: group});
          if (resolved.object?.subtype !== 'node' || typeof resolved.object.objectId !== 'string') fail('STALE_NODE');
          mapped.push({scope, objectId: resolved.object.objectId});
        }
        await send('DOM.disable'); privateMapping = false; contexts.clear(); subscribe(); await send('Runtime.enable');
        if (contexts.get(own.id)?.uniqueId !== own.uniqueId || contexts.get(main.id)?.uniqueId !== main.uniqueId) fail('CONTEXT_CHANGED');
        await send('Debugger.enable', {maxScriptsCacheSize: 0});
        await send('Debugger.setSkipAllPauses', {skip: true});
        const selected = new Map(); let linkCount = 0;
        for (const {scope, objectId} of mapped) {
          const response = await send('DOMDebugger.getEventListeners', {objectId, depth: 1, pierce: false});
          if (!Array.isArray(response.listeners)) fail('LISTENER_UNAVAILABLE');
          // Handler RemoteObjects inherit this wrapper's private group in Chrome.
          // Bound explicit handle retention; releaseObjectGroup covers ALL returned
          // handles, including overflow that must not be walked or retained here.
          const retained = response.listeners.slice(0, LIMITS.listenersPerNode);
          for (const listener of retained) for (const field of ['handler', 'originalHandler']) if (handles.size < 128 && typeof listener[field]?.objectId === 'string') handles.add(listener[field].objectId);
          if (response.listeners.length > LIMITS.listenersPerNode) omit('LISTENER_LIMIT', scope.markId);
          // Chromium CollectNodes decrements depth before descending: depth:1
          // reports this native node only. A backend ID is normal for that node;
          // multiple IDs would contradict the single-node contract. Never recurse.
          const backendIds = new Set(retained.map(l => l.backendNodeId).filter(id => id !== undefined));
          if (backendIds.size > 1) { omit('LISTENER_UNPROVEN', scope.markId); continue; }
          for (const listener of response.listeners.slice(0, LIMITS.listenersPerNode)) {
            const script = scripts.get(listener.scriptId);
            if (!script || script.context !== main.id || script.url === documentURL || !inventory.has(script.url) || script.hasSourceURL || script.line !== 0 || script.column !== 0) { omit('SOURCE_UNPROVEN', scope.markId); continue; }
            if (!Number.isSafeInteger(listener.lineNumber) || listener.lineNumber < 0 || !Number.isSafeInteger(listener.columnNumber) || listener.columnNumber < 0) { omit('LISTENER_UNPROVEN', scope.markId); continue; }
            if (linkCount >= LIMITS.links) { omit('LINK_LIMIT', scope.markId); continue; }
            if (!selected.has(script.id)) selected.set(script.id, {script, links: []});
            selected.get(script.id).links.push({markId: scope.markId, kind: scope.kind, depth: scope.depth, event: EVENTS.has(listener.type) ? listener.type : 'other', line: listener.lineNumber, column: listener.columnNumber}); linkCount++;
          }
        }
        let bytes = 0, sourceReads = 0;
        for (const {script, links} of selected.values()) {
          if (sourceReads >= LIMITS.files) { omit('FILE_LIMIT'); continue; }
          if (!Number.isSafeInteger(script.length) || script.length < 0 || script.length > LIMITS.fileBytes) { omit('SOURCE_TOO_LARGE'); continue; }
          sourceReads++;
          const response = await send('Debugger.getScriptSource', {scriptId: script.id});
          if (typeof response.scriptSource !== 'string') { omit('SOURCE_UNAVAILABLE'); continue; }
          if (response.scriptSource.length > LIMITS.fileBytes) { omit('SOURCE_TOO_LARGE'); continue; }
          const size = new TextEncoder().encode(response.scriptSource).byteLength;
          if (size > LIMITS.fileBytes) { omit('SOURCE_TOO_LARGE'); continue; }
          if (bytes + size > LIMITS.totalBytes) { omit('TOTAL_SOURCE_LIMIT'); continue; }
          bytes += size; op.items.push({id: op.items.length + 1, code: response.scriptSource, bytes: size, links});
        }
        await inspect(); await check(); if (paused) fail('PAUSED');
      } catch (error) { failure = failures.get(error) || op.code || 'COLLECTION_FAILED'; }
      finally {
        if (!await cleanup()) failure = 'CLEANUP_FAILED';
        unsubscribe(); api.onDetach.removeListener(detached);
      }
      if (!failure) { try { await check(); } catch (error) { failure = failures.get(error) || op.code || 'NOT_AUTHORIZED'; } }
      finished = true; clearOwnership();
      return result(op, failure);
    }
    return Object.freeze({
      get busy() { return active !== null; },
      collect(raw) {
        const op = {started: performance.now(), items: [], omissions: [], truncated: false, code: null};
        if (active) return Promise.resolve(result(op, 'BUSY'));
        try { op.request = cloneRequest(raw); } catch { return Promise.resolve(result(op, 'INVALID_REQUEST')); }
        if (!supported()) return Promise.resolve(result(op, 'UNSUPPORTED'));
        active = op;
        const interrupted = new Promise(resolve => { op.stop = code => { if (!op.code) { op.code = code; op.items = []; op.omissions = []; resolve(result(op, code)); if (op.cleanup) void op.cleanup(); } }; });
        const deadline = setTimeout(() => op.stop('DEADLINE'), LIMITS.wallMs);
        const task = run(op).finally(() => clearTimeout(deadline));
        return Promise.race([task, interrupted]);
      },
      cancel() { if (active) active.stop('CANCELLED'); }
    });
  }
  const exported = Object.freeze({create});
  if (typeof module === 'object' && module.exports) module.exports = exported;
  root.JiraTrimDiagnosticsDebugger = exported;
})(globalThis);
