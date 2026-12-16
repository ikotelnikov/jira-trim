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

test('actual unpacked session: Ready → 30-second recording → target/comment → source review → exact download', {timeout:90000},async t=>{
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
    context=await chromium.launchPersistentContext(path.join(dir,'profile'),{headless:true,channel:'chromium',executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-extensions-except='+ext,'--load-extension='+ext]});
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
    await axClick(page,driver,'Start 30 s recording');await axStatus(driver,/^Recording ·/);
    // Explicit synthetic page workload, not evidence about real Jira performance.
    await page.evaluate(async()=>{requestAnimationFrame(()=>{const until=performance.now()+130;while(performance.now()<until){}});await(await fetch('/synthetic-observed-resource')).arrayBuffer();});
    assert.equal(await worker.evaluate(()=>globalThis.fixtureAttachCalls),0,'measurement must not attach debugger');
    await axStatus(driver,/^Stopped · 30(?:\.0)? s recorded$/,40000);
    await axClick(page,driver,'Send diagnostics','checkbox');
    await axClick(page,driver,'What should we investigate?','combobox');await page.keyboard.press('End');await page.keyboard.press('Enter');
    await axClick(page,driver,'Mark a target');
    const rect=await selected.boundingBox();assert.ok(rect);await page.mouse.click(rect.x+rect.width/2,rect.y+rect.height/2);
    await axClick(page,driver,'Comment','textbox');
    const comment='  хочу чтобы поле всегда открывалось сразу развернутым\n<b>literal, not HTML</b>  ';
    await page.keyboard.insertText(comment);await axClick(page,driver,'Add target');
    assert.equal(await selected.getAttribute('aria-expanded'),'false','picking must not invoke the page handler');
    const artifactDir=path.resolve(__dirname,'../../test-results/session-diagnostics',path.basename(dir));await fs.mkdir(artifactDir,{recursive:true});
    await page.screenshot({path:path.join(artifactDir,'integrated-stopped-dock.png')});
    const nextPage=context.waitForEvent('page',{timeout:15000});await axClick(page,driver,'Review & export');
    const review=await nextPage;await review.waitForURL(/\/diagnostics-review\.html\?id=[a-f0-9]{32}$/);
    await expect(review.getByRole('button',{name:'Download JSON',exact:true})).toBeEnabled({timeout:15000});
    const exact=await review.locator('#exact-json').inputValue(),packet=JSON.parse(exact);
    assert.equal(packet.schemaVersion,2);assert.equal(packet.kind,'jira-trim-session');assert.equal(packet.build.manifestVersion,manifest.version);
    assert.equal(packet.measurement.reason,'duration');assert.equal(packet.measurement.elapsedMs,30000);
    assert.ok(packet.measurement.pagePerformance.longTasks.count>=1);assert.ok(packet.measurement.pagePerformance.resources.count>=1);
    assert.equal(packet.annotations.marks.length,1);assert.equal(packet.annotations.marks[0].comment,comment);
    assert.equal(packet.annotations.marks[0].phase,'post-recording');assert.equal(packet.annotations.marks[0].intent,'behavior');
    assert.ok(packet.annotations.marks[0].structure.nodes.some(node=>node.fieldKey==='customfield_000123'&&node.fieldMarker==='canonical'));
    assert.ok(packet.sourceCapture.items.some(item=>item.code===source),'native collector must return the actual complete selected loaded source');
    assert.ok(!exact.includes('PRIVATE_ENTRY_CANARY'));assert.ok(!exact.includes(base));
    assert.equal(requests.filter(url=>url==='/linked.js?exact=1').length,1,'source collection must not refetch');
    const downloading=review.waitForEvent('download');await review.getByRole('button',{name:'Download JSON',exact:true}).click();
    const download=await downloading;assert.equal(download.suggestedFilename(),'jira-trim-session-diagnostics.json');
    const downloaded=await fs.readFile(await download.path(),'utf8');assert.equal(downloaded,exact,'downloaded bytes must match the private exact preview');
    assert.deepEqual(await worker.evaluate(()=>chrome.storage.local.get(null)),durableBefore,'diagnostics must not rewrite rules/configuration');
    assert.equal(await selected.getAttribute('aria-expanded'),'false');
    await review.evaluate(()=>{const label=document.createElement('p');label.textContent='SYNTHETIC FIXTURE · actual extension review and Chrome debugger; no real Jira';document.body.prepend(label);});
    await review.screenshot({path:path.join(artifactDir,'integrated-private-review.png'),fullPage:true});
    assert.equal(await worker.evaluate(()=>globalThis.fixtureAttachCalls),1,'source capture uses exactly one actual native attachment');
    assert.equal(await worker.evaluate(async tabId=>{try{await chrome.debugger.sendCommand({tabId},'Runtime.disable');return true;}catch{return false;}},tabId),false,'source capture must be detached before review/export');
    // Native CHANGED revokes the old artifact while keeping the stopped measurement.
    await page.bringToFront();await axClick(page,driver,'Send diagnostics','checkbox');
    await expect(review.locator('#exact-json')).toHaveValue('');await expect(review.locator('#download')).toBeDisabled();
    const previewPage=context.waitForEvent('page',{timeout:15000});await axClick(page,driver,'Review & export');
    const metrics=await previewPage;await metrics.waitForURL(/\/diagnostics-review\.html\?id=[a-f0-9]{32}$/);
    await expect(metrics.locator('#download')).toBeEnabled({timeout:15000});
    const metricsExact=await metrics.locator('#exact-json').inputValue(),metricsPacket=JSON.parse(metricsExact);
    assert.equal(metricsPacket.annotations.consent,false);assert.deepEqual(metricsPacket.annotations.marks,[]);
    assert.deepEqual(metricsPacket.measurement,packet.measurement,'consent withdrawal retains the same stopped measurement');
    assert.equal(metricsPacket.sourceCapture.state,'not-requested');assert.deepEqual(metricsPacket.sourceCapture.items,[]);
    assert.equal(metricsExact.includes(comment),false);assert.equal(await worker.evaluate(()=>globalThis.fixtureAttachCalls),1,'metrics-only PREVIEW must not attach debugger');
    const metricsDownload=metrics.waitForEvent('download');await metrics.locator('#download').click();
    assert.equal(await fs.readFile(await(await metricsDownload).path(),'utf8'),metricsExact);
    assert.deepEqual(await worker.evaluate(()=>chrome.storage.local.get(null)),durableBefore);
    t.diagnostic('SYNTHETIC actual-extension screenshots: '+artifactDir);
    await driver.detach();
  }finally{await context?.close();await fs.rm(dir,{recursive:true,force:true});await new Promise(resolve=>server.close(resolve));}
});
