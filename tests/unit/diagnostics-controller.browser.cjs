'use strict';
// Actual full Chromium synthetic DOM integration with production Controller,
// Panel, Targets, Performance and Policy. Legacy/runtime adapters are MOCKED.
// This is NOT unpacked MV3, debugger ownership or native permission coverage.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {chromium}=require('@playwright/test');
const P='JIRA_TRIM_SESSION_';
async function fixture(run){
  const server=http.createServer((req,res)=>{res.setHeader('content-type','text/html; charset=utf-8');res.end(`<!doctype html><html lang="en"><title>Synthetic controller integration</title><style>body{font:15px system-ui;margin:30px;background:#f7f8fa}main{max-width:900px;margin:auto}article{padding:20px;background:white}button{padding:20px}#gap{height:80px;border:1px dashed #888;margin:20px}</style><header>SYNTHETIC MODULE INTEGRATION · mocked legacy/runtime · not unpacked MV3</header><main><h1>Synthetic workspace</h1><article><section data-testid="work-item-field.rich-text.customfield_000123.unpinned-field"><div id="unsafe:r42"><button id="expand" aria-expanded="false">Expand</button></div><div id="gap">Illustrative gap</div><textarea id="native">PRIVATE_VALUE_CANARY</textarea></section></article></main><script>window.activations=0;document.querySelector('#expand').onclick=e=>{activations++;e.currentTarget.setAttribute('aria-expanded','true')};const attach=Element.prototype.attachShadow;Element.prototype.attachShadow=function(o){const s=attach.call(this,o);window.closedRoot=s;return s};</script></html>`);});
  let browser;
  try{
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
    const executablePath=process.env.CHROMIUM_PATH||process.env.CHROME_PATH;
    browser=await chromium.launch({channel:'chromium',headless:true,...(executablePath?{executablePath}:{}),args:['--no-sandbox']});
    const page=await browser.newPage({viewport:{width:1280,height:1000}});const pageErrors=[];page.on('pageerror',error=>pageErrors.push(error.message));await page.goto(`http://127.0.0.1:${server.address().port}/`);
    for(const file of ['core','dom','diagnostics-performance','diagnostics-policy','diagnostics-targets','diagnostics-panel','diagnostics-controller'])await page.addScriptTag({path:path.resolve(__dirname,'../../extension/'+file+'.js')});
    await page.evaluate(()=>{
      window.calls=[];window.metrics={perf:0,targets:0,starts:0,stops:0,reads:0,snapshots:0,serializations:0,countdowns:0};window.liveTimers=new Set();window.liveObservers=new Set();window.liveFrames=new Set();
      const stringify=JSON.stringify;JSON.stringify=function(value,...args){if(Array.isArray(value?.nodes))metrics.serializations++;return stringify.call(this,value,...args)};
      const st=setTimeout.bind(window),ct=clearTimeout.bind(window),si=setInterval.bind(window),ci=clearInterval.bind(window),raf=requestAnimationFrame.bind(window),caf=cancelAnimationFrame.bind(window);
      window.setTimeout=(fn,ms,...args)=>{let id=st(()=>{liveTimers.delete(id);fn(...args)},ms);liveTimers.add(id);return id};window.clearTimeout=id=>{liveTimers.delete(id);ct(id)};
      window.setInterval=(fn,ms,...args)=>{const id=si(()=>{if(ms===250)metrics.countdowns++;fn(...args)},ms);liveTimers.add(id);return id};window.clearInterval=id=>{liveTimers.delete(id);ci(id)};
      window.requestAnimationFrame=fn=>{let id=raf(t=>{liveFrames.delete(id);fn(t)});liveFrames.add(id);return id};window.cancelAnimationFrame=id=>{liveFrames.delete(id);caf(id)};
      for(const name of ['MutationObserver','PerformanceObserver']){const Native=window[name];window[name]=class extends Native{observe(...args){const result=super.observe(...args);liveObservers.add(this);return result}disconnect(){liveObservers.delete(this);return super.disconnect()}};}
      for(const [name,count] of [['JiraTrimDiagnosticsPerformance','perf'],['JiraTrimDiagnosticsTargets','targets']]){const original=window[name];window[name]={...original,create(...args){metrics[count]++;const producer=original.create(...args);return count==='targets'?{...producer,snapshot(){metrics.snapshots++;return producer.snapshot()}}:producer}};}
      const panel=JiraTrimDiagnosticsPanel;window.JiraTrimDiagnosticsPanel={...panel,create(...args){const dock=panel.create(...args);return {...dock,render(state){window.renderedMarks=state.marks;return dock.render(state)}}}};
      window.context={allowed:true,url:location.href,target:{documentToken:'a'.repeat(32),navigationEpoch:0},editorOpen:false};
      window.legacyActive=false;window.legacyReport=null;window.legacyHooks=null;window.holdBind=false;window.holdReview=false;
      const own=node=>{try{return node.id==='jira-trim-diagnostics-root'||node.getRootNode()===window.closedRoot||!!node.closest?.('#jira-trim-diagnostics-root')}catch{return false}};
      window.controller=JiraTrimDiagnosticsController.create(window,{
        getContext:()=>context,isOwnNode:own,manifestVersion:'0.4.0',
        startLegacy(options){metrics.starts++;legacyHooks=options;legacyActive=true;legacyReport={reason:'recording',state:{allowed:true,mode:'compact'},stats:{applies:0},secret:'PRIVATE_VALUE_CANARY'};options.onSampleCost(1.25);return {recordingToken:options.recordingToken}},
        stopLegacy(reason){metrics.stops++;if(!legacyActive)return;legacyActive=false;legacyReport.reason=reason;if(reason)legacyHooks.onFinish(reason)},
        readLegacy(){metrics.reads++;return legacyReport},
        async send(message){
          calls.push(structuredClone(message));
          if(message.type.endsWith('_BIND')){
            window.bindFence=controller.handle({type:'JIRA_TRIM_SESSION_FENCE',protocolVersion:2,capture:message.capture});
            if(holdBind)return await new Promise(resolve=>window.releaseBind=resolve);
          }
          if(message.type.endsWith('_COLLECT')){
            window.collectionFence=controller.handle({type:'JIRA_TRIM_SESSION_FENCE',protocolVersion:2,capture:message.capture});
            window.bridgeResult=__jiraTrimDiagnosticsBridgeV2.inspect(message.capture.recordingToken,message.nonce,message.markRevision,message.consentRevision);
            window.collectedReport=controller.handle({type:'JIRA_TRIM_SESSION_REPORT',protocolVersion:2,capture:message.capture});
            window.collectionWasStopped=!legacyActive&&liveObservers.size===0;
          }
          if(message.type.endsWith('_COLLECT')||message.type.endsWith('_PREVIEW')){
            if(holdReview)return await new Promise(resolve=>window.releaseReview=resolve);
            return {ok:true,reviewOpened:true,serialized:'RAW_SOURCE_CANARY_MUST_NEVER_ENTER_DOM'};
          }
          return {ok:true};
        }
      });
      window.openRecorder=()=>controller.handle({type:'JIRA_TRIM_SESSION_OPEN',protocolVersion:2,expectedTarget:structuredClone(context.target),expectedUrl:context.url});
      window.capture=()=>calls.filter(m=>m.type==='JIRA_TRIM_SESSION_BIND').at(-1)?.capture;
      window.controllerFence=()=>controller.handle({type:'JIRA_TRIM_SESSION_FENCE',protocolVersion:2,capture:capture()});
      window.report=()=>controller.handle({type:'JIRA_TRIM_SESSION_REPORT',protocolVersion:2,capture:capture()});
    });
    await run(page);assert.deepEqual(pageErrors,[],'No uncaught errors in the real Chromium module fixture');
  }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
}
async function control(page,name,method='click',value){
  // Main dock and compact picking controls share names; drive the visible native control.
  const handle=await page.evaluateHandle(name=>[...closedRoot.querySelectorAll('button,label,textarea')].find(n=>n.checkVisibility()&&(n.getAttribute('aria-label')===name||n.textContent===name)),name);
  try{const el=handle.asElement();assert.ok(el,'Missing '+name);await el[method](...(value===undefined?[]:[value]));}finally{await handle.dispose();}
}
async function pick(page,id,comment){await control(page,'Mark a target');const b=await page.locator('#'+id).boundingBox();await page.mouse.click(b.x+b.width/2,b.y+b.height/2);await control(page,'Comment','fill',comment);await control(page,'Add target');}
async function start(page){await page.evaluate(()=>openRecorder());await control(page,'Start 30 s recording');await page.waitForFunction(()=>controllerFence().phase==='recording');}

