'use strict';
// Actual Chrome extension API tests. Artificial loopback grants, synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const {chromium} = require('@playwright/test');
const sourcePath = path.resolve(__dirname, '../../extension/diagnostics-debugger.js');

test('real chrome.debugger: stopped fixture → original MAIN listeners → complete loaded sources; negative boundaries and detach', {timeout: 90000}, async t => {
  const dir = await fs.mkdtemp(path.join(process.env.TMPDIR || os.tmpdir(), 'diagnostics-debugger-browser-'));
  let context; const requests = []; let base, cdn;
  const direct = "'use strict';\nfunction direct(e) { /* SYNTHETIC_DIRECT_SOURCE */ }\ndocument.getElementById('target').addEventListener('click', direct);\n";
  const delegated = "'use strict';\nfunction delegated(e) { /* SYNTHETIC_DELEGATED_SOURCE */ }\nfunction doc(e) { /* SYNTHETIC_DOCUMENT_SOURCE */ }\ndocument.getElementById('root').addEventListener('click', delegated);\ndocument.addEventListener('keydown', doc);\n";
  const cdnCode = "document.getElementById('target').addEventListener('pointerdown',function cdnHandler(){/* SYNTHETIC_CDN_SOURCE */});\n";
  const serve = (req, res) => {
    requests.push(req.headers.host + req.url);
    res.setHeader('content-type', req.url.includes('.js') ? 'application/javascript' : 'text/html');
    const files = {'/direct.js?exact=1': direct, '/delegated.js': delegated, '/cdn.js?literal=2': cdnCode,
      '/unused.js': "/* SYNTHETIC_UNUSED_MUST_NOT_EXPORT */ document.getElementById('nested').addEventListener('click',function nestedUnrelated(){});document.getElementById('unrelated').addEventListener('click',function unrelated(){});new Worker('/worker.js');",
      '/worker.js': "self.addEventListener('message',function worker(){/* SYNTHETIC_WORKER_MUST_NOT_EXPORT */});",
      '/frame.html': '<script src="/frame.js"></script>',
      '/frame.js': "document.addEventListener('click',function frame(){/* SYNTHETIC_IFRAME_MUST_NOT_EXPORT */});"};
    res.end(files[req.url] || `<!doctype html><html><head><title>Synthetic source fixture</title></head><body><main id="root"><section><button id="target"><span id="nested">Synthetic</span></button></section></main><button id="unrelated">Unrelated synthetic</button><input value="SYNTHETIC_DOM_VALUE_MUST_NOT_EXPORT"><iframe src="/frame.html"></iframe><script src="/direct.js?exact=1"></script><script src="/delegated.js"></script><script src="${cdn}/cdn.js?literal=2"></script><script src="/unused.js"></script><script type="application/json" src="/nonexecuted.js">{"secret":"SYNTHETIC_CONFIG_MUST_NOT_EXPORT"}</script><script>document.getElementById('target').addEventListener('focus',function inline(){/* SYNTHETIC_INLINE_MUST_NOT_EXPORT */}); eval("document.getElementById('target').addEventListener('blur',function evaluated(){/* SYNTHETIC_EVAL_MUST_NOT_EXPORT */});\\n//# sourceURL="+location.origin+"/direct.js?exact=1");</script></body></html>`);
  };
  const server = http.createServer(serve), cdnServer = http.createServer(serve);
  const listen = s => new Promise((resolve, reject) => { s.once('error', reject); s.listen(0, '127.0.0.1', resolve); });
  try {
    await listen(cdnServer); cdn = 'http://127.0.0.1:' + cdnServer.address().port;
    await listen(server); base = 'http://127.0.0.1:' + server.address().port;
    const ext = path.join(dir, 'own'), foreign = path.join(dir, 'foreign');
    await fs.mkdir(ext); await fs.mkdir(foreign);
    await fs.copyFile(sourcePath, path.join(ext, 'diagnostics-debugger.js'));
    await fs.writeFile(path.join(ext, 'manifest.json'), JSON.stringify({manifest_version: 3, name: 'Same source test name', version: '0.0.1', permissions: ['debugger', 'scripting', 'tabs'], host_permissions: [base + '/*'], background: {service_worker: 'worker.js'}}));
    await fs.writeFile(path.join(ext, 'worker.js'), `importScripts('diagnostics-debugger.js');
globalThis.testState={domEvents:0, nativeDetachEvents:0, sameNameWorlds:0, commands:[], measured:true, stopped:false, authorized:true, forcePause:false, holdSource:false, sourceHeld:false};
chrome.debugger.onDetach.addListener(()=>{testState.nativeDetachEvents++;});
const nativeAdd=chrome.debugger.onEvent.addListener.bind(chrome.debugger.onEvent), nativeRemove=chrome.debugger.onEvent.removeListener.bind(chrome.debugger.onEvent), wrappers=new Map();
chrome.debugger.onEvent.addListener=f=>{const wrapped=(s,m,p)=>{if(m.startsWith('DOM.'))testState.domEvents++; if(m==='Runtime.executionContextCreated'&&p.context.name==='Same source test name'&&p.context.auxData?.type==='isolated')testState.sameNameWorlds++; f(s,m,p);};wrappers.set(f,wrapped);nativeAdd(wrapped);};
chrome.debugger.onEvent.removeListener=f=>{nativeRemove(wrappers.get(f)||f);wrappers.delete(f);};
const nativeCommand=chrome.debugger.sendCommand.bind(chrome.debugger), nativeAttach=chrome.debugger.attach.bind(chrome.debugger);
chrome.debugger.attach=async(...args)=>{if(testState.measured||!testState.stopped)throw Error('MEASUREMENT_NOT_STOPPED');return nativeAttach(...args);};
chrome.debugger.sendCommand=async(target,method,params)=>{testState.commands.push(method);if(method==='Runtime.evaluate')testState.lastEvaluate=params;const response=await nativeCommand(target,method,params);if(method==='Debugger.enable'&&testState.forcePause){await nativeCommand(target,'Debugger.pause');await nativeCommand(target,'Runtime.evaluate',testState.lastEvaluate);}if(method==='Debugger.getScriptSource'&&testState.holdSource){testState.sourceHeld=true;await new Promise(resolve=>globalThis.releaseSource=resolve);}return response;};
globalThis.collector=JiraTrimDiagnosticsDebugger.create(chrome,{authorize:async()=>testState.authorized&&testState.stopped&&!testState.measured});`);
    await fs.writeFile(path.join(foreign, 'manifest.json'), JSON.stringify({manifest_version: 3, name: 'Same source test name', version: '0.0.1', content_scripts: [{matches: [base + '/*'], js: ['foreign.js'], run_at: 'document_idle'}]}));
    await fs.writeFile(path.join(foreign, 'foreign.js'), "document.getElementById('target')?.addEventListener('click',function foreign(){/* SYNTHETIC_EXTENSION_MUST_NOT_EXPORT */});");
    context = await chromium.launchPersistentContext(path.join(dir, 'profile'), {headless: true, channel: 'chromium', ...(process.env.CHROMIUM_PATH || process.env.CHROME_EXECUTABLE ? {executablePath: process.env.CHROMIUM_PATH || process.env.CHROME_EXECUTABLE} : {}), args: ['--no-sandbox', '--disable-extensions-except=' + ext + ',' + foreign, '--load-extension=' + ext + ',' + foreign]});
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', {timeout: 15000});
    const page = await context.newPage(); await page.goto(base + '/fixture.html'); await page.waitForLoadState('networkidle');
    const tabId = await worker.evaluate(async url => (await chrome.tabs.query({})).find(t => t.url === url).id, page.url());
    const prepare = async () => await worker.evaluate(async ({tabId, url}) => {
      const r = {tabId, navigationEpoch: 0, documentToken: 'a'.repeat(32), recordingToken: 'b'.repeat(32), nonce: 'c'.repeat(32), markRevision: 1, consentRevision: 2, markIds: [1]};
      const [{documentId}] = await chrome.scripting.executeScript({target: {tabId, frameIds: [0]}, world: 'ISOLATED', func: (r, url) => {
        const originalDocument = new WeakRef(document), selected = document.getElementById('target'), selectedRef = new WeakRef(selected), refs = [{index: 0, ref: selectedRef, kind: 'target', depth: 0}];
        let parent = selected.parentElement;
        for (let i = 1; parent && i <= 4; i++, parent = parent.parentElement) refs.push({index: i, ref: new WeakRef(parent), kind: 'ancestor', depth: i});
        refs.push({index: 5, ref: originalDocument, kind: 'document', depth: 0});
        const valid = (token, nonce, mr, cr) => {
          const node = selectedRef.deref();
          return token === r.recordingToken && nonce === r.nonce && mr === r.markRevision && cr === r.consentRevision && originalDocument.deref() === document && location.href === url && node?.isConnected && node.ownerDocument === document && refs.every(x => {const a=x.ref.deref();return a?.isConnected&&(a===document||a===node||a.contains(node));});
        };
        Object.defineProperty(globalThis, '__jiraTrimDiagnosticsBridgeV2', {enumerable: false, value: Object.freeze({
          inspect(token, nonce, mr, cr) { if (!valid(token, nonce, mr, cr)) return {ok:false}; const scripts = Array.from(document.scripts).filter(s => s.hasAttribute('src') && (!s.type || ['text/javascript','application/javascript','module'].includes(s.type))).map(s => s.src).filter(s=>/^https?:/.test(s)&&s.length<=4096); return {ok:true, markIds:[1], scopes:refs.map(x=>({markId:1,index:x.index,kind:x.kind,depth:x.depth})), scripts:scripts.slice(0,512), inventoryTruncated:scripts.length>512}; },
          node(token, nonce, mr, cr, markId, index) { return valid(token,nonce,mr,cr)&&markId===1 ? refs.find(x=>x.index===index)?.ref.deref()||null : null; }
        })});
      }, args: [r, url]});
      return {...r, documentId};
    }, {tabId, url: page.url()});
    const req = await prepare();
    const detached = async () => assert.equal(await worker.evaluate(async tabId => {try {await chrome.debugger.sendCommand({tabId}, 'Runtime.disable'); return false;} catch {return true;}}, tabId), true, 'readback proves own debugger detached');
    assert.deepEqual(await worker.evaluate(() => ({busy:collector.busy, events:chrome.debugger.onEvent.hasListeners(), commands:testState.commands.length})), {busy:false,events:false,commands:0});
    await detached(); t.diagnostic('synthetic measurement has no extension debugger attachment');
    const whileMeasuring=await worker.evaluate(r=>collector.collect(r),req);
    assert.equal(whileMeasuring.code,'NOT_AUTHORIZED');assert.deepEqual(whileMeasuring.items,[]);await detached();
    const originalHTML=await page.locator('#target').evaluate(n=>n.outerHTML);
    await worker.evaluate(() => {testState.measured=false;testState.stopped=true;});
    const before = requests.length;
    const report = await worker.evaluate(r => collector.collect(r), req);
    assert.equal(report.ok, true, JSON.stringify(report));
    assert.deepEqual(report.items.map(i=>i.code).sort(), [direct,delegated,cdnCode].sort());
    assert.ok(report.items.find(i=>i.code===direct).links.some(l=>l.kind==='target'&&l.event==='click'));
    assert.ok(report.items.find(i=>i.code===delegated).links.some(l=>l.kind==='ancestor'&&l.depth===2));
    assert.ok(report.items.find(i=>i.code===delegated).links.some(l=>l.kind==='document'&&l.event==='keydown'));
    assert.ok(report.items.every(i=>i.bytes===Buffer.byteLength(i.code)));
    assert.equal(await page.locator('#target').evaluate(n=>n.outerHTML),originalHTML,'collector performs no DOM writes');
    const state = await worker.evaluate(()=>testState);
    assert.equal(state.domEvents,0); assert.ok(state.sameNameWorlds>=4); assert.ok(state.commands.length<400);
    assert.equal(state.nativeDetachEvents,0,'successful native own API detach must not be modeled as canceled_by_user');
    assert.equal(JSON.stringify(report).includes(base), false); assert.equal(JSON.stringify(report).includes(cdn),false);
    assert.equal(JSON.stringify(report).includes('MUST_NOT_EXPORT'),false);
    await detached();
    t.diagnostic('native successful own API detach emits zero onDetach events; actual command readback rejects as not attached');
    t.diagnostic('direct + ancestor + document + cross-origin CDN complete loaded sources; same-name foreign world and inline/eval/frame/worker/unlinked excluded; zero DOM events');
    const wrong = await worker.evaluate(r=>collector.collect({...r,nonce:'d'.repeat(32)}),req); assert.equal(wrong.ok,false); assert.deepEqual(wrong.items,[]); await detached();
    const subscriber = await worker.evaluate(async r=>{const f=()=>{};chrome.debugger.onEvent.addListener(f);try{return await collector.collect(r);}finally{chrome.debugger.onEvent.removeListener(f);}},req); assert.equal(subscriber.code,'SUBSCRIBER_CONFLICT');await detached();
    const paused = await worker.evaluate(async r=>{testState.forcePause=true;try{return await collector.collect(r);}finally{testState.forcePause=false;}},req); assert.equal(paused.code,'PAUSED');assert.deepEqual(paused.items,[]);await waitWorker(()=>!collector.busy);await detached();
    async function waitWorker(predicate) {
      for(let i=0;i<200;i++){if(await worker.evaluate(predicate))return;await new Promise(r=>setTimeout(r,10));}
      assert.fail('bounded worker state gate did not settle');
    }
    await waitWorker(()=>!collector.busy);
    {
      await worker.evaluate(()=>{testState.holdSource=true;testState.sourceHeld=false;});
      const pending=worker.evaluate(r=>collector.collect(r),req);await waitWorker(()=>testState.sourceHeld);
      await worker.evaluate(()=>{testState.authorized=false;collector.cancel();});
      const cancelled=await pending;assert.equal(cancelled.code,'CANCELLED');assert.deepEqual(cancelled.items,[]);
      assert.equal(await worker.evaluate(()=>collector.busy),true,'held response keeps admission fenced');
      await worker.evaluate(()=>{testState.holdSource=false;releaseSource();});await waitWorker(()=>!collector.busy);await detached();
      await worker.evaluate(()=>{testState.authorized=true;});
      t.diagnostic('actual attachment with artificially held completed-source delivery: consent cancel discards bytes, fences until late settlement, verifies detached');
    }
    await page.evaluate(()=>{const n=document.getElementById('target');n.id='original-renamed';const d=document.createElement('button');d.id='target';n.before(d);});
    const original = await worker.evaluate(r=>collector.collect(r),req);assert.equal(original.ok,true);assert.ok(original.items.some(i=>i.code===direct));await detached();
    await page.locator('#original-renamed').evaluate(n=>n.remove());
    const stale = await worker.evaluate(r=>collector.collect(r),req);assert.equal(stale.ok,false);assert.deepEqual(stale.items,[]);await detached();
    assert.equal(requests.length,before,'no script source refetch');
    await page.reload();await page.waitForLoadState('networkidle');
    const navigated=await worker.evaluate(r=>collector.collect(r),req);assert.equal(navigated.ok,false);assert.deepEqual(navigated.items,[]);await detached();
    const freshRequest=await prepare();
    await worker.evaluate(()=>{testState.holdSource=true;testState.sourceHeld=false;});
    const closedPending=worker.evaluate(r=>collector.collect(r),freshRequest);await waitWorker(()=>testState.sourceHeld);
    await page.close();const closed=await closedPending;assert.equal(closed.code,'DETACHED');assert.deepEqual(closed.items,[]);
    await worker.evaluate(()=>{testState.holdSource=false;releaseSource();});await waitWorker(()=>!collector.busy);await detached();
    assert.equal(await worker.evaluate(()=>collector.busy),false);
    t.diagnostic('actual target tab close delivers Chrome onDetach during artificially held source completion; stale output suppressed and ownership released');
    t.diagnostic('wrong nonce, subscriber contention, forced actual pause/resume, original-vs-decoy, disconnection, same-URL navigation all safe and detached; no source refetch');
    if (process.env.DIAGNOSTICS_BROWSER_ARTIFACT) await fs.writeFile(process.env.DIAGNOSTICS_BROWSER_ARTIFACT, JSON.stringify({synthetic:true,artificialHostGrant:true,commandsVia:'actual chrome.debugger',chrome:context.browser().version(),report,paused,stale,navigated,domEvents:state.domEvents,commands:state.commands},null,2));
  } finally {
    await context?.close();
    await Promise.all([new Promise(r=>server.close(r)),new Promise(r=>cdnServer.close(r))]);
    await fs.rm(dir,{recursive:true,force:true});
  }
});
