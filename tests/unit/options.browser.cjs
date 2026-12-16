'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {chromium}=require('@playwright/test');const fs=require('node:fs');const path=require('node:path');
const ext=path.join(__dirname,'../../extension');const Core=require('../../extension/core.js');let browser;
test.before(async()=>{browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});});
test.after(async()=>browser?.close());
async function optionsPage(initial={version:1,sites:[]}){
  initial=Core.migrateConfig(initial);
  const page=await browser.newPage();
  await page.setContent(fs.existsSync(path.join(ext,'options.html'))?fs.readFileSync(path.join(ext,'options.html'),'utf8'):'<html><body></body></html>');
  await page.evaluate(initial=>{
    window.config=initial;window.requests=[];
    window.chrome={runtime:{sendMessage:async message=>{if(message.type==='JIRA_TRIM_SET_CONFIG'){if(JSON.stringify(message.expectedConfig)!==JSON.stringify(config))return {ok:false,conflict:true,error:'Settings changed in another tab. Try again.'};config=message.config;}return {ok:true,protocolVersion:2,configVersion:2,config:structuredClone(config)};},getURL:p=>'chrome-extension://test-id/'+p},commands:{getAll:async()=>[{name:'cycle-mode',shortcut:'Alt+Q'}]},tabs:{create:async()=>{}},permissions:{request:async args=>{requests.push({args,active:navigator.userActivation.isActive});return true;},remove:async()=>true},storage:{onChanged:{addListener:()=>{}}}};
  },initial);
  await page.addScriptTag({path:path.join(ext,'core.js')});
  if(fs.existsSync(path.join(ext,'options.js')))await page.addScriptTag({path:path.join(ext,'options.js')});
  return page;
}
test('Settings diagnostics controls use only passive routes and download a local censored JSON Blob',async()=>{
  const page=await browser.newPage();await page.setContent(fs.readFileSync(path.join(ext,'options.html'),'utf8'));
  await page.evaluate(()=>{
    window.sent=[];window.reportBlob=null;window.revoked=[];window.recording=false;
    const timeout=window.setTimeout;window.setTimeout=(fn,ms,...args)=>{if(ms===30000)window.expireDiagnosticUI=fn;return timeout(fn,ms,...args);};
    URL.createObjectURL=blob=>{reportBlob=blob;return 'blob:diagnostic-test';};URL.revokeObjectURL=url=>revoked.push(url);
    document.addEventListener('click',event=>{if(event.target.matches('a[download]'))event.preventDefault();});
    window.chrome={runtime:{sendMessage:async payload=>{
      sent.push(payload);
      if(payload.type==='JIRA_TRIM_GET_CONFIG')return {ok:true,protocolVersion:2,configVersion:2,config:{version:2,sites:[]}};
      if(payload.type==='JIRA_TRIM_DIAGNOSTICS_LIST')return {ok:true,protocolVersion:2,configVersion:2,tabs:[{tabId:7,hostname:'jira.example'}]};
      if(payload.type==='JIRA_TRIM_DIAGNOSTICS_START'){recording=true;return {ok:true,protocolVersion:2,configVersion:2,capture:{tabId:7,target:{documentToken:'a'.repeat(32),navigationEpoch:0},recordingToken:'b'.repeat(32)}};}
      if(payload.type==='JIRA_TRIM_DIAGNOSTICS_STOP')recording=false;
      return {ok:true,protocolVersion:2,configVersion:2,recording,report:{schemaVersion:1,privacy:'censored-local-only'}};
    }},commands:{getAll:async()=>[]},storage:{onChanged:{addListener:()=>{}}}};
  });
  await page.addScriptTag({path:path.join(ext,'core.js')});await page.addScriptTag({path:path.join(ext,'options.js')});
  try{
    const start=page.getByTestId('trim-diagnostics-start'),stop=page.getByTestId('trim-diagnostics-stop'),download=page.getByTestId('trim-diagnostics-download');
    await start.waitFor();assert.equal(await download.isDisabled(),true);
    assert.equal(await page.getByTestId('trim-diagnostics-tabs').textContent(),'Tab 1 · jira.example');
    await start.click();await page.evaluate(()=>expireDiagnosticUI());assert.equal(await start.isDisabled(),true,'deadline does not lose the capture handle by enabling premature restart');assert.equal(await download.isDisabled(),false);await stop.click();await download.click();
    const result=await page.evaluate(async()=>({report:JSON.parse(await reportBlob.text()),revoked,sent}));
    assert.equal(result.report.schemaVersion,1);assert.deepEqual(result.revoked,['blob:diagnostic-test']);
    assert.deepEqual(result.sent.filter(message=>message.type.startsWith('JIRA_TRIM_DIAGNOSTICS_')).map(message=>message.type),['JIRA_TRIM_DIAGNOSTICS_LIST','JIRA_TRIM_DIAGNOSTICS_START','JIRA_TRIM_DIAGNOSTICS_STOP','JIRA_TRIM_DIAGNOSTICS_REPORT']);
    assert.ok(!result.sent.some(message=>['JIRA_TRIM_GET_CONTEXT','JIRA_TRIM_GET_ACTIVE_STATE'].includes(message.type)));
  }finally{await page.close();}
});
test('onboarding asks for only the approved origin on a click and can disable or remove a site',async()=>{
  const page=await optionsPage();
  assert.equal(await page.getByTestId('trim-base-url').count(),1);
  assert.equal(await page.getByRole('button',{name:'Approve and add site',exact:true}).count(),1);
  assert.match(await page.getByTestId('trim-sites').textContent(),/No approved sites yet/);
  await page.getByTestId('trim-base-url').fill('https://user@jira.example');await page.getByTestId('trim-add-site').click();
  assert.match(await page.locator('#status[role="status"]').textContent(),/Enter an http\(s\) URL without credentials/);
  assert.equal(await page.evaluate(()=>requests.length),0);
  await page.getByTestId('trim-base-url').fill('https://jira.example:8443/jira/');
  await page.getByTestId('trim-add-site').click();
  await page.waitForTimeout(100);
  const state=await page.evaluate(()=>({config,requests}));
  assert.deepEqual(state.requests,[{args:{origins:['https://jira.example:8443/*']},active:true}]);
  assert.equal(state.config.sites[0].baseUrl,'https://jira.example:8443/jira');
  assert.equal(state.config.sites[0].scope,'issues');
  assert.equal(state.config.sites[0].enabled,true);
  await page.getByTestId('trim-site-enable').uncheck();
  assert.equal(await page.evaluate(()=>config.sites[0].enabled),false);
  await page.getByTestId('trim-site-remove').click();
  assert.equal(await page.evaluate(()=>config.sites.length),0);
  await page.close();
});
test('popup selects modes through active-tab routing, shows actual shortcut and reflects command notifications',async()=>{
 const page=await browser.newPage();await page.setContent(fs.readFileSync(path.join(ext,'popup.html'),'utf8'));
 await page.evaluate(()=>{
  window.sent=[];window.testClosed=false;window.close=()=>testClosed=true;window.mode='compact';window.notices=[];
  window.chrome={runtime:{id:'probe',getURL:p=>'chrome-extension://probe/'+p,onMessage:{addListener:fn=>notices.push(fn)},sendMessage:async payload=>{
   sent.push(payload);if(payload.type==='JIRA_TRIM_SET_MODE')mode=payload.mode;if(payload.type==='JIRA_TRIM_CYCLE_MODE')mode='showAll';
   return {ok:true,protocolVersion:2,configVersion:2,allowed:true,mode,target:{documentToken:'doc',navigationEpoch:0},revision:sent.length};
  },openOptionsPage:async()=>{}},commands:{getAll:async()=>[{name:'cycle-mode',shortcut:''}]},tabs:{create:async()=>{}}};
 });
 await page.addScriptTag({path:path.join(ext,'core.js')});await page.addScriptTag({path:path.join(ext,'popup.js')});
 try{
  await page.getByTestId('trim-mode-custom').click();assert.equal(await page.getByTestId('trim-mode-custom').getAttribute('aria-selected'),'true');
  assert.equal(await page.getByTestId('trim-shortcut').textContent(),'Unassigned');
  await page.evaluate(()=>{
   const original=chrome.runtime.sendMessage;window.holdRead=true;
   chrome.runtime.sendMessage=async payload=>{const result=await original(payload);if(payload.type==='JIRA_TRIM_GET_ACTIVE_STATE' && holdRead){holdRead=false;await new Promise(resolve=>window.releaseRead=resolve);}return result;};
   notices[0]({type:'JIRA_TRIM_ACTIVE_STATE_CHANGED',protocolVersion:2},{id:'probe',url:'chrome-extension://probe/background.js'});
  });
  await page.waitForFunction(()=>!!window.releaseRead);await page.getByTestId('trim-mode-compact').click();
  await page.evaluate(()=>releaseRead());
  assert.equal(await page.getByTestId('trim-mode-compact').getAttribute('aria-selected'),'true','an older state reply cannot repaint a newer action');
  await page.evaluate(()=>{mode='showAll';notices[0]({type:'JIRA_TRIM_ACTIVE_STATE_CHANGED',protocolVersion:2},{id:'probe',url:'chrome-extension://probe/background.js'});});
  await page.waitForFunction(()=>document.querySelector('[data-testid="trim-mode-show-all"]').getAttribute('aria-selected')==='true');
  await page.getByTestId('trim-configure').click();assert.deepEqual(await page.evaluate(()=>sent.at(-1)),{type:'JIRA_TRIM_EDIT',protocolVersion:2});assert.equal(await page.evaluate(()=>testClosed),true);
 }finally{await page.close();}
});
test('options display conditional metadata and English help while preserving original Jira labels',async()=>{
  const rule={id:'conditional',label:'Окружение',enabled:true,mode:'heading',condition:'empty',locator:{kind:'testid',value:'work-item-field.rich-text.environment.unpinned-field'},ancestors:0};
  const page=await optionsPage({version:1,sites:[{id:'one',baseUrl:'https://jira.example',scope:'issues',enabled:true,rules:[rule]}]});
  assert.equal(await page.title(),'Settings · Jira Trim');
  assert.equal(await page.locator('html').getAttribute('lang'),'en');
  assert.match(await page.locator('.rule').textContent(),/Окружение · heading · when empty/);
  assert.match(await page.locator('.help').textContent(),/Hide when empty/);
  await page.getByTestId('trim-rule-enable').uncheck();
  assert.deepEqual(await page.evaluate(()=>config.sites[0].profiles.compact.rules[0]),{...rule,enabled:false});
  await page.close();
});
test('options restore rules by disabling or removing their exact identity',async()=>{
  const rule={id:'r1',label:'Environment',enabled:true,mode:'block',locator:{kind:'testid',value:'work-item-field.rich-text.environment.unpinned-field'},ancestors:1};
  const page=await optionsPage({version:1,sites:[{id:'one',baseUrl:'https://jira.example',scope:'issues',enabled:true,rules:[rule]}]});
  assert.equal(await page.getByTestId('trim-rule-enable').count(),1);
  await page.getByTestId('trim-rule-enable').uncheck();
  assert.equal(await page.evaluate(()=>config.sites[0].profiles.compact.rules[0].enabled),false);
  await page.getByTestId('trim-rule-remove').click();
  assert.equal(await page.evaluate(()=>config.sites[0].profiles.compact.rules.length),0);
  assert.equal(await page.evaluate(()=>requests.length),0);
  await page.close();
});
test('options edits exact site/profile/rule identity and shows the actual assigned shortcut',async()=>{
 const rule={id:'same',enabled:true,label:'Compact rule',mode:'block',locator:{kind:'id',value:'a'},ancestors:0};
 const page=await optionsPage({version:2,sites:[{id:'one',baseUrl:'https://jira.example',enabled:true,scope:'issues',profiles:{compact:{rules:[rule]},custom:{rules:[{...rule,label:'Custom rule'}]}}}]});
 try{
  await page.locator('[data-profile="custom"]').getByTestId('trim-rule-remove').click();
  const profiles=await page.evaluate(()=>config.sites[0].profiles);assert.deepEqual(profiles.compact.rules,[rule]);assert.deepEqual(profiles.custom.rules,[]);
  assert.equal(await page.getByTestId('trim-shortcut').textContent(),'Alt+Q');
 }finally{await page.close();}
});
