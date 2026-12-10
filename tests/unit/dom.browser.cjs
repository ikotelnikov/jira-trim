'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('@playwright/test');
const fs=require('node:fs');
const path=require('node:path');
const ext=path.join(__dirname,'../../extension');
let browser;
test.before(async()=>{browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});});
test.after(async()=>{await browser?.close();});
async function fixture(){
  const page=await browser.newPage();
  await page.route('https://jira.example/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><body></body></html>'}));
  await page.goto('https://jira.example/browse/ABC-1');
  await page.setContent(`<style>.field-shell{padding:24px}main{padding:8px}article{width:700px}</style><nav>Navigation</nav><main id="content"><article><div class="field-shell"><section data-testid="work-item-field.rich-text.environment.unpinned-field"><h3 data-testid="work-item-field.rich-text.environment.unpinned-field.label">Environment</h3><div contenteditable>Customer value</div></section></div><section data-testid="work-item-field.rich-text.customfield_10191.unpinned-field"><h3 data-testid="work-item-field.rich-text.customfield_10191.unpinned-field.label">Environment</h3><p>Second field value</p></section><section data-testid="work-item-layout.automation-section-wrapper"><h3 data-testid="work-item-layout.automation-section-collapsible-section"><span>Automation</span><button>Run</button></h3><p>Automation value</p></section></article></main>`);
  await page.addScriptTag({path:path.join(ext,'core.js')});
  if(fs.existsSync(path.join(ext,'dom.js'))) await page.addScriptTag({path:path.join(ext,'dom.js')});
  return page;
}
async function contentFixture(page,rules=[]) {
  await page.evaluate(rules=>{
    window.testSite={id:'one',baseUrl:'https://jira.example',scope:'issues',enabled:true,rules};
    window.testListeners=[];
    window.chrome={runtime:{id:'test-id',getURL:path=>'chrome-extension://test-id/'+path,onMessage:{addListener:fn=>testListeners.push(fn)},sendMessage:async message=>{
      if(message.type==='JIRA_TRIM_GET_CONTEXT') return {ok:true,site:structuredClone(testSite)};
      if(message.type==='JIRA_TRIM_SAVE_RULES') {if(window.failSave) return {ok:false,error:'Synthetic save failure'};if(JSON.stringify(message.expectedSite)!==JSON.stringify(testSite))return {ok:false,conflict:true,error:'Настройки сайта изменились. Откройте редактор заново.'};testSite.rules=message.rules;return {ok:true,site:structuredClone(testSite)};}
      return {ok:true};
    }}};
  },rules);
  for(const name of ['editor.js','content.js']) if(fs.existsSync(path.join(ext,name))) await page.addScriptTag({path:path.join(ext,name)});
  await page.waitForTimeout(100);
}
async function openEditor(page) {
  await page.evaluate(()=>Promise.all(testListeners.map(fn=>new Promise(resolve=>{if(!fn({type:'JIRA_TRIM_EDIT'},{id:'test-id',url:'chrome-extension://test-id/background.js'},resolve))resolve();}))));
}
test('editor previews a whole wrapper, cancels cleanly, and saves only on Done',async()=>{
  const page=await fixture();
  await contentFixture(page); await openEditor(page);
  assert.equal(await page.getByTestId('trim-toolbar').count(),1);
  const row=await page.getByTestId('trim-save').boundingBox(),cancel=await page.getByTestId('trim-cancel').boundingBox();
  assert.equal(Math.round(cancel.y),Math.round(row.y),'primary editor actions fit one row on desktop');
  if(process.env.TRIM_SCREENSHOT)await page.screenshot({path:process.env.TRIM_SCREENSHOT,fullPage:true});
  await page.locator('[data-testid="work-item-field.rich-text.environment.unpinned-field.label"]').click();
  assert.match(await page.getByTestId('trim-selected').textContent(),/Environment/);
  await page.getByTestId('trim-hide-block').click();
  assert.equal(await page.locator('.field-shell').isVisible(),false);
  assert.equal(await page.evaluate(()=>testSite.rules.length),0);
  await page.getByTestId('trim-cancel').click();
  assert.equal(await page.locator('.field-shell').isVisible(),true);
  await openEditor(page);
  await page.locator('[data-testid="work-item-field.rich-text.environment.unpinned-field.label"]').click();
  await page.getByTestId('trim-hide-block').click();
  await page.getByTestId('trim-save').click();
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(()=>testSite.rules.length),1);
  assert.equal(await page.getByTestId('trim-toolbar').count(),0);
  assert.equal(await page.locator('.field-shell').isVisible(),false);
  await page.close();
});
test('editing snapshot undo supports Ctrl and Cmd without stealing native text undo',async()=>{
  const page=await fixture();await contentFixture(page);await openEditor(page);
  await page.locator('[data-testid="work-item-field.rich-text.environment.unpinned-field.label"]').click();
  await page.getByTestId('trim-hide-block').click();
  await page.keyboard.press('Control+z');
  assert.equal(await page.locator('.field-shell').isVisible(),true);
  await page.getByTestId('trim-hide-block').click();
  const native=await page.evaluate(()=>{
    const input=document.querySelector('[contenteditable]');
    const key=new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true});input.dispatchEvent(key);return key.defaultPrevented;
  });
  assert.equal(native,false);
  await page.keyboard.press('Meta+z');
  assert.equal(await page.locator('.field-shell').isVisible(),true);
  await page.getByTestId('trim-cancel').click();
  const after=await page.evaluate(()=>{const key=new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true});document.body.dispatchEvent(key);return key.defaultPrevented;});
  assert.equal(after,false);
  await page.close();
});
test('local field search keeps duplicate names distinct and scope controls are bounded',async()=>{
  const page=await fixture();await contentFixture(page);await openEditor(page);
  assert.equal(await page.getByTestId('trim-search').count(),1);
  await page.getByTestId('trim-search').fill('Environment');
  const results=page.getByTestId('trim-candidate');
  assert.equal(await results.count(),2);
  assert.match(await results.nth(1).textContent(),/customfield_10191/);
  await results.first().click();
  await page.getByTestId('trim-narrow').click();
  await page.getByTestId('trim-hide-block').click();
  assert.equal(await page.locator('.field-shell').isVisible(),true);
  assert.equal(await page.locator('[contenteditable]').isVisible(),false);
  await page.getByTestId('trim-undo').click();
  await page.getByTestId('trim-widen').click();
  await page.getByTestId('trim-hide-block').click();
  assert.equal(await page.locator('.field-shell').isVisible(),false);
  await page.getByTestId('trim-cancel').click();await page.close();
});
test('broad content containers are rejected while class-free structural fallbacks remain usable',async()=>{
  const page=await fixture();
  const result=await page.evaluate(()=>{
    const D=JiraTrimDOM;
    const content=document.querySelector('article');
    const broad=D.candidateFrom(content);
    const field=document.createElement('section');field.innerHTML='<h3>Fallback field</h3><p>Value</p>';content.append(field);
    let rule,error;
    try {rule=D.makeRule(D.candidateFrom(field),'block');}catch(e){error=e.message;}
    return {broad:broad?true:false,kind:rule?.locator.kind,target:rule?D.resolveRule(rule)[0]?.tagName:null,error};
  });
  assert.equal(result.broad,false);
  assert.equal(result.kind,'path');assert.equal(result.target,'SECTION');assert.equal(result.error,undefined);
  await page.close();
});
test('SPA scope exits restore nodes, reentry reapplies and stylesheet replacement is repaired',async()=>{
  const page=await fixture();
  const rule=await page.evaluate(()=>JiraTrimDOM.makeRule(JiraTrimDOM.candidateFrom(document.querySelector('[contenteditable]')),'block'));
  await contentFixture(page,[rule]);
  await page.evaluate(()=>history.pushState({},'','/projects/X'));
  await page.waitForTimeout(600);
  assert.equal(await page.locator('.field-shell').isVisible(),true);
  await page.evaluate(()=>history.pushState({},'','/browse/ABC-2'));
  await page.waitForTimeout(600);
  assert.equal(await page.locator('.field-shell').isVisible(),false);
  await page.evaluate(()=>document.getElementById('jira-trim-style').remove());
  await page.waitForTimeout(180);
  assert.equal(await page.locator('.field-shell').isVisible(),false);
  assert.equal(await page.locator('#jira-trim-style').count(),1);
  await page.close();
});
test('save failures retain the draft and Escape clears selection then cancels',async()=>{
  const page=await fixture();await contentFixture(page);await openEditor(page);
  await page.locator('[data-testid="work-item-field.rich-text.environment.unpinned-field.label"]').click();
  await page.getByTestId('trim-hide-heading').click();
  await page.evaluate(()=>window.failSave=true);
  await page.getByTestId('trim-save').click();
  assert.equal(await page.getByTestId('trim-toolbar').count(),1);
  assert.match(await page.getByRole('status').textContent(),/Synthetic save failure/);
  assert.equal(await page.evaluate(()=>testSite.rules.length),0);
  assert.equal(await page.locator('[contenteditable]').isVisible(),true);
  await page.keyboard.press('Escape');
  assert.equal(await page.getByTestId('trim-hide-block').isDisabled(),true);
  await page.keyboard.press('Escape');
  assert.equal(await page.getByTestId('trim-toolbar').count(),0);
  assert.equal(await page.locator('[data-testid="work-item-field.rich-text.environment.unpinned-field.label"]').isVisible(),true);
  await page.close();
});
for(const replacement of [false,true])test('late save success cannot mutate a '+(replacement?'replacement editor session':'cancelled editor session'),async()=>{
  const page=await fixture();await contentFixture(page);
  await page.evaluate(()=>{
    const create=JiraTrimEditor.create;
    JiraTrimEditor.create=options=>{window.editorCallbacks=options;return create(options);};
    const original=chrome.runtime.sendMessage;
    chrome.runtime.sendMessage=async payload=>{
      if(payload.type!=='JIRA_TRIM_SAVE_RULES')return original(payload);
      const result={ok:true,site:{...testSite,rules:payload.rules}};
      window.savePending=true;await new Promise(resolve=>window.releaseSave=resolve);return result;
    };
  });
  await openEditor(page);await page.getByTestId('work-item-field.rich-text.environment.unpinned-field.label').click();await page.getByTestId('trim-hide-block').click();await page.getByTestId('trim-save').click();
  await page.waitForFunction(()=>window.savePending);
  // The cancel callback is tested directly because the UI blocks Cancel during
  // save; other controller lifecycle paths can still invalidate a busy editor.
  await page.evaluate(()=>window.editorCallbacks.onCancel());
  if(replacement)await openEditor(page);
  const before=await page.getByTestId('trim-toolbar').count();
  assert.equal(await page.locator('.field-shell').isVisible(),true);
  await page.evaluate(()=>window.releaseSave());await page.waitForTimeout(100);
  assert.equal(await page.locator('.field-shell').isVisible(),true,'old success cannot replace current rules');
  assert.equal(await page.getByTestId('trim-toolbar').count(),before,'old success cannot destroy a newer editor');
  await page.close();
});
test('toolbar typography is isolated even when the page changes global fonts and controls',async()=>{
  const page=await fixture();
  await page.addStyleTag({content:'body{font-family:monospace!important;color:red!important}button{font-size:50px!important}section{font-family:fantasy!important}'});
  await contentFixture(page);await openEditor(page);
  const font=await page.getByTestId('trim-toolbar').evaluate(node=>({family:getComputedStyle(node).fontFamily,size:getComputedStyle(node).fontSize,color:getComputedStyle(node).color}));
  assert.match(font.family,/system-ui/);assert.equal(font.size,'13px');assert.equal(font.color,'rgb(23, 43, 77)');
  await page.getByTestId('trim-cancel').click();await page.close();
});
test('automatic rules survive new mounts and restore immediately when a site is removed',async()=>{
  const page=await fixture();
  const rule=await page.evaluate(()=>JiraTrimDOM.makeRule(JiraTrimDOM.candidateFrom(document.querySelector('[contenteditable]')),'block'));
  await contentFixture(page,[rule]);
  assert.equal(await page.locator('.field-shell').isVisible(),false);
  assert.equal(await page.locator('[data-testid*="customfield_10191"]').first().isVisible(),true);
  await page.evaluate(()=>{const shell=document.querySelector('.field-shell');const clone=shell.cloneNode(true);clone.removeAttribute('data-jira-trim-hidden');shell.replaceWith(clone);});
  await page.waitForTimeout(180);
  assert.equal(await page.locator('.field-shell').isVisible(),false);
  await page.evaluate(()=>{testSite=null;testListeners.forEach(fn=>fn({type:'JIRA_TRIM_REFRESH'},{id:'test-id',url:'chrome-extension://test-id/background.js'},()=>{}));});
  await page.waitForTimeout(180);
  assert.equal(await page.locator('.field-shell').isVisible(),true);
  await page.close();
});
test('field picking anchors stable identity and selects padded wrapper, never main or navigation',async()=>{
  const page=await fixture();
  const result=await page.evaluate(()=>{
    const D=window.JiraTrimDOM;
    if(!D) return {missing:true};
    const value=document.querySelector('[contenteditable]');
    const candidate=D.candidateFrom(value);
    const rule=D.makeRule(candidate,'block');
    const target=D.resolveRule(rule)[0];
    return {locator:rule.locator,ancestors:rule.ancestors,target:target.className,main:D.candidateFrom(document.querySelector('main')),nav:D.candidateFrom(document.querySelector('nav'))};
  });
  assert.equal(result.missing,undefined,'DOM policy must exist');
  assert.deepEqual(result.locator,{kind:'testid',value:'work-item-field.rich-text.environment.unpinned-field'});
  assert.equal(result.ancestors,1);
  assert.equal(result.target,'field-shell');
  assert.equal(result.main,null); assert.equal(result.nav,null);
  await page.close();
});
test('saved wrapper boundaries never climb into unrelated content after rerender',async()=>{
  const page=await fixture();
  const result=await page.evaluate(()=>{
    const D=JiraTrimDOM,anchor=document.querySelector('[contenteditable]').parentElement;
    document.querySelectorAll('article > section').forEach(node=>node.remove());
    const activity=document.createElement('section');activity.id='activity';activity.innerHTML='<h3>Activity</h3><p>Comment</p>';document.querySelector('article').append(activity);
    const rule=JiraTrimCore.validateRules([D.makeRule(D.candidateFrom(anchor),'block')])[0];
    const original=D.resolveRule(rule)[0]===anchor.parentElement;
    anchor.parentElement.replaceWith(anchor);
    const removed=D.resolveRule(rule);
    const shell=document.createElement('div');shell.className='field-shell';shell.innerHTML='<section id="unrelated"><p>Unrelated sibling</p></section>';anchor.replaceWith(shell);shell.prepend(anchor);
    const replaced=D.resolveRule(rule);
    return {original,removedSafe:removed.every(node=>node===anchor),replacedSafe:replaced.every(node=>node===anchor)};
  });
  assert.equal(result.original,true,'valid original padding wrapper stays selected');
  assert.deepEqual(result,{original:true,removedSafe:true,replacedSafe:true},'removed and same-tag replacement wrappers must not hide unrelated siblings');
  await page.close();
});
test('intentional bounded widening survives validation and unchanged rerenders',async()=>{
  const page=await fixture();
  const result=await page.evaluate(()=>{
    const D=JiraTrimDOM,anchor=document.querySelector('[contenteditable]').parentElement;
    const shell=anchor.parentElement,outer=document.createElement('section');outer.id='approved-boundary';shell.replaceWith(outer);outer.append(shell,document.createElement('p'));
    const rule=JiraTrimCore.validateRules([D.makeRule(D.wider(D.candidateFrom(anchor)),'block')])[0];
    const before=D.resolveRule(rule)[0]===outer;
    outer.replaceWith(outer.cloneNode(true));
    return {before,after:D.resolveRule(rule)[0]?.id,ancestors:rule.ancestors};
  });
  assert.deepEqual(result,{before:true,after:'approved-boundary',ancestors:2});
  await page.close();
});
test('heading rules hide only the exact field label and keep automation controls',async()=>{
  const page=await fixture();
  const result=await page.evaluate(()=>{
    const D=JiraTrimDOM;
    const env=D.makeRule(D.candidateFrom(document.querySelector('[contenteditable]')),'heading');
    const auto=D.makeRule(D.candidateFrom(document.querySelector('[data-testid="work-item-layout.automation-section-wrapper"]')),'heading');
    const first=D.resolveRule(env)[0], second=D.resolveRule(auto)[0];
    return {first:first?.getAttribute('data-testid'),second:second?.textContent,hasButton:!!second?.querySelector('button'),label:env.label,otherLabel:document.querySelector('[data-testid*="customfield_10191"]').textContent};
  });
  assert.equal(result.first,'work-item-field.rich-text.environment.unpinned-field.label');
  assert.equal(result.second,'Automation');
  assert.equal(result.hasButton,false);
  assert.match(result.otherLabel,/Second field value/);
  await page.close();
});
