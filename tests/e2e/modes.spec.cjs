const {test,expect,chromium}=require('@playwright/test');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {execFileSync}=require('node:child_process');
const base='http://127.0.0.1:4179';
const legacyCommit='42ca25c8cde9b1be6f366f9d69a6130c7506e5e9';
const launch=async(profile,ext)=>chromium.launchPersistentContext(path.join(profile,'browser'),{
 headless:true,channel:'chromium',executablePath:process.env.CHROMIUM_PATH,
 viewport:{width:1440,height:1100},args:['--no-sandbox','--disable-extensions-except='+ext,'--load-extension='+ext],
});
async function grantFixture(ext){
 const file=path.join(ext,'manifest.json');const manifest=JSON.parse(await fs.readFile(file,'utf8'));
 // Test-only origin grant; not the distributable or native permission approval.
 manifest.host_permissions=[base+'/*'];await fs.writeFile(file,JSON.stringify(manifest));
}
const workerFor=async context=>context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');

test('real upgrade keeps legacy rules only in Compact, starts Custom empty and preserves extension identity',async()=>{
 test.setTimeout(90000);
 const profile=await fs.mkdtemp(path.join(process.env.TMPDIR||os.tmpdir(),'jira-trim-upgrade-'));
 let context;
 try{
  const ext=path.join(profile,'extension');
  // Use the actually released old runtime, not a fictional old-schema transport.
  const paths=execFileSync('git',['ls-tree','-r','--name-only',legacyCommit,'--','extension'],{encoding:'utf8'}).trim().split('\n');
  for(const file of paths){const target=path.join(profile,file);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,execFileSync('git',['show',legacyCommit+':'+file]));}
  await grantFixture(ext);context=await launch(profile,ext);
  let worker=await workerFor(context);const oldId=new URL(worker.url()).host;
  const rules=[
   {id:'retained-customer',enabled:true,label:'Customer ID',mode:'block',locator:{kind:'testid',value:'work-item-field.rich-text.customfield_10191.unpinned-field'},ancestors:0},
   {id:'retained-analysis',enabled:false,label:'Impact Analysis',mode:'block',locator:{kind:'testid',value:'work-item-field.rich-text.customfield_10230.unpinned-field'},ancestors:0,condition:'empty'},
  ];
  const legacy={version:1,sites:[{id:'retained-site',baseUrl:base,enabled:true,scope:'issues',rules}]};
  await worker.evaluate(value=>chrome.storage.local.set({jiraTrimConfig:value}),legacy);
  // Overwrite the same installed folder, then perform Chrome's explicit extension reload.
  // Restarting the browser alone may retain the released worker's importScripts cache.
  await fs.cp(path.resolve('extension'),ext,{recursive:true});await grantFixture(ext);
  const manager=await context.newPage();await manager.goto('chrome://extensions');
  const item=manager.locator('extensions-item[id="'+oldId+'"]');
  const developerMode=manager.locator('extensions-toolbar #devMode');
  await expect(developerMode).toBeVisible();
  if(!await developerMode.evaluate(toggle=>toggle.checked))await developerMode.click();
  await expect.poll(()=>developerMode.evaluate(toggle=>toggle.checked)).toBe(true);
  await expect(item.locator('#dev-reload-button')).toBeVisible();
  const replacement=context.waitForEvent('serviceworker',{predicate:next=>next!==worker&&new URL(next.url()).host===oldId});
  await item.locator('#dev-reload-button').click();
  worker=await replacement;
  expect(new URL(worker.url()).host).toBe(oldId);
  await expect.poll(()=>worker.evaluate(()=>globalThis.JiraTrimCore?.emptyConfig().version)).toBe(2);
  await expect.poll(async()=>worker.evaluate(async()=> (await chrome.storage.local.get('jiraTrimConfig')).jiraTrimConfig?.version)).toBe(2);
  const config=await worker.evaluate(async()=> (await chrome.storage.local.get('jiraTrimConfig')).jiraTrimConfig);
  expect(config.sites[0].id).toBe('retained-site');
  expect(config.sites[0].profiles.compact.rules).toEqual(rules);
  expect(config.sites[0].profiles.custom.rules).toEqual([]);
  expect(config.sites[0]).not.toHaveProperty('rules');
  expect(config.sites[0].profiles.compact.rules[0]).not.toHaveProperty('condition');
  const page=await context.newPage();await page.goto(base+'/browse/DEMO-42');
  await expect(page.getByTestId('work-item-field.rich-text.customfield_10191.unpinned-field')).toBeHidden();
  // Automatic Compact behavior reaches fields that were never manually added.
  await expect(page.getByTestId('work-item-field.rich-text.environment.unpinned-field')).toBeHidden();
  const options=await context.newPage();const url='chrome-extension://'+oldId+'/options.html';
  try{await options.goto(url);}catch(error){if(options.url()!==url)throw error;}
  await expect(options.getByTestId('trim-sites')).toContainText(base);
 }finally{await context?.close();await fs.rm(profile,{recursive:true,force:true});}
});

