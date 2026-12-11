'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {chromium}=require('@playwright/test');const path=require('node:path');const {execFileSync}=require('node:child_process');
const ext=path.join(__dirname,'../../extension');let browser;
test.before(async()=>{browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});});
test.after(async()=>browser?.close());
async function fixture(origin='https://jira.example'){
 const page=await browser.newPage();await page.route(origin+'/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><style>.shell{padding:20px}</style><main><article><div class="shell"><section data-testid="work-item-field.rich-text.empty.unpinned-field"><label data-testid="empty.label">Empty field</label><div id="empty-value"></div></section></div><section data-testid="work-item-field.text.filled.pinned-field"><label data-testid="filled.label">Filled field</label><div>Value</div></section><section id="discussion">Comments<input aria-label="Comment"></section></article></main>'}));await page.goto(origin+'/browse/ABC-1');
 await page.evaluate(origin=>{
  window.testSite={id:'one',baseUrl:origin,enabled:true,scope:'issues',profiles:{compact:{rules:[]},custom:{rules:[]}}};window.writes=[];window.listeners=[];window.failSave=false;
  window.chrome={runtime:{id:'probe',getURL:p=>'chrome-extension://probe/'+p,onMessage:{addListener:fn=>listeners.push(fn)},sendMessage:async m=>{
   if(m.type==='JIRA_TRIM_GET_CONTEXT'){const result={ok:true,protocolVersion:2,configVersion:2,site:structuredClone(testSite)};if(window.holdContext){window.holdContext=false;await new Promise(resolve=>window.releaseContext=resolve);}return result;}
   if(m.type==='JIRA_TRIM_STATE_CHANGED')return {ok:true,protocolVersion:2,configVersion:2};
   if(m.type==='JIRA_TRIM_SAVE_PROFILES'){
    if(failSave)return {ok:false,protocolVersion:2,configVersion:2,error:'Synthetic failure'};
    if(JSON.stringify(m.expectedSite)!==JSON.stringify(testSite))return {ok:false,protocolVersion:2,configVersion:2,conflict:true,error:'Site settings changed. Reopen the editor.'};
    writes.push(structuredClone(m));testSite.profiles=m.profiles;return {ok:true,protocolVersion:2,configVersion:2,site:structuredClone(testSite)};
   }throw Error('Unexpected '+m.type);
  }}};
  window.deliver=m=>new Promise(resolve=>listeners[0]({protocolVersion:2,...m},{id:'probe',url:'chrome-extension://probe/background.js'},resolve));
  window.send=async(type,mode)=>{const state=await deliver({type:'JIRA_TRIM_GET_ACTIVE_STATE'});return deliver({type,mode,expectedTarget:state.target,expectedUrl:location.href});};
 },origin);
 for(const name of ['core.js','dom.js','editor.js','content.js'])await page.addScriptTag({path:path.join(ext,name)});
 await page.evaluate(()=>__jiraTrimController.refresh());return page;
}
test('Compact automatically hides only recognized unique empty fields without durable rules; modes and refresh are transient',async()=>{
 const page=await fixture();try{
  const empty=page.locator('.shell');assert.equal(await empty.isVisible(),false);
  assert.equal(await page.locator('#discussion').isVisible(),true);assert.equal(await page.evaluate(()=>writes.length),0);
  assert.equal((await page.evaluate(()=>send('JIRA_TRIM_SET_MODE','custom'))).ok,true);assert.equal(await empty.isVisible(),true);
  await page.evaluate(()=>__jiraTrimController.refresh());assert.equal((await page.evaluate(()=>deliver({type:'JIRA_TRIM_GET_ACTIVE_STATE'}))).mode,'custom');
  await page.evaluate(()=>send('JIRA_TRIM_SET_MODE','compact'));assert.equal(await empty.isVisible(),false);
  await page.locator('#empty-value').evaluate(el=>el.textContent='0');await empty.waitFor({state:'visible'});
  await page.locator('#empty-value').evaluate(el=>el.textContent='');await empty.waitFor({state:'hidden'});
  await page.evaluate(()=>send('JIRA_TRIM_SET_MODE','showAll'));assert.equal(await empty.isVisible(),true);
  assert.deepEqual(await page.evaluate(()=>testSite.profiles),{compact:{rules:[]},custom:{rules:[]}});
 }finally{await page.close();}
});
test('Show all mouse selection carries to writable drafts; both lists undo, fail-save, cancel and commit atomically',async()=>{
 const page=await fixture();try{
  assert.equal((await page.evaluate(()=>send('JIRA_TRIM_EDIT'))).ok,true);
  await page.getByTestId('trim-mode-show-all').click();await page.getByTestId('empty.label').click();
  assert.equal(await page.getByTestId('trim-hide-block').isDisabled(),true);
  await page.getByTestId('trim-mode-compact').click();assert.match(await page.getByTestId('trim-selected').textContent(),/Empty field/);
  await page.getByTestId('trim-hide-block').click();
  await page.getByTestId('trim-mode-custom').click();await page.getByTestId('filled.label').click();await page.getByTestId('trim-hide-block').click();
  await page.evaluate(()=>send('JIRA_TRIM_EDIT'));assert.equal(await page.getByTestId('trim-toolbar').count(),1);
  await page.evaluate(()=>send('JIRA_TRIM_SET_MODE','compact'));await page.getByTestId('trim-undo').click();
  await page.getByTestId('trim-mode-custom').click();assert.equal(await page.getByRole('button',{name:'Restore Filled field',exact:true}).count(),0);
  await page.getByTestId('filled.label').click();await page.getByTestId('trim-hide-block').click();
  await page.evaluate(()=>failSave=true);await page.getByTestId('trim-save').click();await page.getByRole('status').filter({hasText:'Synthetic failure'}).waitFor();
  assert.equal(await page.getByTestId('trim-toolbar').count(),1);assert.equal(await page.evaluate(()=>writes.length),0);
  await page.evaluate(()=>failSave=false);await page.getByTestId('trim-save').click();await page.getByTestId('trim-toolbar').waitFor({state:'detached'});
  const saved=await page.evaluate(()=>testSite.profiles);assert.equal(saved.compact.rules.length,1);assert.equal(saved.custom.rules.length,1);assert.equal(await page.evaluate(()=>writes.length),1);
  await page.evaluate(()=>send('JIRA_TRIM_EDIT'));await page.getByRole('button',{name:'Restore Filled field',exact:true}).click();
  await page.getByTestId('trim-mode-compact').click();await page.getByRole('button',{name:'Restore Empty field',exact:true}).click();
  await page.getByTestId('trim-cancel').click();assert.deepEqual(await page.evaluate(()=>testSite.profiles),saved);
 }finally{await page.close();}
});