test('real Chrome modules: passive Ready → explicit Start → native unsafe pick/comment → Stop → post-stop mark → COLLECT',async()=>{
  await fixture(async page=>{
    assert.deepEqual(await page.evaluate(()=>({open:controller.isOpen,capture:controller.hasCapture,perf:metrics.perf,timers:liveTimers.size,observers:liveObservers.size,bridge:Object.hasOwn(window,'__jiraTrimDiagnosticsBridgeV2')})),{open:false,capture:false,perf:0,timers:0,observers:0,bridge:false});
    await page.evaluate(()=>openRecorder());await control(page,'Send diagnostics','check');
    assert.deepEqual(await page.evaluate(()=>({perf:metrics.perf,targets:metrics.targets,starts:metrics.starts,timers:liveTimers.size,calls:calls.length,bridge:Object.hasOwn(window,'__jiraTrimDiagnosticsBridgeV2')})),{perf:0,targets:0,starts:0,timers:0,calls:0,bridge:false});
    await control(page,'Start 30 s recording');await page.waitForFunction(()=>controllerFence().phase==='recording');
    assert.equal(await page.evaluate(()=>bindFence.phase),'starting');assert.equal(await page.evaluate(()=>metrics.starts),1);
    const comment='  Открывать сразу\n<script>window.executed=1</script>  ';await pick(page,'expand',comment);
    assert.equal(await page.evaluate(()=>activations),0);assert.equal(await page.locator('#expand').getAttribute('aria-expanded'),'false');
    await page.waitForFunction(()=>controllerFence().markIds.length===1);await control(page,'Stop');await pick(page,'gap','post-stop comment');await page.waitForFunction(()=>controllerFence().markIds.length===2);
    const stopped=await page.evaluate(()=>report());assert.equal(stopped.ok,true);assert.equal(stopped.report.schemaVersion,2);assert.equal(stopped.report.measurement.trim.schemaVersion,1);assert.equal(stopped.report.build.manifestVersion,'0.4.0');
    assert.deepEqual(stopped.report.annotations.marks.map(m=>m.phase),['recording','post-recording']);assert.equal(stopped.report.annotations.marks[0].comment,comment);assert.equal(stopped.report.annotations.marks[0].structure.nodes.find(n=>n.fieldKey)?.fieldKey,'customfield_000123');
    assert.equal(JSON.stringify(stopped).includes('PRIVATE_VALUE_CANARY'),false);assert.equal(stopped.report.instrumentation.legacySampling.totalMs,1.25);
    await control(page,'Review & export');await page.waitForFunction(()=>closedRoot.querySelector('.status').textContent==='Review opened in a private extension tab.');
    assert.equal(await page.evaluate(()=>collectionWasStopped),true);assert.equal(await page.evaluate(()=>bridgeResult.ok),true);assert.equal(await page.evaluate(()=>collectionFence.sourceNonce.length),32);assert.equal(await page.evaluate(()=>collectionFence.phase),'collecting');
    assert.equal(await page.evaluate(()=>calls.filter(m=>m.type.endsWith('_COLLECT')).length),1);assert.equal(await page.evaluate(()=>calls.some(m=>m.type.endsWith('_PREVIEW'))),false);
    assert.equal(await page.evaluate(()=>closedRoot.textContent.includes('RAW_SOURCE_CANARY')),false);assert.equal(await page.evaluate(()=>window.executed),undefined);
    const before=await page.evaluate(()=>JSON.stringify(report().report.measurement));await page.evaluate(()=>{document.querySelector('#gap').append(document.createElement('span'));legacyReport.stats.applies=999});await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>JSON.stringify(report().report.measurement)),before);
    const artifacts=path.join(process.env.TMPDIR||'/root/.hermes/cache/scratch','diagnostics-controller');fs.mkdirSync(artifacts,{recursive:true});await page.screenshot({path:path.join(artifacts,'synthetic-stopped-controller.png')});
    await control(page,'Close');assert.deepEqual(await page.evaluate(()=>({open:controller.isOpen,capture:controller.hasCapture,timers:liveTimers.size,observers:liveObservers.size,frames:liveFrames.size})),{open:false,capture:false,timers:0,observers:0,frames:0});
  });
});

