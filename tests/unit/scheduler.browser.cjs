'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {chromium}=require('@playwright/test'),path=require('node:path');
const ext=path.join(__dirname,'../../extension');let browser;
test.before(async()=>{browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});});
test.after(async()=>browser?.close());
async function fixture(count=2,{controlled=false,iconLink=false,multipleSelect=false,mode='compact'}={}){
 const page=await browser.newPage();
 const fields=Array.from({length:count},(_,i)=>'<div class="shell" style="padding:8px"><section data-testid="work-item-field.text.synthetic_'+i+'.unpinned-field"><label data-testid="synthetic_'+i+'.label">Synthetic field</label><p class="value">'+(i===0?(multipleSelect?'<select id="value-select" multiple><option value="" selected>Empty</option><option value="saved" selected>Saved</option></select>':iconLink?'<a id="value-link"><svg width="16" height="16"><path d="M0 0h16v16H0z"/></svg></a>':''):'Synthetic value')+'</p></section></div>').join('');
 await page.route('https://jira.example/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><main><article>'+fields+'<section id="manual"><h2>Manual heading</h2><p>Manual value</p></section></article><aside id="heartbeat" aria-live="polite"></aside></main>'}));await page.goto('https://jira.example/browse/SYN-1');
 await page.evaluate(controlled=>{
  window.testSite={id:'synthetic',baseUrl:location.origin,scope:'issues',enabled:true,profiles:{compact:{rules:[]},custom:{rules:[]}}};window.listeners=[];window.classifications=[];window.discovery=[];
  window.chrome={runtime:{id:'probe',getURL:p=>'chrome-extension://probe/'+p,getManifest:()=>({version:'0.3.2'}),onMessage:{addListener:fn=>listeners.push(fn)},sendMessage:async m=>{const result={ok:true,protocolVersion:2,configVersion:2,site:structuredClone(testSite)};if(m.type==='JIRA_TRIM_GET_CONTEXT' && window.holdContext){window.holdContext=false;await new Promise(resolve=>window.releaseContext=resolve);}return result;}}};
  window.deliver=payload=>new Promise(resolve=>listeners[0]({protocolVersion:2,...payload},{id:'probe',url:'chrome-extension://probe/background.js'},resolve));
  if(controlled){const timeout=setTimeout,clear=clearTimeout;window.pendingTimers=new Map();let sequence=100000;window.setTimeout=(fn,ms,...args)=>{if(ms===60){const id=++sequence;pendingTimers.set(id,{fn,ms,args});return id;}return timeout(fn,ms,...args);};window.clearTimeout=id=>{if(!pendingTimers.delete(id))clear(id);};window.flushTimer=()=>{const [id,item]=pendingTimers.entries().next().value||[];if(item){pendingTimers.delete(id);item.fn(...item.args);}};}
 },controlled);
 for(const name of ['core.js','dom.js','editor.js'])await page.addScriptTag({path:path.join(ext,name)});
 await page.evaluate(()=>{JiraTrimDOM.setDiagnosticClassification(node=>classifications.push(node.getAttribute('data-testid')));const query=Document.prototype.querySelectorAll;Document.prototype.querySelectorAll=function(selector){if(selector==='[data-testid]')discovery.push(selector);return query.call(this,selector);};});
 if(mode==='custom')await page.evaluate(()=>{const anchor=document.querySelector('[data-testid^="work-item-field."]');testSite.profiles.custom.rules=[JiraTrimDOM.makeRule({anchor,element:anchor.parentElement},'block','empty')];});
 await page.addScriptTag({path:path.join(ext,'content.js')});
 if(multipleSelect)await page.locator('#jira-trim-style').waitFor({state:'attached'});
 await page.locator('.shell').first().waitFor({state:multipleSelect?'visible':'hidden'});
 if(mode==='custom')await page.evaluate(async()=>{const state=await deliver({type:'JIRA_TRIM_GET_ACTIVE_STATE'});await deliver({type:'JIRA_TRIM_SET_MODE',mode:'custom',expectedTarget:state.target,expectedUrl:location.href});});
 await page.evaluate(()=>{classifications=[];discovery=[];});return page;
}
async function turn(page){await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));}
test('irrelevant outside churn does no discovery or classification; a value mutation classifies only its field of 39',async()=>{
 const page=await fixture(39);try{
  await page.evaluate(async()=>{for(let index=0;index<10;index++){const heartbeat=document.querySelector('#heartbeat');heartbeat.textContent='Tick '+index;heartbeat.setAttribute('aria-live',index%2?'off':'polite');await new Promise(resolve=>setTimeout(resolve,15));}});
  assert.deepEqual(await page.evaluate(()=>({classifications,discovery})),{classifications:[],discovery:[]});
  await page.locator('.value').nth(1).evaluate(node=>node.firstChild.data='');
  await page.locator('.shell').nth(1).waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>classifications),['work-item-field.text.synthetic_1.unpinned-field']);
  assert.deepEqual(await page.evaluate(()=>discovery),[]);
  assert.equal(await page.locator('.shell').first().isVisible(),false,'untouched empty target retained');
 }finally{await page.close();}
});
for(const mode of ['compact','custom'])test(mode+' href-only value changes restore and re-hide the same icon-only link field during a 15ms outside heartbeat',async()=>{
 const page=await fixture(39,{iconLink:true,mode});try{
  assert.equal(await page.locator('.shell').first().isVisible(),false,'blank icon-only link starts hidden');
  assert.equal(await page.locator('#value-link').getAttribute('href'),null);
  await page.evaluate(()=>{
   window.originalLink=document.querySelector('#value-link');window.ticks=0;window.beat=setInterval(()=>document.querySelector('#heartbeat').textContent=String(++ticks),15);
   window.engineMessages=[];const send=chrome.runtime.sendMessage;chrome.runtime.sendMessage=message=>{engineMessages.push(message.type);return send(message);};
   window.deliver=()=>{throw new Error('No controller messages during href-only observation');};
   originalLink.setAttribute('href','https://synthetic.example/value');
  });
  await page.waitForFunction(()=>ticks>=25);
  assert.equal(await page.locator('.shell').first().isVisible(),true,'href alone restores the field before heartbeat stops');
  assert.deepEqual(await page.evaluate(()=>[...new Set(classifications)]),['work-item-field.text.synthetic_0.unpinned-field']);
  if(mode==='compact')assert.equal(await page.evaluate(()=>classifications.length),1,'one local classification, not a global fallback');
  assert.deepEqual(await page.evaluate(()=>discovery),[]);
  const start=await page.evaluate(()=>{classifications=[];originalLink.removeAttribute('href');return ticks;});
  await page.waitForFunction(start=>ticks>=start+25,start);
  assert.equal(await page.locator('.shell').first().isVisible(),false,'removing href re-hides the still-proven-empty field during heartbeat');
  assert.deepEqual(await page.evaluate(()=>[...new Set(classifications)]),['work-item-field.text.synthetic_0.unpinned-field']);
  if(mode==='compact')assert.equal(await page.evaluate(()=>classifications.length),1);
  assert.deepEqual(await page.evaluate(()=>({discovery,engineMessages,sameLink:originalLink===document.querySelector('#value-link'),text:originalLink.textContent,children:originalLink.children.length,running:!!beat && ticks>25})),{discovery:[],engineMessages:[],sameLink:true,text:'',children:1,running:true});
  assert.equal(await page.locator('.shell').nth(1).isVisible(),true,'unrelated populated field remains visible');
 }finally{await page.close();}
});
test('outside href additions, changes and removals classify no unrelated fields or discover globally',async()=>{
 const page=await fixture(39,{controlled:true});try{
  await page.evaluate(()=>{const link=document.createElement('a');link.id='outside-link';document.querySelector('#heartbeat').append(link);});await turn(page);
  assert.deepEqual(await page.evaluate(()=>({classifications,discovery,pending:pendingTimers.size})),{classifications:[],discovery:[],pending:0});
  for(const href of ['https://synthetic.example/one','https://synthetic.example/two',null]){
   await page.locator('#outside-link').evaluate((node,href)=>{if(href===null)node.removeAttribute('href');else node.setAttribute('href',href);},href);await turn(page);
   assert.deepEqual(await page.evaluate(()=>({classifications,discovery,pending:pendingTimers.size})),{classifications:[],discovery:[],pending:0});
  }
 }finally{await page.close();}
});
for(const mode of ['compact','custom'])test(mode+' removing only multiple reinterprets selected values and hides the newly blank field during a 15ms outside heartbeat',async()=>{
 const page=await fixture(39,{multipleSelect:true,mode});try{
  assert.equal(await page.locator('.shell').first().isVisible(),true,'later populated selection keeps the multiple select visible');
  assert.deepEqual(await page.locator('#value-select').evaluate(node=>({value:node.value,selected:[...node.selectedOptions].map(option=>option.value),state:JiraTrimDOM.classifyField(node.closest('[data-testid^="work-item-field."]')).state})),{value:'',selected:['','saved'],state:'present'});
  await page.evaluate(()=>{
   window.originalSelect=document.querySelector('#value-select');window.originalOptions=[...originalSelect.options];window.originalMarkup=originalSelect.innerHTML;
   window.fieldMutations=[];new MutationObserver(records=>fieldMutations.push(...records.map(record=>({type:record.type,attribute:record.attributeName})))).observe(originalSelect.parentElement,{subtree:true,attributes:true,childList:true,characterData:true});
   window.nativeEvents=[];for(const name of ['input','change'])originalSelect.addEventListener(name,()=>nativeEvents.push(name));
   window.engineMessages=[];const send=chrome.runtime.sendMessage;chrome.runtime.sendMessage=message=>{engineMessages.push(message.type);return send(message);};
   window.deliver=()=>{throw new Error('No controller messages during multiple-only observation');};
   window.ticks=0;window.beat=setInterval(()=>document.querySelector('#heartbeat').textContent=String(++ticks),15);
   originalSelect.removeAttribute('multiple');
  });
  assert.deepEqual(await page.locator('#value-select').evaluate(node=>({value:node.value,selected:[...node.selectedOptions].map(option=>option.value),state:JiraTrimDOM.classifyField(node.closest('[data-testid^="work-item-field."]')).state})),{value:'',selected:[''],state:'empty'});
  await page.waitForFunction(()=>ticks>=25);
  assert.equal(await page.locator('.shell').first().isVisible(),false,'multiple removal alone hides the now-empty field before heartbeat stops');
  assert.deepEqual(await page.evaluate(()=>[...new Set(classifications)]),['work-item-field.text.synthetic_0.unpinned-field']);
  if(mode==='compact')assert.equal(await page.evaluate(()=>classifications.length),1,'exactly one field-local classification');
  assert.deepEqual(await page.evaluate(()=>({discovery,engineMessages,nativeEvents,fieldMutations,sameSelect:originalSelect===document.querySelector('#value-select'),sameOptions:originalOptions.every((node,index)=>node===originalSelect.options[index]),sameMarkup:originalMarkup===originalSelect.innerHTML,running:!!beat && ticks>=25})),{discovery:[],engineMessages:[],nativeEvents:[],fieldMutations:[{type:'attributes',attribute:'multiple'}],sameSelect:true,sameOptions:true,sameMarkup:true,running:true});
  assert.equal(await page.locator('.shell').nth(1).isVisible(),true,'unrelated populated field remains visible');
 }finally{await page.close();}
});
test('outside multiple removals and additions classify no unrelated fields or discover globally',async()=>{
 const page=await fixture(39,{controlled:true});try{
  await page.evaluate(()=>{const select=document.createElement('select');select.id='outside-select';select.multiple=true;document.querySelector('#heartbeat').append(select);});await turn(page);
  assert.deepEqual(await page.evaluate(()=>({classifications,discovery,pending:pendingTimers.size})),{classifications:[],discovery:[],pending:0});
  for(const multiple of [false,true,false]){
   await page.locator('#outside-select').evaluate((node,multiple)=>node.toggleAttribute('multiple',multiple),multiple);await turn(page);
   assert.deepEqual(await page.evaluate(()=>({classifications,discovery,pending:pendingTimers.size})),{classifications:[],discovery:[],pending:0});
  }
 }finally{await page.close();}
});
test('deactivation cancels a held dirty batch instead of leaving a stale timer',async()=>{
 const page=await fixture(2,{controlled:true});try{
  await page.locator('.value').first().evaluate(node=>node.textContent='Pending value');await turn(page);
  assert.equal(await page.evaluate(()=>pendingTimers.size),1);
  await page.evaluate(async()=>{testSite=null;await __jiraTrimController.refresh();});
  assert.equal(await page.evaluate(()=>pendingTimers.size),0,'no old deadline survives authority loss');
  assert.equal(await page.locator('[data-jira-trim-hidden]').count(),0);
  assert.equal(await page.locator('#jira-trim-style').count(),0);
 }finally{await page.close();}
});
test('navigation cancels a held dirty batch before a new context read completes',async()=>{
 const page=await fixture(2,{controlled:true});try{
  await page.locator('.value').first().evaluate(node=>node.textContent='Pending value');await turn(page);
  assert.equal(await page.evaluate(()=>pendingTimers.size),1);
  await page.evaluate(()=>{window.holdContext=true;history.pushState({},'','/browse/SYN-2');dispatchEvent(new PopStateEvent('popstate'));});
  await page.waitForFunction(()=>!!window.releaseContext);
  assert.equal(await page.evaluate(()=>pendingTimers.size),0,'navigation clears old deadlines immediately');
  await page.locator('.value').nth(1).evaluate(node=>node.textContent='');await turn(page);
  assert.equal(await page.evaluate(()=>pendingTimers.size),0,'old site authority cannot schedule work during a new-URL read');
  assert.equal(await page.locator('[data-jira-trim-hidden]').count(),0);
  await page.evaluate(()=>releaseContext());
 }finally{await page.close();}
});
test('spacing-parent identity changes invalidate the cached automatic wrapper without a field mutation',async()=>{
 const page=await fixture(2,{controlled:true});try{
  await page.locator('.shell').first().evaluate(node=>node.id='retained-layout-owner');await turn(page);
  await page.evaluate(()=>flushTimer());
  assert.equal(await page.locator('.shell').first().getAttribute('data-jira-trim-hidden'),null,'identified parent restored');
  assert.equal(await page.locator('[data-testid^="work-item-field."]').first().getAttribute('data-jira-trim-hidden'),'','hide narrows to the exact field');
  assert.deepEqual(await page.evaluate(()=>classifications),['work-item-field.text.synthetic_0.unpinned-field']);
 }finally{await page.close();}
});
test('one non-resetting deadline coalesces in order and mutations during apply receive a follow-up batch',async()=>{
 const page=await fixture(3,{controlled:true});try{
  await page.locator('.value').first().evaluate(node=>node.textContent='Synthetic filled');await turn(page);
  const first=await page.evaluate(()=>[...pendingTimers.keys()][0]);
  await page.locator('.value').nth(1).evaluate(node=>node.textContent='');await turn(page);
  assert.deepEqual(await page.evaluate(()=>[...pendingTimers].map(([id,item])=>({id,ms:item.ms}))),[{id:first,ms:60}]);
  await page.evaluate(()=>{const original=JiraTrimDOM.emptyFieldTargets;let once=true;JiraTrimDOM.emptyFieldTargets=anchors=>{const result=original(anchors);if(once){once=false;document.querySelectorAll('.value')[2].textContent='';}return result;};flushTimer();});await turn(page);
  assert.deepEqual(await page.evaluate(()=>classifications),['work-item-field.text.synthetic_0.unpinned-field','work-item-field.text.synthetic_1.unpinned-field']);
  assert.equal(await page.evaluate(()=>pendingTimers.size),1,'mutation delivered after apply has its own deadline');
  await page.evaluate(()=>flushTimer());
  assert.deepEqual(await page.evaluate(()=>classifications),['work-item-field.text.synthetic_0.unpinned-field','work-item-field.text.synthetic_1.unpinned-field','work-item-field.text.synthetic_2.unpinned-field']);
  assert.equal(await page.locator('.shell').first().isVisible(),true);assert.equal(await page.locator('.shell').nth(1).isVisible(),false);assert.equal(await page.locator('.shell').nth(2).isVisible(),false);
 }finally{await page.close();}
});
test('new retained siblings restore a hidden spacing parent and narrow hiding during outside heartbeat',async()=>{
 const page=await fixture();try{
  await page.evaluate(()=>{window.ticks=0;window.beat=setInterval(()=>document.querySelector('#heartbeat').textContent=String(++ticks),15);const p=document.createElement('p');p.id='retained-sibling';p.textContent='Synthetic retained comment';document.querySelector('.shell').append(p);});
  await page.waitForFunction(()=>ticks>=25);
  assert.equal(await page.locator('#retained-sibling').isVisible(),true);
  assert.equal(await page.locator('.shell').first().getAttribute('data-jira-trim-hidden'),null);
  assert.equal(await page.locator('[data-testid^="work-item-field."]').first().isVisible(),false);
  assert.deepEqual(await page.evaluate(()=>classifications),['work-item-field.text.synthetic_0.unpinned-field']);
  await page.locator('#retained-sibling').evaluate(node=>node.remove());
  const start=await page.evaluate(()=>ticks);await page.waitForFunction(start=>ticks>=start+25,start);
  assert.equal(await page.locator('.shell').first().getAttribute('data-jira-trim-hidden'),'');
  assert.equal(await page.locator('[data-testid^="work-item-field."]').nth(1).isVisible(),true);
 }finally{await page.close();}
});
test('manual heading and anonymous-group remounts reconcile without discarding automatic cache or populated manual intent',async()=>{
 const page=await fixture(3,{controlled:true});try{
  await page.evaluate(async()=>{
    const group=document.createElement('div');group.innerHTML='<button id="synthetic-action-one">Action one</button><button id="synthetic-action-two">Action two</button>';document.querySelector('#manual').append(group);window.actionGroup=group;
    const D=JiraTrimDOM,fields=document.querySelectorAll('[data-testid^="work-item-field."]');
    testSite.profiles.compact.rules=[D.makeRule({anchor:document.querySelector('#manual'),element:document.querySelector('#manual')},'heading'),D.makeRule({anchor:group.firstElementChild,element:group},'block'),D.makeRule({anchor:fields[1],element:fields[1]},'block')];await __jiraTrimController.refresh();classifications=[];discovery=[];
  });
  await page.evaluate(()=>{const panel=document.querySelector('#manual'),replacement=panel.cloneNode(true);panel.replaceWith(replacement);document.querySelector('.value').textContent='Now populated';});await turn(page);await page.evaluate(()=>flushTimer());
  assert.equal(await page.locator('#manual h2').isVisible(),false);assert.equal(await page.locator('#manual p').isVisible(),true);
  assert.equal(await page.locator('#synthetic-action-one').isVisible(),false);
  assert.equal(await page.locator('[data-testid^="work-item-field."]').first().isVisible(),true,'actual fill restores automatic empty rule');
  assert.equal(await page.locator('[data-testid^="work-item-field."]').nth(1).isVisible(),false,'manual always rule intentionally retains populated hiding');
  assert.deepEqual(await page.evaluate(()=>classifications),['work-item-field.text.synthetic_0.unpinned-field']);assert.deepEqual(await page.evaluate(()=>discovery),[]);
  await page.evaluate(()=>{const extra=document.createElement('button');extra.id='synthetic-action-three';extra.textContent='Retained new action';document.querySelector('#synthetic-action-one').parentElement.append(extra);});await turn(page);await page.evaluate(()=>flushTimer());
  assert.equal(await page.locator('#synthetic-action-three').isVisible(),true,'anonymous group shape drift fails open');
  assert.equal(await page.locator('#synthetic-action-one').isVisible(),true);assert.equal(await page.locator('#manual h2').isVisible(),false);
 }finally{await page.close();}
});
test('actual identity collisions, identity changes and removals reconcile every peer; outside duplicate labels do not dirty fields',async()=>{
 const page=await fixture(3,{controlled:true});try{
  await page.evaluate(()=>{const label=document.createElement('label');label.dataset.testid='synthetic_0.label';label.textContent='Synthetic outside duplicate label';document.querySelector('#heartbeat').append(label);});await turn(page);
  assert.deepEqual(await page.evaluate(()=>classifications),[]);assert.equal(await page.evaluate(()=>pendingTimers.size),0);
  await page.evaluate(()=>{const shell=document.querySelector('.shell');window.duplicateShell=shell.cloneNode(true);shell.after(duplicateShell);});await turn(page);await page.evaluate(()=>flushTimer());
  assert.equal(await page.locator('.shell').nth(0).isVisible(),true);assert.equal(await page.locator('.shell').nth(1).isVisible(),true);
  assert.deepEqual(await page.evaluate(()=>classifications),['work-item-field.text.synthetic_0.unpinned-field','work-item-field.text.synthetic_0.unpinned-field']);
  await page.evaluate(()=>{duplicateShell.firstElementChild.dataset.testid='work-item-field.text.synthetic_new.user-pinned-field';classifications=[];});await turn(page);await page.evaluate(()=>flushTimer());
  assert.equal(await page.locator('.shell').nth(0).isVisible(),false);assert.equal(await page.locator('.shell').nth(1).isVisible(),false,'user-pinned mount uses shared isField grammar');
  assert.deepEqual(await page.evaluate(()=>classifications),['work-item-field.text.synthetic_0.unpinned-field','work-item-field.text.synthetic_new.user-pinned-field']);
  await page.evaluate(()=>{duplicateShell.firstElementChild.dataset.testid='work-item-field.text.synthetic_0.unpinned-field';});await turn(page);await page.evaluate(()=>flushTimer());
  assert.equal(await page.locator('.shell').nth(0).isVisible(),true);
  await page.evaluate(()=>{duplicateShell.remove();classifications=[];});await turn(page);await page.evaluate(()=>flushTimer());
  assert.equal(await page.locator('.shell').first().isVisible(),false);
  assert.deepEqual(await page.evaluate(()=>classifications),['work-item-field.text.synthetic_0.unpinned-field']);
  assert.deepEqual(await page.evaluate(()=>discovery),[]);
 }finally{await page.close();}
});
test('spacing-parent characterData changes cannot leave retained sibling text hidden by an old wrapper',async()=>{
 const page=await fixture(2,{controlled:true});try{
  await page.evaluate(()=>{window.retainedText=document.createTextNode(' ');document.querySelector('.shell').append(retainedText);});await turn(page);await page.evaluate(()=>flushTimer());
  assert.equal(await page.locator('.shell').first().getAttribute('data-jira-trim-hidden'),'');
  await page.evaluate(()=>{retainedText.data='Synthetic retained sibling text';classifications=[];});await turn(page);await page.evaluate(()=>flushTimer());
  assert.equal(await page.locator('.shell').first().getAttribute('data-jira-trim-hidden'),null);
  assert.equal(await page.locator('[data-testid^="work-item-field."]').first().isVisible(),false);
  assert.deepEqual(await page.evaluate(()=>classifications),['work-item-field.text.synthetic_0.unpinned-field']);
 }finally{await page.close();}
});
test('reparenting a cached spacing wrapper revalidates ancestor safety even when its field identity is unchanged',async()=>{
 const page=await fixture(2,{controlled:true});try{
  await page.evaluate(()=>{const nav=document.createElement('nav');document.body.append(nav);nav.append(document.querySelector('.shell'));});await turn(page);await page.evaluate(()=>flushTimer());
  assert.equal(await page.locator('nav .shell').getAttribute('data-jira-trim-hidden'),null);
  assert.equal(await page.locator('nav .shell').isVisible(),true,'unsafe navigation ancestor is never compacted');
  assert.equal(await page.locator('[data-jira-trim-hidden]').count(),0);
 }finally{await page.close();}
});
test('ancestor navigation-role changes invalidate cached targets without a field subtree mutation',async()=>{
 const page=await fixture(2,{controlled:true});try{
  await page.locator('article').evaluate(node=>node.setAttribute('role','navigation'));await turn(page);await page.evaluate(()=>flushTimer());
  assert.equal(await page.locator('[data-jira-trim-hidden]').count(),0,'automatic cache cannot retain a newly unsafe ancestor');
  await page.locator('article').evaluate(node=>node.removeAttribute('role'));await turn(page);await page.evaluate(()=>flushTimer());
  assert.equal(await page.locator('.shell').first().isVisible(),false);
 }finally{await page.close();}
});
test('stylesheet and editor-host removal repair without classifying unrelated cached fields or self-scheduling forever',async()=>{
 const page=await fixture(3,{controlled:true});try{
  await page.evaluate(async()=>{const state=await deliver({type:'JIRA_TRIM_GET_ACTIVE_STATE'});await deliver({type:'JIRA_TRIM_EDIT',expectedTarget:state.target,expectedUrl:location.href});classifications=[];discovery=[];});
  await page.evaluate(()=>{document.querySelector('#jira-trim-style').remove();document.querySelector('#jira-trim-root').remove();});await turn(page);
  assert.equal(await page.evaluate(()=>pendingTimers.size),1);await page.evaluate(()=>flushTimer());await turn(page);
  assert.equal(await page.locator('#jira-trim-style').count(),1);assert.equal(await page.getByTestId('trim-toolbar').count(),1);
  assert.equal(await page.locator('.shell').first().isVisible(),false);
  assert.deepEqual(await page.evaluate(()=>({classifications,discovery,pending:pendingTimers.size})),{classifications:[],discovery:[],pending:0});
 }finally{await page.close();}
});
test('filled values and empty remounts reconcile while a 15ms outside heartbeat is still running',async()=>{
 const page=await fixture();try{
  await page.evaluate(()=>{window.ticks=0;window.beat=setInterval(()=>document.querySelector('#heartbeat').textContent=String(++ticks),15);document.querySelector('.value').textContent='Now populated';});
  await page.waitForFunction(()=>ticks>=25);
  assert.equal(await page.locator('.shell').first().isVisible(),true,'filled field restored before heartbeat stops');
  await page.evaluate(()=>{const field=document.querySelector('[data-testid^="work-item-field."]'),replacement=field.cloneNode(true);replacement.querySelector('.value').textContent='';field.replaceWith(replacement);});
  const start=await page.evaluate(()=>ticks);await page.waitForFunction(start=>ticks>=start+25,start);
  assert.equal(await page.locator('.shell').first().isVisible(),false,'empty remount hidden before heartbeat stops');
  assert.equal(await page.evaluate(()=>!!beat && ticks>25),true);
 }finally{await page.close();}
});