async function withModes(run){
 const profile=await fs.mkdtemp(path.join(process.env.TMPDIR||os.tmpdir(),'jira-trim-modes-'));let context;
 try{
  const ext=path.join(profile,'extension');await fs.cp(path.resolve('extension'),ext,{recursive:true});await grantFixture(ext);
  context=await launch(profile,ext);const worker=await workerFor(context),id=new URL(worker.url()).host;
  const options=await context.newPage(),url='chrome-extension://'+id+'/options.html';
  try{await options.goto(url);}catch(error){if(options.url()!==url)throw error;}
  await options.getByTestId('trim-base-url').fill(base);await options.getByTestId('trim-add-site').click();
  await expect(options.getByTestId('trim-site-enable')).toBeChecked();
  const page=await context.newPage();await page.goto(base+'/browse/DEMO-42');
  const send=async(type,extra={})=>{await page.bringToFront();const result=await options.evaluate(payload=>chrome.runtime.sendMessage({...payload,protocolVersion:2}),{type,...extra});expect(result.ok,JSON.stringify(result)).toBe(true);return result;};
  const config=()=>worker.evaluate(async()=> (await chrome.storage.local.get('jiraTrimConfig')).jiraTrimConfig);
  const choose=async mode=>{const suffix=mode==='showAll'?'show-all':mode;await page.getByTestId('trim-mode-'+suffix).click();await expect(page.getByTestId('trim-mode-'+suffix)).toHaveAttribute('aria-selected','true');};
  const save=async()=>{await page.getByTestId('trim-save').click();await expect(page.getByTestId('trim-toolbar')).toHaveCount(0);};
  await run({context,worker,id,options,page,send,config,choose,save});
 }finally{await context?.close();await fs.rm(profile,{recursive:true,force:true});}
}
const impact=page=>page.getByTestId('work-item-field.rich-text.customfield_10230.unpinned-field');
const customer=page=>page.getByTestId('work-item-field.rich-text.customfield_10191.unpinned-field');
const coding=page=>page.getByTestId('work-item-deeplink-button.button');

test('Compact automatically handles the exact None read view; Custom and Show all keep unlisted fields',async()=>withModes(async({page,send,config})=>{
 await expect(impact(page)).toBeHidden();expect((await send('JIRA_TRIM_GET_ACTIVE_STATE')).mode).toBe('compact');
 expect((await config()).sites[0].profiles).toEqual({compact:{rules:[]},custom:{rules:[]}});
 await send('JIRA_TRIM_SET_MODE',{mode:'custom'});await expect(impact(page)).toBeVisible();
 await send('JIRA_TRIM_SET_MODE',{mode:'compact'});await expect(impact(page)).toBeHidden();
 const value=impact(page).locator('.value');
 for(const text of ['1','None','0','false']){
  await value.evaluate((el,text)=>{const content=document.createElement('div');content.dataset.testid='issue-internal-fields.text-area.text-content-area';content.textContent=text;el.replaceChildren(content);},text);
  await expect(impact(page)).toBeVisible();
 }
 await value.evaluate(el=>{const placeholder=document.createElement('span');placeholder.textContent='None';el.replaceChildren(placeholder);});
 await expect(impact(page)).toBeHidden();
 await send('JIRA_TRIM_SET_MODE',{mode:'showAll'});await expect(impact(page)).toBeVisible();
 expect((await config()).sites[0].profiles).toEqual({compact:{rules:[]},custom:{rules:[]}});
 await page.reload();await expect(impact(page)).toBeHidden();expect((await send('JIRA_TRIM_GET_ACTIVE_STATE')).mode).toBe('compact');
}));

test('both mode lists survive selection carryover, Undo, atomic Done and Cancel without cross-profile loss',async({},testInfo)=>withModes(async({page,send,config,choose,save})=>{
 await send('JIRA_TRIM_EDIT');await expect(page.getByTestId('trim-toolbar')).toBeVisible();
 await customer(page).locator('label').click();await page.getByTestId('trim-hide-block').click();await expect(customer(page)).toBeHidden();
 await choose('custom');await expect(customer(page)).toBeVisible();
 await coding(page).locator('span').last().click();await page.getByTestId('trim-hide-block').click();await expect(coding(page)).toBeHidden();
 await choose('showAll');await expect(customer(page)).toBeVisible();await expect(coding(page)).toBeVisible();await expect(impact(page)).toBeVisible();
 await impact(page).locator('label').click();await choose('compact');
 await expect(page.getByTestId('trim-selected')).toContainText('Impact Analysis');
 await page.getByTestId('trim-hide-block').click();await page.getByTestId('trim-undo').click();
 await impact(page).locator('.value').evaluate(el=>{const content=document.createElement('div');content.dataset.testid='issue-internal-fields.text-area.text-content-area';content.textContent='1';el.replaceChildren(content);});
 await expect(impact(page)).toBeVisible();
 await page.screenshot({path:testInfo.outputPath('compact-editor.png'),fullPage:true});
 await choose('custom');await page.screenshot({path:testInfo.outputPath('custom-editor.png'),fullPage:true});
 await save();const stored=(await config()).sites[0].profiles;
 expect(stored.compact.rules).toHaveLength(1);expect(stored.custom.rules).toHaveLength(1);
 expect(stored.compact.rules[0].locator.value).toBe('work-item-field.rich-text.customfield_10191.unpinned-field');
 expect(stored.custom.rules[0].locator.value).toBe('work-item-deeplink-button.button');
 await send('JIRA_TRIM_SET_MODE',{mode:'compact'});await expect(customer(page)).toBeHidden();await expect(coding(page)).toBeVisible();
 await send('JIRA_TRIM_SET_MODE',{mode:'custom'});await expect(customer(page)).toBeVisible();await expect(coding(page)).toBeHidden();
 await send('JIRA_TRIM_EDIT');await choose('compact');await page.getByRole('button',{name:'Restore Customer ID',exact:true}).click();
 await choose('custom');await page.getByRole('button',{name:'Restore '+stored.custom.rules[0].label,exact:true}).click();
 await choose('showAll');await page.getByTestId('trim-cancel').click();
 expect((await config()).sites[0].profiles).toEqual(stored);
 await send('JIRA_TRIM_SET_MODE',{mode:'compact'});await expect(customer(page)).toBeHidden();
 await send('JIRA_TRIM_SET_MODE',{mode:'custom'});await expect(coding(page)).toBeHidden();
}));

