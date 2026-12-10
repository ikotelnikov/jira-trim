'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {chromium}=require('@playwright/test');const fs=require('node:fs');const path=require('node:path');
const ext=path.join(__dirname,'../../extension');let browser;
test.before(async()=>{browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});});
test.after(async()=>browser?.close());
async function optionsPage(initial={version:1,sites:[]}){
  const page=await browser.newPage();
  await page.setContent(fs.existsSync(path.join(ext,'options.html'))?fs.readFileSync(path.join(ext,'options.html'),'utf8'):'<html><body></body></html>');
  await page.evaluate(initial=>{
    window.config=initial;window.requests=[];
    window.chrome={runtime:{sendMessage:async message=>{if(message.type==='JIRA_TRIM_SET_CONFIG'){if(JSON.stringify(message.expectedConfig)!==JSON.stringify(config))return {ok:false,conflict:true,error:'Settings changed in another tab. Try again.'};config=message.config;}return {ok:true,config:structuredClone(config)};},getURL:p=>'chrome-extension://test-id/'+p},permissions:{request:async args=>{requests.push({args,active:navigator.userActivation.isActive});return true;},remove:async()=>true},storage:{onChanged:{addListener:()=>{}}}};
  },initial);
  await page.addScriptTag({path:path.join(ext,'core.js')});
  if(fs.existsSync(path.join(ext,'options.js')))await page.addScriptTag({path:path.join(ext,'options.js')});
  return page;
}
test('onboarding asks for only the approved origin on a click and can disable or remove a site',async()=>{
  const page=await optionsPage();
  assert.equal(await page.getByTestId('trim-base-url').count(),1);
  assert.equal(await page.getByRole('button',{name:'Approve and add site',exact:true}).count(),1);
  assert.match(await page.getByTestId('trim-sites').textContent(),/No approved sites yet/);
  await page.getByTestId('trim-base-url').fill('https://user@jira.example');await page.getByTestId('trim-add-site').click();
  assert.match(await page.getByRole('status').textContent(),/Enter an http\(s\) URL without credentials/);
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
test('popup configure delegates only to the active-tab background operation',async()=>{
  const page=await browser.newPage();
  await page.setContent(fs.existsSync(path.join(ext,'popup.html'))?fs.readFileSync(path.join(ext,'popup.html'),'utf8'):'<body></body>');
  await page.evaluate(()=>{window.sent=[];window.testClosed=false;window.close=()=>testClosed=true;window.chrome={runtime:{sendMessage:async payload=>{sent.push(payload);return payload.type==='JIRA_TRIM_GET_CONFIG'?{ok:true,config:{version:1,sites:[]}}:{ok:true};},openOptionsPage:async()=>{}},tabs:{query:async()=>[{id:7,url:'https://jira.example/browse/ABC-1'}]}};});
  await page.addScriptTag({path:path.join(ext,'core.js')});
  if(fs.existsSync(path.join(ext,'popup.js')))await page.addScriptTag({path:path.join(ext,'popup.js')});
  assert.equal(await page.getByTestId('trim-configure').count(),1);
  assert.equal(await page.getByRole('button',{name:'Configure page',exact:true}).count(),1);
  assert.match(await page.getByRole('status').textContent(),/Approve this site in Settings first/);
  assert.equal(await page.locator('html').getAttribute('lang'),'en');
  await page.getByTestId('trim-configure').click();
  assert.deepEqual(await page.evaluate(()=>sent.at(-1)),{type:'JIRA_TRIM_EDIT'});
  assert.equal(await page.evaluate(()=>testClosed),true);
  await page.close();
});
test('options display conditional metadata and English help while preserving original Jira labels',async()=>{
  const rule={id:'conditional',label:'Окружение',enabled:true,mode:'heading',condition:'empty',locator:{kind:'testid',value:'work-item-field.rich-text.environment.unpinned-field'},ancestors:0};
  const page=await optionsPage({version:1,sites:[{id:'one',baseUrl:'https://jira.example',scope:'issues',enabled:true,rules:[rule]}]});
  assert.equal(await page.title(),'Settings · Jira Trim');
  assert.equal(await page.locator('html').getAttribute('lang'),'en');
  assert.match(await page.locator('.rule').textContent(),/Окружение · heading · when empty/);
  assert.match(await page.locator('.help').textContent(),/Hide when empty/);
  await page.getByTestId('trim-rule-enable').uncheck();
  assert.deepEqual(await page.evaluate(()=>config.sites[0].rules[0]),{...rule,enabled:false});
  await page.close();
});
test('options restore rules by disabling or removing their exact identity',async()=>{
  const rule={id:'r1',label:'Environment',enabled:true,mode:'block',locator:{kind:'testid',value:'work-item-field.rich-text.environment.unpinned-field'},ancestors:1};
  const page=await optionsPage({version:1,sites:[{id:'one',baseUrl:'https://jira.example',scope:'issues',enabled:true,rules:[rule]}]});
  assert.equal(await page.getByTestId('trim-rule-enable').count(),1);
  await page.getByTestId('trim-rule-enable').uncheck();
  assert.equal(await page.evaluate(()=>config.sites[0].rules[0].enabled),false);
  await page.getByTestId('trim-rule-remove').click();
  assert.equal(await page.evaluate(()=>config.sites[0].rules.length),0);
  assert.equal(await page.evaluate(()=>requests.length),0);
  await page.close();
});
