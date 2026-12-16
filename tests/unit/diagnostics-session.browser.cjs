'use strict';
// Actual unpacked Chrome/extension routing. Synthetic host pregrant only; no native permission-dialog claim.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const {chromium,expect}=require('@playwright/test');

// Native AX/geometry drives the production closed shadow tree, never changing it to open.
async function axClick(page,driver,name,role='button'){
  let node;await expect.poll(async()=>{node=(await driver.send('Accessibility.getFullAXTree')).nodes.find(n=>n.name?.value===name&&n.role?.value===role);return !!node&&!node.properties?.some(p=>p.name==='disabled'&&p.value?.value);},{timeout:10000}).toBe(true);
  await driver.send('DOM.scrollIntoViewIfNeeded',{backendNodeId:node.backendDOMNodeId});
  const {model}=await driver.send('DOM.getBoxModel',{backendNodeId:node.backendDOMNodeId}),q=model.content;
  await page.mouse.click((q[0]+q[2]+q[4]+q[6])/4,(q[1]+q[3]+q[5]+q[7])/4);
}
async function axStatus(driver,pattern,timeout=10000){await expect.poll(async()=>(await driver.send('Accessibility.getFullAXTree')).nodes.some(n=>typeof n.name?.value==='string'&&pattern.test(n.name.value)),{timeout,intervals:[100,250,500]}).toBe(true);}

