'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const {execFileSync}=require('node:child_process');

test('native Alt+Q cycles actual extension modes and page layout under a private X display', {timeout:60000}, async()=>{
 assert.equal(process.platform,'linux','This native harness requires Linux/Xvfb');
 assert.ok(process.env.DISPLAY,'Launch this test using xvfb-run');
 const body=await fs.readFile(path.join(__dirname,'../e2e/fixture.html'));
 const server=http.createServer((request,response)=>{response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});response.end(body);});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 const profile=await fs.mkdtemp(path.join(process.env.TMPDIR||os.tmpdir(),'jira-trim-native-'));
 let context;
 try{
  const ext=path.join(profile,'extension');await fs.cp(path.resolve('extension'),ext,{recursive:true});
  const file=path.join(ext,'manifest.json'),manifest=JSON.parse(await fs.readFile(file,'utf8'));
  // Only this test copy receives a local origin grant; native permission approval is not tested.
  manifest.host_permissions=[base+'/*'];await fs.writeFile(file,JSON.stringify(manifest));
  context=await chromium.launchPersistentContext(path.join(profile,'browser'),{
   headless:false,channel:'chromium',executablePath:process.env.CHROMIUM_PATH,
   viewport:{width:1440,height:1100},args:['--no-sandbox','--disable-extensions-except='+ext,'--load-extension='+ext],
  });
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
  const id=new URL(worker.url()).host,options=await context.newPage(),url='chrome-extension://'+id+'/options.html';
  try{await options.goto(url);}catch(error){if(options.url()!==url)throw error;}
  await options.getByTestId('trim-base-url').fill(base);await options.getByTestId('trim-add-site').click();
  await expect(options.getByTestId('trim-site-enable')).toBeChecked();
  const page=await context.newPage();await page.goto(base+'/browse/DEMO-42');await page.bringToFront();
  const state=()=>options.evaluate(()=>chrome.runtime.sendMessage({type:'JIRA_TRIM_GET_ACTIVE_STATE',protocolVersion:2}));
  await expect.poll(async()=> (await state()).mode).toBe('compact');
  const commands=await worker.evaluate(()=>chrome.commands.getAll());
  const shortcut=commands.find(command=>command.name==='cycle-mode')?.shortcut;
  assert.equal(shortcut,'Alt+Q');
  const observed=['compact'];
  for(const mode of ['custom','showAll','compact','custom']){
   await page.bringToFront();
   // XTest delivers real desktop input to Chromium. No runtime message or page key handler cycles modes.
   execFileSync('python3',[path.join(__dirname,'send-alt-q.py')],{env:{...process.env,JIRA_TRIM_NATIVE_TEST:'1'}});
   await expect.poll(async()=>{const result=await state();assert.equal(result.ok,true,JSON.stringify(result));return result.mode;}).toBe(mode);
   await expect(page.getByTestId('work-item-field.rich-text.customfield_10230.unpinned-field')).toBeVisible({visible:mode!=='compact'});
   observed.push(mode);
  }
  const opened=await options.evaluate(()=>chrome.runtime.sendMessage({type:'JIRA_TRIM_EDIT',protocolVersion:2}));assert.equal(opened.ok,true,JSON.stringify(opened));
  await page.getByTestId('work-item-field.rich-text.customfield_10191.unpinned-field').locator('label').click();
  await page.getByTestId('trim-hide-block').click();
  await expect(page.getByTestId('work-item-field.rich-text.customfield_10191.unpinned-field')).toBeHidden();
  for(const mode of ['showAll','compact','custom']){
   execFileSync('python3',[path.join(__dirname,'send-alt-q.py')],{env:{...process.env,JIRA_TRIM_NATIVE_TEST:'1'}});
   await expect.poll(async()=>{const result=await state();assert.equal(result.editorOpen,true);return result.mode;}).toBe(mode);
   await expect(page.getByTestId('trim-mode-'+(mode==='showAll'?'show-all':mode))).toHaveAttribute('aria-selected','true');
   observed.push(mode);
  }
  await expect(page.getByTestId('work-item-field.rich-text.customfield_10191.unpinned-field')).toBeHidden();
  const stored=await worker.evaluate(async()=> (await chrome.storage.local.get('jiraTrimConfig')).jiraTrimConfig);
  assert.equal(stored.sites[0].profiles.custom.rules.length,0,'Native cycles do not silently save drafts');
  await page.getByTestId('trim-cancel').click();
  await expect(page.getByTestId('work-item-field.rich-text.customfield_10191.unpinned-field')).toBeVisible();
  await fs.mkdir('test-results',{recursive:true});
  await fs.writeFile('test-results/native-hotkey.json',JSON.stringify({browser:context.browser()?.version(),shortcut,observed,nativeKeyDelivery:true,permissionApproval:'synthetic local pregrant only'},null,2));
  console.log('Native shortcut verified:',observed.join(' -> '));
 }finally{await context?.close();await fs.rm(profile,{recursive:true,force:true});await new Promise(resolve=>server.close(resolve));}
});