test('real Chrome modules: metrics-only PREVIEW has no source preparation, preserves native input and disposes on pagehide',async()=>{
  await fixture(async page=>{
    await start(page);assert.equal(await page.evaluate(()=>report().ok),false);
    await page.evaluate(()=>{const input=document.createElement('textarea');input.id='native-undo';document.querySelector('main').append(input)});
    await page.locator('#native-undo').focus();await page.keyboard.type('native text');await page.keyboard.press('Control+z');assert.equal(await page.locator('#native-undo').inputValue(),'');
    await control(page,'Stop');assert.deepEqual(await page.evaluate(()=>({observers:liveObservers.size,frames:liveFrames.size,measurementTimers:liveTimers.size})),{observers:0,frames:0,measurementTimers:1});
    await control(page,'Review & export');await page.waitForFunction(()=>closedRoot.querySelector('.status').textContent.startsWith('Review opened'));
    const request=await page.evaluate(()=>calls.find(m=>m.type.endsWith('_PREVIEW')));assert.deepEqual(Object.keys(request).sort(),['type','protocolVersion','capture','markRevision','consentRevision'].sort());
    assert.equal(await page.evaluate(()=>calls.some(m=>m.type.endsWith('_COLLECT'))),false);assert.equal(await page.evaluate(()=>window.collectionFence),undefined);
    await page.evaluate(()=>dispatchEvent(new PageTransitionEvent('pagehide')));assert.deepEqual(await page.evaluate(()=>[controller.isOpen,controller.hasCapture,liveTimers.size,liveObservers.size,liveFrames.size]),[false,false,0,0,0]);
    assert.equal(await page.locator('#jira-trim-diagnostics-root').count(),0);
  });
});