test('popup document reflects authoritative mode changes and rapid cycling; tabs and SPA defaults stay independent',async({},testInfo)=>withModes(async({context,id,page,send})=>{
 const popup=await context.newPage();await popup.goto('chrome-extension://'+id+'/popup.html');
 await page.bringToFront();await popup.reload();await expect(popup.getByTestId('trim-current-mode')).toContainText('Compact');
 // This is the actual popup document's DOM handler without activating its test tab.
 await popup.getByTestId('trim-mode-custom').evaluate(button=>button.click());
 await expect(popup.getByTestId('trim-mode-custom')).toHaveAttribute('aria-selected','true');await expect(impact(page)).toBeVisible();
 await send('JIRA_TRIM_EDIT');await page.getByTestId('trim-mode-show-all').click();
 await expect(popup.getByTestId('trim-mode-show-all')).toHaveAttribute('aria-selected','true');
 const revision=(await send('JIRA_TRIM_GET_ACTIVE_STATE')).revision;
 await popup.getByTestId('trim-mode-cycle').evaluate(button=>{button.click();button.click();button.click();});
 await expect.poll(async()=> (await send('JIRA_TRIM_GET_ACTIVE_STATE')).revision).toBeGreaterThanOrEqual(revision+3);
 await expect(popup.getByTestId('trim-mode-show-all')).toHaveAttribute('aria-selected','true');
 await page.getByTestId('trim-cancel').click();await send('JIRA_TRIM_SET_MODE',{mode:'custom'});
 const second=await context.newPage();await second.goto(base+'/browse/DEMO-43');await expect(impact(second)).toBeHidden();await expect(impact(page)).toBeVisible();
 await page.bringToFront();expect((await send('JIRA_TRIM_GET_ACTIVE_STATE')).mode).toBe('custom');
 await page.locator('#next-issue').click();await expect(impact(page)).toBeHidden();expect((await send('JIRA_TRIM_GET_ACTIVE_STATE')).mode).toBe('compact');
 await send('JIRA_TRIM_SET_MODE',{mode:'showAll'});await popup.reload();await expect(popup.getByTestId('trim-current-mode')).toContainText('Show all');
 await popup.screenshot({path:testInfo.outputPath('popup-modes.png')});
}));

test('native action buttons and their anonymous group hide without triggering host actions or losing neighbors',async({},testInfo)=>withModes(async({page,send,save,config})=>{
 await send('JIRA_TRIM_SET_MODE',{mode:'custom'});await send('JIRA_TRIM_EDIT');
 const first=page.getByTestId('work-item-layout.layout-header.content-panel-quick-action--trigger');
 const second=page.getByTestId('work-item-quick-add.dropdown--trigger');
 await first.locator('svg path').click();await page.getByTestId('trim-hide-block').click();
 await expect(first).toBeHidden();await expect(second).toBeVisible();await expect(coding(page)).toBeVisible();
 await page.getByTestId('trim-undo').click();await expect(first).toBeVisible();
 await second.locator('span').last().click();
 const group=await page.locator('.fixture-action-group').boundingBox();let selectedGroup=false;
 for(let step=0;step<8;step++){
  const outline=await page.locator('#jira-trim-root .outline').boundingBox();
  if(outline&&outline.x<=group.x+1&&outline.x+outline.width>=group.x+group.width-1&&outline.y<=group.y+1&&outline.y+outline.height>=group.y+group.height-1){selectedGroup=true;break;}
  await expect(page.getByTestId('trim-widen')).toBeEnabled();await page.getByTestId('trim-widen').click();
 }
 expect(selectedGroup,'Existing Wider control must reach the entire supplied anonymous button group').toBe(true);
 await page.screenshot({path:testInfo.outputPath('button-group-selected.png'),fullPage:true});
 await page.getByTestId('trim-hide-block').click();
 await expect(first).toBeHidden();await expect(second).toBeHidden();await expect(coding(page)).toBeHidden();
 await expect(page.locator('.description')).toBeVisible();await expect(customer(page)).toBeVisible();
 expect(await page.evaluate(()=>window.actionActivations)).toBe(0);
 expect(await page.evaluate(()=>window.pointerUpActions)).toBe(0);
 await save();expect((await config()).sites[0].profiles.custom.rules[0].locator.kind).toBe('button-group');
 await page.reload();await send('JIRA_TRIM_SET_MODE',{mode:'custom'});
 await expect(first).toBeHidden();await expect(second).toBeHidden();await expect(coding(page)).toBeHidden();
 await expect(page.locator('.description')).toBeVisible();
 await send('JIRA_TRIM_SET_MODE',{mode:'showAll'});await first.click();
 expect(await page.evaluate(()=>window.pointerUpActions)).toBe(1);
}));