test('LIFE-01 actual unpacked Chrome: pending BIND → closed-shadow Close → reopen/Start; old FENCE cannot replace new owner', {timeout:90000},async t=>{
  const dir=await fs.mkdtemp(path.join(process.env.TMPDIR||os.tmpdir(),'jira-trim-session-entry-'));
  const requests=[],source='/* SYNTHETIC_RELATED_SOURCE: actual loaded source, not a mocked debugger response. */\ndocument.getElementById(\':rfixture:\').addEventListener(\'click\',function expandSynthetic(){this.setAttribute(\'aria-expanded\',\'true\');});';
  const server=http.createServer((request,response)=>{
    requests.push(request.url);
    if(request.url==='/linked.js?exact=1'){response.setHeader('content-type','text/javascript');response.end(source);return;}
    response.setHeader('content-type','text/html');response.end('<!doctype html><meta charset="utf-8"><title>SYNTHETIC session fixture</title><p>SYNTHETIC FIXTURE · actual extension UI; no real Jira</p><main><article data-testid="work-item-field.rich-text.customfield_000123.user-pinned-field"><button id=":rfixture:" aria-expanded="false">Synthetic section</button><input value="PRIVATE_ENTRY_CANARY"></article></main><script src="/linked.js?exact=1"></script>');
  });
  let context;
  try{
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    const base='http://127.0.0.1:'+server.address().port,ext=path.join(dir,'extension');
    await fs.cp(path.resolve(__dirname,'../../extension'),ext,{recursive:true});
    const manifest=JSON.parse(await fs.readFile(path.join(ext,'manifest.json'),'utf8'));
    manifest.host_permissions=[base+'/*'];await fs.writeFile(path.join(ext,'manifest.json'),JSON.stringify(manifest));
    context=await chromium.launchPersistentContext(path.join(dir,'profile'),{headless:true,channel:'chromium',...(process.env.CHROMIUM_PATH||process.env.CHROME_PATH?{executablePath:process.env.CHROMIUM_PATH||process.env.CHROME_PATH}:{}),args:['--no-sandbox','--disable-extensions-except='+ext,'--load-extension='+ext]});
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker',{timeout:15000}),id=new URL(worker.url()).host;
    // Instrument, do not mock: every counted attach still calls Chrome's native API.
    await worker.evaluate(()=>{globalThis.fixtureAttachCalls=0;const attach=chrome.debugger.attach.bind(chrome.debugger);chrome.debugger.attach=(...args)=>{globalThis.fixtureAttachCalls++;return attach(...args);};});
    const options=await context.newPage(),url='chrome-extension://'+id+'/options.html';
    try{await options.goto(url);}catch(error){if(options.url()!==url)throw error;}
    await options.getByTestId('trim-base-url').fill(base);await options.getByTestId('trim-add-site').click();
    await expect(options.getByTestId('trim-site-enable')).toBeChecked();
    const page=await context.newPage();await page.goto(base+'/browse/SYNTHETIC-1');
    await page.locator('#jira-trim-style').waitFor({state:'attached'});
    await options.getByTestId('trim-diagnostics-refresh').click();
    assert.equal(await options.getByTestId('trim-session-open').count(),1,'Settings needs the approved separate Open recorder action');
    await options.getByTestId('trim-session-open').click();
    await page.locator('#jira-trim-diagnostics-root').waitFor({state:'attached'});
    const driver=await context.newCDPSession(page);await driver.send('Accessibility.enable');
    const ax=(await driver.send('Accessibility.getFullAXTree')).nodes;
    assert.ok(ax.some(node=>node.name?.value==='Ready — no session data recorded.'),'the actual closed-shadow dock is Ready, not already recording');
    assert.ok(ax.some(node=>node.name?.value==='Start 30 s recording'));
    const tabId=await worker.evaluate(async url=>(await chrome.tabs.query({})).find(tab=>tab.url===url).id,page.url());
    const privateState=await worker.evaluate(async tabId=>{
      const [{result}]=await chrome.scripting.executeScript({target:{tabId,frameIds:[0]},world:'ISOLATED',func:()=>({bridge:Object.hasOwn(globalThis,'__jiraTrimDiagnosticsBridgeV2')})});
      let attached=false;try{await chrome.debugger.sendCommand({tabId},'Runtime.disable');attached=true;}catch{/* expected: no own attachment */}
      return {bridge:result.bridge,attached};
    },tabId);
    assert.deepEqual(privateState,{bridge:false,attached:false});
    const selected=page.locator('[id=":rfixture:"]');
    assert.equal(await selected.getAttribute('aria-expanded'),'false');
    const durableBefore=await worker.evaluate(()=>chrome.storage.local.get(null));
    await worker.evaluate(()=>{
      globalThis.probeResults=[];globalThis.probeHeld=false;globalThis.probeHold=true;
      const handle=enhancedSessions.handle.bind(enhancedSessions);
      enhancedSessions.handle=async(message,sender)=>{const result=await handle(message,sender);if(['JIRA_TRIM_SESSION_CANCEL','JIRA_TRIM_SESSION_BIND'].includes(message.type))probeResults.push({type:message.type,result});return result;};
      const send=chrome.tabs.sendMessage.bind(chrome.tabs);
      chrome.tabs.sendMessage=async(...args)=>{const response=await send(...args);if(args[1]?.type==='JIRA_TRIM_SESSION_FENCE'&&probeHold){probeHold=false;probeHeld=true;await new Promise(r=>globalThis.probeRelease=r);}return response;};
    });
    await axClick(page,driver,'Start 30 s recording');
    await expect.poll(()=>worker.evaluate(()=>probeHeld)).toBe(true);
    await axClick(page,driver,'Close');
    await expect(page.locator('#jira-trim-diagnostics-root')).toHaveCount(0);
    await expect.poll(()=>worker.evaluate(()=>probeResults.some(x=>x.type==='JIRA_TRIM_SESSION_CANCEL'))).toBe(true);
    const cancelled=await worker.evaluate(()=>probeResults.find(x=>x.type==='JIRA_TRIM_SESSION_CANCEL').result);
    assert.deepEqual(cancelled,{ok:true},'Close must synchronously revoke its pending native admission');
    await options.getByTestId('trim-session-open').click();
    await page.locator('#jira-trim-diagnostics-root').waitFor({state:'attached'});
    await axStatus(driver,/Ready — no session data recorded/);
    await axClick(page,driver,'Start 30 s recording');
    await axStatus(driver,/Recording ·/);
    await expect.poll(()=>worker.evaluate(()=>probeResults.some(x=>x.type==='JIRA_TRIM_SESSION_BIND'&&x.result.ok))).toBe(true);
    await worker.evaluate(()=>probeRelease());
    await expect.poll(()=>worker.evaluate(()=>probeResults.filter(x=>x.type==='JIRA_TRIM_SESSION_BIND').length)).toBe(2);
    const results=await worker.evaluate(()=>probeResults),bindings=results.filter(x=>x.type==='JIRA_TRIM_SESSION_BIND');
    assert.equal(bindings[0].result.ok,true,'replacement admission succeeds while old FENCE reply is held');
    assert.equal(bindings[1].result.code,'TARGET_CHANGED','late old native FENCE cannot install an owner');
    await axStatus(driver,/Recording ·/);
    await axClick(page,driver,'Stop');
    await axStatus(driver,/Stopped ·/);
    await axClick(page,driver,'Close');
    await expect(page.locator('#jira-trim-diagnostics-root')).toHaveCount(0);
    assert.equal(await worker.evaluate(()=>fixtureAttachCalls),0,'lifecycle must not implicitly attach or collect');
    assert.deepEqual(await worker.evaluate(()=>chrome.storage.local.get(null)),durableBefore,'lifecycle never edits saved configuration');
    assert.equal(await selected.getAttribute('aria-expanded'),'false');
    const detached=await worker.evaluate(async tabId=>{try{await chrome.debugger.sendCommand({tabId},'Runtime.disable');return false;}catch{return true;}},tabId);
    assert.equal(detached,true);
    t.diagnostic('Native sender/document routing and production closed-shadow controls; synthetic host pregrant; only completed FENCE delivery is artificially held.');
    t.diagnostic('LIFE-01_NATIVE_WITNESS '+JSON.stringify(results));
    await driver.detach();
  }finally{await context?.close();await fs.rm(dir,{recursive:true,force:true});await new Promise(resolve=>server.close(resolve));}
});