test('real Chrome modules: held BIND/Review replies cannot revive closed or navigated owners',async()=>{
  await fixture(async page=>{
    await page.evaluate(()=>{holdBind=true;openRecorder()});await control(page,'Start 30 s recording');await page.waitForFunction(()=>typeof releaseBind==='function');await control(page,'Close');
    await page.evaluate(()=>releaseBind({ok:true}));await page.waitForTimeout(80);assert.deepEqual(await page.evaluate(()=>[controller.isOpen,metrics.starts,liveTimers.size]),[false,0,0]);
    await page.evaluate(()=>{holdBind=false});await start(page);await control(page,'Send diagnostics','check');await pick(page,'expand','keep private');await control(page,'Stop');
    await page.evaluate(()=>{holdReview=true});await control(page,'Review & export');await page.waitForFunction(()=>typeof releaseReview==='function');
    assert.equal(await page.evaluate(()=>controllerFence().phase),'collecting');assert.equal(await page.evaluate(()=>closedRoot.querySelector('input').disabled),true);
    // Controlled SPA navigation + thin parent lifecycle invalidation, not real MV3.
    await page.evaluate(()=>{history.pushState({},'',location.pathname+'?next');context.url=location.href;context.target.navigationEpoch++;controller.dispose();releaseReview({ok:true,reviewOpened:true})});await page.waitForTimeout(80);
    assert.deepEqual(await page.evaluate(()=>[controller.isOpen,controller.hasCapture,legacyActive,liveTimers.size,liveObservers.size,liveFrames.size]),[false,false,false,0,0,0]);
    assert.equal(await page.evaluate(()=>__jiraTrimDiagnosticsBridgeV2.inspect(capture().recordingToken,'b'.repeat(32),1,1).ok),false);
  });
});

