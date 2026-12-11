const {test, expect, chromium}=require('@playwright/test');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const base='http://127.0.0.1:4179';
let context, worker, options, page, profile;
const field=id=>page.locator(`[data-fixture-field="${id}"]`);
async function setMode(mode) {
 await page.bringToFront();
 const result=await options.evaluate(mode=>chrome.runtime.sendMessage({type:'JIRA_TRIM_SET_MODE',protocolVersion:2,mode}),mode);
 expect(result.ok,JSON.stringify(result)).toBe(true);
}
async function edit() {
 await setMode('custom');
 const result=await options.evaluate(()=>chrome.runtime.sendMessage({type:'JIRA_TRIM_EDIT',protocolVersion:2}));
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
 // Existing manual-rule journeys explicitly choose Custom; Compact defaults are tested separately.
 await setMode('custom');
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
 expect((await saved()).sites[0].profiles.custom.rules).toHaveLength(5);
 await page.reload();await setMode('custom');
 for(const id of ['environment','customfield_10191','customfield_10226','customfield_10176'])await expect(field(id)).toBeHidden();
 await expect(field('customfield_12558')).toBeVisible();
 await expect(page.getByTestId('work-item-layout.automation-section-wrapper')).toBeHidden();
 await expect(page.getByRole('textbox',{name:'Comment'})).toBeVisible();
 await page.screenshot({path:testInfo.outputPath('compact.png'),fullPage:true});
 await edit();
 await page.getByRole('button',{name:'Restore Customer ID',exact:true}).click();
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
 await page.reload();await setMode('custom');
 await expect(field('customfield_12558')).toBeHidden();
 await expect(field('environment')).toBeVisible();
});
test('real extension re-applies on Jira rerender and SPA issue navigation, restores on scope exit',async()=>{
 await edit();await field('environment').locator('label').click();
 await page.getByTestId('trim-hide-block').click();await page.getByTestId('trim-save').click();
 await expect(page.getByTestId('trim-toolbar')).toHaveCount(0);
 await page.locator('#rerender').click();await expect(field('environment')).toBeHidden();
 await page.locator('#next-issue').click();await expect(page).toHaveURL(base+'/browse/DEMO-43');await setMode('custom');
 await expect(field('environment')).toBeHidden();
 await page.locator('#dashboard').click();await expect(field('environment')).toBeVisible();
 await page.evaluate(()=>history.pushState({},'','/browse/DEMO-44'));await setMode('custom');
 await expect(field('environment')).toBeHidden();
 await options.getByTestId('trim-site-remove').click();
 await expect(field('environment')).toBeVisible();
 expect((await saved()).sites).toHaveLength(0);
});

test('deep generic app entries and Key details header hide whole containers without losing retained content',async({},testInfo)=>{
 test.setTimeout(90000);
 const apps=page.locator('[data-fixture-app]');
 const pager=page.locator('[data-fixture-app="pagerduty"]');
 const zendesk=page.locator('[data-fixture-app="zendesk"]');
 const checklist=page.locator('[data-fixture-app="checklist"]');
 const header=page.getByTestId('work-item-layout.description-field-section.tabs-section-heading-title');
 const description=page.locator('.description');
 const oldDescription=(await description.boundingBox()).y;
 const oldChecklist=(await checklist.boundingBox()).y;
 await edit();
 await pager.getByTestId('issue-view-layout-group.context-panel-app-title').locator('span').click();
 await page.screenshot({path:testInfo.outputPath('pagerduty-selected.png'),fullPage:true});
 await page.getByTestId('trim-hide-block').click();
 await expect(pager).toBeHidden();
 await expect(zendesk).toBeVisible();await expect(checklist).toBeVisible();
 expect(oldChecklist-(await checklist.boundingBox()).y).toBeGreaterThan(35);
 await header.getByTestId('issue.views.common.collapsible-section.DESCRIPTION.title').click();
 await page.getByTestId('trim-hide-block').click();
 await expect(header).toBeHidden();await expect(description).toBeVisible();
 expect(oldDescription-(await description.boundingBox()).y).toBeGreaterThan(35);
 await page.getByTestId('trim-save').click();
 await expect(page.getByTestId('trim-toolbar')).toHaveCount(0);
 const config=await saved();expect(config.sites[0].profiles.custom.rules).toHaveLength(2);
 await page.reload();await setMode('custom');await expect(pager).toBeHidden();await expect(header).toBeHidden();
 await expect(description).toBeVisible();await expect(zendesk).toBeVisible();await expect(checklist).toBeVisible();
 await expect(page.getByRole('textbox',{name:'Comment'})).toBeVisible();
 await page.screenshot({path:testInfo.outputPath('deep-blocks-hidden.png'),fullPage:true});
 // Reorder real app sections, not their stable identities. A saved rule must not switch to a sibling.
 await apps.evaluateAll(nodes=>nodes[0].parentElement.prepend(nodes[2]));
 await expect(pager).toBeHidden();await expect(zendesk).toBeVisible();await expect(checklist).toBeVisible();
});