test('automatic Compact preserves saved multi-select values and non-text semantic widgets',async()=>withModes(async({page,send})=>{
 await page.evaluate(()=>{
  const fields=document.querySelector('#fields');
  function add(id,label,value){
   const shell=document.createElement('div');shell.className='field-shell';
   const field=document.createElement('div');field.dataset.testid='work-item-field.number.'+id+'.unpinned-field';
   const heading=document.createElement('label');heading.dataset.testid='work-item-field.number.'+id+'.label';heading.textContent=label;
   field.append(heading,value);shell.append(field);fields.append(shell);
  }
  const select=document.createElement('select');select.multiple=true;select.id='value-multiple';
  for(const [value,text] of [['','Placeholder'],['saved','Saved value']]){const option=document.createElement('option');option.value=value;option.textContent=text;option.selected=true;select.append(option);}
  add('customfield_30003','Multiple choices',select);
  const numeric=document.createElement('div');numeric.setAttribute('role','spinbutton');numeric.setAttribute('aria-valuenow','0');
  const style=document.createElement('style');style.textContent='[role="spinbutton"]::before{content:attr(aria-valuenow)}';document.head.append(style);
  add('customfield_30004','Numeric widget',numeric);
  const tree=document.createElement('div');tree.setAttribute('role','tree');const item=document.createElement('div');item.setAttribute('role','treeitem');item.setAttribute('aria-selected','true');item.setAttribute('aria-label','Saved item');tree.append(item);
  add('customfield_30005','Unknown semantic widget',tree);
 });
 await send('JIRA_TRIM_GET_ACTIVE_STATE'); // Acknowledged actual controller reconciliation, not a visibility-before-observer false positive.
 for(const id of ['customfield_30003','customfield_30004','customfield_30005'])await expect(page.getByTestId('work-item-field.number.'+id+'.unpinned-field')).toBeVisible();
 const select=page.locator('#value-multiple'),field=page.getByTestId('work-item-field.number.customfield_30003.unpinned-field');
 expect(await select.evaluate(el=>Array.from(el.selectedOptions,option=>option.value))).toEqual(['','saved']);
 await select.evaluate(el=>{el.options[1].selected=false;el.dispatchEvent(new Event('change',{bubbles:true}));});
 await expect(field).toBeHidden();
 await select.evaluate(el=>{el.options[1].selected=true;el.dispatchEvent(new Event('change',{bubbles:true}));});
 await expect(field).toBeVisible();
 await expect(impact(page)).toBeHidden(); // The real Jira None placeholder remains a valid empty positive control.
}));

test('automatic Compact reacts to ARIA-only fills and clears without a refresh or input event',async()=>withModes(async({page})=>{
 const cases=[['now','aria-valuenow','','0'],['text','aria-valuetext','','Saved'],['selected','aria-selected','false','true']];
 await page.evaluate(cases=>{
  const fields=document.querySelector('#fields');
  for(const [id,attribute,empty] of cases){
   const shell=document.createElement('div');shell.className='field-shell';
   const field=document.createElement('div');field.dataset.testid='work-item-field.number.live_'+id+'.unpinned-field';
   const label=document.createElement('label');label.dataset.testid='work-item-field.number.live_'+id+'.label';label.textContent='Live '+id;
   const value=document.createElement('span');value.id='aria-live-'+id;value.setAttribute(attribute,empty);
   field.append(label,value);shell.append(field);fields.append(shell);
  }
 },cases);
 for(const [id] of cases)await expect(page.getByTestId('work-item-field.number.live_'+id+'.unpinned-field')).toBeHidden();
 for(const [id,attribute,,filled] of cases){
  await page.locator('#aria-live-'+id).evaluate((value,{attribute,filled})=>value.setAttribute(attribute,filled),{attribute,filled});
  await expect(page.getByTestId('work-item-field.number.live_'+id+'.unpinned-field')).toBeVisible();
 }
 for(const [id,attribute,empty] of cases){
  await page.locator('#aria-live-'+id).evaluate((value,{attribute,empty})=>value.setAttribute(attribute,empty),{attribute,empty});
  await expect(page.getByTestId('work-item-field.number.live_'+id+'.unpinned-field')).toBeHidden();
 }
}));


const placeholderFields=[
 ['work-item-field.rich-text.customfield_40001.unpinned-field','work-item-field.rich-text.customfield_40001.label','.rich-value','Add text'],
 ['work-item-field.date.duedate.unpinned-field','work-item-field.date.duedate.label','.date-value','Add due date'],
 ['work-item-field.number.customfield_40003.admin-pinned-field','work-item-field.number.customfield_40003.label','.number-value','Add number'],
];
async function loadPlaceholders(page){
 const html=await fs.readFile(path.join(__dirname,'add-placeholders.html'),'utf8');
 await page.route(base+'/browse/PLACEHOLDER-1',route=>route.fulfill({contentType:'text/html',body:html}));
 await page.goto(base+'/browse/PLACEHOLDER-1');
 await expect(page.getByText('SYNTHETIC DEMO — not authenticated workplace Jira')).toBeVisible();
}
async function cyclePlaceholderValues(page){
 for(const [id,,selector,placeholder] of placeholderFields){
  const field=page.getByTestId(id),value=field.locator(selector);
  for(const text of ['Saved synthetic value','0','false']){
   // Character-data-only changes: no refresh, state query or input event.
   await value.evaluate((el,text)=>el.querySelector('span')?el.querySelector('span').firstChild.data=text:el.firstChild.data=text,text);
   await expect(field).toBeVisible();
   await value.evaluate((el,text)=>el.querySelector('span')?el.querySelector('span').firstChild.data=text:el.firstChild.data=text,placeholder);
   await expect(field).toBeHidden();
  }
  if(selector==='.rich-value'){
   await value.evaluate(el=>el.innerHTML='<div data-testid="issue-internal-fields.text-area.text-content-area">Add text</div>');
   await expect(field).toBeVisible();
   await value.evaluate(el=>el.innerHTML='<span>Add text</span>');await expect(field).toBeHidden();
  }
 }
 await expect(page.locator('#retained-neighbor')).toBeVisible();
}
test('Add-placeholder contracts automatically compact rich text, date and pinned number with live values',async({},testInfo)=>withModes(async({page,send,config})=>{
 await loadPlaceholders(page);
 for(const [id]of placeholderFields)await expect(page.getByTestId(id)).toBeHidden();
 expect((await config()).sites[0].profiles).toEqual({compact:{rules:[]},custom:{rules:[]}});
 await send('JIRA_TRIM_SET_MODE',{mode:'showAll'});
 for(const [id]of placeholderFields)await expect(page.getByTestId(id)).toBeVisible();
 const before=(await page.locator('#retained-neighbor').boundingBox()).y;
 await page.screenshot({path:testInfo.outputPath('add-placeholders-show-all.png'),fullPage:true});
 await send('JIRA_TRIM_SET_MODE',{mode:'compact'});
 for(const [id]of placeholderFields)await expect(page.getByTestId(id)).toBeHidden();
 expect((await page.locator('#retained-neighbor').boundingBox()).y).toBeLessThan(before-150);
 await page.screenshot({path:testInfo.outputPath('add-placeholders-compact.png'),fullPage:true});
 await cyclePlaceholderValues(page);
 // A remount with the same stable identity is still automatically discovered.
 await page.getByTestId(placeholderFields[2][0]).evaluate(el=>el.replaceWith(el.cloneNode(true)));
 await expect(page.getByTestId(placeholderFields[2][0])).toBeHidden();
}));
test('Add-placeholder contracts support saved conditional Custom rules and restore through Show all',async()=>withModes(async({page,send,config,save})=>{
 await loadPlaceholders(page);await send('JIRA_TRIM_SET_MODE',{mode:'custom'});await send('JIRA_TRIM_EDIT');
 for(const [id,label]of placeholderFields){
  await expect(page.getByTestId(id)).toBeVisible();await page.getByTestId(label).click();
  await page.getByTestId('trim-only-empty').check();await page.getByTestId('trim-hide-block').click();
  await expect(page.getByTestId(id)).toBeHidden();
 }
 await save();const profiles=(await config()).sites[0].profiles;
 expect(profiles.compact.rules).toEqual([]);expect(profiles.custom.rules).toHaveLength(3);
 expect(profiles.custom.rules.every(rule=>rule.condition==='empty')).toBe(true);
 await cyclePlaceholderValues(page);
 await page.reload();
 await send('JIRA_TRIM_SET_MODE',{mode:'custom'});
 for(const [id]of placeholderFields)await expect(page.getByTestId(id)).toBeHidden();
 await send('JIRA_TRIM_SET_MODE',{mode:'showAll'});
 for(const [id]of placeholderFields)await expect(page.getByTestId(id)).toBeVisible();
 expect((await config()).sites[0].profiles).toEqual(profiles);
}));


