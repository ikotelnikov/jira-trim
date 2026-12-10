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
      if(message.type==='JIRA_TRIM_SAVE_RULES') {if(window.failSave) return {ok:false,error:'Synthetic save failure'};if(JSON.stringify(message.expectedSite)!==JSON.stringify(testSite))return {ok:false,conflict:true,error:'Site settings changed. Reopen the editor.'};testSite.rules=message.rules;return {ok:true,site:structuredClone(testSite)};}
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
test('English editor declares its language without changing a non-English Jira document',async()=>{
  const page=await fixture();
  try {
    await page.evaluate(()=>document.documentElement.lang='ru');
    await contentFixture(page);await openEditor(page);
    assert.equal(await page.locator('#jira-trim-root').getAttribute('lang'),'en');
    assert.equal(await page.locator('html').getAttribute('lang'),'ru');
    assert.equal(await page.getByTestId('trim-save').textContent(),'Done');
  } finally {await page.close();}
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
async function panelFixture(page) {
  await page.evaluate(()=>{
    const root=document.querySelector('article');root.replaceChildren();
    let deep=root;for(let i=0;i<30;i++){const div=document.createElement('div');deep.append(div);deep=div;}
    const group='issue-view-layout-group.common.ui.collapsible-group-factory.';
    for(const [index,name] of ['PagerDuty','Zendesk','Checklist'].entries()) {
      const section=document.createElement('section');section.dataset.testid=group+'context-group-ari:cloud:ecosystem::extension/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-22222222222'+index+'/static/issue-context';
      section.style.cssText='padding:20px;margin-bottom:12px';
      section.innerHTML='<div><div><div role="button"><div><h2 data-testid="'+group+'title"><div data-testid="issue-view-layout-group.context-panel-app-title"><span>'+name+'</span><svg width="10" height="10"><path d="M0 0 L10 10"/></svg></div></h2></div></div></div></div><p>Synthetic panel value</p>';
      deep.append(section);
    }
    const details=document.createElement('section');details.id='details-region';
    details.innerHTML='<div data-testid="work-item-layout.description-field-section.tabs-section-heading-title" role="heading"><div><div><div><div><span data-testid="issue.views.common.collapsible-section.DESCRIPTION.title">Key details</span></div></div></div></div><button>Collapse</button><div aria-label="Key details tabs" role="tablist"><button role="tab">General</button><button role="tab">BuildTrace</button></div></div><div role="region"><h3>Description</h3><p>Keep this description</p></div>';
    deep.append(details);
  });
}
test('deep generic DIV selection uses a bounded stable ancestor instead of an unsafe body path',async()=>{
  const page=await fixture();await panelFixture(page);
  const result=await page.evaluate(()=>{
    const target=document.querySelector('section[data-testid] > div');
    try {const rule=JiraTrimDOM.makeRule({anchor:target,element:target},'block');return {rule,resolved:JiraTrimDOM.resolveRule(rule)[0]===target};}
    catch(error){return {error:error.message};}
  });
  assert.equal(result.error,undefined,'deep Jira DIV must not produce Unsafe block locator');
  assert.equal(result.rule.locator.kind,'relative');assert.equal(result.resolved,true);
  await page.close();
});
test('relative locator preserves an unchanged clone but fails open on selected target replacement or identity drift',async()=>{
  const page=await fixture();
  try {
    const rule=await page.evaluate(()=>{
      const article=document.querySelector('article');article.replaceChildren();let deep=article;
      for(let i=0;i<30;i++){const div=document.createElement('div');deep.append(div);deep=div;}
      deep.innerHTML='<div data-testid="stable-region"><div><h2>PagerDuty</h2><p>App entry</p></div></div>';
      const original=deep.firstElementChild.firstElementChild,D=JiraTrimDOM;
      const picked=D.candidateFrom(original);
      if(picked.element!==original)throw Error('Probe must select the real generic block');
      const rule=JiraTrimCore.validateRules([D.makeRule(picked,'block')])[0];
      window.relativeRule=rule;window.originalRelativeTarget=original.cloneNode(true);
      return rule;
    });
    assert.equal(rule.locator.kind,'relative');
    assert.doesNotMatch(rule.locator.proof,/PagerDuty|App entry/,'proof must not persist actual value text');
    await contentFixture(page,[rule]);
    const target=page.locator('[data-testid="stable-region"]>div');
    assert.equal(await target.isVisible(),false,'original positive control must hide');
    await page.evaluate(()=>{
      const original=document.querySelector('[data-testid="stable-region"]>div');
      const clone=original.cloneNode(true);clone.removeAttribute('data-jira-trim-hidden');original.replaceWith(clone);
    });
    await page.waitForTimeout(180);
    assert.equal(await target.isVisible(),false,'unchanged cloned target must still hide');
    const observations=[];
    for(const drift of ['replacement','id','testid','subtree']) {
      await page.evaluate(drift=>{
        const target=originalRelativeTarget.cloneNode(true);
        if(drift==='replacement') {
          target.id='retained-description';
          target.innerHTML='<h3 data-testid="new-description-heading">Description</h3><p>Must remain visible</p><textarea aria-label="Comment">Discussion</textarea>';
        }
        if(drift==='id')target.id='different-target';
        if(drift==='testid')target.dataset.testid='different-target';
        if(drift==='subtree')target.append(document.createElement('textarea'));
        document.querySelector('[data-testid="stable-region"]>div').replaceWith(target);
      },drift);
      await page.waitForTimeout(180);
      observations.push({drift,...await target.evaluate(node=>({visible:node.getClientRects().length>0,marked:node.hasAttribute('data-jira-trim-hidden'),resolved:JiraTrimDOM.resolveRule(relativeRule).length}))});
    }
    for(const observation of observations)assert.deepEqual(observation,{drift:observation.drift,visible:true,marked:false,resolved:0},observation.drift+' must fail open');
  } finally {await page.close();}
});
test('nested panel labels, SVG icons and header tabs select meaningful bounded containers',async()=>{
  const page=await fixture();await panelFixture(page);
  const result=await page.evaluate(()=>{
    const D=JiraTrimDOM,panels=document.querySelectorAll('section[data-testid]');
    const picks=['span','svg','path','div[role="button"]','h2'].map(selector=>{
      const candidate=D.candidateFrom(panels[0].querySelector(selector));
      try {const rule=D.makeRule(candidate,'block');return D.resolveRule(rule)[0]===panels[0];}catch{return false;}
    });
    const header=document.querySelector('[role="heading"]');
    const fromLabel=D.candidateFrom(header.querySelector('span')),fromTab=D.candidateFrom(header.querySelector('[role="tab"]'));
    const block=D.makeRule(fromLabel,'block'),heading=D.makeRule(fromLabel,'heading');
    return {picks,header:D.resolveRule(block)[0]===header,fromTab:fromTab?.element===header,label:D.resolveRule(heading)[0]?.textContent,displayLabel:block.label,controls:D.resolveRule(heading).some(node=>!!node.querySelector('button,[role="tablist"]')),main:D.candidateFrom(document.querySelector('main'))};
  });
  assert.deepEqual(result.picks,[true,true,true,true,true]);
  assert.equal(result.header,true);assert.equal(result.fromTab,true);assert.equal(result.label,'Key details');assert.equal(result.displayLabel,'Key details');assert.equal(result.controls,false);assert.equal(result.main,null);
  await page.close();
});
test('generic picker compacts the whole panel and only the tabs header, preserving siblings after save and remount',async()=>{
  const page=await fixture();await panelFixture(page);await contentFixture(page);await openEditor(page);
  assert.equal(await page.getByRole('region',{name:'Jira Trim editor'}).count(),1);
  assert.equal(await page.getByTestId('trim-save').textContent(),'Done');
  assert.equal(await page.getByTestId('trim-search').getAttribute('placeholder'),'Find a field by name');
  const panels=page.locator('section[data-testid]');
  const before=await panels.nth(1).boundingBox(),removed=await panels.first().boundingBox();
  await panels.first().locator('svg').click();await page.getByTestId('trim-hide-block').click();
  assert.equal(await panels.first().isVisible(),false);assert.equal(await panels.nth(1).isVisible(),true);
  const after=await panels.nth(1).boundingBox();assert.ok(before.y-after.y>=removed.height,'retained panel rises by the removed panel footprint');
  await page.getByTestId('trim-undo').click();assert.equal(await panels.first().isVisible(),true);
  await page.getByTestId('trim-hide-block').click();
  await page.locator('[role="heading"] span').click();await page.getByTestId('trim-hide-block').click();
  assert.equal(await page.getByRole('tab',{name:'General'}).isVisible(),false);
  assert.equal(await page.getByText('Keep this description',{exact:true}).isVisible(),true);
  await page.getByTestId('trim-save').click();
  assert.equal(await page.evaluate(()=>testSite.rules.length),2);
  await page.evaluate(()=>{
    const panels=document.querySelectorAll('section[data-testid]'),pd=panels[0];
    pd.parentElement.append(pd.cloneNode(true));pd.remove();
    const header=document.querySelector('[role="heading"]');header.replaceWith(header.cloneNode(true));
  });await page.waitForTimeout(180);
  assert.equal(await page.getByText('PagerDuty',{exact:true}).isVisible(),false);
  assert.equal(await page.getByText('Zendesk',{exact:true}).isVisible(),true);
  assert.equal(await page.getByText('Checklist',{exact:true}).isVisible(),true);
  assert.equal(await page.getByText('Keep this description',{exact:true}).isVisible(),true);
  await openEditor(page);assert.equal(await page.getByRole('button',{name:'Restore PagerDuty',exact:true}).count(),1);
  await page.getByRole('button',{name:'Restore PagerDuty',exact:true}).click();assert.equal(await page.getByText('PagerDuty',{exact:true}).isVisible(),true);
  await page.getByTestId('trim-cancel').click();assert.equal(await page.getByText('PagerDuty',{exact:true}).isVisible(),false);
  await page.close();
});
test('scoped duplicate headings roundtrip and fail open on relative drift or duplicate app identities',async()=>{
  const page=await fixture();await panelFixture(page);
  const result=await page.evaluate(()=>{
    const D=JiraTrimDOM,panels=document.querySelectorAll('section[data-testid]');
    const rules=[...panels].map(panel=>D.makeRule({anchor:panel.querySelector('h2'),element:panel.querySelector('h2')},'block'));
    const canonical=JiraTrimCore.validateRules(JSON.parse(JSON.stringify(rules)));
    const original=canonical.map((rule,index)=>D.resolveRule(rule)[0]===panels[index].querySelector('h2'));
    panels[1].before(panels[2]);
    const reordered=canonical.map((rule,index)=>D.resolveRule(rule)[0]===panels[index].querySelector('h2'));
    const extra=document.createElement('div');panels[0].prepend(extra);
    const drift=D.resolveRule(canonical[0]).length;
    panels[1].after(panels[1].cloneNode(true));const duplicate=D.resolveRule(canonical[1]).length;
    let rootBlocked=false;try{D.makeRule({anchor:document.querySelector('main'),element:document.querySelector('main')},'block');}catch{rootBlocked=true;}
    return {original,reordered,drift,duplicate,rootBlocked};
  });
  assert.deepEqual(result,{original:[true,true,true],reordered:[true,true,true],drift:0,duplicate:0,rootBlocked:true});await page.close();
});
test('empty conditions inspect field values, not labels, icons, placeholders or computed visibility',async()=>{
  const page=await fixture();
  const results=await page.evaluate(()=>{
    const anchor=document.querySelector('[contenteditable]').parentElement;
    const D=JiraTrimDOM,base=D.makeRule({anchor,element:anchor},'block');
    const cases=[
      ['blank','<div> \u00a0\u200b\u200c\u200d\ufeff</div>',true],
      ['rich text','<div><p><br></p></div>',true],
      ['placeholder','<div data-testid="field-value-placeholder">Add a value</div>',true],
      ['zero','<p>0</p>',false],['false','<p>false</p>',false],['None','<p>None</p>',false],
      ['text','<p>A value</p>',false],['value heading','<h2>Rich text heading</h2>',false],['placeholder metadata with value','<p data-placeholder="Add text">Actual value</p>',false],['input zero','<input value="0">',false],['input blank','<input value="">',true],
      ['textarea','<textarea>Value</textarea>',false],['select','<select><option value="chosen" selected>Chosen</option></select>',false],
      ['empty select','<select><option value="" selected>Choose</option></select>',true],
      ['image','<img alt="Attachment">',false],['attachment','<a download href="data:text/plain,value">File</a>',false],
      ['unknown','<synthetic-widget></synthetic-widget>',false],['active editor','<div contenteditable="true"><p><br></p></div>',false]
    ];
    return cases.map(([name,html,empty])=>{
      anchor.innerHTML='<h3 data-testid="field.label">Label is not a value <svg><title>Field icon</title></svg></h3><button data-testid="field-edit-button">Edit</button><span data-testid="field.icon" role="img" aria-label="Field type">Icon</span>'+html;
      anchor.setAttribute('data-jira-trim-hidden','');
      const block=D.resolveRule({...base,condition:'empty'}).length>0;
      const heading=D.resolveRule({...base,mode:'heading',condition:'empty'}).length>0;
      return {name,empty,block,heading};
    });
  });
  for(const item of results){assert.equal(item.block,item.empty,item.name+' block');assert.equal(item.heading,item.empty,item.name+' heading');}
  const unsupported=await page.evaluate(()=>{
    const anchor=document.querySelector('[data-testid="work-item-layout.automation-section-wrapper"]');
    const rule=JiraTrimDOM.makeRule({anchor,element:anchor},'block');return JiraTrimDOM.resolveRule({...rule,condition:'empty'}).length;
  });assert.equal(unsupported,0,'generic and automation panels do not support value conditions');
  await page.close();
});
test('label-wrapped native field values remain nonempty, including controls inside explicit field labels',async()=>{
  const page=await fixture();
  try {
    const results=await page.evaluate(()=>{
      const anchor=document.querySelector('[contenteditable]').parentElement,D=JiraTrimDOM;
      const rule=D.makeRule({anchor,element:anchor},'block','empty');
      const cases=[
        ['wrapped input','<h3 data-testid="field.label">Environment</h3><div><label><input value="Production"></label></div>'],
        ['wrapped select','<h3 data-testid="field.label">Environment</h3><div><label><select><option value="prod" selected>Production</option></select></label></div>'],
        ['input inside field label','<label data-testid="field.label">Environment <input value="Production"></label>'],
        ['select inside field label','<label data-testid="field.label">Environment <select><option value="prod" selected>Production</option></select></label>'],
        ['nested input inside field label','<h3 data-testid="field.label">Environment <span><label><input value="Production"></label></span></h3>'],
        ['textarea inside field label','<label data-testid="field.label">Environment <textarea>Production</textarea></label>']
      ];
      return cases.map(([name,html])=>{
        anchor.innerHTML=html;
        const wrapped=D.fieldIsEmpty(anchor),resolved=D.resolveRule(rule).length;
        const control=anchor.querySelector('input,select,textarea');anchor.append(control);
        return {name,wrapped,unwrapped:D.fieldIsEmpty(anchor),resolved};
      });
    });
    for(const result of results)assert.deepEqual(result,{name:result.name,wrapped:false,unwrapped:false,resolved:0},result.name);
  } finally {await page.close();}
});
test('empty detection ignores only explicit field label chrome, never inferred headings or unknown label values',async()=>{
  const page=await fixture();
  try {
    const results=await page.evaluate(()=>{
      const anchor=document.querySelector('[contenteditable]').parentElement,D=JiraTrimDOM;
      const rule=D.makeRule({anchor,element:anchor},'block','empty');
      const cases=[
        ['rich heading only','<div><h2>Actual saved rich text</h2></div>',false],
        ['unmarked heading','<h3>Production</h3>',false],
        ['role heading only','<div role="heading">Production</div>',false],
        ['unknown label only','<label><span>Actual saved value</span></label>',false],
        ['unknown label after field label','<h3 data-testid="field.label">Environment</h3><label>Actual saved value</label>',false],
        ['no explicit label text','<div>Actual saved value</div>',false],
        ['known label only','<h3 data-testid="field.label"><span>Environment</span><svg><title>Field type</title></svg></h3>',true],
        ['known label element only','<label data-testid="field.label"><span>Environment</span></label>',true],
        ['blank labeled control','<label data-testid="field.label">Environment <span><input value=""></span></label>',true],
        ['blank control in unknown label','<label><input value=""></label>',true],
        ['no explicit label blank','<div> \u00a0\u200b</div>',true],
        ['unknown media in label','<label data-testid="field.label">Environment <img alt="Saved media"></label>',false],
        ['unknown widget in label','<label data-testid="field.label">Environment <synthetic-widget></synthetic-widget></label>',false],
        ['editor in label','<label data-testid="field.label">Environment <span contenteditable="true"></span></label>',false]
      ];
      return cases.map(([name,html,empty])=>{
        anchor.innerHTML=html;
        return {name,expectedEmpty:empty,empty:D.fieldIsEmpty(anchor),resolved:D.resolveRule(rule).length};
      });
    });
    for(const result of results)assert.deepEqual(result,{name:result.name,expectedEmpty:result.expectedEmpty,empty:result.expectedEmpty,resolved:result.expectedEmpty?1:0},result.name);
  } finally {await page.close();}
});
test('conditional rules reevaluate characterData, input and change while hidden and survive SPA remounts',async()=>{
  const page=await fixture();
  const rule=await page.evaluate(()=>{
    const value=document.querySelector('[contenteditable]');value.removeAttribute('contenteditable');value.textContent='';
    value.append(document.createTextNode(' '));value.id='synthetic-value';
    return {...JiraTrimDOM.makeRule(JiraTrimDOM.candidateFrom(value),'block'),condition:'empty'};
  });
  await contentFixture(page,[rule]);const shell=page.locator('.field-shell');assert.equal(await shell.isVisible(),false);
  await page.evaluate(()=>document.getElementById('synthetic-value').firstChild.data='New value');await page.waitForTimeout(180);
  assert.equal(await shell.isVisible(),true,'textNode.data changes must unhide a previously hidden field');
  await page.evaluate(()=>document.getElementById('synthetic-value').firstChild.data='\u200b');await page.waitForTimeout(180);assert.equal(await shell.isVisible(),false);
  await page.evaluate(()=>document.querySelector('[data-testid$=".label"]').firstChild.data='Renamed label');await page.waitForTimeout(180);assert.equal(await shell.isVisible(),false,'label changes are not values');
  await page.evaluate(()=>{const input=document.createElement('input');input.id='synthetic-input';document.getElementById('synthetic-value').replaceChildren(input);});await page.waitForTimeout(180);
  for(const event of ['input','change']) {
    await page.evaluate(event=>{const input=document.getElementById('synthetic-input');input.value='0';input.dispatchEvent(new Event(event,{bubbles:true}));},event);await page.waitForTimeout(180);
    assert.equal(await shell.isVisible(),true,event+' sees DOM value properties even under hidden parents');
    await page.evaluate(event=>{const input=document.getElementById('synthetic-input');input.value='';input.dispatchEvent(new Event(event,{bubbles:true}));},event);await page.waitForTimeout(180);assert.equal(await shell.isVisible(),false);
  }
  await page.evaluate(()=>{const shell=document.querySelector('.field-shell');shell.replaceWith(shell.cloneNode(true));history.pushState({},'','/projects/X');});await page.waitForTimeout(600);assert.equal(await shell.isVisible(),true);
  await page.evaluate(()=>history.pushState({},'','/browse/ABC-2'));await page.waitForTimeout(600);assert.equal(await shell.isVisible(),false);
  await page.close();
});
test('Hide when empty is a field-only draft control with conditional rule toggles, Undo, Cancel and Done',async()=>{
  const page=await fixture();
  await page.evaluate(()=>{const value=document.querySelector('[contenteditable]');value.removeAttribute('contenteditable');value.textContent='Present value';});
  await contentFixture(page);await openEditor(page);
  assert.equal(await page.getByTestId('trim-only-empty').count(),1,'picker exposes the small conditional checkbox');
  assert.equal(await page.getByTestId('trim-only-empty').isDisabled(),true);
  await page.getByTestId('work-item-field.rich-text.environment.unpinned-field.label').click();
  assert.equal(await page.getByTestId('trim-only-empty').isEnabled(),true);
  await page.getByTestId('trim-only-empty').check();await page.getByTestId('trim-hide-block').click();
  assert.equal(await page.locator('.field-shell').isVisible(),true,'a conditional nonempty rule does not hide');
  assert.doesNotMatch(await page.getByTestId('trim-toolbar').textContent(),/Hidden: Environment/);
  assert.match(await page.getByTestId('trim-toolbar').textContent(),/When empty: Environment/);
  await page.getByTestId('trim-rule-only-empty').uncheck();assert.equal(await page.locator('.field-shell').isVisible(),false);
  await page.getByTestId('trim-undo').click();assert.equal(await page.getByTestId('trim-rule-only-empty').isChecked(),true);assert.equal(await page.locator('.field-shell').isVisible(),true);
  await page.getByTestId('trim-save').click();assert.equal(await page.evaluate(()=>testSite.rules[0].condition),'empty');
  await openEditor(page);await page.getByTestId('trim-rule-only-empty').uncheck();assert.equal(await page.locator('.field-shell').isVisible(),false);
  await page.getByTestId('trim-cancel').click();assert.equal(await page.locator('.field-shell').isVisible(),true);assert.equal(await page.evaluate(()=>testSite.rules[0].condition),'empty');
  await openEditor(page);await page.getByTestId('trim-rule-only-empty').uncheck();await page.getByTestId('trim-save').click();assert.equal(await page.evaluate(()=>testSite.rules[0].condition),'always');
  await openEditor(page);await page.getByRole('button',{name:'Restore Environment',exact:true}).click();
  await page.getByTestId('work-item-layout.automation-section-wrapper').locator('h3 span').click();
  assert.equal(await page.getByTestId('trim-only-empty').isDisabled(),true);assert.equal(await page.getByTestId('trim-only-empty').isChecked(),false);
  assert.match(await page.getByTestId('trim-only-empty').getAttribute('title'),/Jira fields only/);
  await page.getByTestId('trim-cancel').click();await page.close();
});
test('value-bearing buttons and unknown widgets are conservative while known field affordances are ignored',async()=>{
  const page=await fixture();
  const result=await page.evaluate(()=>{
    const anchor=document.querySelector('[contenteditable]').parentElement;
    const value=document.querySelector('[contenteditable]');value.remove();
    const test=html=>{const box=document.createElement('div');box.innerHTML=html;anchor.append(box);const empty=JiraTrimDOM.fieldIsEmpty(anchor);box.remove();return empty;};
    return {button:test('<button>A real value</button>'),clickable:test('<div role="button"><p>A real value</p></div>'),affordance:test('<button data-testid="field-edit-button">Edit</button><button aria-label="Edit"><svg></svg></button>'),unknownIcon:test('<span role="img" aria-label="An actual value">Value</span>')};
  });
  assert.deepEqual(result,{button:false,clickable:false,affordance:true,unknownIcon:false});await page.close();
});
test('heading-only refuses to hide role-only tabs or interactive label wrappers',async()=>{
  const page=await fixture();await panelFixture(page);
  const result=await page.evaluate(()=>{
    const header=document.querySelector('[role="heading"]');
    header.querySelector('button').remove();header.querySelectorAll('[role="tab"]').forEach(button=>{const tab=document.createElement('div');tab.setAttribute('role','tab');tab.textContent=button.textContent;button.replaceWith(tab);});
    const D=JiraTrimDOM,rule=D.makeRule({anchor:header,element:header},'heading');
    const target=D.resolveRule(rule)[0];return {text:target?.textContent,tabs:!!target?.querySelector('[role="tablist"],[role="tab"]')};
  });assert.deepEqual(result,{text:'Key details',tabs:false});await page.close();
});
test('new structural fallbacks fail open after insertion and refuse interchangeable unlabeled sibling boundaries',async()=>{
  const page=await fixture();
  const result=await page.evaluate(()=>{
    const D=JiraTrimDOM,root=document.querySelector('article');root.replaceChildren();
    const first=document.createElement('section');first.innerHTML='<h2>First</h2><p>Value</p>';root.append(first);
    const second=document.createElement('section');second.innerHTML='<h2>Second</h2><p>Value</p>';root.append(second);
    let ambiguous=false;try{D.makeRule({anchor:first,element:first},'block');}catch{ambiguous=true;}
    second.id='other-panel';const rule=D.makeRule({anchor:first,element:first},'block');
    const original=D.resolveRule(rule)[0]===first;
    first.before(second);
    return {ambiguous,original,after:D.resolveRule(rule).length};
  });assert.deepEqual(result,{ambiguous:true,original:true,after:0});await page.close();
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