test('real Chrome modules: unchanged countdown/FENCE never snapshots or serializes structures; REPORT refreshes stale original nodes',async()=>{
  await fixture(async page=>{
    await start(page);await control(page,'Send diagnostics','check');
    await page.evaluate(()=>{const gap=document.querySelector('#gap');for(let i=0;i<150;i++){const node=document.createElement('span');node.style.cssText='display:inline-block;margin:1px;padding:1px';gap.append(node)}});
    await pick(page,'gap','');await control(page,'Edit');await control(page,'Comment for target','focus');await page.keyboard.type('native draft');
    const before=await page.evaluate(()=>{window.savedMarks=renderedMarks;return {...metrics}});
    await page.waitForTimeout(850);
    const unchanged=await page.evaluate(()=>{for(let i=0;i<12;i++){const f=controllerFence();if(!f.ok||f.markIds.length!==1)throw new Error('Invalid live fence')}return {snapshots:metrics.snapshots,serializations:metrics.serializations,ticks:metrics.countdowns,stable:renderedMarks===savedMarks,compact:!Object.hasOwn(renderedMarks[0],'structure')}});
    assert.equal(unchanged.snapshots,before.snapshots);assert.equal(unchanged.serializations,before.serializations);assert.ok(unchanged.ticks>=before.countdowns+3);assert.equal(unchanged.stable,true);assert.equal(unchanged.compact,true);
    await page.keyboard.press('Control+z');assert.equal(await page.evaluate(()=>closedRoot.querySelector('[aria-label="Comment for target"]').value),'');
    await control(page,'Comment for target','fill','  literal <script>\nкомментарий  ');await control(page,'Save comment');await control(page,'Stop');
    const fresh=await page.evaluate(()=>report());assert.equal(fresh.report.annotations.marks[0].structure.sourceStatus,'available');
    const stale=await page.evaluate(()=>{const original=document.querySelector('#gap');original.replaceWith(original.cloneNode(true));const snapshots=metrics.snapshots,serializations=metrics.serializations;const fence=controllerFence();const noSnapshot=metrics.snapshots===snapshots&&metrics.serializations===serializations;const result=report();return {noSnapshot,fence,result,snapshotDelta:metrics.snapshots-snapshots,serialized:metrics.serializations>serializations}});
    assert.equal(stale.noSnapshot,true);assert.deepEqual(stale.fence.markIds,[1]);assert.equal(stale.snapshotDelta,1);assert.equal(stale.serialized,true);assert.equal(stale.result.report.annotations.marks[0].structure.sourceStatus,'stale');assert.equal(stale.result.report.annotations.marks[0].comment,'  literal <script>\nкомментарий  ');
    assert.equal(stale.result.report.instrumentation.targetSnapshots.count,fresh.report.instrumentation.targetSnapshots.count+1);
    await control(page,'Review & export');await page.waitForFunction(()=>closedRoot.querySelector('.status').textContent.startsWith('Review opened'));
    assert.equal(await page.evaluate(()=>bridgeResult.ok),true);assert.equal(await page.evaluate(()=>bridgeResult.scopes.length),0,'fresh source bridge must not authorize the same-ID replacement');
    assert.equal(await page.evaluate(()=>closedRoot.textContent.includes('RAW_SOURCE_CANARY')),false);await control(page,'Close');
    assert.deepEqual(await page.evaluate(()=>[controller.hasCapture,liveTimers.size,liveObservers.size,liveFrames.size]),[false,0,0,0]);
  });
});

test('real Chrome modules: Ready close/reopen, rejected editor/scope and page reload remain passive',async()=>{
  await fixture(async page=>{
    await page.evaluate(()=>{context.editorOpen=true});assert.equal(await page.evaluate(()=>openRecorder().ok),false);assert.equal(await page.locator('#jira-trim-diagnostics-root').count(),0);
    await page.evaluate(()=>{context.editorOpen=false;context.allowed=false});assert.equal(await page.evaluate(()=>openRecorder().ok),false);
    await page.evaluate(()=>{context.allowed=true;openRecorder()});await control(page,'Close');await page.evaluate(()=>openRecorder());await control(page,'Close');
    assert.deepEqual(await page.evaluate(()=>[metrics.perf,metrics.targets,metrics.starts,calls.length,liveTimers.size,liveObservers.size]),[0,0,0,0,0,0]);
    await page.reload();assert.equal(await page.locator('#jira-trim-diagnostics-root').count(),0);assert.equal(await page.evaluate(()=>Object.hasOwn(window,'__jiraTrimDiagnosticsBridgeV2')),false);
  });
});