test('empty-only field rules react to text edits and survive save, reload, remount and navigation',async({},testInfo)=>{
 test.setTimeout(90000);
 const environment=field('environment');const value=environment.locator('.value');
 await edit();await environment.locator('label').click();
 await expect(page.getByTestId('trim-only-empty')).toBeEnabled();
 await page.getByTestId('trim-only-empty').check();
 await page.screenshot({path:testInfo.outputPath('empty-condition-editor.png'),fullPage:true});
 await page.getByTestId('trim-hide-block').click();await expect(environment).toBeHidden();
 await value.evaluate(el=>el.textContent='0');await expect(environment).toBeVisible();
 // Mutate only CharacterData: no element insertion/replacement can trigger this one.
 await value.evaluate(el=>{el.firstChild.data='\u00a0\u200b ';});await expect(environment).toBeHidden();
 await page.getByTestId('trim-undo').click();await expect(environment).toBeVisible();
 await page.getByTestId('trim-hide-block').click();await expect(environment).toBeHidden();
 await page.getByTestId('trim-save').click();await expect(page.getByTestId('trim-toolbar')).toHaveCount(0);
 expect((await saved()).sites[0].profiles.custom.rules[0].condition).toBe('empty');
 await page.reload();await setMode('custom');await expect(environment).toBeHidden();
 await value.evaluate(el=>el.textContent='false');await expect(environment).toBeVisible();
 await value.evaluate(el=>el.textContent='');await expect(environment).toBeHidden();
 await page.locator('#rerender').click();await expect(environment).toBeHidden();
 await page.locator('#next-issue').click();await expect(environment).toBeHidden();
 await edit();const condition=page.getByTestId('trim-rule-only-empty').first();
 await condition.uncheck();await value.evaluate(el=>el.textContent='Production');
 await expect(environment).toBeHidden();
 await page.getByTestId('trim-cancel').click();await expect(environment).toBeVisible();
 expect((await saved()).sites[0].profiles.custom.rules[0].condition).toBe('empty');
});

test('conditional field rules observe native input value changes without attributes',async()=>{
 const environment=field('environment');const value=environment.locator('.value');
 await edit();await environment.locator('label').click();
 await page.getByTestId('trim-only-empty').check();await page.getByTestId('trim-hide-block').click();
 await page.getByTestId('trim-save').click();await expect(page.getByTestId('trim-toolbar')).toHaveCount(0);
 await value.evaluate(el=>{el.replaceChildren();let input=document.createElement('input');input.type='text';input.setAttribute('aria-label','Synthetic field value');el.append(input);});
 await value.evaluate(el=>{const input=el.querySelector('input');input.value='saved value';input.dispatchEvent(new Event('input',{bubbles:true}));});
 await expect(environment).toBeVisible();
 await value.evaluate(el=>{const input=el.querySelector('input');input.value='';input.dispatchEvent(new Event('change',{bubbles:true}));});
 await expect(environment).toBeHidden();
 // Native value controls remain values even when nested in a label.
 await value.evaluate(el=>{const label=document.createElement('label');const input=document.createElement('input');input.value='Production';label.append(input);el.replaceChildren(label);});
 await expect(environment).toBeVisible();
 // Without explicit field-label chrome, a rich-text heading is value content.
 await environment.locator('[data-testid="work-item-field.rich-text.environment.label"]').evaluate(el=>el.remove());
 await value.evaluate(el=>{const heading=document.createElement('h2');heading.textContent='Production heading';el.replaceChildren(heading);});
 await expect(environment).toBeVisible();
});

test('English options and editor retain a legacy unconditional rule without schema drift',async()=>{
 await expect(options.locator('html')).toHaveAttribute('lang','en');
 expect(await options.locator('body').innerText()).not.toMatch(/[А-Яа-яЁё]/);
 const initial=await saved();
 const legacy={id:'legacy-customer',enabled:true,label:'Customer ID',mode:'block',locator:{kind:'testid',value:'work-item-field.rich-text.customfield_10191.unpinned-field'},ancestors:0};
 initial.sites[0].profiles.custom.rules=[legacy];
 await worker.evaluate(config=>chrome.storage.local.set({jiraTrimConfig:config}),initial);
 await expect(field('customfield_10191').locator('.field')).toBeHidden();
 await edit();expect(await page.getByTestId('trim-toolbar').innerText()).not.toMatch(/[А-Яа-яЁё]/);
 await page.getByTestId('trim-save').click();await expect(page.getByTestId('trim-toolbar')).toHaveCount(0);
 expect((await saved()).sites[0].profiles.custom.rules).toEqual([legacy]);
 await edit();await page.getByTestId('trim-search').fill('definitely absent field');
 await expect(page.getByTestId('trim-toolbar')).toContainText('field');
 expect(await page.getByTestId('trim-toolbar').innerText()).not.toMatch(/[А-Яа-яЁё]/);
});
