'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {chromium}=require('@playwright/test');const fs=require('node:fs/promises');const path=require('node:path');const os=require('node:os');const http=require('node:http');
const ext=path.join(__dirname,'../../extension');
async function realExtension(work){
  const server=http.createServer((request,response)=>{response.setHeader('content-type','text/html');response.end('<!doctype html><style>.field-shell{padding:24px}</style><main><article><div class="field-shell"><section data-testid="work-item-field.rich-text.environment.unpinned-field"><h3 data-testid="environment-label">Environment</h3><p>Value</p></section></div><section id="activity">Activity and comments</section></article></main>');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const profile=await fs.mkdtemp(path.join(process.env.TMPDIR||os.tmpdir(),'jira-trim-races-'));
  const testExt=path.join(profile,'extension');await fs.cp(ext,testExt,{recursive:true});
  const manifest=JSON.parse(await fs.readFile(path.join(testExt,'manifest.json'),'utf8'));manifest.host_permissions=[base+'/*'];
  await fs.writeFile(path.join(testExt,'manifest.json'),JSON.stringify(manifest));
  let context;
  try{
    context=await chromium.launchPersistentContext(path.join(profile,'browser'),{headless:true,channel:'chromium',executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-extensions-except='+testExt,'--load-extension='+testExt]});
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
    const id=new URL(worker.url()).host,options=await context.newPage(),url='chrome-extension://'+id+'/options.html';
    try{await options.goto(url);}catch(error){if(options.url()!==url)throw error;}
    await options.getByTestId('trim-base-url').fill(base);await options.getByTestId('trim-add-site').click();await options.getByTestId('trim-site-enable').waitFor();
    const page=await context.newPage();await page.goto(base+'/browse/TEST-1');
    const [tab]=await worker.evaluate(async base=>(await chrome.tabs.query({})).filter(tab=>tab.url?.startsWith(base+'/browse/')),base);
    const read=()=>worker.evaluate(async()=>(await chrome.storage.local.get('jiraTrimConfig')).jiraTrimConfig);
    async function isolated(func){return worker.evaluate('(async()=>{const results=await chrome.scripting.executeScript({target:{tabId:'+tab.id+'},func:('+String(func)+')});if(results[0].error)throw new Error(JSON.stringify(results[0].error));return results[0].result;})()');}
    async function edit(target=page){await target.bringToFront();const result=await options.evaluate(()=>chrome.runtime.sendMessage({type:'JIRA_TRIM_EDIT',protocolVersion:2}));assert.equal(result.ok,true,JSON.stringify(result));await target.getByTestId('trim-toolbar').waitFor();}
    async function draft(){await edit();await page.getByTestId('environment-label').click();await page.getByTestId('trim-hide-block').click();}
    await work({worker,options,page,read,isolated,edit,draft,context,base});
  }finally{await context?.close();await fs.rm(profile,{recursive:true,force:true});await new Promise(resolve=>server.close(resolve));}
}
async function until(check){for(let i=0;i<100;i++){if(await check())return;await new Promise(resolve=>setTimeout(resolve,30));}throw new Error('Timed out waiting for controlled race condition');}
async function holdRefresh(worker){
  await worker.evaluate(()=>{
    const original=chrome.tabs.sendMessage.bind(chrome.tabs);globalThis.refreshHold={};
    const gate=new Promise(resolve=>refreshHold.release=resolve);
    chrome.tabs.sendMessage=async function(tabId,message,...rest){if(message?.type==='JIRA_TRIM_REFRESH'){refreshHold.reached=true;await gate;}return original(tabId,message,...rest);};
    // Observe real handler entry/completion without intercepting SAVE transport.
    const receive=handle;globalThis.saveProbe={received:0,results:[]};
    handle=async function(message,sender){const save=message?.type==='JIRA_TRIM_SAVE_PROFILES';if(save)saveProbe.received++;const result=await receive(message,sender);if(save)saveProbe.results.push(result);return result;};
  });
}
test('real queued stale content save cannot resurrect an explicitly deleted rule',async()=>realExtension(async({worker,options,page,read,edit,draft})=>{
  await draft();await page.getByTestId('trim-save').click();await page.getByTestId('trim-toolbar').waitFor({state:'detached'});
  await until(async()=>(await read()).sites[0].profiles.compact.rules.length===1);
  await worker.evaluate(()=>syncSites());await edit();
  await holdRefresh(worker);
  await options.getByTestId('trim-rule-remove').click();
  await until(async()=>(await read()).sites[0].profiles.compact.rules.length===0);
  await until(()=>worker.evaluate(()=>!!refreshHold.reached));
  assert.equal(await page.getByTestId('trim-toolbar').count(),1,'editor has not received settings invalidation yet');
  await page.getByTestId('trim-save').click();
  await until(()=>worker.evaluate(()=>saveProbe.received===1));
  assert.equal(await worker.evaluate(()=>saveProbe.results.length),0,'SAVE is waiting behind SET synchronization');
  assert.equal((await read()).sites[0].profiles.compact.rules.length,0);
  await worker.evaluate(()=>refreshHold.release());
  await until(()=>worker.evaluate(()=>saveProbe.results.length===1));
  const after=await read(),[result]=await worker.evaluate(()=>saveProbe.results);
  assert.deepEqual({rules:after.sites[0].profiles.compact.rules.length,ok:result.ok,conflict:result.conflict},{rules:0,ok:false,conflict:true},'serialized stale SAVE must preserve the deletion');
  await page.getByTestId('trim-toolbar').waitFor({state:'detached'});
  await until(()=>page.locator('.field-shell').isVisible());
}));
test('real two stale editors cannot overwrite the first editor save',async()=>realExtension(async({worker,options,page,read,edit,draft,context,base})=>{
  await draft();
  const other=await context.newPage();await other.goto(base+'/browse/TEST-2');await edit(other);
  await other.getByTestId('environment-label').click();await other.getByTestId('trim-hide-heading').click();
  await worker.evaluate(()=>syncSites());await holdRefresh(worker);
  await page.getByTestId('trim-save').click();await until(()=>worker.evaluate(()=>saveProbe.results.length===1));
  const first=await read();assert.equal(first.sites[0].profiles.compact.rules[0].mode,'block');
  assert.equal(await other.getByTestId('trim-toolbar').count(),1,'second draft remains stale until refresh delivery');
  await other.getByTestId('trim-save').click();
  await until(()=>worker.evaluate(()=>saveProbe.results.length===2));
  const results=await worker.evaluate(()=>saveProbe.results),after=await read();
  assert.deepEqual(after,first,'second editor cannot replace the first saved rules');
  assert.equal(results[1].conflict,true);
  await other.getByRole('status').filter({hasText:'changed'}).waitFor();
  await worker.evaluate(()=>refreshHold.release());
  await other.getByTestId('trim-toolbar').waitFor({state:'detached'});
}));
test('real unchanged Done closes after an unrelated same-origin settings refresh',async()=>realExtension(async({options,page,read,edit,base})=>{
  await edit();
  await options.getByTestId('trim-base-url').fill(base+'/other');await options.getByTestId('trim-add-site').click();
  await options.locator('[data-site-id]').nth(1).waitFor();
  // Options renders after its real SET finishes synchronization. No artificial
  // message delay or content/worker instrumentation is used in this journey.
  const before=await read();assert.equal(before.sites.length,2);
  assert.equal(await page.getByTestId('trim-toolbar').count(),1,'semantically unchanged site retains the editor');
  await page.getByTestId('trim-save').click();
  await until(()=>page.evaluate(()=>{const root=document.getElementById('jira-trim-root');return !root || !root.shadowRoot.querySelector('[data-testid="trim-save"]').disabled;}));
  assert.equal(await page.getByTestId('trim-toolbar').count(),0,'unchanged Done must finish the retained editor');
  assert.deepEqual(await read(),before,'unchanged Done preserves both scopes');
  await page.evaluate(()=>document.getElementById('activity').addEventListener('click',()=>window.activityClicked=true));
  await page.locator('#activity').click();assert.equal(await page.evaluate(()=>window.activityClicked),true,'editor no longer intercepts page clicks');
}));
test('real stale options disable rejects visibly without overwriting a concurrent content save',async()=>realExtension(async({options,page,read,draft})=>{
  await draft();
  await options.evaluate(()=>{
    const original=chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage=async function(message,...rest){
      if(message.type==='JIRA_TRIM_SET_CONFIG'&&!window.settingsHeld){window.settingsHeld=message;await new Promise(resolve=>window.releaseSettings=resolve);}
      const result=await original(message,...rest);if(message.type==='JIRA_TRIM_SET_CONFIG')window.settingsResult=result;return result;
    };
  });
  await options.getByTestId('trim-site-enable').uncheck();await options.waitForFunction(()=>!!window.settingsHeld);
  await page.getByTestId('trim-save').click();await page.getByTestId('trim-toolbar').waitFor({state:'detached'});
  const saved=await read();assert.equal(saved.sites[0].profiles.compact.rules.length,1);
  await options.evaluate(()=>window.releaseSettings());await options.waitForFunction(()=>!!window.settingsResult);
  const after=await read();
  assert.deepEqual(after,saved,'older settings snapshot must not lose the saved rule or silently disable it');
  await options.waitForFunction(()=>document.getElementById('status').textContent.includes('changed'));
  assert.equal(await options.getByTestId('trim-site-enable').isChecked(),true,'conflict re-reads current state');
  await options.getByTestId('trim-site-enable').uncheck();await until(async()=>!(await read()).sites[0].enabled);
  assert.equal((await read()).sites[0].profiles.compact.rules.length,1,'explicit retry preserves latest rules');
}));
for(const change of ['disable','remove'])test('real late save success cannot resurrect compaction after '+change,async()=>realExtension(async({options,page,read,isolated,draft})=>{
  await draft();
  await isolated(()=>{
    const original=chrome.runtime.sendMessage.bind(chrome.runtime);window.saveHold={};
    chrome.runtime.sendMessage=async function(message,...rest){const result=await original(message,...rest);if(message.type==='JIRA_TRIM_SAVE_PROFILES'){window.saveHold.received=true;await new Promise(resolve=>window.saveHold.release=resolve);}return result;};
  });
  await page.getByTestId('trim-save').click();

  await until(()=>isolated(()=>!!window.saveHold.received));
  assert.equal((await read()).sites[0].profiles.compact.rules.length,1,'real worker persisted the save before acknowledgement release');
  if(change==='disable')await options.getByTestId('trim-site-enable').uncheck();else await options.getByTestId('trim-site-remove').click();
  await until(async()=>{const config=await read();return change==='disable'?!config.sites[0].enabled:config.sites.length===0;});
  await until(()=>page.locator('.field-shell').isVisible());
  await page.getByTestId('trim-toolbar').waitFor({state:'detached'});
  await isolated(()=>window.saveHold.release());
  // Flush the delayed completion and a subsequent observer pass, not just a
  // pre-release negative assertion. The isolated-world marker is the oracle.
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.field-shell').isVisible(),true);
  assert.equal(await page.locator('[data-jira-trim-hidden]').count(),0,'late acknowledgement must not mark any node');
  assert.equal(await page.getByTestId('trim-toolbar').count(),0);
}));
test('real mode routing keeps two tabs independent and a worker restart preserves the live editor drafts',async()=>realExtension(async({worker,options,page,read,context,base,edit})=>{
 const send=(type,mode)=>options.evaluate(({type,mode})=>chrome.runtime.sendMessage({type,mode,protocolVersion:2}),{type,mode});
 await page.bringToFront();assert.equal((await send('JIRA_TRIM_SET_MODE','custom')).mode,'custom');await edit();
 await page.getByTestId('environment-label').click();await page.getByTestId('trim-hide-block').click();
 const other=await context.newPage();await other.goto(base+'/browse/TEST-2');await other.bringToFront();
 assert.equal((await send('JIRA_TRIM_GET_ACTIVE_STATE')).mode,'compact');
 await send('JIRA_TRIM_SET_MODE','showAll');await page.bringToFront();
 assert.equal((await send('JIRA_TRIM_GET_ACTIVE_STATE')).mode,'custom');assert.equal(await page.locator('.field-shell').isVisible(),false);
 const cdp=await context.newCDPSession(options),versions=[];
 cdp.on('ServiceWorker.workerVersionUpdated',event=>versions.push(...event.versions));await cdp.send('ServiceWorker.enable');
 await until(async()=>versions.some(version=>version.scriptURL===worker.url() && version.runningStatus==='running'));
 const version=versions.filter(version=>version.scriptURL===worker.url() && version.runningStatus==='running').at(-1);
 await cdp.send('ServiceWorker.stopWorker',{versionId:version.versionId});
 const state=await send('JIRA_TRIM_GET_ACTIVE_STATE');assert.equal(state.mode,'custom');assert.equal(state.editorOpen,true);
 assert.equal(await page.getByRole('button',{name:'Restore Environment',exact:true}).count(),1);
 await page.getByTestId('trim-save').click();await page.getByTestId('trim-toolbar').waitFor({state:'detached'});
 const config=(await options.evaluate(()=>chrome.runtime.sendMessage({type:'JIRA_TRIM_GET_CONFIG',protocolVersion:2}))).config;
 assert.equal(config.sites[0].profiles.compact.rules.length,0);assert.equal(config.sites[0].profiles.custom.rules.length,1);
 await page.reload();await page.bringToFront();assert.equal((await send('JIRA_TRIM_GET_ACTIVE_STATE')).mode,'compact');assert.equal(await page.locator('.field-shell').isVisible(),true);
 await send('JIRA_TRIM_SET_MODE','custom');assert.equal(await page.locator('.field-shell').isVisible(),false);await cdp.detach();
}));
