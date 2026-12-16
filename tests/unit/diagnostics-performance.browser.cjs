'use strict';
// Actual full-Chromium, synthetic loopback page; not an unpacked-extension or real Jira claim.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const producerPath = path.resolve(__dirname, '../../extension/diagnostics-performance.js');
const executablePath = process.env.CHROMIUM_PATH || process.env.CHROME_PATH;
async function fixture(run) {
  const server = http.createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    if (request.url === '/') {
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><meta charset="utf-8"><title>Synthetic performance fixture</title><button id="RAW_TARGET_CANARY">Synthetic button</button><input value="RAW_VALUE_CANARY"><div id="own">Diagnostic UI fixture</div>');
    } else { response.setHeader('Content-Type', 'text/plain'); response.end('Synthetic resource'); }
  });
  let browser;
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    browser = await chromium.launch({ channel: 'chromium', headless: true,
      ...(executablePath ? { executablePath } : {}), args: ['--no-sandbox'] });
    const page = await browser.newPage();
    page.on('pageerror', error => console.error('Synthetic page error:', error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await run(page, browser);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
test('actual Chromium: module import and idle page install no observers or timers', { timeout: 20000 }, async () => {
  await fixture(async page => {
    await page.evaluate(() => {
      window.installs = { performance: 0, mutation: 0, timer: 0, raf: 0 };
      for (const [name, key] of [['PerformanceObserver', 'performance'], ['MutationObserver', 'mutation']]) {
        const Original = window[name];
        window[name] = new Proxy(Original, { construct(target, args) { window.installs[key]++; return Reflect.construct(target, args); } });
      }
      for (const [name, key] of [['setTimeout', 'timer'], ['requestAnimationFrame', 'raf']]) {
        const original = window[name];
        window[name] = function (...args) { window.installs[key]++; return original.apply(window, args); };
      }
    });
    // Evaluate directly: addScriptTag initializes Playwright's own MutationObserver.
    await page.evaluate(fs.readFileSync(producerPath, 'utf8'));
    assert.deepEqual(await page.evaluate(() => window.installs), { performance: 0, mutation: 0, timer: 0, raf: 0 });
    await page.waitForTimeout(150);
    assert.deepEqual(await page.evaluate(() => window.installs), { performance: 0, mutation: 0, timer: 0, raf: 0 });
    assert.equal(await page.evaluate(() => typeof JiraTrimDiagnosticsPerformance.sanitize), 'function');
  });
});
test('actual Chromium: enabled recording observes real long tasks and new resource, excludes canaries and freezes on stop', { timeout: 20000 }, async () => {
  await fixture(async (page, browser) => {
    await page.addScriptTag({ path: producerPath });
    await page.evaluate(async () => { await (await fetch('/before-RESOURCE_URL_CANARY')).arrayBuffer(); });
    await page.waitForTimeout(100);
    await page.evaluate(() => {
      const own = document.getElementById('own');
      window.recording = JiraTrimDiagnosticsPerformance.create(window, { isOwnNode: node => node === own || own.contains(node) });
    });
    const initial = await page.evaluate(() => recording.snapshot());
    assert.equal(initial.resources.count, 0, 'no pre-recording resource history');
    await page.evaluate(async () => {
      await (await fetch('/during-RESOURCE_URL_CANARY?secret=RAW_QUERY_CANARY')).arrayBuffer();
      document.getElementById('own').setAttribute('data-private', 'RAW_OWN_CANARY');
      document.getElementById('RAW_TARGET_CANARY').setAttribute('data-private', 'RAW_ATTRIBUTE_CANARY');
      requestAnimationFrame(function RAW_FUNCTION_CANARY() {
        const end = performance.now() + 130;
        while (performance.now() < end) { /* Synthetic main-thread work, not CPU attribution. */ }
      });
    });

    await page.waitForFunction(() => recording.snapshot().longTasks.count > 0 && recording.snapshot().resources.count > 0, null, { timeout: 5000 });
    const measured = await page.evaluate(() => recording.snapshot());
    assert.ok(measured.longTasks.maxMs >= 50, 'actual browser long task over 50ms');
    assert.ok(measured.resources.origins.sameOrigin >= 1);
    assert.ok(measured.mutations.attributes >= 1);
    assert.ok(measured.omissions.ownMutations >= 1);
    const final = await page.evaluate(() => recording.stop());
    await page.evaluate(async () => {
      await (await fetch('/after-RESOURCE_URL_CANARY')).arrayBuffer();
      document.body.appendChild(document.createTextNode('RAW_TEXT_AFTER_STOP_CANARY'));
      const end = performance.now() + 100;
      while (performance.now() < end) { /* Exercise a new real task after stop. */ }
    });
    await page.waitForTimeout(200);
    assert.deepEqual(await page.evaluate(() => recording.snapshot()), final, 'post-stop resource, DOM and long task cannot change data');
    assert.deepEqual(await page.evaluate(() => recording.stop()), final, 'idempotent final snapshot');
    assert.ok(!JSON.stringify(final).includes('CANARY'));
    assert.ok(!JSON.stringify(final).includes('127.0.0.1'));
    assert.deepEqual(await page.evaluate(() => JiraTrimDiagnosticsPerformance.sanitize(recording.snapshot())), final);
    await page.evaluate(() => recording.destroy());
    assert.equal(await page.evaluate(() => recording.snapshot().state), 'destroyed');
    console.log(JSON.stringify({ evidence: 'actual Chromium synthetic page; no real Jira/backend claim', browser: browser.version(),
      longTasks: final.longTasks.count, longTaskMaxMs: final.longTasks.maxMs, resources: final.resources.count,
      loaf: final.longAnimationFrames?.count ?? null, stoppedState: final.state, rawCanariesExcluded: true }));
  });
});