test('editor tab selection joins the same FIFO as a held routed cycle',async()=>{
 const page=await fixture();try{
  await page.evaluate(()=>send('JIRA_TRIM_EDIT'));
  await page.evaluate(async()=>{const state=await deliver({type:'JIRA_TRIM_GET_ACTIVE_STATE'});window.holdContext=true;window.pendingCycle=deliver({type:'JIRA_TRIM_CYCLE_MODE',expectedTarget:state.target,expectedUrl:location.href});});
  await page.waitForFunction(()=>!!window.releaseContext);
  await page.getByTestId('trim-mode-compact').click();
  await page.evaluate(()=>releaseContext());await page.evaluate(()=>pendingCycle);
  await page.waitForFunction(()=>document.querySelector('#jira-trim-root').shadowRoot.querySelector('[data-testid="trim-mode-compact"]').getAttribute('aria-selected')==='true');
  assert.equal((await page.evaluate(()=>deliver({type:'JIRA_TRIM_GET_ACTIVE_STATE'}))).mode,'compact');
 }finally{await page.close();}
});

test('superseded context reads wait for the newest authority before a mode mutation',async()=>{
 const page=await fixture();try{
  await page.evaluate(async()=>{const state=await deliver({type:'JIRA_TRIM_GET_ACTIVE_STATE'});window.holdContext=true;window.pendingMode=deliver({type:'JIRA_TRIM_SET_MODE',mode:'custom',expectedTarget:state.target,expectedUrl:location.href});});
  await page.waitForFunction(()=>!!window.releaseContext);
  await page.evaluate(()=>{window.releaseOld=releaseContext;window.releaseContext=null;testSite=null;window.holdContext=true;window.newRefresh=__jiraTrimController.refresh();});
  await page.waitForFunction(()=>!!window.releaseContext);
  await page.evaluate(()=>releaseOld());
  // Drain a task after the controlled old read, while the newest read stays held.
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,0)));
  await page.evaluate(()=>releaseContext());await page.evaluate(()=>newRefresh);
  const result=await page.evaluate(()=>pendingMode);assert.equal(result.ok,false);assert.match(result.error,/approve/i);
  assert.equal(await page.locator('[data-jira-trim-hidden]').count(),0);
 }finally{await page.close();}
});

test('rapid editor cycle clicks compute the next mode at execution, not click time',async()=>{
 const page=await fixture();try{
  await page.evaluate(()=>send('JIRA_TRIM_EDIT'));
  await page.evaluate(()=>{window.holdContext=true;const button=document.querySelector('#jira-trim-root').shadowRoot.querySelector('[data-testid="trim-mode-cycle"]');button.click();button.click();});
  await page.waitForFunction(()=>!!window.releaseContext);await page.evaluate(()=>releaseContext());
  const state=await page.evaluate(()=>deliver({type:'JIRA_TRIM_GET_ACTIVE_STATE'}));assert.equal(state.mode,'showAll');
 }finally{await page.close();}
});

