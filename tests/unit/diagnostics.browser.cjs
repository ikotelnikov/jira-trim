'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test'),path=require('node:path'),fs=require('node:fs');
const ext=path.join(__dirname,'../../extension');let browser;
test('real unpacked Settings Start/Stop/Download uses only passive controller messages',async()=>{
  const fsp=require('node:fs/promises'),http=require('node:http'),os=require('node:os');
  const server=http.createServer((request,response)=>{response.setHeader('content-type','text/html');response.end('<!doctype html><main><article><section data-testid="work-item-field.text.PRIVATE_FIELD.unpinned-field"><label data-testid="PRIVATE.label">PRIVATE_LABEL</label><p>PRIVATE_VALUE</p></section></article></main>');});
  const profile=await fsp.mkdtemp(path.join(process.env.TMPDIR||os.tmpdir(),'jira-trim-diag-real-')),testExt=path.join(profile,'extension');let context;
  try{
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    const base='http://127.0.0.1:'+server.address().port;
    await fsp.cp(ext,testExt,{recursive:true});const manifest=JSON.parse(await fsp.readFile(path.join(testExt,'manifest.json'),'utf8'));manifest.host_permissions=[base+'/*'];await fsp.writeFile(path.join(testExt,'manifest.json'),JSON.stringify(manifest));
    context=await chromium.launchPersistentContext(path.join(profile,'browser'),{headless:true,channel:'chromium',executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-extensions-except='+testExt,'--load-extension='+testExt]});
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker',{timeout:15000}),id=new URL(worker.url()).host,options=await context.newPage(),optionsURL='chrome-extension://'+id+'/options.html';
    try{await options.goto(optionsURL);}catch(error){if(options.url()!==optionsURL)throw error;}
    await options.getByTestId('trim-base-url').waitFor();await options.getByTestId('trim-base-url').fill(base);await options.getByTestId('trim-add-site').click();await options.getByTestId('trim-site-enable').waitFor();
    const page=await context.newPage();await page.goto(base+'/browse/PRIVATE_URL-1');await page.locator('#jira-trim-style').waitFor({state:'attached'});
    await worker.evaluate(()=>{globalThis.windowlessDiagnosticMessages=[];const original=chrome.tabs.sendMessage.bind(chrome.tabs);chrome.tabs.sendMessage=async(...args)=>{windowlessDiagnosticMessages.push(args[1].type);return original(...args);};});
    await options.getByTestId('trim-diagnostics-refresh').click();await options.getByTestId('trim-diagnostics-start').click();
    await options.getByTestId('trim-diagnostics-stop').click();const downloaded=options.waitForEvent('download');await options.getByTestId('trim-diagnostics-download').click();const download=await downloaded;
    assert.equal(download.suggestedFilename(),'jira-trim-diagnostics.json');const json=await fsp.readFile(await download.path(),'utf8'),report=JSON.parse(json);
    assert.equal(report.schemaVersion,1);assert.equal(report.build.controller,'diag-controller-1');assert.equal(report.build.dom,'diag-dom-1');assert.equal(report.build.core,'diag-core-1');assert.equal(report.build.manifestVersion,manifest.version);assert.equal(json.includes('PRIVATE'),false);assert.equal(json.includes(base),false);assert.ok(Buffer.byteLength(json)<=131072);
    assert.deepEqual(await worker.evaluate(()=>windowlessDiagnosticMessages),['JIRA_TRIM_DIAGNOSTICS_PROBE','JIRA_TRIM_DIAGNOSTICS_START','JIRA_TRIM_DIAGNOSTICS_STOP','JIRA_TRIM_DIAGNOSTICS_REPORT']);
  }finally{await context?.close();await fsp.rm(profile,{recursive:true,force:true});await new Promise(resolve=>server.close(resolve));}
});
test.before(async()=>{browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});});
test.after(async()=>browser?.close());
async function fixture(body,{controlled=false}={}){
  const page=await browser.newPage();await page.route('https://jira.example/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'+body}));await page.goto('https://jira.example/browse/PRIVATE_URL-1');
  await page.evaluate(controlled=>{
    window.sent=[];window.listeners=[];window.diagTimers=new Set();window.diagTimerCalls=[];
    const interval=window.setInterval,timeout=window.setTimeout,clearI=window.clearInterval,clearT=window.clearTimeout;
    window.setInterval=(fn,ms,...args)=>{const id=interval(fn,ms,...args);if(ms===250){diagTimers.add(id);diagTimerCalls.push(ms);window.sampleDiagnostic=fn;}return id;};
    window.engineJobs=new Map();let sequence=100000;
    window.setTimeout=(fn,ms,...args)=>{if(controlled && ms===60){const id=++sequence;engineJobs.set(id,()=>fn(...args));return id;}const id=timeout(fn,ms,...args);if(ms===30000){diagTimers.add(id);diagTimerCalls.push(ms);window.expireDiagnostic=fn;}return id;};
    window.clearInterval=id=>{diagTimers.delete(id);clearI(id);};window.clearTimeout=id=>{diagTimers.delete(id);if(!engineJobs.delete(id))clearT(id);};
    window.site={id:'PRIVATE_CONFIG',baseUrl:location.origin,scope:'issues',enabled:true,profiles:{compact:{rules:[]},custom:{rules:[]}}};
    window.chrome={runtime:{id:'probe',getURL:p=>'chrome-extension://probe/'+p,getManifest:()=>({version:'0.3.2'}),onMessage:{addListener:fn=>listeners.push(fn)},sendMessage:async m=>{sent.push(m.type);return {ok:true,protocolVersion:2,configVersion:2,site:structuredClone(site)};}}};
    window.deliver=payload=>new Promise(resolve=>{const accepted=listeners[0]({protocolVersion:2,...payload},{id:'probe',url:'chrome-extension://probe/background.js'},resolve);if(!accepted)resolve({ok:false,unhandled:true});});
    window.startDiagnostic=async()=>{const probe=await deliver({type:'JIRA_TRIM_DIAGNOSTICS_PROBE'});window.diagTarget=probe.target;const started=await deliver({type:'JIRA_TRIM_DIAGNOSTICS_START',expectedTarget:probe.target,expectedUrl:location.href});window.recordingToken=started.recordingToken;return started;};
    window.readDiagnostic=type=>deliver({type:'JIRA_TRIM_DIAGNOSTICS_'+type,expectedTarget:diagTarget,recordingToken});
  },controlled);
  for(const name of ['core.js','dom.js','editor.js','content.js'])await page.addScriptTag({path:path.join(ext,name)});
  await page.evaluate(()=>__jiraTrimController.refresh());return page;
}
const simple='<main><article><div style="padding:20px"><section data-testid="work-item-field.rich-text.PRIVATE_ID.unpinned-field"><label data-testid="PRIVATE.label">PRIVATE_LABEL</label><div id="value"></div></section></div></article><aside id="heartbeat"></aside></main>';
test('idle diagnostics have no timers; passive start/read/stop never refresh, apply or expose private data',async()=>{
  const page=await fixture(simple);try{
    assert.deepEqual(await page.evaluate(()=>diagTimerCalls),[]);
    const before=await page.evaluate(()=>sent.length);
    const started=await page.evaluate(()=>startDiagnostic());assert.equal(started.ok,true);
    const report=await page.evaluate(async()=>{await readDiagnostic('STOP');return (await readDiagnostic('REPORT')).report;});
    assert.equal(await page.evaluate(()=>sent.length),before,'no context request or state message');
    assert.equal(report.stats.applies,0);assert.equal(report.fields.length,1);assert.equal(report.events.find(event=>event.kind==='field').classification,'unknown');
    assert.equal(report.build.controller,'diag-controller-1');assert.equal(report.build.dom,'diag-dom-1');
    assert.equal(JSON.stringify(report).includes('PRIVATE'),false);
    assert.equal(await page.evaluate(()=>diagTimers.size),0);
  }finally{await page.close();}
});
test('starting diagnostics during an already queued batch measures its pending age without flushing it',async()=>{
  const page=await fixture(simple,{controlled:true});try{
    await page.locator('#value').evaluate(node=>node.textContent='Synthetic pending value');
    await page.waitForFunction(()=>engineJobs.size===1);
    const started=await page.evaluate(()=>startDiagnostic());assert.equal(started.ok,true);
    await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,25)));
    const report=await page.evaluate(async()=>{await readDiagnostic('REPORT');return (await readDiagnostic('STOP')).report;});
    assert.equal(report.stats.applies,0);assert.equal(report.stats.requests,0,'only requests inside the recording are counted');
    assert.ok(report.stats.maxPendingAgeMs>=25,'pending age includes a deadline queued before recording');
    assert.equal(await page.evaluate(()=>engineJobs.size),1,'passive stop leaves the engine deadline untouched');
  }finally{await page.close();}
});
test('diagnostics distinguish unknown from populated without treating false as filled',async()=>{
  const page=await fixture(simple);try{
    const started=await page.evaluate(()=>startDiagnostic());assert.equal(started.ok,true);
    await page.locator('#value').evaluate(node=>{node.innerHTML='<span role="combobox"></span>';});
    await page.locator('[data-testid^="work-item-field."]').waitFor({state:'visible'});
    const unknown=await page.evaluate(async()=>{sampleDiagnostic();return (await readDiagnostic('REPORT')).report.events.filter(event=>event.kind==='field').at(-1).classification;});
    assert.equal(unknown,'unknown','unfamiliar widget is visible, not evidence of a filled value');
    await page.locator('#value').evaluate(node=>node.textContent='Synthetic value');
    await expect.poll(()=>page.evaluate(async()=>{sampleDiagnostic();return (await readDiagnostic('REPORT')).report.events.filter(event=>event.kind==='field').at(-1).classification;})).toBe('filled');
    await page.locator('#value').evaluate(node=>node.textContent='');await page.locator('[data-testid^="work-item-field."]').waitFor({state:'hidden'});
    const empty=await page.evaluate(async()=>{sampleDiagnostic();return (await readDiagnostic('STOP')).report.events.filter(event=>event.kind==='field').at(-1).classification;});assert.equal(empty,'empty');
  }finally{await page.close();}
});
test('constant-value cosmetic churn stays empty while actual value fill and clear still record transitions',async()=>{
  const html=fs.readFileSync(path.join(__dirname,'../e2e/add-placeholders.html'),'utf8');
  const page=await fixture(html);try{
    const started=await page.evaluate(()=>startDiagnostic());assert.equal(started.ok,true);
    const field=page.locator('[data-testid^="work-item-field.rich-text."][data-testid$="unpinned-field"]').first();
    await field.waitFor({state:'hidden'});
    await field.evaluate(async node=>{
      window.cosmeticRestores=0;window.cosmeticObserver=new MutationObserver(records=>{for(const record of records)if(record.target.contains(node) && !record.target.hasAttribute('data-jira-trim-hidden'))cosmeticRestores++;});cosmeticObserver.observe(document,{subtree:true,attributes:true,attributeFilter:['data-jira-trim-hidden']});
      for(let index=0;index<10;index++){const span=document.createElement('span');span.id='cosmetic';node.append(span);await new Promise(resolve=>setTimeout(resolve,20));span.remove();await new Promise(resolve=>setTimeout(resolve,20));}
    });
    assert.equal(await field.isVisible(),false);assert.equal(await page.evaluate(()=>cosmeticRestores),0,'no visible flip during continuous cosmetic churn');
    const cosmetic=await page.evaluate(async()=>{sampleDiagnostic();return (await readDiagnostic('REPORT')).report;});
    assert.equal(cosmetic.events.some(event=>event.kind==='field' && event.classification==='filled'),false);
    assert.ok(cosmetic.events.some(event=>event.kind==='field' && event.classification==='empty'));
    await field.locator('.rich-value > span').evaluate(node=>node.textContent='Synthetic populated value');await field.waitFor({state:'visible'});
    await page.evaluate(()=>sampleDiagnostic());
    await field.locator('.rich-value > span').evaluate(node=>node.textContent='Add text');await field.waitFor({state:'hidden'});
    const report=await page.evaluate(async()=>{sampleDiagnostic();cosmeticObserver.disconnect();await readDiagnostic('STOP');return (await readDiagnostic('REPORT')).report;});
    const classified=report.events.filter(event=>event.kind==='field').map(event=>event.classification);
    assert.ok(classified.includes('filled'));assert.ok(classified.includes('empty'));assert.ok(report.stats.applies>=2);
  }finally{await page.close();}
});
test('heartbeat permits bounded progress and coalescing records no fictitious timer resets',async()=>{
  const page=await fixture(simple);try{
    const started=await page.evaluate(()=>startDiagnostic());assert.equal(started.ok,true,JSON.stringify(started));
    await page.evaluate(async()=>{window.ticks=0;window.beat=setInterval(()=>{document.querySelector('#heartbeat').textContent=String(++ticks);},15);document.querySelector('#value').textContent='PRIVATE_FILLED_VALUE';for(let index=0;index<4;index++){await new Promise(resolve=>setTimeout(resolve,10));document.querySelector('#value').setAttribute('aria-label','Synthetic '+index);}});
    await page.waitForFunction(()=>ticks>=40);
    assert.equal(await page.locator('#value').isVisible(),true,'actual fill restored during continuing heartbeat');
    const report=await page.evaluate(async()=>{await readDiagnostic('REPORT');await readDiagnostic('STOP');const report=(await readDiagnostic('REPORT')).report;clearInterval(beat);return report;});
    assert.ok(report.stats.applies>=1);assert.ok(report.stats.requests>=2);assert.equal(report.stats.resets,0,'coalescing does not reset a deadline');assert.ok(report.stats.maxPendingAgeMs>0);
    assert.equal(JSON.stringify(report).includes('PRIVATE'),false);
    assert.ok(report.mutations.some(item=>!item.inField && item.count>0));assert.equal(await page.evaluate(()=>diagTimers.size),0);
  }finally{await page.close();}
});
test('39 synthetic fields are all observed without field truncation',async()=>{
  const body='<main><article>'+Array.from({length:39},(_,index)=>'<section data-testid="work-item-field.text.PRIVATE_'+index+'.unpinned-field"><label data-testid="PRIVATE.label">PRIVATE_LABEL</label><p>PRIVATE_VALUE</p></section>').join('')+'</article></main>';
  const page=await fixture(body);try{
    assert.equal((await page.evaluate(()=>startDiagnostic())).ok,true);
    const report=await page.evaluate(async()=>{await readDiagnostic('STOP');return (await readDiagnostic('REPORT')).report;});
    assert.equal(report.fields.length,39);assert.equal(report.truncated.fields,false);assert.equal(report.events.filter(event=>event.kind==='field').length,39);assert.equal(report.events.filter(event=>event.kind==='field').at(-1).field,39);assert.equal(JSON.stringify(report).includes('PRIVATE'),false);
  }finally{await page.close();}
});
test('independent 40-field matrix reports user-pinned and keyless fields with fixed tri-state enums',async()=>{
  const html=fs.readFileSync(path.join(__dirname,'../e2e/value-field-matrix.html'),'utf8'),matrix=JSON.parse(fs.readFileSync(path.join(__dirname,'../e2e/value-field-matrix.json'),'utf8'));
  const page=await fixture(html);try{
    const started=await page.evaluate(()=>startDiagnostic());assert.equal(started.ok,true);
    await page.evaluate(()=>{for(const node of document.querySelectorAll('[data-testid]'))if(JiraTrimDOM.isField(node))node.setAttribute('data-testid',node.getAttribute('data-testid'));});
    await expect.poll(()=>page.evaluate(async()=>((await readDiagnostic('REPORT')).report?.stats.applies||0))).toBeGreaterThan(0);
    const report=await page.evaluate(async()=>{sampleDiagnostic();return (await readDiagnostic('STOP')).report;});
    assert.equal(matrix.coverage.fieldCount,40);assert.equal(report.fields.length,matrix.coverage.fieldCount);assert.equal(report.truncated.fields,false);
    const latest=new Map(report.events.filter(event=>event.kind==='field').map(event=>[event.field,event.classification]));
    assert.deepEqual(report.fields.map(field=>latest.get(field.id)),matrix.fields.map(field=>field.expected==='present'?'filled':field.expected));
    assert.equal(JSON.stringify(report).includes('Synthetic field'),false);assert.equal(JSON.stringify(report).includes('work-item-field.'),false);
  }finally{await page.close();}
});
test('field IDs survive remounts, duplicate counts and ancestor visibility are sampled with hard caps',async()=>{
  const page=await fixture(simple);try{
    await page.evaluate(()=>startDiagnostic());
    const result=await page.evaluate(async()=>{
      const original=document.querySelector('[data-testid^="work-item-field."]'),replacement=original.cloneNode(true),shell=original.parentElement;
      original.replaceWith(replacement);shell.append(replacement.cloneNode(true));shell.style.display='none';sampleDiagnostic();
      const remount=(await readDiagnostic('REPORT')).report;
      for(let index=0;index<80;index++){const node=document.createElement('section');node.dataset.testid='work-item-field.text.PRIVATE_'+index+'.unpinned-field';document.body.append(node);}
      for(let index=0;index<450;index++)sampleDiagnostic();
      await readDiagnostic('STOP');return {remount,report:(await readDiagnostic('REPORT')).report,timers:diagTimerCalls};
    });
    assert.equal(result.remount.fields.length,1);
    const last=result.remount.events.filter(event=>event.kind==='field').at(-1);
    assert.equal(last.field,1);assert.equal(last.duplicates,2);assert.equal(last.classification,'unknown');assert.equal(last.ancestorHidden,true);assert.equal(last.visible,false);
    assert.equal(result.report.fields.length,64);assert.equal(result.report.truncated.fields,true);assert.equal(result.report.truncated.events,true);assert.ok(result.report.events.length<=400);assert.ok(Buffer.byteLength(JSON.stringify(result.report))<=131072);
    assert.deepEqual(result.timers,[250,30000]);assert.equal(JSON.stringify(result.report).includes('PRIVATE'),false);
  }finally{await page.close();}
});
test('only the exact worker sender can start/read; incompatible cached modules require reload without refresh',async()=>{
  const page=await fixture(simple);try{
    const before=await page.evaluate(()=>sent.length);
    const rejected=await page.evaluate(()=>{
      const payload={type:'JIRA_TRIM_DIAGNOSTICS_PROBE',protocolVersion:2};let replies=0;
      for(const sender of [{id:'other',url:'chrome-extension://probe/background.js'},{id:'probe',url:location.href},{id:'probe',url:'chrome-extension://probe/options.html'},{id:'probe',url:'chrome-extension://probe/background.js/evil'}])listeners[0](payload,sender,()=>replies++);
      window.postMessage({type:'JIRA_TRIM_DIAGNOSTICS_START'},'*');return replies;
    });assert.equal(rejected,0);assert.deepEqual(await page.evaluate(()=>diagTimerCalls),[]);
    const result=await page.evaluate(()=>{JiraTrimDOM.diagnosticGeneration='old';return deliver({type:'JIRA_TRIM_DIAGNOSTICS_PROBE'});});
    assert.equal(result.code,'RELOAD_REQUIRED');assert.equal(await page.evaluate(()=>sent.length),before);
  }finally{await page.close();}
});
test('duration, navigation and site deactivation clean capture without returning another document report',async()=>{
  const page=await fixture(simple);try{
    assert.equal((await page.evaluate(()=>startDiagnostic())).ok,true);
    await page.evaluate(()=>expireDiagnostic());assert.equal(await page.evaluate(()=>diagTimers.size),0);
    assert.equal((await page.evaluate(()=>readDiagnostic('REPORT'))).report.reason,'duration');
    await page.evaluate(()=>startDiagnostic());
    await page.evaluate(()=>history.pushState({},'','/browse/OTHER-2'));
    assert.equal((await page.evaluate(()=>readDiagnostic('REPORT'))).ok,false);assert.equal(await page.evaluate(()=>diagTimers.size),0);
    await page.evaluate(()=>__jiraTrimController.refresh());await page.evaluate(()=>startDiagnostic());
    await page.evaluate(async()=>{site=null;await __jiraTrimController.refresh();});
    assert.equal((await page.evaluate(()=>readDiagnostic('REPORT'))).ok,false);assert.equal(await page.evaluate(()=>diagTimers.size),0);
  }finally{await page.close();}
});
