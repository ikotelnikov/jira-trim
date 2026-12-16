'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const modulePath = path.resolve(__dirname, '../../extension/diagnostics-performance.js');
// Missing producer is an assertion failure, not a require/import exception.
const producer = fs.existsSync(modulePath) ? require(modulePath) : {};
function mockedWindow(types = []) {
  let time = 0, serial = 0;
  const timers = new Map(), frames = new Map(), listeners = new Map(), observers = [];
  const document = { hidden: false, addEventListener: (type, cb) => listeners.set(type, cb), removeEventListener: type => listeners.delete(type) };
  class PerformanceObserver {
    static supportedEntryTypes = types;
    constructor(cb) { this.cb = cb; this.disconnected = false; observers.push(this); }
    observe(options) { this.options = options; }
    disconnect() { this.disconnected = true; }
    takeRecords() { throw new Error('must not drain observer queues'); }
  }
  const win = { document, PerformanceObserver, location: { origin: 'https://synthetic.invalid' }, URL,
    performance: { now: () => time, getEntriesByType: () => [] },
    setTimeout: (cb, delay) => { timers.set(++serial, { cb, at: time + delay }); return serial; },
    clearTimeout: id => timers.delete(id),
    requestAnimationFrame: cb => { frames.set(++serial, cb); return serial; }, cancelAnimationFrame: id => frames.delete(id) };
  return { win, timers, frames, listeners, observers,
    at(value) { time = value; },
    tick(value) { time = value; const ready = [...timers].filter(([, t]) => t.at <= time); for (const [id, t] of ready) { if (timers.delete(id)) t.cb(); } },
    frame(value) { time = value; const ready = [...frames]; frames.clear(); for (const [, cb] of ready) cb(value); },
    hidden(value, at) { time = at; document.hidden = value; listeners.get('visibilitychange')?.(); },
    emit(type, entries) { const observer = observers.find(o => o.options?.type === type); assert.ok(observer, `observer ${type}`); observer.cb({ getEntries: () => entries }); }
  };
}
test('Node / worker import is inert and missing APIs are explicitly unsupported', () => {
  assert.equal(typeof producer.create, 'function', 'performance producer create must exist');
  assert.equal(typeof producer.sanitize, 'function');
  const context = { globalThis: {} };
  vm.runInNewContext(fs.readFileSync(modulePath, 'utf8'), context);
  assert.equal(typeof context.globalThis.JiraTrimDiagnosticsPerformance.create, 'function');
  const recording = producer.create({});
  const snapshot = recording.snapshot();
  assert.equal(snapshot.state, 'recording');
  assert.equal(snapshot.support.longtask, false);
  assert.equal(snapshot.longTasks, null);
  assert.equal(snapshot.frames, null);
  assert.deepEqual(recording.stop(), recording.stop());
  recording.destroy();
});
test('mocked: frames, foreground timer lag and visibility transitions exclude hidden gaps', () => {
  const env = mockedWindow();
  const recording = producer.create(env.win);
  env.frame(10); env.frame(30); env.frame(100);
  env.tick(120);
  env.hidden(true, 150); env.frame(2000); env.tick(2000);
  env.hidden(false, 2200); env.frame(2210); env.frame(2230); env.tick(2300);
  const snapshot = recording.snapshot();
  assert.equal(snapshot.frames.count, 3);
  assert.equal(snapshot.frames.maxMs, 70);
  assert.equal(snapshot.frames.over50msCount, 1);
  assert.equal(snapshot.hiddenMs, 2050);
  assert.equal(snapshot.timerLag.maxMs, 20);
  assert.equal(snapshot.elapsedMs, 2300);
  env.at(2400);
  assert.deepEqual(recording.snapshot(), snapshot, 'snapshot does not refresh clock or queues');
  snapshot.frames.count = 999;
  assert.equal(recording.snapshot().frames.count, 3);
  const final = recording.stop();
  assert.equal(final.elapsedMs, 2400);
  assert.equal(final.stopReason, 'manual');
  assert.equal(env.frames.size + env.timers.size + env.listeners.size, 0);
  env.frame(2500); env.tick(2600);
  assert.deepEqual(recording.snapshot(), final);
  assert.deepEqual(recording.stop(), final);
  recording.destroy(); recording.destroy();
  assert.equal(recording.snapshot().state, 'destroyed');
});
test('mocked: long tasks and new resources are bounded numeric summaries with no raw canaries', () => {
  const env = mockedWindow(['longtask', 'resource']);
  env.at(1000);
  const recording = producer.create(env.win);
  assert.equal(recording.snapshot().support.resource, true);
  assert.equal(recording.snapshot().support.event, false);
  assert.equal(recording.snapshot().events, null);
  assert.ok(env.observers.every(o => o.options.buffered === false));
  const canary = 'PRIVATE_CANARY_URL_FUNCTION_TARGET';
  env.at(1200);
  env.emit('longtask', [{ startTime: 1050, duration: 80, name: 'self', attribution: [{ containerId: canary }] },
    { startTime: 1100, duration: 60, name: canary, target: canary, sourceFunctionName: canary }]);
  env.emit('resource', [{ startTime: 999, duration: 20, name: 'https://synthetic.invalid/old' },
    { startTime: 1100, duration: 40, name: `https://synthetic.invalid/${canary}?secret=x`, initiatorType: 'fetch', transferSize: 120, encodedBodySize: 100, decodedBodySize: 200 },
    { startTime: 1150, duration: 10, name: `https://other.invalid/${canary}`, initiatorType: canary, transferSize: 0, decodedBodySize: 0 }]);
  const snapshot = recording.snapshot();
  assert.equal(snapshot.longTasks.count, 2);
  assert.equal(snapshot.longTasks.totalMs, 140);
  assert.equal(snapshot.longTasks.contexts.self, 1);
  assert.equal(snapshot.longTasks.contexts.unknown, 1);
  assert.equal(snapshot.resources.count, 2);
  assert.equal(snapshot.resources.origins.sameOrigin, 1);
  assert.equal(snapshot.resources.origins.crossOrigin, 1);
  assert.equal(snapshot.resources.initiators.other, 1);
  assert.equal(snapshot.resources.transferBytes, 120);
  assert.equal(snapshot.resources.zeroByteSizeCount, 1);
  assert.equal(snapshot.omissions.preRecordingEntries, 1);
  assert.ok(!JSON.stringify(snapshot).includes(canary));
  const final = recording.stop();
  assert.equal(final.omissions.stopQueueMayBeDiscarded, true);
  assert.equal(final.omissions.stopQueuePolicy, 'discard-unflushed');
  assert.ok(env.observers.every(o => o.disconnected));
  env.emit('longtask', [{ startTime: 1200, duration: 99, name: 'self' }]);
  assert.deepEqual(recording.snapshot(), final);
});
test('mocked: LoAF script types, event durations and shifts are closed summaries, not targets or functions', () => {
  const env = mockedWindow(['long-animation-frame', 'event', 'layout-shift']);
  const recording = producer.create(env.win);
  assert.equal(recording.snapshot().support.longAnimationFrame, true);
  assert.equal(env.observers.find(o => o.options.type === 'event').options.durationThreshold, 16);
  const canary = 'RAW_FUNCTION_TARGET_INVOKER_CANARY';
  env.at(300);
  env.emit('long-animation-frame', [{ startTime: 50, duration: 100, blockingDuration: 45, renderStart: 120, styleAndLayoutStart: 130,
    scripts: [{ duration: 60, forcedStyleAndLayoutDuration: 15, pauseDuration: 4, invokerType: 'event-listener', sourceURL: canary, sourceFunctionName: canary, invoker: canary },
      { duration: 10, forcedStyleAndLayoutDuration: 2, pauseDuration: 0, invokerType: canary }] }]);
  env.emit('event', [{ startTime: 200, duration: 40, processingStart: 202, processingEnd: 222, name: 'click', target: { id: canary }, key: canary },
    { startTime: 240, duration: 20, processingStart: 241, processingEnd: 250, name: canary }]);
  env.emit('layout-shift', [{ startTime: 250, duration: 0, value: 0.1, hadRecentInput: false, sources: [{ node: canary }] },
    { startTime: 260, duration: 0, value: 0.2, hadRecentInput: true }]);
  const snapshot = recording.snapshot();
  assert.equal(snapshot.longAnimationFrames.count, 1);
  assert.equal(snapshot.longAnimationFrames.blockingMs, 45);
  assert.equal(snapshot.longAnimationFrames.renderMs, 30);
  assert.equal(snapshot.longAnimationFrames.styleLayoutMs, 20);
  assert.equal(snapshot.longAnimationFrames.scripts.totalMs, 70);
  assert.equal(snapshot.longAnimationFrames.scripts.forcedStyleLayoutMs, 17);
  assert.equal(snapshot.longAnimationFrames.scripts.byInvoker['event-listener'].pauseMs, 4);
  assert.equal(snapshot.longAnimationFrames.scripts.byInvoker.other.count, 1);
  assert.equal(snapshot.events.count, 2);
  assert.equal(snapshot.events.processingMs, 29);
  assert.equal(snapshot.events.byType.click.count, 1);
  assert.equal(snapshot.events.byType.other.count, 1);
  assert.equal(snapshot.layoutShifts.count, 2);
  assert.equal(snapshot.layoutShifts.recentInputCount, 1);
  assert.ok(Math.abs(snapshot.layoutShifts.value - 0.3) < 1e-10);
  assert.ok(!JSON.stringify(snapshot).includes(canary));
  recording.destroy();
});
test('mocked: retained navigation/paint are labeled context and never read resource history', () => {
  const env = mockedWindow(); env.at(500);
  const reads = [];
  env.win.performance.getEntriesByType = type => {
    reads.push(type);
    if (type === 'resource') throw new Error('resource history is forbidden');
    if (type === 'navigation') return [{ name: 'PRIVATE_NAVIGATION_URL', startTime: 0, duration: 0, domInteractive: 90, domContentLoadedEventEnd: 110, loadEventEnd: 0, responseStart: 10, responseEnd: 20 }];
    return [{ name: 'first-paint', startTime: 120 }, { name: 'first-contentful-paint', startTime: 150 }, { name: 'PRIVATE_PAINT_NAME', startTime: 200 }];
  };
  const recording = producer.create(env.win);
  const snapshot = recording.snapshot();
  assert.deepEqual(reads, ['navigation', 'paint']);
  assert.equal(snapshot.preRecordingContext.label, 'retained-before-recording');
  assert.equal(snapshot.preRecordingContext.navigation.domInteractiveMs, 90);
  assert.equal(snapshot.preRecordingContext.partialLoad, true);
  assert.equal(snapshot.preRecordingContext.paints.firstContentfulPaintMs, 150);
  assert.ok(!JSON.stringify(snapshot).includes('PRIVATE_'));
  recording.stop(); assert.deepEqual(reads, ['navigation', 'paint']);
});
test('mocked: whole-document mutation counts ignore own UI without names, values or nodes', () => {
  const env = mockedWindow(); let observer;
  env.win.MutationObserver = class {
    constructor(cb) { this.cb = cb; observer = this; }
    observe(target, options) { assert.equal(target, env.win.document); this.options = options; }
    disconnect() { this.disconnected = true; }
    takeRecords() { throw new Error('no queue drain'); }
  };
  const own = {}, outside = { id: 'PRIVATE_DOM_CANARY', textContent: 'PRIVATE_DOM_CANARY' };
  const recording = producer.create(env.win, { isOwnNode: node => node === own });
  assert.deepEqual(observer.options, { subtree: true, childList: true, attributes: true, characterData: true });
  env.at(50);
  observer.cb([{ type: 'attributes', target: outside, attributeName: 'PRIVATE_DOM_CANARY', oldValue: 'PRIVATE_DOM_CANARY' },
    { type: 'characterData', target: outside }, { type: 'attributes', target: own },
    { type: 'childList', target: outside, addedNodes: [own], removedNodes: [] },
    { type: 'childList', target: outside, addedNodes: [outside], removedNodes: [] }]);
  const snapshot = recording.snapshot();
  assert.deepEqual(snapshot.mutations, { childList: 1, attributes: 1, characterData: 1 });
  assert.equal(snapshot.omissions.ownMutations, 2);
  assert.ok(!JSON.stringify(snapshot).includes('PRIVATE_DOM_CANARY'));
  recording.stop(); assert.equal(observer.disconnected, true);
});
test('mocked: caps preserve truncation reasons, first-512 p95 and destroyed final summaries', () => {
  const env = mockedWindow(['longtask', 'long-animation-frame']);
  const recording = producer.create(env.win);
  for (let i = 1; i <= 600; i++) env.frame(i * 2);
  let snapshot = recording.snapshot();
  assert.equal(snapshot.frames.sampledCount, 512);
  assert.equal(snapshot.frames.sampleOmittedCount, 87);
  assert.equal(snapshot.frames.p95Ms, 2);
  env.emit('longtask', Array.from({ length: 200 }, () => ({ startTime: 1, duration: 60, name: 'self' })));
  const scripts = Array.from({ length: 20 }, () => ({ duration: 1, invokerType: 'classic-script' }));
  for (let i = 0; i < 65; i++) env.emit('long-animation-frame', [{ startTime: 1, duration: 80, scripts }]);
  snapshot = recording.snapshot();
  assert.equal(snapshot.longAnimationFrames.scripts.count, 1024);
  assert.equal(snapshot.omissions.scriptEntryCap, 260);
  assert.equal(snapshot.omissions.scriptRecordingCap, 16);
  assert.equal(snapshot.omissions.callbackEntryCap, 72);
  for (let i = 0; i < 65; i++) env.emit('longtask', Array.from({ length: 128 }, () => ({ startTime: 1, duration: 60, name: 'self' })));
  snapshot = recording.snapshot();
  assert.equal(snapshot.longTasks.count + snapshot.longAnimationFrames.count, 8192);
  assert.ok(snapshot.omissions.recordingEntryCap > 0);
  const final = recording.stop();
  recording.destroy();
  assert.deepEqual(recording.snapshot().frames, final.frames, 'destroy releases samples, retaining final numeric summary');
  assert.doesNotThrow(() => env.emit('longtask', [{ startTime: 1, duration: 60 }]));
});
test('closed sanitizer reconstructs every level, clamps bounds and cannot retain arbitrary payload keys', () => {
  const raw = { state: 'PRIVATE_STATE', stopReason: 'PRIVATE_REASON', elapsedMs: Infinity, hiddenMs: -7,
    support: { raf: true, resource: true, longAnimationFrame: true, event: true, navigation: true, paint: true, visibility: true, PRIVATE_SUPPORT: true },
    frames: { count: 2.4, sampledCount: 90000, p95Ms: NaN, source: 'PRIVATE_FRAME' },
    resources: { count: 2e9, totalMs: -1, origins: { sameOrigin: 1, PRIVATE_ORIGIN: 8 }, initiators: { PRIVATE_INITIATOR: 1 }, name: 'PRIVATE_URL' },
    longAnimationFrames: { scripts: { byInvoker: { 'event-listener': { count: 1, sourceFunctionName: 'PRIVATE_FUNCTION' }, PRIVATE_INVOKER: {} } } },
    events: { byType: { click: { count: 1, target: 'PRIVATE_TARGET' }, PRIVATE_EVENT: {} } },
    preRecordingContext: { navigation: { name: 'PRIVATE_NAV', durationMs: 42 }, paints: { firstPaintMs: 'PRIVATE_PAINT' } },
    omissions: { recordingEntryCap: 4, stopQueueMayBeDiscarded: true, secret: 'PRIVATE_OMISSION' }, secret: 'PRIVATE_TOP' };
  const before = JSON.stringify(raw);
  const output = producer.sanitize(raw);
  assert.equal(JSON.stringify(raw), before, 'pure: source is not mutated');
  assert.equal(output.resources.count, 1e6);
  assert.equal(output.resources.totalMs, 0);
  assert.equal(output.frames.sampledCount, 512);
  assert.equal(output.frames.p95Ms, 0);
  assert.equal(output.state, 'stopped');
  assert.equal(output.preRecordingContext.paints.firstPaintMs, null);
  assert.equal(output.omissions.recordingEntryCap, 4);
  assert.equal(output.omissions.stopQueueMayBeDiscarded, true);
  assert.ok(!JSON.stringify(output).includes('PRIVATE_'));
  assert.deepEqual(producer.sanitize(output), output, 'closed policy is idempotent');
  assert.doesNotThrow(() => producer.sanitize(null));
});
test('mocked: numeric saturation and unknown own-node checks retain distinct omission reasons', () => {
  const env = mockedWindow(['resource']); let mutation;
  env.win.MutationObserver = class { constructor(cb) { mutation = cb; } observe() {} disconnect() {} };
  const recording = producer.create(env.win, { isOwnNode: () => false });
  env.at(50);
  env.emit('resource', [{ startTime: 1, duration: 1, name: 'data:text/plain,synthetic', transferSize: 1e15 }]);
  mutation([{ type: 'childList', target: {}, addedNodes: Array.from({ length: 33 }, () => ({})), removedNodes: [] }]);
  const snapshot = recording.snapshot();
  assert.equal(snapshot.resources.transferBytes, 1e12);
  assert.equal(snapshot.omissions.numericClampCount, 1);
  assert.equal(snapshot.omissions.ownNodeCheckCap, 1);
  assert.equal(snapshot.omissions.ownMutations, 0, 'unknown skipped check is not proven own UI');
  recording.destroy();
});
test('mocked: failed observe calls are unsupported and cleanup also releases late callback sources', () => {
  const env = mockedWindow(['longtask']);
  env.win.PerformanceObserver.prototype.observe = function () { throw new Error('unsupported in this context'); };
  const recording = producer.create(env.win);
  assert.equal(recording.snapshot().support.longtask, false);
  assert.equal(recording.snapshot().longTasks, null);
  assert.equal(recording.snapshot().omissions.observerErrors, 1);
  assert.ok(env.observers.every(o => o.disconnected));
  const frame = [...env.frames.values()][0];
  const visibility = env.listeners.get('visibilitychange');
  recording.destroy();
  assert.doesNotThrow(() => { frame(); visibility(); });
});
test('mocked: oversized resource names skip origin parsing with an explicit cap reason', () => {
  const env = mockedWindow(['resource']);
  let parsed = 0;
  env.win.URL = class { constructor() { parsed++; throw new Error('must not parse oversized resource name'); } };
  const recording = producer.create(env.win); env.at(20);
  env.emit('resource', [{ startTime: 1, duration: 1, name: 'https://synthetic.invalid/' + 'RAW_CANARY'.repeat(1000), initiatorType: 'img' }]);
  const snapshot = recording.snapshot();
  assert.equal(parsed, 0);
  assert.equal(snapshot.resources.origins.unknown, 1);
  assert.equal(snapshot.omissions.resourceOriginCap, 1);
  assert.ok(!JSON.stringify(snapshot).includes('RAW_CANARY'));
  recording.destroy();
});
test('mocked: absent deadline timer disables continuous collection rather than allowing an unbounded recording', () => {
  const env = mockedWindow(['longtask']);
  delete env.win.setTimeout; delete env.win.clearTimeout;
  const recording = producer.create(env.win);
  const snapshot = recording.snapshot();
  assert.equal(snapshot.support.deadlineTimer, false);
  assert.equal(snapshot.support.longtask, false);
  assert.equal(snapshot.support.raf, false);
  assert.equal(snapshot.support.visibility, false);
  assert.equal(env.frames.size + env.observers.length + env.listeners.size, 0);
  recording.destroy();
});
test('mocked: generic timeline getters do not claim unsupported navigation and paint APIs', () => {
  const env = mockedWindow();
  const recording = producer.create(env.win);
  assert.equal(recording.snapshot().support.navigation, false);
  assert.equal(recording.snapshot().support.paint, false);
  assert.equal(recording.snapshot().preRecordingContext.paints, null);
  recording.destroy();
});
test('mocked: internal deadline is fixed at 30000ms and guards late callbacks', () => {
  const env = mockedWindow();
  const recording = producer.create(env.win, { duration: 90000 });
  env.frame(10); env.frame(20);
  env.frame(35000);
  assert.equal(recording.snapshot().state, 'stopped');
  assert.equal(recording.snapshot().elapsedMs, 30000);
  assert.equal(recording.snapshot().frames.count, 1);
  assert.equal(recording.snapshot().stopReason, 'deadline');
  assert.equal(env.frames.size + env.timers.size + env.listeners.size, 0);
  const second = mockedWindow();
  const deadlineRecording = producer.create(second.win);
  second.tick(30000);
  assert.equal(deadlineRecording.snapshot().stopReason, 'deadline');
});