test('passive diagnostics exports 39 fields while bounded updates continue during unrelated churn',async({},testInfo)=>withModes(async({page,options,worker})=>{
 await loadPlaceholders(page);
 await page.evaluate(()=>{
  const source=document.querySelector('[data-testid="work-item-field.rich-text.customfield_40001.unpinned-field"]');
  for(let i=0;i<36;i++){
   const clone=source.cloneNode(true),key='customfield_'+(60000+i);
   for(const node of [clone,...clone.querySelectorAll('*')]){
    node.removeAttribute('data-jira-trim-hidden');
    for(const attr of [...node.attributes])if(attr.value.includes('customfield_40001'))node.setAttribute(attr.name,attr.value.replaceAll('customfield_40001',key));
   }
   document.querySelector('article').append(clone);
  }
  document.title='PRIVATE_DIAGNOSTIC_TITLE';
 });
 await page.waitForFunction(()=>{
  const fields=[...document.querySelectorAll('[data-testid]')].filter(n=>/^work-item-field\..+\.(?:unpinned|pinned|admin-pinned)-field$/.test(n.dataset.testid));
  return fields.length===39 && fields.every(n=>n.closest('[data-jira-trim-hidden]'));
 });
 const beforeStorage=await worker.evaluate(()=>chrome.storage.local.get(null));
 await worker.evaluate(()=>{
  globalThis.diagnosticControllerMessages=[];const original=chrome.tabs.sendMessage.bind(chrome.tabs);
  chrome.tabs.sendMessage=async(...args)=>{diagnosticControllerMessages.push(args[1].type);return original(...args);};
 });
 await options.getByTestId('trim-diagnostics-refresh').click();
 await expect(options.getByTestId('trim-diagnostics-tabs').locator('option')).toHaveCount(1);
 await options.getByTestId('trim-diagnostics-start').click();
 await expect(options.getByTestId('trim-diagnostics-status')).toContainText('Recording');
 await options.screenshot({path:testInfo.outputPath('diagnostics-recording.png'),fullPage:true});
 await page.evaluate(()=>{
  const beat=document.createElement('aside');document.body.append(beat);window.diagnosticHeartbeatTicks=0;
  window.diagnosticHeartbeat=setInterval(()=>beat.setAttribute('aria-live',++diagnosticHeartbeatTicks%2?'off':'polite'),15);
  document.querySelector('.rich-value span').firstChild.data='PRIVATE_DIAGNOSTIC_VALUE';
 });
 await page.waitForFunction(()=>diagnosticHeartbeatTicks>=50);
 await expect(page.getByTestId(placeholderFields[0][0])).toBeVisible();
 await options.getByTestId('trim-diagnostics-stop').click();
 await expect(options.getByTestId('trim-diagnostics-status')).toContainText('ready');
 const downloaded=options.waitForEvent('download');await options.getByTestId('trim-diagnostics-download').click();
 const download=await downloaded;expect(download.suggestedFilename()).toBe('jira-trim-diagnostics.json');
 const target=testInfo.outputPath('diagnostic-export.json');await download.saveAs(target);
 const json=await fs.readFile(target,'utf8'),report=JSON.parse(json);
 expect(report.fields).toHaveLength(39);expect(report.truncated.fields).toBe(false);
 expect(report.stats.applies).toBe(1);expect(report.stats.requests).toBeGreaterThanOrEqual(1);expect(report.stats.resets).toBe(0);expect(report.stats.maxPendingAgeMs).toBeGreaterThan(0);
 expect(report.mutations.some(m=>m.inField)).toBe(true);expect(report.mutations.some(m=>!m.inField)).toBe(true);
 expect(report.build.manifestVersion).toBe(JSON.parse(await fs.readFile(path.resolve('extension/manifest.json'),'utf8')).version);expect(Buffer.byteLength(json)).toBeLessThanOrEqual(131072);
 for(const forbidden of ['PRIVATE','customfield_','Synthetic deliverables','work-item-field.','http:','chrome-extension:','documentToken','recordingToken'])expect(json).not.toContain(forbidden);
 // Exactly one real value mutation applied; diagnostic controls did not add work.
 await expect(page.getByTestId(placeholderFields[0][0])).toBeVisible();
 expect(await worker.evaluate(()=>diagnosticControllerMessages)).toEqual(['JIRA_TRIM_DIAGNOSTICS_PROBE','JIRA_TRIM_DIAGNOSTICS_START','JIRA_TRIM_DIAGNOSTICS_STOP','JIRA_TRIM_DIAGNOSTICS_REPORT']);
 expect(await worker.evaluate(()=>chrome.storage.local.get(null))).toEqual(beforeStorage);
 await options.screenshot({path:testInfo.outputPath('diagnostics-download-ready.png'),fullPage:true});
 await page.evaluate(()=>clearInterval(diagnosticHeartbeat));
 await expect(page.getByTestId(placeholderFields[0][0])).toBeVisible();
}));