test('new issue and authorized reentry default Compact while rerender and reinjection preserve mode and drafts',async()=>{
 const page=await fixture();try{
  await page.evaluate(()=>send('JIRA_TRIM_SET_MODE','custom'));await page.evaluate(()=>send('JIRA_TRIM_EDIT'));
  await page.getByTestId('filled.label').click();await page.getByTestId('trim-hide-block').click();
  for(const name of ['core.js','dom.js','editor.js','content.js'])await page.addScriptTag({path:path.join(ext,name)});
  assert.equal((await page.evaluate(()=>deliver({type:'JIRA_TRIM_GET_ACTIVE_STATE'}))).mode,'custom');assert.equal(await page.getByRole('button',{name:'Restore Filled field',exact:true}).count(),1);
  await page.evaluate(()=>history.pushState({},'','/browse/ABC-2'));
  let state=await page.evaluate(()=>deliver({type:'JIRA_TRIM_GET_ACTIVE_STATE'}));assert.equal(state.mode,'compact');assert.equal(state.editorOpen,false);
  const stale=await page.evaluate(async()=>{const state=await deliver({type:'JIRA_TRIM_GET_ACTIVE_STATE'});history.pushState({},'','/browse/ABC-3');return deliver({type:'JIRA_TRIM_SET_MODE',mode:'custom',expectedTarget:state.target,expectedUrl:'https://jira.example/browse/ABC-2'});});assert.equal(stale.ok,false);
  await page.evaluate(()=>send('JIRA_TRIM_SET_MODE','showAll'));await page.evaluate(()=>history.pushState({},'','/projects/X'));
  state=await page.evaluate(()=>deliver({type:'JIRA_TRIM_GET_ACTIVE_STATE'}));assert.equal(state.allowed,false);assert.equal(await page.locator('[data-jira-trim-hidden]').count(),0);
  await page.evaluate(()=>history.pushState({},'','/browse/ABC-3'));state=await page.evaluate(()=>deliver({type:'JIRA_TRIM_GET_ACTIVE_STATE'}));assert.equal(state.mode,'compact');assert.equal(state.allowed,true);
 }finally{await page.close();}
});
test('HTTP origins do not require secure-context randomUUID and ambiguous automatic fields fail open',async()=>{
 const page=await fixture('http://jira.example');try{
  assert.equal((await page.evaluate(()=>deliver({type:'JIRA_TRIM_GET_ACTIVE_STATE'}))).target.documentToken.length,32);
  await page.evaluate(()=>{const shell=document.querySelector('.shell');shell.after(shell.cloneNode(true));});
  await page.waitForFunction(()=>document.querySelectorAll('[data-jira-trim-hidden]').length===0);
  assert.equal(await page.locator('.shell').first().isVisible(),true);assert.equal(await page.locator('.shell').last().isVisible(),true);
 }finally{await page.close();}
});
test('old closed-over controller restores on a new-worker protocol rejection and is not upgraded by reinjection',async()=>{
 const page=await browser.newPage();await page.route('https://jira.example/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><main><article><section id="legacy-target">Legacy value</section></article></main>'}));await page.goto('https://jira.example/browse/ABC-1');
 try{
  await page.evaluate(()=>{
   window.listeners=[];window.rejectLegacy=false;
   const site={id:'one',baseUrl:'https://jira.example',enabled:true,scope:'issues',rules:[{id:'legacy',enabled:true,label:'Legacy',mode:'block',locator:{kind:'id',value:'legacy-target'},ancestors:0}]};
   window.chrome={runtime:{id:'probe',getURL:p=>'chrome-extension://probe/'+p,onMessage:{addListener:fn=>listeners.push(fn)},sendMessage:async()=>rejectLegacy?{ok:false,protocolVersion:2,configVersion:2,reloadRequired:true,error:'Reload this Jira tab.'}:{ok:true,site}}};
  });
  for(const name of ['core.js','dom.js','editor.js','content.js'])await page.addScriptTag({content:execFileSync('git',['show','42ca25c:extension/'+name],{cwd:path.join(ext,'..'),encoding:'utf8'})});
  await page.locator('#legacy-target').waitFor({state:'hidden'});
  await page.evaluate(()=>{window.originalController=__jiraTrimController;rejectLegacy=true;});
  for(const name of ['core.js','dom.js','editor.js','content.js'])await page.addScriptTag({path:path.join(ext,name)});
  await page.locator('#legacy-target').waitFor({state:'visible'});
  assert.deepEqual(await page.evaluate(()=>({same:originalController===__jiraTrimController,listeners:listeners.length,protocol:__jiraTrimController.protocolVersion||null})),{same:true,listeners:1,protocol:null});
 }finally{await page.close();}
});
