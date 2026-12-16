/* Explicit-recording-only whole-page numeric diagnostics.
 * snapshot() copies existing aggregates: it does not refresh time, scan DOM, or drain queues.
 * elapsed/hidden time is sampled by callbacks and finalized by stop(). stop discards unflushed
 * observer queues (unknown pending count), rather than changing callback ordering with takeRecords().
 * Gap p95 uses the first 512 numeric samples, not a representative full-window distribution.
 * Counts/durations are observed signals, not INP, CPU attribution, CLS, or backend measurements.
 * Resource zero sizes can mean cache, empty body, or cross-origin TAO restrictions.
 * Retained navigation/paint are copied once, separately from recording-window measurements.
 * support flags indicate usable collectors; a missing deadline timer disables continuous collection.
 */
(function (root) {
  'use strict';
  const DEADLINE_MS = 30000, TIMER_MS = 100, SAMPLE_CAP = 512, NUMBER_CAP = 1e12, COUNT_CAP = 1e6;
  const ENTRY_CALLBACK_CAP = 128, ENTRY_TOTAL_CAP = 8192;
  const EVENT_THRESHOLD_MS = 16;
  const SCRIPT_ENTRY_CAP = 16, SCRIPT_TOTAL_CAP = 1024;
  const CONTEXT_CAP = 16, OWN_NODE_CAP = 32, URL_CHAR_CAP = 4096;
  const SUPPORT = ['clock', 'deadlineTimer', 'raf', 'timer', 'visibility', 'longtask', 'resource', 'event', 'longAnimationFrame', 'layoutShift', 'mutation', 'navigation', 'paint'];
  const MUTATIONS = ['childList', 'attributes', 'characterData'];
  const NAVIGATION = ['durationMs', 'domInteractiveMs', 'domContentLoadedMs', 'loadEventEndMs', 'responseStartMs', 'responseEndMs'];
  const INVOKERS = ['classic-script', 'module-script', 'event-listener', 'user-callback', 'resolve-promise', 'reject-promise', 'other'];
  const EVENTS = ['click', 'auxclick', 'dblclick', 'pointerdown', 'pointerup', 'pointercancel', 'mousedown', 'mouseup', 'keydown', 'keyup', 'beforeinput', 'input', 'touchstart', 'touchend', 'touchcancel', 'contextmenu', 'dragstart', 'dragend', 'drop', 'other'];
  const CONTEXTS = ['self', 'sameOrigin', 'crossOrigin', 'multiple', 'unknown'];
  const INITIATORS = ['script', 'css', 'img', 'fetch', 'xmlhttprequest', 'link', 'other'];
  const ORIGINS = ['sameOrigin', 'crossOrigin', 'opaque', 'unknown'];
  const OMISSIONS = ['callbackEntryCap', 'recordingEntryCap', 'preRecordingEntries', 'afterDeadlineEntries', 'invalidEntries', 'observerErrors', 'scriptEntryCap', 'scriptRecordingCap', 'contextEntryCap', 'ownMutations', 'ownCheckErrors', 'ownNodeCheckCap', 'numericClampCount', 'resourceOriginCap'];
  const num = (v, max = NUMBER_CAP) => typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, v)) : 0;
  const count = v => Math.floor(num(v, COUNT_CAP));
  const obj = v => v && typeof v === 'object' ? v : {};
  function counts(raw, keys) { const result = {}; for (const key of keys) result[key] = count(raw?.[key]); return result; }
  function duration(raw) { return { count: count(raw?.count), totalMs: num(raw?.totalMs), maxMs: num(raw?.maxMs) }; }
  function scriptSummary(raw) { return { count: count(raw?.count), totalMs: num(raw?.totalMs), forcedStyleLayoutMs: num(raw?.forcedStyleLayoutMs), pauseMs: num(raw?.pauseMs) }; }
  function eventSummary(raw) { return { ...duration(raw), processingMs: num(raw?.processingMs), maxProcessingMs: num(raw?.maxProcessingMs) }; }
  function summaries(raw, keys, fn) { const result = {}; for (const key of keys) result[key] = fn(raw?.[key]); return result; }
  function numbers(raw, keys) { const result = {}; for (const key of keys) result[key] = num(raw?.[key]); return result; }
  const nullableNumber = v => typeof v === 'number' && Number.isFinite(v) ? num(v) : null;
  function gap(raw) {
    raw = obj(raw);
    return { count: count(raw.count), meanMs: num(raw.meanMs), p95Ms: num(raw.p95Ms), maxMs: num(raw.maxMs),
      over50msCount: count(raw.over50msCount), sampledCount: Math.min(SAMPLE_CAP, count(raw.sampledCount)), sampleOmittedCount: count(raw.sampleOmittedCount) };
  }
  function sanitize(raw) {
    raw = obj(raw);
    const support = {};
    for (const key of SUPPORT) support[key] = raw.support?.[key] === true;
    return { version: 1, state: ['recording', 'stopped', 'destroyed'].includes(raw.state) ? raw.state : 'stopped',
      stopReason: ['manual', 'deadline'].includes(raw.stopReason) ? raw.stopReason : null,
      support, elapsedMs: num(raw.elapsedMs, DEADLINE_MS), hiddenMs: support.visibility ? num(raw.hiddenMs, DEADLINE_MS) : null,
      collectionWorkMs: num(raw.collectionWorkMs), frames: support.raf ? gap(raw.frames) : null,
      timerLag: support.timer ? gap(raw.timerLag) : null,
      longTasks: support.longtask ? { ...duration(raw.longTasks), contexts: counts(raw.longTasks?.contexts, CONTEXTS) } : null,
      resources: support.resource ? { ...duration(raw.resources), transferBytes: num(raw.resources?.transferBytes), encodedBytes: num(raw.resources?.encodedBytes),
        decodedBytes: num(raw.resources?.decodedBytes), zeroByteSizeCount: count(raw.resources?.zeroByteSizeCount),
        byteCaveat: 'zero-may-be-cache-empty-or-tao', initiators: counts(raw.resources?.initiators, INITIATORS), origins: counts(raw.resources?.origins, ORIGINS) } : null,
      longAnimationFrames: support.longAnimationFrame ? { ...duration(raw.longAnimationFrames), blockingMs: num(raw.longAnimationFrames?.blockingMs), renderMs: num(raw.longAnimationFrames?.renderMs),
        styleLayoutMs: num(raw.longAnimationFrames?.styleLayoutMs), scripts: { ...scriptSummary(raw.longAnimationFrames?.scripts), byInvoker: summaries(raw.longAnimationFrames?.scripts?.byInvoker, INVOKERS, scriptSummary) } } : null,
      events: support.event ? { ...eventSummary(raw.events), durationThresholdMs: EVENT_THRESHOLD_MS, byType: summaries(raw.events?.byType, EVENTS, eventSummary) } : null,
      layoutShifts: support.layoutShift ? { count: count(raw.layoutShifts?.count), value: num(raw.layoutShifts?.value), recentInputCount: count(raw.layoutShifts?.recentInputCount), recentInputValue: num(raw.layoutShifts?.recentInputValue) } : null,
      mutations: support.mutation ? counts(raw.mutations, MUTATIONS) : null,
      preRecordingContext: { label: 'retained-before-recording',
        navigation: support.navigation && raw.preRecordingContext?.navigation ? numbers(raw.preRecordingContext.navigation, NAVIGATION) : null,
        partialLoad: support.navigation && typeof raw.preRecordingContext?.partialLoad === 'boolean' ? raw.preRecordingContext.partialLoad : null,
        paints: support.paint ? { firstPaintMs: nullableNumber(raw.preRecordingContext?.paints?.firstPaintMs), firstContentfulPaintMs: nullableNumber(raw.preRecordingContext?.paints?.firstContentfulPaintMs) } : null },
      omissions: { ...counts(raw.omissions, OMISSIONS), stopQueueMayBeDiscarded: raw.omissions?.stopQueueMayBeDiscarded === true, stopQueuePolicy: 'discard-unflushed' } };
  }
  function newGap() { return { count: 0, total: 0, maxMs: 0, over50msCount: 0, samples: [] }; }
  function addGap(g, value) {
    const v = num(value);
    g.count = count(g.count + 1); g.total = num(g.total + v); g.maxMs = Math.max(g.maxMs, v);
    if (v > 50) g.over50msCount = count(g.over50msCount + 1);
    if (g.samples.length < SAMPLE_CAP) g.samples.push(v);
  }
  function gapSnapshot(g) {
    if (!g) return null;
    const sorted = g.samples.slice().sort((a, b) => a - b);
    return { count: g.count, meanMs: g.count ? g.total / g.count : 0,
      p95Ms: sorted.length ? sorted[Math.ceil(sorted.length * 0.95) - 1] : 0, maxMs: g.maxMs,
      over50msCount: g.over50msCount, sampledCount: sorted.length, sampleOmittedCount: g.count - sorted.length };
  }
  function create(win, { isOwnNode } = {}) {
    win = win || {};
    let perf = win.performance, doc = win.document;
    const support = { clock: typeof perf?.now === 'function', deadlineTimer: typeof win.setTimeout === 'function' && typeof win.clearTimeout === 'function',
      raf: typeof win.requestAnimationFrame === 'function' && typeof win.cancelAnimationFrame === 'function',
      visibility: typeof doc?.hidden === 'boolean' && typeof doc.addEventListener === 'function' && typeof doc.removeEventListener === 'function', longtask: false };
    support.visibility = support.visibility && support.deadlineTimer;
    support.timer = support.deadlineTimer && support.clock && support.visibility;
    support.raf = support.raf && support.clock && support.visibility;
    const now = () => support.clock ? num(perf.now()) : Date.now();
    const start = now();
    let data = { state: 'recording', support, elapsedMs: 0, hiddenMs: 0, collectionWorkMs: 0, stopReason: null,
      longTasks: { ...duration(), contexts: counts(null, CONTEXTS) },
      resources: { ...duration(), transferBytes: 0, encodedBytes: 0, decodedBytes: 0, zeroByteSizeCount: 0, initiators: counts(null, INITIATORS), origins: counts(null, ORIGINS) },
      longAnimationFrames: { ...duration(), blockingMs: 0, renderMs: 0, styleLayoutMs: 0, scripts: { ...scriptSummary(), byInvoker: summaries(null, INVOKERS, scriptSummary) } },
      events: { ...eventSummary(), byType: summaries(null, EVENTS, eventSummary) },
      layoutShifts: { count: 0, value: 0, recentInputCount: 0, recentInputValue: 0 },
      mutations: counts(null, MUTATIONS), preRecordingContext: { navigation: null, partialLoad: null, paints: { firstPaintMs: null, firstContentfulPaintMs: null } },
      omissions: { ...counts(null, OMISSIONS), stopQueueMayBeDiscarded: false } };
    let frameGap = support.raf ? newGap() : null, timerGap = support.timer ? newGap() : null;
    let hidden = support.visibility && doc.hidden, hiddenTotal = 0, hiddenStart = hidden ? start : null;
    let frameLast = null, timerLast = start, rafId, timerId, deadlineId;
    const observers = [];
    let entriesSeen = 0, scriptsSeen = 0, finalSnapshot = null;
    function increment(target, key, value = 1) {
      const max = key === 'count' || key.endsWith('Count') ? COUNT_CAP : NUMBER_CAP;
      if (typeof value === 'number' && (value > NUMBER_CAP || (target[key] || 0) + num(value) > max)) omit('numericClampCount');
      target[key] = num((target[key] || 0) + num(value), max);
    }
    function omit(key, value = 1) { data.omissions[key] = count((data.omissions[key] || 0) + value); }
    function addDuration(target, value) { increment(target, 'count'); increment(target, 'totalMs', value); target.maxMs = Math.max(target.maxMs, num(value)); }
    function observe(type, consume) {
      const flag = type === 'long-animation-frame' ? 'longAnimationFrame' : type === 'layout-shift' ? 'layoutShift' : type;
      support[flag] = false;
      if (!support.clock || !support.deadlineTimer || !win.PerformanceObserver?.supportedEntryTypes?.includes(type)) return;
      let observer;
      try {
        observer = new win.PerformanceObserver(list => measure(() => {
          const entries = list.getEntries();
          const limit = Math.min(entries.length, ENTRY_CALLBACK_CAP, ENTRY_TOTAL_CAP - entriesSeen);
          omit('callbackEntryCap', Math.max(0, entries.length - ENTRY_CALLBACK_CAP));
          omit('recordingEntryCap', Math.max(0, Math.min(entries.length, ENTRY_CALLBACK_CAP) - limit));
          for (let i = 0; i < limit; i++) {
            entriesSeen++;
            const entry = entries[i];
            if (!Number.isFinite(entry.startTime) || !Number.isFinite(entry.duration) || entry.duration < 0) { omit('invalidEntries'); continue; }
            if (entry.startTime < start) { omit('preRecordingEntries'); continue; }
            if (entry.startTime + entry.duration > start + DEADLINE_MS) { omit('afterDeadlineEntries'); continue; }
            consume(entry);
          }
        }));
        observer.observe({ type, buffered: false, ...(type === 'event' ? { durationThreshold: EVENT_THRESHOLD_MS } : {}) }); observers.push(observer); support[flag] = true;
      } catch { if (observer) observer.disconnect(); omit('observerErrors'); }
    }
    function longtask(entry) {
      addDuration(data.longTasks, entry.duration);
      const context = entry.name === 'self' ? 'self' : ['same-origin-ancestor', 'same-origin-descendant'].includes(entry.name) ? 'sameOrigin'
        : ['cross-origin-ancestor', 'cross-origin-descendant', 'cross-origin-unreachable'].includes(entry.name) ? 'crossOrigin' : entry.name === 'multiple-contexts' ? 'multiple' : 'unknown';
      increment(data.longTasks.contexts, context);
    }
    function resource(entry) {
      const target = data.resources;
      addDuration(target, entry.duration);
      increment(target, 'transferBytes', entry.transferSize); increment(target, 'encodedBytes', entry.encodedBodySize); increment(target, 'decodedBytes', entry.decodedBodySize);
      if (!entry.transferSize && !entry.decodedBodySize) increment(target, 'zeroByteSizeCount');
      increment(target.initiators, INITIATORS.includes(entry.initiatorType) ? entry.initiatorType : 'other');
      let origin = 'unknown';
      if (typeof entry.name === 'string' && entry.name.length > URL_CHAR_CAP) omit('resourceOriginCap');
      else if (typeof entry.name === 'string') {
        try { const url = new win.URL(entry.name); origin = url.origin === 'null' ? 'opaque' : url.origin === win.location?.origin ? 'sameOrigin' : 'crossOrigin'; } catch { /* No URL retained. */ }
      }
      increment(target.origins, origin);
    }
    function loaf(entry) {
      const target = data.longAnimationFrames;
      addDuration(target, entry.duration); increment(target, 'blockingMs', entry.blockingDuration);
      const end = entry.startTime + entry.duration;
      if (entry.renderStart > 0) increment(target, 'renderMs', Math.min(entry.duration, Math.max(0, end - entry.renderStart)));
      if (entry.styleAndLayoutStart > 0) increment(target, 'styleLayoutMs', Math.min(entry.duration, Math.max(0, end - entry.styleAndLayoutStart)));
      const scripts = entry.scripts || [];
      const limit = Math.min(scripts.length, SCRIPT_ENTRY_CAP, SCRIPT_TOTAL_CAP - scriptsSeen);
      omit('scriptEntryCap', Math.max(0, scripts.length - SCRIPT_ENTRY_CAP));
      omit('scriptRecordingCap', Math.max(0, Math.min(scripts.length, SCRIPT_ENTRY_CAP) - limit));
      for (let i = 0; i < limit; i++) {
        scriptsSeen++;
        const script = scripts[i];
        const group = target.scripts.byInvoker[INVOKERS.includes(script.invokerType) ? script.invokerType : 'other'];
        for (const summary of [target.scripts, group]) {
          increment(summary, 'count'); increment(summary, 'totalMs', script.duration);
          increment(summary, 'forcedStyleLayoutMs', script.forcedStyleAndLayoutDuration); increment(summary, 'pauseMs', script.pauseDuration);
        }
      }
    }
    function event(entry) {
      const group = data.events.byType[EVENTS.includes(entry.name) ? entry.name : 'other'];
      const processing = num(entry.processingEnd - entry.processingStart);
      for (const target of [data.events, group]) {
        addDuration(target, entry.duration); increment(target, 'processingMs', processing); target.maxProcessingMs = Math.max(target.maxProcessingMs, processing);
      }
    }
    function shift(entry) {
      increment(data.layoutShifts, 'count'); increment(data.layoutShifts, 'value', entry.value);
      if (entry.hadRecentInput === true) { increment(data.layoutShifts, 'recentInputCount'); increment(data.layoutShifts, 'recentInputValue', entry.value); }
    }
    function retainedContext() {
      for (const type of ['navigation', 'paint']) {
        support[type] = false;
        if (typeof perf?.getEntriesByType !== 'function') continue;
        try {
          const entries = perf.getEntriesByType(type);
          support[type] = entries.length > 0 || win.PerformanceObserver?.supportedEntryTypes?.includes(type) === true;
          omit('contextEntryCap', Math.max(0, entries.length - CONTEXT_CAP));
          for (let i = 0; i < Math.min(entries.length, CONTEXT_CAP); i++) {
            const entry = entries[i];
            if (entry.startTime >= start) continue;
            const context = data.preRecordingContext;
            if (type === 'navigation' && !context.navigation) {
              context.navigation = { durationMs: num(entry.duration), domInteractiveMs: num(entry.domInteractive), domContentLoadedMs: num(entry.domContentLoadedEventEnd), loadEventEndMs: num(entry.loadEventEnd), responseStartMs: num(entry.responseStart), responseEndMs: num(entry.responseEnd) };
              context.partialLoad = !(entry.loadEventEnd > 0);
            } else if (type === 'paint') {
              if (entry.name === 'first-paint') context.paints.firstPaintMs = num(entry.startTime);
              if (entry.name === 'first-contentful-paint') context.paints.firstContentfulPaintMs = num(entry.startTime);
            }
          }
        } catch { omit('observerErrors'); }
      }
    }
    function ownMutation(record) {
      if (typeof isOwnNode !== 'function') return false;
      try {
        if (isOwnNode(record.target)) return 'own';
        if (record.type === 'childList') {
          const added = record.addedNodes || [], removed = record.removedNodes || [];
          const length = added.length + removed.length;
          if (length > OWN_NODE_CAP) { omit('ownNodeCheckCap'); return 'skip'; }
          if (!length) return false;
          for (let i = 0; i < length; i++) if (!isOwnNode(i < added.length ? added[i] : removed[i - added.length])) return false;
          return 'own';
        }
      } catch { omit('ownCheckErrors'); return 'skip'; }
      return false;
    }
    function observeMutations() {
      support.mutation = false;
      if (!support.deadlineTimer || !doc || typeof win.MutationObserver !== 'function') return;
      let observer;
      try {
        observer = new win.MutationObserver(records => measure(() => {
          const limit = Math.min(records.length, ENTRY_CALLBACK_CAP, ENTRY_TOTAL_CAP - entriesSeen);
          omit('callbackEntryCap', Math.max(0, records.length - ENTRY_CALLBACK_CAP));
          omit('recordingEntryCap', Math.max(0, Math.min(records.length, ENTRY_CALLBACK_CAP) - limit));
          for (let i = 0; i < limit; i++) {
            entriesSeen++;
            const own = ownMutation(records[i]);
            if (own) { if (own === 'own') omit('ownMutations'); continue; }
            if (MUTATIONS.includes(records[i].type)) increment(data.mutations, records[i].type);
          }
        }));
        observer.observe(doc, { subtree: true, childList: true, attributes: true, characterData: true });
        observers.push(observer); support.mutation = true;
      } catch { if (observer) observer.disconnect(); omit('observerErrors'); }
    }
    function update(t) {
      const end = Math.min(t, start + DEADLINE_MS);
      data.elapsedMs = Math.max(0, end - start);
      data.hiddenMs = hiddenTotal + (hiddenStart === null ? 0 : Math.max(0, end - hiddenStart));
    }
    function snapshot() { return sanitize(finalSnapshot || { ...data, frames: gapSnapshot(frameGap), timerLag: gapSnapshot(timerGap) }); }
    function stop(reason) {
      if (data.state !== 'recording') return snapshot();
      const t = now(); update(t); data.state = 'stopped';
      data.stopReason = reason === 'deadline' || t >= start + DEADLINE_MS ? 'deadline' : 'manual';
      if (rafId !== undefined) win.cancelAnimationFrame(rafId);
      if (timerId !== undefined) win.clearTimeout(timerId);
      if (deadlineId !== undefined) win.clearTimeout(deadlineId);
      if (support.visibility) doc.removeEventListener('visibilitychange', visibility);
      data.omissions.stopQueueMayBeDiscarded = observers.length > 0;
      for (const observer of observers) observer.disconnect();
      observers.length = 0;
      finalSnapshot = snapshot();
      return snapshot();
    }
    function active(t) {
      if (data.state !== 'recording') return false;
      if (t >= start + DEADLINE_MS) { stop('deadline'); return false; }
      update(t); return true;
    }
    function measure(fn) {
      if (data.state !== 'recording') return;
      const t = now();
      if (!active(t)) return;
      try { fn(t); } finally { data.collectionWorkMs = num(data.collectionWorkMs + Math.max(0, now() - t)); }
    }
    function visibility() {
      measure(t => {
        if (hidden) hiddenTotal += Math.max(0, t - hiddenStart);
        hidden = doc.hidden; hiddenStart = hidden ? t : null;
        frameLast = null; timerLast = t; update(t);
      });
    }
    function frame() {
      measure(t => { if (!hidden && frameLast !== null) addGap(frameGap, t - frameLast); frameLast = hidden ? null : t; });
      if (data.state === 'recording') rafId = win.requestAnimationFrame(frame);
    }
    function timer() {
      measure(t => { if (!hidden) addGap(timerGap, Math.max(0, t - timerLast - TIMER_MS)); timerLast = t; });
      if (data.state === 'recording') timerId = win.setTimeout(timer, TIMER_MS);
    }
    function destroy() {
      stop(); data.state = 'destroyed';
      finalSnapshot.state = 'destroyed';
      frameGap = null; timerGap = null;
      win = null; perf = null; doc = null; isOwnNode = undefined;
    }
    if (support.visibility) doc.addEventListener('visibilitychange', visibility);
    if (support.raf) rafId = win.requestAnimationFrame(frame);
    if (support.timer) timerId = win.setTimeout(timer, TIMER_MS);
    if (support.deadlineTimer) deadlineId = win.setTimeout(() => stop('deadline'), DEADLINE_MS);
    observe('longtask', longtask);
    observe('resource', resource);
    observe('long-animation-frame', loaf);
    observe('event', event);
    observe('layout-shift', shift);
    measure(() => { retainedContext(); observeMutations(); });
    return { snapshot, stop, destroy };
  }
  const api = { create, sanitize };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.JiraTrimDiagnosticsPerformance = api;
})(typeof globalThis === 'object' ? globalThis : this);
