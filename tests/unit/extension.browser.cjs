'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {chromium}=require('@playwright/test');const fs=require('node:fs/promises');const path=require('node:path');const os=require('node:os');const http=require('node:http');
const ext=path.join(__dirname,'../../extension');
test('real unpacked extension edits, reloads and restores on a test-granted synthetic origin',async()=>{
  const server=http.createServer((request,response)=>{response.setHeader('content-type','text/html');response.end('<!doctype html><style>.field-shell{padding:24px}</style><main><article><div class="field-shell"><section data-testid="work-item-field.rich-text.environment.unpinned-field"><h3 data-testid="work-item-field.rich-text.environment.unpinned-field.label">Environment</h3><p>Synthetic customer value</p></section></div><section data-testid="work-item-field.text.customfield_10001.pinned-field"><h3 data-testid="work-item-field.text.customfield_10001.pinned-field.label">Pinned field</h3><p>Another value</p></section></article></main>');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const profile=await fs.mkdtemp(path.join(process.env.TMPDIR||os.tmpdir(),'jira-trim-unit-'));
  // Headless Chromium cannot operate the native optional-permission bubble.
  // Pregrant only this ephemeral synthetic origin in a temporary extension copy.
  const testExt=path.join(profile,'extension');await fs.cp(ext,testExt,{recursive:true});
  const manifest=JSON.parse(await fs.readFile(path.join(testExt,'manifest.json'),'utf8'));
  manifest.host_permissions=[base+'/*'];
  await fs.writeFile(path.join(testExt,'manifest.json'),JSON.stringify(manifest));
  let context;
  try{
    context=await chromium.launchPersistentContext(path.join(profile,'browser'),{headless:true,channel:'chromium',executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-extensions-except='+testExt,'--load-extension='+testExt]});
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
    const id=new URL(worker.url()).host;

    const options=await context.newPage();
    const optionsUrl='chrome-extension://'+id+'/options.html';
    try {await options.goto(optionsUrl);}catch(error){if(options.url()!==optionsUrl)throw error;}
    // First-install openOptionsPage can reuse and navigate this same tab.
    await options.getByTestId('trim-base-url').waitFor();
    await options.getByTestId('trim-base-url').fill(base);
    await options.getByTestId('trim-add-site').click();

    await options.getByTestId('trim-site-enable').waitFor({timeout:10000});
    const config=await worker.evaluate(()=>chrome.storage.local.get('jiraTrimConfig'));
    assert.equal(config.jiraTrimConfig.sites[0].baseUrl,base);
    const page=await context.newPage();await page.goto(base+'/browse/TEST-1');
    await page.bringToFront();
    // Use the popup's exact active-tab message via an extension page.
    const result=await options.evaluate(()=>chrome.runtime.sendMessage({type:'JIRA_TRIM_EDIT',protocolVersion:2}));
    assert.equal(result.ok,true,JSON.stringify(result));
    await page.getByTestId('trim-toolbar').waitFor();
    await page.getByTestId('work-item-field.rich-text.environment.unpinned-field.label').click();
    await page.getByTestId('trim-hide-block').click();
    await page.getByTestId('trim-save').click();
    await page.getByTestId('trim-toolbar').waitFor({state:'detached'});
    const saved=await worker.evaluate(()=>chrome.storage.local.get('jiraTrimConfig'));
    assert.equal(saved.jiraTrimConfig.sites[0].profiles.compact.rules.length,1);
    await page.reload();await page.waitForTimeout(300);
    assert.equal(await page.locator('.field-shell').isVisible(),false);
    await options.getByTestId('trim-site-enable').uncheck();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.field-shell').isVisible(),true);
  }finally{await context?.close();await fs.rm(profile,{recursive:true,force:true});await new Promise(resolve=>server.close(resolve));}
});
