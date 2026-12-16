'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('@playwright/test');
const path=require('node:path');
const ext=path.join(__dirname,'../../extension');
let browser;
test.before(async()=>{browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});});
test.after(async()=>{await browser?.close();});
async function fixture() {
  const page=await browser.newPage();
  await page.route('https://jira.example/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><main><article><section data-testid="work-item-field.rich-text.environment.unpinned-field"><h3 data-testid="field.label">Environment</h3><div id="value">Production</div></section><section id="discussion">Comments</section></article></main>'}));
  await page.goto('https://jira.example/browse/ABC-1');
  for(const name of ['core.js','dom.js','editor.js'])await page.addScriptTag({path:path.join(ext,name)});
  await page.evaluate(()=>{
    // Control the two real navigation callbacks, without rewriting content.js.
    const timeout=window.setTimeout.bind(window),clear=window.clearTimeout.bind(window),interval=window.setInterval.bind(window);
    window.probe={jobs:new Map(),poll:null,next:100000,events:[],holdContext:false,contexts:[],holdSave:false,saves:[]};
    window.setTimeout=(fn,ms,...args)=>{if(ms!==60)return timeout(fn,ms,...args);const id=++probe.next;probe.jobs.set(id,()=>fn(...args));return id;};
    window.clearTimeout=id=>{if(!probe.jobs.delete(id))clear(id);};
    window.setInterval=(fn,ms,...args)=>{if(ms!==400)return interval(fn,ms,...args);probe.poll=()=>fn(...args);return ++probe.next;};
    window.testSite={id:'one',baseUrl:'https://jira.example',scope:'issues',enabled:true,profiles:{custom:{rules:[]},compact:{rules:[{id:'empty',enabled:true,label:'Environment',mode:'block',condition:'empty',locator:{kind:'testid',value:'work-item-field.rich-text.environment.unpinned-field'},ancestors:0}]}}};
    const create=JiraTrimEditor.create;
    JiraTrimEditor.create=options=>{
      const href=location.href,session=create(options),destroy=session.destroy;
      probe.events.push({event:'create',href});
      session.destroy=()=>{probe.events.push({event:'destroy',href});destroy();};
      return session;
    };
    window.listeners=[];
    window.chrome={runtime:{id:'probe',getURL:name=>'chrome-extension://probe/'+name,onMessage:{addListener:fn=>listeners.push(fn)},sendMessage:async payload=>{
      if(payload.type==='JIRA_TRIM_GET_CONTEXT') {
        const result={ok:true,protocolVersion:2,configVersion:2,site:structuredClone(testSite)};
        if(probe.holdContext){probe.holdContext=false;await new Promise(resolve=>probe.contexts.push(resolve));}
        return result;
      }
      if(payload.type==='JIRA_TRIM_SAVE_PROFILES') {
        if(probe.holdSave)await new Promise(resolve=>probe.saves.push(resolve));
        return {ok:true,protocolVersion:2,configVersion:2,site:{...testSite,profiles:payload.profiles}};
      }
      if(payload.type==='JIRA_TRIM_STATE_CHANGED')return {ok:true,protocolVersion:2,configVersion:2};
      throw Error('Unexpected request '+payload.type);
    }}};
    window.deliver=m=>new Promise(resolve=>listeners[0]({protocolVersion:2,...m},{id:'probe',url:'chrome-extension://probe/background.js'},resolve));
    window.send=async type=>{const state=await deliver({type:'JIRA_TRIM_GET_ACTIVE_STATE'});if(!state.ok)return state;const result=await deliver({type,expectedTarget:state.target,expectedUrl:location.href});return result.ok?{ok:true}:result;};
    window.fire=trigger=>{
      if(trigger==='poll'){probe.poll();return 1;}
      const jobs=[...probe.jobs.values()];probe.jobs.clear();jobs.forEach(fn=>fn());return jobs.length;
    };
  });
  await page.addScriptTag({path:path.join(ext,'content.js')});
  await page.evaluate(()=>__jiraTrimController.refresh());
  return page;
}
async function navigate(page,url) {
  await page.evaluate(url=>{history.pushState({},'',url);document.getElementById('value').textContent='Next issue value';},url);
}
async function reconcile(page,trigger) {
  assert.ok(await page.evaluate(trigger=>fire(trigger),trigger)>0,'the real '+trigger+' callback must run');
  await page.evaluate(()=>__jiraTrimController.refresh());
}
for(const trigger of ['poll','mutation'])for(const order of ['EDIT before callback','callback before EDIT'])test('navigation '+trigger+': '+order+' keeps the current editor actionable',async()=>{
  const page=await fixture();
  try {
    await navigate(page,'/browse/ABC-2');
    if(order==='callback before EDIT')await reconcile(page,trigger);
    assert.deepEqual(await page.evaluate(()=>send('JIRA_TRIM_EDIT')),{ok:true});
    assert.equal(await page.getByTestId('trim-toolbar').count(),1);
    // Queue an observer callback even when the reverse-order control consumed the first one.
    await page.evaluate(()=>document.getElementById('value').firstChild.data+=' ');
    await reconcile(page,trigger);
    assert.equal(await page.getByTestId('trim-toolbar').count(),1,'delayed notification must not destroy the current-URL session');
    const condition=page.getByTestId('trim-rule-only-empty');
    await condition.uncheck();
    assert.equal(await condition.isChecked(),false,'the checkbox remains actionable after the callback');
    assert.equal(await page.locator('[data-testid="work-item-field.rich-text.environment.unpinned-field"]').isVisible(),false,'the draft still applies');
    assert.deepEqual(await page.evaluate(()=>probe.events),[{event:'create',href:'https://jira.example/browse/ABC-2'}]);
    await navigate(page,'/browse/ABC-3');await reconcile(page,trigger);
    assert.equal(await page.getByTestId('trim-toolbar').count(),0,'genuinely subsequent navigation must invalidate the old editor');
    assert.equal(await page.locator('[data-testid="work-item-field.rich-text.environment.unpinned-field"]').isVisible(),true,'navigation discards the old draft');
    assert.equal(await page.locator('#discussion').isVisible(),true);
  } finally {await page.close();}
});
for(const notification of ['pending','poll','mutation'])test('navigation during held EDIT context read: '+notification+' rejects the stale request actionably',async()=>{
  const page=await fixture();
  try {
    await page.evaluate(()=>{probe.holdContext=true;window.pendingEdit=send('JIRA_TRIM_EDIT');});
    await page.waitForFunction(()=>probe.contexts.length===1);
    await navigate(page,'/browse/ABC-2');
    if(notification!=='pending')await reconcile(page,notification);
    await page.evaluate(()=>probe.contexts.shift()());
    const response=await page.evaluate(()=>pendingEdit);
    assert.equal(response.ok,false,'a context read spanning navigation must not open a stale session');
    assert.match(response.error,/changed|navigat/i);
    assert.match(response.error,/reopen|again/i,'the error explains how to recover');
    assert.equal(await page.getByTestId('trim-toolbar').count(),0);
    assert.deepEqual(await page.evaluate(()=>probe.events),[],'no stale editor was created, even briefly');
    await reconcile(page,'poll');
    assert.deepEqual(await page.evaluate(()=>send('JIRA_TRIM_EDIT')),{ok:true},'a fresh request can edit the current page');
    await page.evaluate(()=>document.getElementById('value').firstChild.data+=' ');
    await reconcile(page,'mutation');
    const condition=page.getByTestId('trim-rule-only-empty');await condition.uncheck();
    assert.equal(await condition.isChecked(),false,'the recovered current-URL session remains actionable');
  } finally {await page.close();}
});
test('navigation back during a held context read cannot open against an unreconciled URL',async()=>{
  const page=await fixture();
  try {
    await page.evaluate(()=>{probe.holdContext=true;window.pendingEdit=send('JIRA_TRIM_EDIT');});
    await page.waitForFunction(()=>probe.contexts.length===1);
    await navigate(page,'/browse/ABC-2');await reconcile(page,'poll');
    await navigate(page,'/browse/ABC-1');
    await page.evaluate(()=>probe.contexts.shift()());
    const response=await page.evaluate(()=>pendingEdit);
    assert.equal(response.ok,false,'returning to the requested URL still requires reconciling the observed intervening transition');
    assert.match(response.error,/reopen|again/i);
    assert.deepEqual(await page.evaluate(()=>probe.events),[]);
    assert.deepEqual(await page.evaluate(()=>send('JIRA_TRIM_EDIT')),{ok:true});
    // Queue a genuine host mutation: editor-root insertion is intentionally filtered.
    // Keep the delayed native callback assertion rather than relying on our own UI.
    await page.evaluate(()=>document.getElementById('value').firstChild.data+=' ');
    await reconcile(page,'mutation');
    assert.equal(await page.getByTestId('trim-toolbar').count(),1);
  } finally {await page.close();}
});
for(const trigger of ['poll','mutation'])test('navigation '+trigger+' fences a held old save from the current editor',async()=>{
  const page=await fixture();
  try {
    assert.deepEqual(await page.evaluate(()=>send('JIRA_TRIM_EDIT')),{ok:true});
    await page.getByTestId('trim-rule-only-empty').uncheck();
    await page.evaluate(()=>probe.holdSave=true);
    await page.getByTestId('trim-save').click();
    await page.waitForFunction(()=>probe.saves.length===1);
    await navigate(page,'/browse/ABC-2');await reconcile(page,trigger);
    assert.equal(await page.getByTestId('trim-toolbar').count(),0,'navigation closes even a saving editor');
    assert.equal(await page.locator('[data-testid="work-item-field.rich-text.environment.unpinned-field"]').isVisible(),true);
    assert.deepEqual(await page.evaluate(()=>send('JIRA_TRIM_EDIT')),{ok:true});
    await page.getByTestId('trim-rule-only-empty').uncheck();
    await page.evaluate(()=>probe.saves.shift()());
    // Drain queued microtasks/context work without advancing either controlled navigation timer.
    await page.evaluate(()=>__jiraTrimController.refresh());
    assert.equal(await page.getByTestId('trim-toolbar').count(),1,'old save acknowledgement cannot destroy the new editor');
    assert.equal(await page.getByTestId('trim-rule-only-empty').isChecked(),false,'the current draft is preserved');
    assert.equal(await page.locator('[data-testid="work-item-field.rich-text.environment.unpinned-field"]').isVisible(),false);
    assert.deepEqual(await page.evaluate(()=>probe.events),[
      {event:'create',href:'https://jira.example/browse/ABC-1'},
      {event:'destroy',href:'https://jira.example/browse/ABC-1'},
      {event:'create',href:'https://jira.example/browse/ABC-2'}
    ]);
    await page.getByTestId('trim-cancel').click();
    assert.equal(await page.locator('[data-testid="work-item-field.rich-text.environment.unpinned-field"]').isVisible(),true);
  } finally {await page.close();}
});