for(const invalidation of ['navigation','close'])test('diagnostic old-target '+invalidation+' cannot discard a new capture in another Settings session',async()=>withModes(async({context,worker,id,options,page})=>{
 await expect(impact(page)).toBeHidden();
 const second=await context.newPage();await second.goto(base+'/browse/DEMO-43');await expect(impact(second)).toBeHidden();
 const other=await context.newPage();const settingsURL='chrome-extension://'+id+'/options.html';
 try{await other.goto(settingsURL);}catch(error){if(other.url()!==settingsURL)throw error;}
 const ids=await worker.evaluate(async base=>{
  const tabs=await chrome.tabs.query({});return {a:tabs.find(t=>t.url===base+'/browse/DEMO-42').id,b:tabs.find(t=>t.url===base+'/browse/DEMO-43').id};
 },base);
 await options.getByTestId('trim-diagnostics-refresh').click();await options.getByTestId('trim-diagnostics-tabs').selectOption(String(ids.a));
 await options.getByTestId('trim-diagnostics-start').click();await expect(options.getByTestId('trim-diagnostics-status')).toContainText('Recording');
 await options.getByTestId('trim-diagnostics-stop').click();await expect(options.getByTestId('trim-diagnostics-download')).toBeEnabled();
 await other.getByTestId('trim-diagnostics-refresh').click();await other.getByTestId('trim-diagnostics-tabs').selectOption(String(ids.b));
 // Controlled response barrier: real A report, B Start queued, old A invalidates,
 // then release. No fake report data, forced clicks, sleeps or queue rewriting.
 await worker.evaluate(({a,b})=>{
  globalThis.diagRace={held:false,bReceived:false,oldEvent:false,discards:[]};
  const original=chrome.tabs.sendMessage.bind(chrome.tabs);
  chrome.tabs.sendMessage=async(...args)=>{
   if(args[1].type==='JIRA_TRIM_DIAGNOSTICS_DISCARD')diagRace.discards.push(args[0]);
   const response=await original(...args);
   if(args[0]===a && args[1].type==='JIRA_TRIM_DIAGNOSTICS_REPORT' && !diagRace.held){
    diagRace.held=true;await new Promise(resolve=>diagRace.release=resolve);
   }
   return response;
  };
  chrome.runtime.onMessage.addListener(message=>{if(message.type==='JIRA_TRIM_DIAGNOSTICS_START' && message.tabId===b)diagRace.bReceived=true;return false;});
  chrome.tabs.onUpdated.addListener((tabId,change)=>{if(tabId===a&&(change.url||change.status==='loading'))diagRace.oldEvent=true;});
  chrome.tabs.onRemoved.addListener(tabId=>{if(tabId===a)diagRace.oldEvent=true;});
 },ids);
 await options.getByTestId('trim-diagnostics-download').click();
 await expect.poll(()=>worker.evaluate(()=>diagRace.held)).toBe(true);
 await other.getByTestId('trim-diagnostics-start').click();
 await expect.poll(()=>worker.evaluate(()=>diagRace.bReceived)).toBe(true);
 if(invalidation==='navigation')await page.goto(base+'/browse/DEMO-44');else await page.close();
 await expect.poll(()=>worker.evaluate(()=>diagRace.oldEvent)).toBe(true);
 await worker.evaluate(()=>diagRace.release());
 await expect(other.getByTestId('trim-diagnostics-status')).toContainText('Recording');
 await expect(options.getByTestId('trim-diagnostics-download')).toBeDisabled();
 await other.getByTestId('trim-diagnostics-stop').click();await expect(other.getByTestId('trim-diagnostics-status')).toContainText('ready');
 const downloaded=other.waitForEvent('download');await other.getByTestId('trim-diagnostics-download').click();
 const result=await downloaded;const report=JSON.parse(await fs.readFile(await result.path(),'utf8'));
 expect(report.schemaVersion).toBe(1);expect(report.state.allowed).toBe(true);
 expect(await worker.evaluate(b=>diagRace.discards.includes(b),ids.b)).toBe(false);
}));


