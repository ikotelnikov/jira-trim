const {test, expect, chromium}=require('@playwright/test');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const base='http://127.0.0.1:4179';
let context, worker, options, page, profile;
const field=id=>page.locator(`[data-fixture-field="${id}"]`);
async function edit() {
 await page.bringToFront();
 const result=await options.evaluate(()=>chrome.runtime.sendMessage({type:'JIRA_TRIM_EDIT'}));
 expect(result.ok,JSON.stringify(result)).toBe(true);
 await expect(page.getByTestId('trim-toolbar')).toBeVisible();
}
async function saved(){return worker.evaluate(async()=> (await chrome.storage.local.get('jiraTrimConfig')).jiraTrimConfig);}
test.beforeEach(async()=>{
 profile=await fs.mkdtemp(path.join(process.env.TMPDIR||os.tmpdir(),'jira-trim-e2e-'));
 const ext=path.join(profile,'extension');
 await fs.cp(path.resolve('extension'),ext,{recursive:true});
 const manifest=JSON.parse(await fs.readFile(path.join(ext,'manifest.json'),'utf8'));
 // Test-only pregrant: native Chrome permission bubble approval is a separate manual gate.
 manifest.host_permissions=[base+'/*'];
 await fs.writeFile(path.join(ext,'manifest.json'),JSON.stringify(manifest));
 context=await chromium.launchPersistentContext(path.join(profile,'browser'),{
  headless:true,channel:'chromium',executablePath:process.env.CHROMIUM_PATH,
  viewport:{width:1440,height:1100},
  args:['--no-sandbox','--disable-extensions-except='+ext,'--load-extension='+ext],
 });
 worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
 const id=new URL(worker.url()).host;
 options=await context.newPage();
 const url=`chrome-extension://${id}/options.html`;
 try{await options.goto(url);}catch(error){if(options.url()!==url)throw error;}
 await expect(options.getByTestId('trim-base-url')).toBeVisible();
 await options.getByTestId('trim-base-url').fill(base);
 await options.getByTestId('trim-add-site').click();
 await expect(options.getByTestId('trim-site-enable')).toBeChecked();
 page=await context.newPage();await page.goto(base+'/browse/DEMO-42');
});
test.afterEach(async()=>{await context?.close();if(profile)await fs.rm(profile,{recursive:true,force:true});});
test('real extension: mouse selection, compact layout, undo, heading-only, saved rules and restore',async({},testInfo)=>{
 test.setTimeout(90000);
 await page.screenshot({path:testInfo.outputPath('before.png'),fullPage:true});
 const before=(await page.getByTestId('fixture-activity').boundingBox()).y;
 await edit();
 await field('customfield_10191').locator('label').click();
 await expect(page.getByTestId('trim-selected')).toContainText('Customer ID');
 await expect(page.locator('#activated')).toHaveText('Jira field clicks: 0');
 await page.screenshot({path:testInfo.outputPath('editor.png'),fullPage:true});
 await page.getByTestId('trim-hide-block').click();
 await expect(field('customfield_10191')).toBeHidden();
 const after=(await page.getByTestId('fixture-activity').boundingBox()).y;
 expect(before-after).toBeGreaterThan(45);
 await page.keyboard.press('Control+z');
 await expect(field('customfield_10191')).toBeVisible();
 await page.getByTestId('trim-hide-heading').click();
 await expect(field('customfield_10191').locator('label')).toBeHidden();
 await expect(field('customfield_10191').locator('.value')).toHaveText('ACME-123');
 await page.getByTestId('trim-undo').click();
 await page.getByTestId('trim-hide-block').click();
 for(const id of ['environment','customfield_10226','customfield_10176']){
  await field(id).locator('label').click();await page.getByTestId('trim-hide-block').click();
 }
 await page.getByTestId('work-item-layout.automation-section-wrapper').getByRole('button').click();
 await page.getByTestId('trim-hide-block').click();
 await page.getByTestId('trim-save').click();
 await expect(page.getByTestId('trim-toolbar')).toHaveCount(0);
 expect((await saved()).sites[0].rules).toHaveLength(5);
 await page.reload();
 for(const id of ['environment','customfield_10191','customfield_10226','customfield_10176'])await expect(field(id)).toBeHidden();
 await expect(field('customfield_12558')).toBeVisible();
 await expect(page.getByTestId('work-item-layout.automation-section-wrapper')).toBeHidden();
 await expect(page.getByRole('textbox',{name:'Comment'})).toBeVisible();
 await page.screenshot({path:testInfo.outputPath('compact.png'),fullPage:true});
 await edit();
 await page.getByRole('button',{name:'Восстановить Customer ID',exact:true}).click();
 await expect(field('customfield_10191')).toBeVisible();
 await page.getByTestId('trim-cancel').click();
 await expect(field('customfield_10191')).toBeHidden();
 await options.getByTestId('trim-site-enable').uncheck();
 await expect(field('customfield_10191')).toBeVisible();
 expect((await saved()).sites[0].enabled).toBe(false);
});
test('real supplied field variant: two Environment candidates include an admin-pinned field',async()=>{
 await edit();
 await page.getByTestId('trim-search').fill('Environment');
 await expect(page.getByTestId('trim-candidate')).toHaveCount(2);
 await page.getByTestId('trim-candidate').filter({hasText:'customfield_12558'}).click();
 await page.getByTestId('trim-hide-block').click();
 await expect(field('customfield_12558')).toBeHidden();
 await expect(field('environment')).toBeVisible();
 await page.getByTestId('trim-save').click();
 await expect(page.getByTestId('trim-toolbar')).toHaveCount(0);
 await page.reload();
 await expect(field('customfield_12558')).toBeHidden();
 await expect(field('environment')).toBeVisible();
});
test('real extension re-applies on Jira rerender and SPA issue navigation, restores on scope exit',async()=>{
 await edit();await field('environment').locator('label').click();
 await page.getByTestId('trim-hide-block').click();await page.getByTestId('trim-save').click();
 await expect(page.getByTestId('trim-toolbar')).toHaveCount(0);
 await page.locator('#rerender').click();await expect(field('environment')).toBeHidden();
 await page.locator('#next-issue').click();await expect(page).toHaveURL(base+'/browse/DEMO-43');
 await expect(field('environment')).toBeHidden();
 await page.locator('#dashboard').click();await expect(field('environment')).toBeVisible();
 await page.evaluate(()=>history.pushState({},'','/browse/DEMO-44'));
 await expect(field('environment')).toBeHidden();
 await options.getByTestId('trim-site-remove').click();
 await expect(field('environment')).toBeVisible();
 expect((await saved()).sites).toHaveLength(0);
});