async function loadValueMatrix(page){
 const html=await fs.readFile(path.join(__dirname,'value-field-matrix.html'),'utf8');
 const inventory=JSON.parse(await fs.readFile(path.join(__dirname,'value-field-matrix.json'),'utf8'));
 await page.route(base+'/browse/MATRIX-1',route=>route.fulfill({contentType:'text/html',body:html}));
 await page.goto(base+'/browse/MATRIX-1');await expect(page.getByRole('heading',{name:'SYNTHETIC DEMO',exact:true})).toBeVisible();
 return inventory.fields;
}
const matrixVisibility=(page,fields)=>page.evaluate(fields=>fields.map(field=>{
 const node=document.querySelector('[data-testid="'+field.syntheticid+'"]');
 return {id:field.syntheticid,visible:!!node&&node.getClientRects().length>0};
}),fields);
test('independent full forty-field matrix hides 33 empties and retains six values plus unknown assignee',async({},testInfo)=>withModes(async({page,send,config})=>{
 const fields=await loadValueMatrix(page);expect(fields).toHaveLength(40);
 const expected=fields.map(field=>({id:field.syntheticid,visible:field.expected!=='empty'}));
 await expect.poll(()=>matrixVisibility(page,fields)).toEqual(expected);
 await expect(page.locator('[data-synthetic-neighbor]')).toHaveCount(40);
 expect(await page.locator('[data-synthetic-neighbor]').evaluateAll(nodes=>nodes.every(node=>node.getClientRects().length>0))).toBe(true);
 expect((await config()).sites[0].profiles).toEqual({compact:{rules:[]},custom:{rules:[]}});
 await page.screenshot({path:testInfo.outputPath('full-matrix-compact.png'),fullPage:true});
 for(const mode of ['custom','showAll']){
  await send('JIRA_TRIM_SET_MODE',{mode});
  await expect.poll(()=>matrixVisibility(page,fields)).toEqual(fields.map(field=>({id:field.syntheticid,visible:true})));
 }
 await page.screenshot({path:testInfo.outputPath('full-matrix-show-all.png'),fullPage:true});
 await send('JIRA_TRIM_SET_MODE',{mode:'compact'});await expect.poll(()=>matrixVisibility(page,fields)).toEqual(expected);
}));
test('field-local engine restores values and empty remounts during uninterrupted outside churn',async()=>withModes(async({page,worker})=>{
 const fields=await loadValueMatrix(page),target=fields[4],field=page.locator('main').getByTestId(target.syntheticid);
 await expect(field).toBeHidden();
 const tabId=await worker.evaluate(async url=>(await chrome.tabs.query({})).find(tab=>tab.url===url).id,base+'/browse/MATRIX-1');
 await worker.evaluate(async tabId=>chrome.scripting.executeScript({target:{tabId},world:'ISOLATED',func:()=>{
  window.engineCounts={total:0,ids:{}};
  JiraTrimDOM.setDiagnosticClassification(node=>{engineCounts.total++;const id=node.getAttribute('data-testid');engineCounts.ids[id]=(engineCounts.ids[id]||0)+1;});
 }}),tabId);
 const counts=()=>worker.evaluate(async tabId=>(await chrome.scripting.executeScript({target:{tabId},world:'ISOLATED',func:()=>JSON.parse(JSON.stringify(engineCounts))}))[0].result,tabId);
 const resetCounts=()=>worker.evaluate(async tabId=>chrome.scripting.executeScript({target:{tabId},world:'ISOLATED',func:()=>{engineCounts.total=0;engineCounts.ids={};}}),tabId);
 await page.evaluate(()=>{
  const beat=document.createElement('aside');document.body.append(beat);window.engineTicks=0;
  window.engineBeat=setInterval(()=>beat.textContent=String(++engineTicks),15);
 });
 await page.waitForFunction(()=>engineTicks>=30);expect((await counts()).total).toBe(0);
 await field.locator('[data-testid$=".value-container"]').evaluate(node=>{
  const value=document.createElement('span');value.dataset.testid='synthetic-present-value';value.textContent='Synthetic saved value';node.append(value);
 });
 await expect(field).toBeVisible();expect(Object.keys((await counts()).ids)).toEqual([target.syntheticid]);
 await field.getByTestId('synthetic-present-value').evaluate(node=>node.remove());await expect(field).toBeHidden();
 // A label duplicate outside the field does not change its value or trigger classification.
 await resetCounts();await field.locator('[data-testid$=".label"]').evaluate(node=>{const clone=node.cloneNode(true);clone.id='synthetic-duplicate-label';document.body.append(clone);});
 const ticks=await page.evaluate(()=>engineTicks);await page.waitForFunction(t=>engineTicks>=t+20,ticks);
 await expect(field).toBeHidden();expect((await counts()).total).toBe(0);
 await page.locator('#synthetic-duplicate-label').evaluate(node=>node.remove());
 // Actual same-identity field ambiguity still fails open and recovers after removal.
 await field.evaluate(node=>{const clone=node.cloneNode(true);clone.id='synthetic-duplicate-field';for(const el of [clone,...clone.querySelectorAll('*')])el.removeAttribute('data-jira-trim-hidden');document.body.append(clone);});
 await expect(field).toBeVisible();await page.locator('#synthetic-duplicate-field').evaluate(node=>node.remove());await expect(field).toBeHidden();
 // A genuinely new empty wrapper is hidden before the outside heartbeat stops.
 await field.evaluate(node=>{const clone=node.cloneNode(true);for(const el of [clone,...clone.querySelectorAll('*')])el.removeAttribute('data-jira-trim-hidden');node.replaceWith(clone);});
 await expect(field).toBeHidden();
 expect(await page.evaluate(()=>engineTicks)).toBeGreaterThan(ticks);
 await page.evaluate(()=>clearInterval(engineBeat));
}));


async function loadAdversarialField(page,name,inner){
 const id='work-item-field.text.'+name+'.unpinned-field',url=base+'/browse/'+name.toUpperCase()+'-1';
 const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><title>SYNTHETIC DEMO</title></head><body><main><h1>SYNTHETIC DEMO</h1><section data-testid="'+id+'"><label data-testid="field.label">Synthetic safety field '+inner+'</label></section><p id="retained-safety-neighbor">Retained synthetic neighbor</p></main></body></html>';
 await page.route(url,route=>route.fulfill({contentType:'text/html',body:html}));await page.goto(url);
 await expect(page.getByRole('heading',{name:'SYNTHETIC DEMO',exact:true})).toBeVisible();return page.getByTestId(id);
}
test('native semantic values and unknown roles stay visible in Compact and saved conditional Custom',async()=>withModes(async({page,send,save,config})=>{
 const field=await loadAdversarialField(page,'semantic','<input value="" role="combobox" aria-valuetext="Synthetic saved choice">');
 await expect(field).toBeVisible();
 await send('JIRA_TRIM_SET_MODE',{mode:'custom'});await send('JIRA_TRIM_EDIT');
 await field.locator('label').click();await page.getByTestId('trim-only-empty').check();await page.getByTestId('trim-hide-block').click();await save();
 const profiles=(await config()).sites[0].profiles;expect(profiles.compact.rules).toEqual([]);expect(profiles.custom.rules).toHaveLength(1);expect(profiles.custom.rules[0].condition).toBe('empty');
 for(const mode of ['custom','compact']){
  await send('JIRA_TRIM_SET_MODE',{mode});
  await field.locator('input').evaluate(node=>{node.setAttribute('role','combobox');node.setAttribute('aria-valuetext','Synthetic saved choice');});
  await expect(field).toBeVisible();
  await field.locator('input').evaluate(node=>node.removeAttribute('aria-valuetext'));await expect(field).toBeVisible();
  await field.locator('input').evaluate(node=>node.removeAttribute('role'));await expect(field).toBeHidden();
  await field.locator('input').evaluate(node=>node.setAttribute('aria-valuenow','0'));await expect(field).toBeVisible();
  await field.locator('input').evaluate(node=>node.removeAttribute('aria-valuenow'));await expect(field).toBeHidden();
  await field.locator('input').evaluate(node=>node.setAttribute('aria-valuetext','Synthetic saved choice'));await expect(field).toBeVisible();
 }
 await expect(page.locator('#retained-safety-neighbor')).toBeVisible();
}));
test('href-only value changes restore a field before outside churn stops in Compact and conditional Custom',async()=>withModes(async({page,send,save,config})=>{
 const field=await loadAdversarialField(page,'link','<a><svg viewBox="0 0 16 16" role="presentation"><path d="M0 0h1v1H0z"></path></svg></a>');
 await expect(field).toBeHidden();
 await page.evaluate(()=>{const beat=document.createElement('aside');document.body.append(beat);window.linkTicks=0;window.linkBeat=setInterval(()=>beat.textContent=String(++linkTicks),15);});
 const cycle=async()=>{
  const before=await page.evaluate(()=>linkTicks);
  await field.locator('a').evaluate(node=>node.setAttribute('href','https://example.invalid/synthetic-target'));
  await expect(field).toBeVisible();
  const visibleAt=await page.evaluate(()=>linkTicks);await page.waitForFunction(t=>linkTicks>=t+20,visibleAt);await expect(field).toBeVisible();
  await field.locator('a').evaluate(node=>node.removeAttribute('href'));await expect(field).toBeHidden();
  expect(await page.evaluate(()=>linkTicks)).toBeGreaterThan(before);
 };
 await cycle();
 await send('JIRA_TRIM_SET_MODE',{mode:'custom'});await send('JIRA_TRIM_EDIT');
 await field.locator('label').click();await page.getByTestId('trim-only-empty').check();await page.getByTestId('trim-hide-block').click();await save();
 expect((await config()).sites[0].profiles.custom.rules[0].condition).toBe('empty');await expect(field).toBeHidden();
 await cycle();await expect(page.locator('#retained-safety-neighbor')).toBeVisible();await page.evaluate(()=>clearInterval(linkBeat));
}));


for(const [kind,target,attribute,value] of [
 ['optionselected','option','aria-selected','true'],
 ['optiontext','option','aria-valuetext','Synthetic saved choice'],
 ['optionzero','option','aria-valuenow','0'],
 ['optionwidget','option','role','future-widget'],
 ['groupwidget','optgroup','role','future-widget'],
])test('native SELECT descendant '+kind+' remains visible in Compact and conditional Custom',async()=>withModes(async({page,send,save,config})=>{
 const option='<option value="" selected'+(target==='option'?' '+attribute+'="'+value+'"':'')+'>Synthetic placeholder</option>';
 const inner='<select>'+(target==='optgroup'?'<optgroup label="Synthetic group" '+attribute+'="'+value+'">'+option+'</optgroup>':option)+'</select>';
 const field=await loadAdversarialField(page,kind,inner);await expect(field).toBeVisible();
 await send('JIRA_TRIM_SET_MODE',{mode:'custom'});await send('JIRA_TRIM_EDIT');
 await field.locator('label').click({position:{x:4,y:4}});await page.getByTestId('trim-only-empty').check();await page.getByTestId('trim-hide-block').click();await save();
 expect((await config()).sites[0].profiles.custom.rules[0].condition).toBe('empty');
 for(const mode of ['custom','compact']){
  await send('JIRA_TRIM_SET_MODE',{mode});await expect(field).toBeVisible();
  await field.locator(target).evaluate((node,attribute)=>node.removeAttribute(attribute),attribute);await expect(field).toBeHidden();
  await field.locator(target).evaluate((node,{attribute,value})=>node.setAttribute(attribute,value),{attribute,value});await expect(field).toBeVisible();
 }
 await expect(page.locator('#retained-safety-neighbor')).toBeVisible();
}));
