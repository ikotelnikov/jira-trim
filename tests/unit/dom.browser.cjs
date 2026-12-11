'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('@playwright/test');
const fs=require('node:fs');
const path=require('node:path');
const ext=path.join(__dirname,'../../extension');
let browser;
test.before(async()=>{browser=await chromium.launch({channel:'chromium',headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});});
test.after(async()=>{await browser?.close();});
async function fixture(){
  const page=await browser.newPage();
  await page.route('**/*',route=>route.abort());
  await page.route('https://jira.example/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><body></body></html>'}));
  await page.goto('https://jira.example/browse/ABC-1');
  await page.setContent(`<style>.field-shell{padding:24px}main{padding:8px}article{width:700px}</style><nav>Navigation</nav><main id="content"><article><div class="field-shell"><section data-testid="work-item-field.rich-text.environment.unpinned-field"><h3 data-testid="work-item-field.rich-text.environment.unpinned-field.label">Environment</h3><div contenteditable>Customer value</div></section></div><section data-testid="work-item-field.rich-text.customfield_10191.unpinned-field"><h3 data-testid="work-item-field.rich-text.customfield_10191.unpinned-field.label">Environment</h3><p>Second field value</p></section><section data-testid="work-item-layout.automation-section-wrapper"><h3 data-testid="work-item-layout.automation-section-collapsible-section"><span>Automation</span><button>Run</button></h3><p>Automation value</p></section></article></main>`);
  await page.addScriptTag({path:path.join(ext,'core.js')});
  if(fs.existsSync(path.join(ext,'dom.js'))) await page.addScriptTag({path:path.join(ext,'dom.js')});
  return page;
}
for(const automatic of [true,false])test('blank native semantic value inside LABEL stays present and visible in '+(automatic?'automatic Compact':'saved conditional Custom'),async()=>{
  const page=await fixture();
  try {
    const id='work-item-field.text.native_semantic.unpinned-field';
    await page.setContent('<main><section data-testid="'+id+'"><label data-testid="field.label">Synthetic choice<input value="" role="combobox" aria-valuetext="Synthetic saved choice"></label></section><p>Retained neighbor</p></main>');
    const rule=await page.evaluate(id=>{const anchor=document.querySelector('[data-testid="'+id+'"]');return JiraTrimDOM.makeRule({anchor,element:anchor},'block','empty');},id);
    await contentFixture(page,automatic?[]:JSON.parse(JSON.stringify([rule])));
    if(automatic)assert.equal((await page.evaluate(()=>testSend('JIRA_TRIM_SET_MODE','compact'))).ok,true);
    const result=await page.evaluate(id=>{
      const a=document.querySelector('[data-testid="'+id+'"]');
      return {state:JiraTrimDOM.classifyField(a).state,nativeValue:a.querySelector('input').value,semanticValue:a.querySelector('input').getAttribute('aria-valuetext'),marked:a.hasAttribute('data-jira-trim-hidden'),visible:a.getClientRects().length>0,neighborVisible:document.querySelector('p').getClientRects().length>0,compactRules:testSite.profiles.compact.rules.length,customRules:testSite.profiles.custom.rules.length};
    },id);
    if(process.env.TRIM_CLASSIFIER_EVIDENCE)fs.appendFileSync(process.env.TRIM_CLASSIFIER_EVIDENCE,JSON.stringify({kind:'native-semantic-regression',automatic,...result})+'\n');
    assert.deepEqual(result,{state:'present',nativeValue:'',semanticValue:'Synthetic saved choice',marked:false,visible:true,neighborVisible:true,compactRules:0,customRules:automatic?0:1});
  }finally{await page.close();}
});
for(const automatic of [true,false])test('blank SELECT descendant ARIA selection inside LABEL stays present and visible in '+(automatic?'automatic Compact':'saved conditional Custom'),async()=>{
  const page=await fixture();
  try {
    const id='work-item-field.text.native_descendant.unpinned-field';
    await page.setContent('<main><section data-testid="'+id+'"><label data-testid="field.label">Synthetic choice<select><option value="" selected aria-selected="true">Synthetic selected choice</option></select></label></section><p>Retained neighbor</p></main>');
    const rule=await page.evaluate(id=>{const anchor=document.querySelector('[data-testid="'+id+'"]');return JiraTrimDOM.makeRule({anchor,element:anchor},'block','empty');},id);
    await contentFixture(page,automatic?[]:JSON.parse(JSON.stringify([rule])));
    if(automatic)assert.equal((await page.evaluate(()=>testSend('JIRA_TRIM_SET_MODE','compact'))).ok,true);
    const result=await page.evaluate(id=>{
      const a=document.querySelector('[data-testid="'+id+'"]');
      return {state:JiraTrimDOM.classifyField(a).state,nativeValue:a.querySelector('select').value,selected:a.querySelector('option').selected,semanticSelected:a.querySelector('option').getAttribute('aria-selected'),marked:a.hasAttribute('data-jira-trim-hidden'),visible:a.getClientRects().length>0,neighborVisible:document.querySelector('p').getClientRects().length>0};
    },id);
    if(process.env.TRIM_CLASSIFIER_EVIDENCE)fs.appendFileSync(process.env.TRIM_CLASSIFIER_EVIDENCE,JSON.stringify({kind:'native-descendant-regression',automatic,...result})+'\n');
    assert.deepEqual(result,{state:'present',nativeValue:'',selected:true,semanticSelected:'true',marked:false,visible:true,neighborVisible:true});
  }finally{await page.close();}
});
test('multiple selects inspect every selected native value, including explicit label descendants',async()=>{
  const page=await fixture();
  try {
    const results=await page.evaluate(()=>{
      const D=JiraTrimDOM,anchor=document.querySelector('[contenteditable]').parentElement;
      const cases=[['mixed',['','saved'],false],['zero',['','0'],false],['false',['','false'],false],['blank',[''],true],['none',[],true]];
      return [false,true].flatMap(wrapped=>cases.map(([name,selected,empty])=>{
        const select='<select multiple>'+['','saved','0','false'].map(value=>'<option value="'+value+'"'+(selected.includes(value)?' selected':'')+'>'+value+'</option>').join('')+'</select>';
        anchor.innerHTML=wrapped?'<label data-testid="field.label">Choices <span>'+select+'</span></label>':'<label data-testid="field.label">Choices</label>'+select;
        const rule=D.makeRule({anchor,element:anchor},'block','empty');
        return {name,wrapped,expected:empty,empty:D.fieldIsEmpty(anchor),automatic:D.emptyFieldTargets().includes(D.wrapper(anchor)),conditional:D.resolveRule(rule).includes(anchor)};
      }));
    });
    for(const result of results)assert.deepEqual(result,{...result,empty:result.expected,automatic:result.expected,conditional:result.expected},result.name+' wrapped='+result.wrapped);
    await page.evaluate(()=>document.querySelector('select').focus());
    assert.equal(await page.evaluate(()=>JiraTrimDOM.fieldIsEmpty(document.querySelector('select').closest('[data-testid$="unpinned-field"]'))),false,'focused empty multiple select is an active editor');
  }finally{await page.close();}
});
for(const wrapped of [false,true])for(const automatic of [false,true])test('multiple select '+(wrapped?'inside explicit label':'after label')+' restores selection changes while self-hidden in '+(automatic?'automatic Compact':'conditional Custom'),async()=>{
  const page=await fixture();
  try {
    const id='work-item-field.select.multiple.unpinned-field';
    const select='<select multiple><option value="" selected>Empty choice</option><option value="saved" selected>Saved choice</option><option value="0">Zero</option><option value="false">False</option></select>';
    await page.setContent('<main><article><section data-testid="'+id+'">'+(wrapped?'<label data-testid="multiple.label">Choices <span>'+select+'</span></label>':'<label data-testid="multiple.label">Choices</label>'+select)+'</section><p>Retained neighbor</p></article></main>');
    const rule=await page.evaluate(id=>{const anchor=document.querySelector('[data-testid="'+id+'"]');return JiraTrimDOM.makeRule({anchor,element:anchor},'block','empty');},id);
    await contentFixture(page,automatic?[]:[rule]);
    if(automatic)assert.equal((await page.evaluate(()=>testSend('JIRA_TRIM_SET_MODE','compact'))).ok,true);
    const field=page.getByTestId(id);
    assert.equal(await field.isVisible(),true,'mixed empty and saved selections are populated');
    assert.equal(await page.evaluate(()=>testSite.profiles.compact.rules.length),0,'automatic discovery has no manual rules');
    async function selection(values){
      await page.evaluate(values=>{const select=document.querySelector('select');for(const option of select.options)option.selected=values.includes(option.value);select.dispatchEvent(new Event('change',{bubbles:true}));},values);
      await page.waitForFunction(({id,empty})=>document.querySelector('[data-testid="'+id+'"]').hasAttribute('data-jira-trim-hidden')===empty,{id,empty:values.every(value=>value==='')});
    }
    for(const values of [[],['','saved'],[''],['','0'],[],['','false'],['']]){
      await selection(values);
      assert.equal(await field.isVisible(),values.some(value=>value!==''),JSON.stringify(values));
    }
    assert.equal(await page.locator('main p').isVisible(),true);
  }finally{await page.close();}
});
test('value classifier reports explicit native evidence, unknown widgets and compatible diagnostics',async()=>{
  const page=await fixture();
  try {
    const result=await page.evaluate(()=>{
      const D=JiraTrimDOM,a=document.querySelector('[contenteditable]').parentElement;
      const cases=[['<input value="">','empty'],['<input value="0">','present'],['<input value="false">','present'],['<select multiple><option value="" selected></option><option value="saved" selected>Saved</option></select>','present'],['<div role="future-widget"></div>','unknown']];
      const states=cases.map(([html,expected])=>{a.innerHTML='<label data-testid="field.label">Synthetic label</label>'+html;return {expected,...D.classifyField(a)};});
      let diagnostic;D.setDiagnosticClassification((anchor,empty,info)=>{diagnostic={same:anchor===a,empty,info};});
      const bool=D.fieldIsEmpty(a);D.setDiagnosticClassification(null);
      return {states,diagnostic,bool};
    });
    for(const {expected,state,reason} of result.states){assert.equal(state,expected);assert.match(reason,/^[a-z][a-z-]+$/);}
    assert.equal(result.bool,false);assert.equal(result.diagnostic.same,true);assert.equal(result.diagnostic.empty,false);assert.equal(result.diagnostic.info.state,'unknown');
  }finally{await page.close();}
});
function userMarkup(suffix='unpinned-field') {
  const base='work-item-field.user.customfield_40007';
  return `<main><div role="button" aria-expanded="false" data-testid="${base}.${suffix}"><div><div><label data-testid="${base}.label"><span aria-hidden="true"><svg role="presentation"><path></path></svg></span><div><div>Synthetic user</div></div></label><div data-testid="${base}.value-container"><div data-testid="${base}.tag-group"><div><div data-testid="issue-field-inline-edit-read-view-container.ui.container" role="presentation"><button type="button" aria-label="Edit Synthetic user" aria-hidden="false"></button><div><span>Add user</span></div></div></div></div></div></div></div></div><p>Retained neighbor</p></main>`;
}
test('user read view is value-focused through decorative churn and local label duplicates',async()=>{
  const page=await fixture();
  try {
    await page.setContent(userMarkup());
    const result=await page.evaluate(()=>{
      const D=JiraTrimDOM,a=document.querySelector('[aria-expanded]'),states=[];
      function sample(){states.push(D.classifyField(a).state);}
      sample();
      a.querySelector('label').after(a.querySelector('label').cloneNode(true));sample();
      a.querySelectorAll('label')[1].remove();
      document.querySelector('main').append(a.querySelector('label').cloneNode(true));sample();
      const shell=document.createElement('section');a.firstElementChild.replaceWith(shell);shell.append(a.querySelector('[data-testid$=".value-container"]')||document.createElement('div'));
      return states;
    });
    assert.deepEqual(result,['empty','unknown','empty']);
    await page.setContent(userMarkup());
    const states=await page.evaluate(()=>{
      const D=JiraTrimDOM,a=document.querySelector('[aria-expanded]'),out=[];
      const label=a.querySelector('label'),icon=label.querySelector('svg');
      for(const mutate of [()=>icon.append(document.createElementNS('http://www.w3.org/2000/svg','path')),()=>label.firstElementChild.removeAttribute('aria-hidden'),()=>a.firstElementChild.id='synthetic-layout',()=>a.append(document.createElement('div')),()=>{const v=a.querySelector('[data-testid$=".value-container"]'),w=document.createElement('div');v.replaceWith(w);w.append(v);},()=>a.insertAdjacentHTML('beforeend','<div data-testid="work-item-field.user.customfield_40007.trailing-actions"><button type="button" data-testid="work-item-field.user.customfield_40007.unpinned-field.pinned-reorder-drag-handle"><span>Drag to reorder</span></button></div>')]){mutate();out.push(D.classifyField(a).state);}
      return out;
    });
    assert.deepEqual(states,Array(6).fill('empty'));
  }finally{await page.close();}
});
// Independent, full native trees: the producer did not use this classifier.
const matrix=require('../e2e/value-field-matrix.json');
const matrixHTML=fs.readFileSync(path.join(__dirname,'../e2e/value-field-matrix.html'),'utf8');
const fieldContracts=matrix.fields.map((field,index)=>({index,type:field.type,suffix:field.suffix,base:field.syntheticid.replace(/\.(?:unpinned|pinned|admin-pinned|user-pinned)-field$/,''),state:field.expected,html:matrixHTML.split('<section class="synthetic-boundary" data-synthetic-boundary="'+(index+1)+'">')[1].split('<p class="synthetic-neighbor"')[0]}));
function contractMarkup(contract) {
  return '<main><div>'+contract.html+'</div><p>Retained neighbor</p></main>';
}
const nativeSemanticCases=[
  {name:'saved ARIA text on combobox',attributes:'role="combobox" aria-valuetext="Synthetic saved choice"',state:'present'},
  {name:'numeric ARIA zero',attributes:'role="spinbutton" aria-valuenow="0"',state:'present'},
  {name:'selected native control',attributes:'role="option" aria-selected="true"',state:'present'},
  {name:'semantic false wins over unknown role and editor',attributes:'role="future-widget" contenteditable="true" aria-valuetext="false"',state:'present'},
  {name:'unsupported combobox',attributes:'role="combobox"',state:'unknown'},
  {name:'unsupported role token',attributes:'role="presentation future-widget"',state:'unknown'},
  {name:'textbox editor',attributes:'role="textbox"',state:'unknown'},
  {name:'contenteditable editor',attributes:'contenteditable="true"',state:'unknown'},
  {name:'plaintext editor',attributes:'contenteditable="plaintext-only"',state:'unknown'},
  {name:'ordinary blank native',attributes:'',state:'empty'},
  {name:'inactive semantic metadata',attributes:'role="presentation" contenteditable="false" aria-selected="false" aria-valuetext=" &#8203; " aria-valuenow=" "',state:'empty'},
  {name:'allowed heading role',attributes:'role="heading"',state:'empty'}
];
function blankSemanticControl(tag,attributes) {
  const attrs=' data-native-semantic-test="true" '+attributes;
  return tag==='input'?'<input value=""'+attrs+'>':tag==='textarea'?'<textarea'+attrs+'></textarea>':'<select'+attrs+'><option value="" selected></option></select>';
}
function descendantSelectMarkup(tag,attributes,display=false) {
  const option='<option value="" selected'+(tag==='option'?' '+attributes:'')+'>'+(display?'Synthetic placeholder':'')+'</option>';
  return '<select data-native-descendant-test="true">'+(tag==='optgroup'?'<optgroup label="Synthetic group" '+attributes+'>'+option+'</optgroup>':option)+'<option value="unselected-saved">'+(display?'Unselected saved choice':'')+'</option></select>';
}
test('SELECT OPTION and OPTGROUP descendant guards ignore display text but retain semantic values and unknowns',async()=>{
  const page=await fixture();
  try {
    const cases=['option','optgroup'].flatMap(tag=>nativeSemanticCases.map(semantic=>({...semantic,tag,html:descendantSelectMarkup(tag,semantic.attributes,true)})));
    const results=await page.evaluate(cases=>{
      const D=JiraTrimDOM,anchor=document.querySelector('[contenteditable]').parentElement,out=[];
      anchor.dataset.testid='work-item-field.text.native_descendant.unpinned-field';
      for(const location of ['label','value'])for(const c of cases){
        anchor.innerHTML='<label data-testid="field.label">Synthetic choice'+(location==='label'?c.html:'')+'</label>'+(location==='value'?'<div data-testid="field.value-container">'+c.html+'</div>':'');
        const rule=D.makeRule({anchor,element:anchor},'block','empty');
        out.push({location,name:c.name,tag:c.tag,expected:c.state,state:D.classifyField(anchor).state,nativeValue:anchor.querySelector('select').value,automatic:D.emptyFieldTargets([anchor]).length>0,conditional:D.resolveRule(rule).includes(anchor)});
      }
      return out;
    },cases);
    assert.equal(results.length,2*cases.length);
    for(const result of results)assert.deepEqual(result,{...result,state:result.expected,nativeValue:'',automatic:result.expected==='empty',conditional:result.expected==='empty'},result.location+' '+result.tag+' '+result.name);
    if(process.env.TRIM_CLASSIFIER_EVIDENCE)fs.appendFileSync(process.env.TRIM_CLASSIFIER_EVIDENCE,JSON.stringify({kind:'native-descendant-display-guards',cases:results.length})+'\n');
  }finally{await page.close();}
});
for(const automatic of [true,false])test('all 33 empty matrix fields honor OPTION and OPTGROUP descendant semantics in LABEL and value containers in '+(automatic?'automatic Compact':'saved conditional Custom'),async()=>{
  const page=await fixture();
  try {
    const ids=matrix.fields.filter(f=>f.expected==='empty').map(f=>f.syntheticid);assert.equal(ids.length,33);
    await page.setContent(matrixHTML);
    const rules=await page.evaluate(ids=>ids.map(id=>{const anchor=document.querySelector('[data-testid="'+id+'"]');return JiraTrimDOM.makeRule({anchor,element:anchor},'block','empty');}),ids);
    await contentFixture(page,automatic?[]:JSON.parse(JSON.stringify(rules)));
    if(automatic)assert.equal((await page.evaluate(()=>testSend('JIRA_TRIM_SET_MODE','compact'))).ok,true);
    for(const tag of ['option','optgroup'])for(const location of ['label','value'])for(const semantic of nativeSemanticCases){
      await page.evaluate(({ids,location,html})=>ids.forEach(id=>{
        const a=document.querySelector('[data-testid="'+id+'"]');a.querySelector('[data-native-descendant-test]')?.remove();
        a.querySelector(location==='label'?'label':'[data-testid$=".value-container"],[data-testid$=".tag-group"]').insertAdjacentHTML('beforeend',html);
      }),{ids,location,html:descendantSelectMarkup(tag,semantic.attributes)});
      const hidden=semantic.state==='empty';
      await page.waitForFunction(({ids,hidden})=>ids.every(id=>{const a=document.querySelector('[data-testid="'+id+'"]');return a.hasAttribute('data-jira-trim-hidden')===hidden && (a.getClientRects().length===0)===hidden;}),{ids,hidden},{timeout:5000});
      const results=await page.evaluate(ids=>ids.map(id=>{
        const a=document.querySelector('[data-testid="'+id+'"]'),D=JiraTrimDOM,rule={id:'a'.repeat(32),enabled:true,label:'Synthetic field',mode:'block',condition:'empty',ancestors:0,locator:{kind:'testid',value:id}};
        return {id,state:D.classifyField(a).state,nativeValue:a.querySelector('select').value,automatic:D.emptyFieldTargets([a]).length>0,conditional:D.resolveRule(rule).includes(a),marked:a.hasAttribute('data-jira-trim-hidden'),visible:a.getClientRects().length>0};
      }),ids);
      for(const result of results)assert.deepEqual(result,{...result,state:semantic.state,nativeValue:'',automatic:hidden,conditional:hidden,marked:hidden,visible:!hidden},result.id+' '+location+' '+tag+' '+semantic.name);
      if(process.env.TRIM_CLASSIFIER_EVIDENCE)fs.appendFileSync(process.env.TRIM_CLASSIFIER_EVIDENCE,JSON.stringify({kind:'matrix-native-descendant-guards',automatic,tag,location,name:semantic.name,state:semantic.state,fields:results.length})+'\n');
    }
    assert.equal(await page.evaluate(()=>testSite.profiles.compact.rules.length),0);
    assert.equal(await page.evaluate(()=>testSite.profiles.custom.rules.length),automatic?0:33);
    assert.equal(await page.locator('.synthetic-neighbor').first().isVisible(),true);
  }finally{await page.close();}
});
test('native descendant traversal preserves cleared defaults and blank placeholders without counting unselected option values',async()=>{
  const page=await fixture();
  try {
    const results=await page.evaluate(()=>{
      const D=JiraTrimDOM,a=document.querySelector('[contenteditable]').parentElement,out=[];
      const cases=[
        ['single placeholder','<select><optgroup label="Saved group"><option value="" selected>None</option><option value="saved">Saved</option><option value="0">Zero</option><option value="false">False</option></optgroup></select>'],
        ['multiple placeholder','<select multiple><option value="" selected>Add option</option><optgroup label="Saved group"><option value="0">Zero</option><option value="false">False</option></optgroup></select>'],
        ['deselected single','<select><option value="saved">Saved</option><option value="0">Zero</option></select>'],
        ['deselected multiple','<select multiple><option value="saved">Saved</option><option value="false">False</option></select>'],
        ...['Saved','0','false','None','Add text'].map(value=>['cleared textarea '+value,'<textarea data-testid="issue-internal-fields.text-area.text-content-area">'+value+'</textarea>']),
        ['cleared input','<input value="Saved default">'],['hidden native value','<input type="hidden" value="Saved">']
      ];
      for(const location of ['label','value'])for(const [name,html] of cases){
        a.innerHTML='<label data-testid="field.label">Synthetic'+(location==='label'?html:'')+'</label>'+(location==='value'?'<div>'+html+'</div>':'');
        const control=a.querySelector('input,textarea,select');if(name.startsWith('cleared'))control.value='';if(name.startsWith('deselected'))control.selectedIndex=-1;
        const rule=D.makeRule({anchor:a,element:a},'block','empty');out.push({location,name,state:D.classifyField(a).state,automatic:D.emptyFieldTargets([a]).length>0,conditional:D.resolveRule(rule).includes(a)});
      }
      return out;
    });
    for(const result of results)assert.deepEqual(result,{...result,state:'empty',automatic:true,conditional:true},result.location+' '+result.name);
    if(process.env.TRIM_CLASSIFIER_EVIDENCE)fs.appendFileSync(process.env.TRIM_CLASSIFIER_EVIDENCE,JSON.stringify({kind:'native-descendant-blank-compatibility',cases:results.length})+'\n');
  }finally{await page.close();}
});
test('native descendant walk retains nested media and unfamiliar widgets through chrome and saved-content wrappers',async()=>{
  const page=await fixture();
  try {
    const results=await page.evaluate(()=>{
      const D=JiraTrimDOM,a=document.querySelector('[contenteditable]').parentElement,out=[];
      const cases=[['display text','<span>Saved default display</span>','empty'],['media','<span><img alt="Synthetic media"></span>','present'],['semantic zero','<span aria-valuenow="0"></span>','present'],['unknown role','<span role="future-widget"></span>','unknown'],['unknown element','<synthetic-widget></synthetic-widget>','unknown'],['present wins unknown','<span role="future-widget"><span aria-valuetext="Saved"></span></span>','present']];
      for(const location of ['label','value'])for(const native of ['input','textarea','option','optgroup'])for(const [name,html,expected] of cases){
        a.innerHTML='<label data-testid="field.label">Synthetic</label><div class="value-area"></div>';
        const control=document.createElement(['option','optgroup'].includes(native)?'select':native);let target=control;
        if(native==='optgroup'){target=document.createElement('optgroup');control.append(target);}
        if(['option','optgroup'].includes(native)){const option=document.createElement('option');option.value='';option.selected=true;target.append(option);if(native==='option')target=option;}
        const wrapper=document.createElement('span');wrapper.dataset.testid='issue-internal-fields.text-area.text-content-area';wrapper.innerHTML=html;target.append(wrapper);
        a.querySelector(location==='label'?'label':'.value-area').append(control);control.value='';
        const rule=D.makeRule({anchor:a,element:a},'block','empty');out.push({location,native,name,expected,state:D.classifyField(a).state,automatic:D.emptyFieldTargets([a]).length>0,conditional:D.resolveRule(rule).includes(a)});
      }
      return out;
    });
    for(const result of results)assert.deepEqual(result,{...result,state:result.expected,automatic:result.expected==='empty',conditional:result.expected==='empty'},result.location+' '+result.native+' '+result.name);
    if(process.env.TRIM_CLASSIFIER_EVIDENCE)fs.appendFileSync(process.env.TRIM_CLASSIFIER_EVIDENCE,JSON.stringify({kind:'native-descendant-nested-guards',cases:results.length})+'\n');
  }finally{await page.close();}
});
test('native child scans share the exact 1200-node and depth-40 field bounds',async()=>{
  const page=await fixture();
  try {
    const results=await page.evaluate(()=>{
      const D=JiraTrimDOM,a=document.querySelector('[contenteditable]').parentElement,out=[];
      function count(node){return 1+Array.from(node.childNodes).reduce((n,child)=>n+count(child),0);}
      function depth(node){return node.childNodes.length?1+Math.max(...Array.from(node.childNodes,depth)):0;}
      for(const location of ['label','value']){
        function mount(){a.innerHTML='<label data-testid="field.label">Synthetic</label><div class="value-area"></div>';const s=document.createElement('select'),g=document.createElement('optgroup'),o=document.createElement('option');o.value='';o.selected=true;g.append(o);s.append(g);a.querySelector(location==='label'?'label':'.value-area').append(s);return {s,g,o};}
        function sample(name,expected){const rule=D.makeRule({anchor:a,element:a},'block','empty');out.push({location,name,expected,nodes:count(a),depth:depth(a),...D.classifyField(a),automatic:D.emptyFieldTargets([a]).length>0,conditional:D.resolveRule(rule).includes(a)});}
        const {g}=mount();while(count(a)<1200)g.append(document.createElement('option'));sample('node boundary','empty');g.append(document.createElement('option'));sample('node overflow','unknown');
        let {o}=mount();while(depth(a)<40){const span=document.createElement('span');o.append(span);o=span;}sample('depth boundary','empty');o.append(document.createElement('span'));sample('depth overflow','unknown');
      }
      return out;
    });
    for(const result of results){assert.equal(result.state,result.expected,result.location+' '+result.name);assert.equal(result.automatic,result.expected==='empty');assert.equal(result.conditional,result.expected==='empty');if(result.expected==='unknown')assert.equal(result.reason,'scan-limit');}
    for(const result of results.filter(r=>r.name==='node boundary'))assert.equal(result.nodes,1200);
    for(const result of results.filter(r=>r.name==='depth boundary'))assert.equal(result.depth,40);
    if(process.env.TRIM_CLASSIFIER_EVIDENCE)fs.appendFileSync(process.env.TRIM_CLASSIFIER_EVIDENCE,JSON.stringify({kind:'native-descendant-bounds',cases:results})+'\n');
  }finally{await page.close();}
});
test('global native classifier guards apply across field identities before native leaf return',async()=>{
  const page=await fixture();
  try {
    const types=['user','labels','date','number','single-select','cascading-select','parent','sprint','rich-text','time-tracking','multi-fix-version','assignee','text','future'];
    const cases=['input','textarea','select'].flatMap(tag=>nativeSemanticCases.map(semantic=>({...semantic,tag,html:blankSemanticControl(tag,semantic.attributes)})));
    const results=await page.evaluate(({types,cases})=>{
      const D=JiraTrimDOM,anchor=document.querySelector('[contenteditable]').parentElement,out=[];
      for(const type of types)for(const location of ['label','value'])for(const c of cases){
        anchor.dataset.testid='work-item-field.'+type+'.native_guard.unpinned-field';
        anchor.innerHTML='<label data-testid="field.label">Synthetic choice'+(location==='label'?c.html:'')+'</label>'+(location==='value'?'<div>'+c.html+'</div>':'');
        const rule=D.makeRule({anchor,element:anchor},'block','empty');
        out.push({type,location,name:c.name,tag:c.tag,expected:c.state,state:D.classifyField(anchor).state,nativeValue:anchor.querySelector('input,textarea,select').value,automatic:D.emptyFieldTargets([anchor]).length>0,conditional:D.resolveRule(rule).includes(anchor)});
      }
      return out;
    },{types,cases});
    assert.equal(results.length,types.length*2*cases.length);
    for(const result of results)assert.deepEqual(result,{...result,state:result.expected,nativeValue:'',automatic:result.expected==='empty',conditional:result.expected==='empty'},result.type+' '+result.location+' '+result.tag+' '+result.name);
    if(process.env.TRIM_CLASSIFIER_EVIDENCE)fs.appendFileSync(process.env.TRIM_CLASSIFIER_EVIDENCE,JSON.stringify({kind:'global-native-semantic-guards',cases:results.length,types:types.length})+'\n');
  }finally{await page.close();}
});
for(const automatic of [true,false])test('all 33 empty matrix fields honor blank native semantic guards in LABEL and value containers in '+(automatic?'automatic Compact':'saved conditional Custom'),async()=>{
  const page=await fixture();
  try {
    const emptyFields=matrix.fields.filter(f=>f.expected==='empty'),ids=emptyFields.map(f=>f.syntheticid);
    assert.equal(ids.length,33,'independent expected-empty inventory');
    await page.setContent(matrixHTML);
    const rules=await page.evaluate(ids=>ids.map(id=>{const anchor=document.querySelector('[data-testid="'+id+'"]');return JiraTrimDOM.makeRule({anchor,element:anchor},'block','empty');}),ids);
    await contentFixture(page,automatic?[]:JSON.parse(JSON.stringify(rules)));
    if(automatic)assert.equal((await page.evaluate(()=>testSend('JIRA_TRIM_SET_MODE','compact'))).ok,true);
    for(const tag of ['input','textarea','select'])for(const location of ['label','value'])for(const semantic of nativeSemanticCases){
      await page.evaluate(({ids,location,html})=>ids.forEach(id=>{
        const anchor=document.querySelector('[data-testid="'+id+'"]');anchor.querySelector('[data-native-semantic-test]')?.remove();
        const target=anchor.querySelector(location==='label'?'label':'[data-testid$=".value-container"],[data-testid$=".tag-group"]');
        target.insertAdjacentHTML('beforeend',html);
      }),{ids,location,html:blankSemanticControl(tag,semantic.attributes)});
      const hidden=semantic.state==='empty';
      await page.waitForFunction(({ids,hidden})=>ids.every(id=>{
        const a=document.querySelector('[data-testid="'+id+'"]');return a.hasAttribute('data-jira-trim-hidden')===hidden && (a.getClientRects().length===0)===hidden;
      }),{ids,hidden},{timeout:5000});
      const results=await page.evaluate(ids=>ids.map(id=>{
        const a=document.querySelector('[data-testid="'+id+'"]'),D=JiraTrimDOM;
        const rule={id:'a'.repeat(32),enabled:true,label:'Synthetic field',mode:'block',condition:'empty',ancestors:0,locator:{kind:'testid',value:id}};
        return {id,state:D.classifyField(a).state,nativeValue:a.querySelector('[data-native-semantic-test]').value,automatic:D.emptyFieldTargets([a]).length>0,conditional:D.resolveRule(rule).includes(a),marked:a.hasAttribute('data-jira-trim-hidden'),visible:a.getClientRects().length>0};
      }),ids);
      assert.equal(results.length,33);
      for(const result of results)assert.deepEqual(result,{...result,state:semantic.state,nativeValue:'',automatic:hidden,conditional:hidden,marked:hidden,visible:!hidden},result.id+' '+location+' '+tag+' '+semantic.name);
      if(process.env.TRIM_CLASSIFIER_EVIDENCE)fs.appendFileSync(process.env.TRIM_CLASSIFIER_EVIDENCE,JSON.stringify({kind:'matrix-native-semantic-guards',automatic,tag,location,name:semantic.name,state:semantic.state,fields:results.length})+'\n');
    }
    assert.equal(await page.evaluate(()=>testSite.profiles.compact.rules.length),0);
    assert.equal(await page.evaluate(()=>testSite.profiles.custom.rules.length),automatic?0:33);
    assert.equal(await page.locator('.synthetic-neighbor').first().isVisible(),true);
    for(const field of matrix.fields.filter(f=>f.expected!=='empty'))assert.equal(await page.getByTestId(field.syntheticid).isVisible(),true,field.syntheticid);
  }finally{await page.close();}
});
test('native semantic guard ordering preserves hidden input values and present wins over unknown',async()=>{
  const page=await fixture();
  try {
    const results=await page.evaluate(()=>{
      const D=JiraTrimDOM,anchor=document.querySelector('[contenteditable]').parentElement,out=[];
      const cases=[
        ['hidden saved value','<input type="hidden" value="Saved">','empty'],
        ['hidden zero','<input type="hidden" value="0">','empty'],
        ['hidden semantic zero','<input type="hidden" value="" aria-valuenow="0">','present'],
        ['hidden unknown role','<input type="hidden" value="Saved" role="future-widget">','unknown'],
        ['native zero with unknown role','<input value="0" role="future-widget">','present'],
        ['native false with editor metadata','<textarea contenteditable="true">false</textarea>','present'],
        ['native selected false with unknown role','<select role="future-widget"><option value="false" selected>False</option></select>','present']
      ];
      for(const wrapped of [false,true])for(const [name,html,expected] of cases){
        anchor.innerHTML='<label data-testid="field.label">Synthetic'+(wrapped?html:'')+'</label>'+(wrapped?'':html);
        out.push({name,wrapped,expected,state:D.classifyField(anchor).state});
      }
      return out;
    });
    for(const result of results)assert.equal(result.state,result.expected,result.name+' wrapped='+result.wrapped);
  }finally{await page.close();}
});
for(const type of ['labels','date','number','single-select','cascading-select','parent','sprint'])test('bounded inline '+type+' observed read views and suffixes preserve synthetic filled controls',async()=>{
  const page=await fixture();
  try {
    for(const contract of fieldContracts.filter(c=>c.type===type)){
      await page.setContent(contractMarkup(contract));
      const state=await page.evaluate(()=>JiraTrimDOM.classifyField(document.querySelector('main > div > [data-testid]')).state);
      assert.equal(state,contract.state,type+' '+contract.suffix+' #'+contract.index);
      if(contract.state!=='empty')continue;
      for(const saved of ['0','false','None','Add user','Add labels','Add text','Add number','Add date','Add option','Add parent','Add sprint']){
        await page.setContent(contractMarkup(contract));
        const state=await page.evaluate(saved=>{
          const a=document.querySelector('main > div > [data-testid]'),tags=a.querySelector('[data-testid$=".tag-group"]');
          tags.insertAdjacentHTML('beforeend','<div data-testid="issue-internal-fields.text-area.text-content-area">'+saved+'</div>');return JiraTrimDOM.classifyField(a).state;
        },saved);
        assert.equal(state,'present',type+' saved '+saved+' (synthetic populated safety control)');
      }
    }
  }finally{await page.close();}
});
test('bounded rich read views tolerate cosmetic ancestors without mistaking saved prompt literals for emptiness',async()=>{
  const page=await fixture();
  try {
    for(const contract of fieldContracts.filter(c=>c.type==='rich-text')){
      await page.setContent(contractMarkup(contract));
      const states=await page.evaluate(()=>{
        const a=document.querySelector('main > div > [data-testid]'),out=[JiraTrimDOM.classifyField(a).state];
        a.firstElementChild.id='synthetic-layout';a.append(document.createElement('div'));
        const label=a.querySelector('label'),replacement=document.createElement('div');replacement.dataset.testid=label.dataset.testid;replacement.append(...label.childNodes);label.replaceWith(replacement);
        a.after(replacement.cloneNode(true));a.querySelector('svg')?.removeAttribute('role');out.push(JiraTrimDOM.classifyField(a).state);
        const view=a.querySelector('[data-read-view-fit-container-width]');view.insertAdjacentHTML('beforeend','<div data-testid="issue-internal-fields.text-area.text-content-area">Add text</div>');out.push(JiraTrimDOM.classifyField(a).state);
        return out;
      });
      assert.deepEqual(states,[contract.state,contract.state,'present'],'rich contract #'+contract.index);
    }
  }finally{await page.close();}
});
for(const type of ['time-tracking','multi-fix-version'])test('bounded presentation '+type+' empty proof and synthetic saved-content safety',async()=>{
  const page=await fixture();
  try {
    const contract=fieldContracts.find(c=>c.type===type);
    await page.setContent(contractMarkup(contract));
    const result=await page.evaluate(()=>{
      const a=document.querySelector('main > div > [data-testid]'),states=[JiraTrimDOM.classifyField(a).state];
      a.firstElementChild.id='synthetic-layout';a.append(document.createElement('div'));states.push(JiraTrimDOM.classifyField(a).state);
      a.querySelector('[data-read-view-fit-container-width]').insertAdjacentHTML('beforeend','<div data-testid="issue-internal-fields.text-area.text-content-area">None</div>');states.push(JiraTrimDOM.classifyField(a).state);return states;
    });
    assert.deepEqual(result,['empty','empty','present']);
    await page.setContent(contractMarkup(contract));
    await page.evaluate(()=>document.querySelector('form').setAttribute('role','future-widget'));
    assert.notEqual(await page.evaluate(()=>JiraTrimDOM.classifyField(document.querySelector('main > div > [data-testid]')).state),'empty');
  }finally{await page.close();}
});
test('bounded discovery reconciles only supplied unique connected fields and fails open on ambiguous or unknown renderers',async()=>{
  const page=await fixture();
  try {
    await page.setContent('<main>'+[0,1,7,19].map(i=>contractMarkup(fieldContracts[i]).replace(/^<main>|<\/main>$/g,'')).join('')+'</main>');
    const result=await page.evaluate(()=>{
      const D=JiraTrimDOM,fields=Array.from(document.querySelectorAll('main [data-testid]')).filter(D.isField),a=fields[0],b=fields[1];
      const subset=D.emptyFieldTargets(new Set([a,a])).map(t=>D.field(t)||t);
      a.after(a.cloneNode(true));const duplicate=D.classifyField(a);a.nextElementSibling.remove();
      const detached=a.cloneNode(true),foreignDoc=document.implementation.createHTMLDocument('Synthetic'),foreign=a.cloneNode(true);foreignDoc.body.append(foreign);const foreignSubset=D.emptyFieldTargets([foreign]).length,other=document.createElement('div');other.dataset.testid='work-item-field.future.customfield_49999.unpinned-field';other.innerHTML='<label data-testid="work-item-field.future.customfield_49999.label">Synthetic</label><div data-testid="work-item-field.future.customfield_49999.tag-group"><div></div></div>';a.after(other);
      const unknown=D.classifyField(other);
      const emptySubset=D.emptyFieldTargets([]).length,detachedSubset=D.emptyFieldTargets([detached]).length;
      b.append(b.querySelector('[data-testid$=".tag-group"]').cloneNode(true));const ambiguous=D.classifyField(b);
      return {subset:subset.length,only:subset[0]===a,duplicate:duplicate.state,unknown:unknown.state,emptySubset,detachedSubset,foreignSubset,ambiguous:ambiguous.state};
    });
    assert.deepEqual(result,{subset:1,only:true,duplicate:'unknown',unknown:'unknown',emptySubset:0,detachedSubset:0,foreignSubset:0,ambiguous:'unknown'});
  }finally{await page.close();}
});
test('independent 40-field matrix preserves native LABEL trees, zero, templates and conservative Unassigned',async()=>{
  const page=await fixture();
  try {
    await page.route('**/*',route=>route.abort());
    await page.setContent(matrixHTML);
    const results=await page.evaluate(fields=>fields.map(({syntheticid})=>{const a=document.querySelector('[data-testid="'+syntheticid+'"]');return {id:syntheticid,isField:JiraTrimDOM.isField(a),labelTag:a.querySelector('[data-testid$=".label"]').tagName,...JiraTrimDOM.classifyField(a)};}),matrix.fields);
    assert.equal(results.length,matrix.coverage.fieldCount);
    for(const [index,result] of results.entries()){assert.equal(result.isField,true,result.id);assert.equal(result.labelTag,'LABEL',result.id);assert.equal(result.state,matrix.fields[index].expected,result.id);}
    assert.deepEqual(results.reduce((counts,{state})=>(counts[state]=(counts[state]||0)+1,counts),{}),{empty:33,present:6,unknown:1});
  }finally{await page.close();}
});
test('bounded value paths survive empty wrapper churn and large or deeply ambiguous trees stay visible',async()=>{
  const page=await fixture();
  try {
    for(const contract of fieldContracts.filter(c=>c.state==='empty')){
      await page.setContent(contractMarkup(contract));
      const states=await page.evaluate(()=>{
        const a=document.querySelector('main > div > [data-testid]'),tags=a.querySelector('[data-testid$=".tag-group"]');
        const prompt=Array.from(tags.querySelectorAll('span')).find(s=>!s.children.length && /^(?:Add |None$|No time logged$)/.test(s.textContent.trim()));
        const wrapper=document.createElement('div');prompt.replaceWith(wrapper);wrapper.append(prompt);
        const before=JiraTrimDOM.classifyField(a).state;
        prompt.textContent='Synthetic saved value';const filled=JiraTrimDOM.classifyField(a).state;
        return [before,filled];
      });
      assert.deepEqual(states,['empty','present'],'empty wrapper #'+contract.index);
    }
    await page.setContent(userMarkup());
    const result=await page.evaluate(()=>{
      const a=document.querySelector('[aria-expanded]'),huge=document.createElement('div');
      for(let i=0;i<2000;i++)huge.append(document.createElement('span'));a.append(huge);
      const wide=JiraTrimDOM.classifyField(a);huge.remove();let node=a;for(let i=0;i<70;i++){const div=document.createElement('div');node.append(div);node=div;}
      return {wide,deep:JiraTrimDOM.classifyField(a)};
    });
    assert.deepEqual(result,{wide:{state:'unknown',reason:'scan-limit'},deep:{state:'unknown',reason:'scan-limit'}});
  }finally{await page.close();}
});
test('positive native and media evidence wins even with missing metadata or Unassigned defaults, and focused read views stay visible',async()=>{
  const page=await fixture();
  try {
    const contracts=[fieldContracts[7],fieldContracts[17],fieldContracts[18]];
    for(const contract of contracts){
      for(const html of ['<input value="0">','<textarea>false</textarea>','<img alt="Synthetic media">','<a href="#synthetic">Synthetic link</a>']){
        await page.setContent(contractMarkup(contract));
        const states=await page.evaluate(html=>{
          const a=document.querySelector('main > div > [data-testid]'),label=a.querySelector('[data-testid$=".label"]');label.insertAdjacentHTML('beforeend',html);
          const valid=JiraTrimDOM.classifyField(a).state;a.querySelector('[data-testid$=".value-container"]').removeAttribute('data-testid');return [valid,JiraTrimDOM.classifyField(a).state];
        },html);
        assert.deepEqual(states,['present','present'],contract.type+' '+html);
      }
    }
    await page.setContent(userMarkup());
    await page.evaluate(()=>document.querySelector('[aria-expanded]').tabIndex=0);
    await page.locator('[aria-expanded]').focus();
    assert.equal(await page.evaluate(()=>JiraTrimDOM.classifyField(document.querySelector('[aria-expanded]')).state),'unknown');
  }finally{await page.close();}
});
for(const automatic of [true,false])test('all observed empty families fill clear remount and remain constant during decorative churn in '+(automatic?'Compact':'conditional Custom'),async()=>{
  const page=await fixture();
  try {
    await page.route('**/*',route=>route.abort());await page.setContent(matrixHTML);
    const rules=await page.evaluate(fields=>fields.filter(f=>f.expected==='empty').map(({syntheticid})=>{const a=document.querySelector('[data-testid="'+syntheticid+'"]');return JiraTrimDOM.makeRule({anchor:a,element:a},'block','empty');}),matrix.fields);
    await contentFixture(page,automatic?[]:rules);if(automatic)assert.equal((await page.evaluate(()=>testSend('JIRA_TRIM_SET_MODE','compact'))).ok,true);
    const ids=matrix.fields.filter(f=>f.expected==='empty').map(f=>f.syntheticid);
    async function settled(hidden){await page.waitForFunction(({ids,hidden})=>ids.every(id=>document.querySelector('[data-testid="'+id+'"]').hasAttribute('data-jira-trim-hidden')===hidden),{ids,hidden},{timeout:5000});}
    await settled(true);
    await page.evaluate(ids=>{
      window.livePrompts=ids.map(id=>{const a=document.querySelector('[data-testid="'+id+'"]'),tags=a.querySelector('[data-testid$=".tag-group"]');const node=Array.from(tags.querySelectorAll('span')).find(s=>!s.children.length && /^(?:Add |None$|No time logged$)/.test(s.textContent.trim()));return {node,text:node.textContent};});
      livePrompts.forEach(({node})=>node.firstChild.data='Synthetic saved value');
    },ids);await settled(false);
    await page.evaluate(()=>livePrompts.forEach(({node,text})=>node.firstChild.data=text));await settled(true);
    await page.evaluate(ids=>ids.forEach(id=>{const a=document.querySelector('[data-testid="'+id+'"]'),copy=a.cloneNode(true);copy.removeAttribute('data-jira-trim-hidden');a.replaceWith(copy);}),ids);await settled(true);
    await page.evaluate(ids=>{
      window.churnTransitions=0;window.churnObserver=new MutationObserver(records=>{churnTransitions+=records.filter(r=>r.attributeName==='data-jira-trim-hidden').length;});
      const anchors=ids.map(id=>document.querySelector('[data-testid="'+id+'"]'));anchors.forEach(a=>churnObserver.observe(a,{attributes:true}));
      window.churnTicks=0;window.churnTimer=setInterval(()=>{churnTicks++;anchors.forEach(a=>{a.firstElementChild.id='synthetic-layout-'+churnTicks;const wrapper=document.createElement('div');wrapper.setAttribute('aria-hidden','true');a.append(wrapper);wrapper.remove();a.querySelector('svg')?.setAttribute('aria-label','Synthetic decorative icon '+churnTicks);});},15);
    },ids);
    await page.waitForTimeout(900);
    const control=await page.evaluate(ids=>{clearInterval(churnTimer);churnObserver.disconnect();return {ticks:churnTicks,transitions:churnTransitions,allHidden:ids.every(id=>document.querySelector('[data-testid="'+id+'"]').hasAttribute('data-jira-trim-hidden'))};},ids);
    assert.ok(control.ticks>=10);assert.equal(control.transitions,0);assert.equal(control.allHidden,true);
    if(process.env.TRIM_CLASSIFIER_EVIDENCE)fs.appendFileSync(process.env.TRIM_CLASSIFIER_EVIDENCE,JSON.stringify({kind:'live-matrix',automatic,emptyFields:ids.length,...control})+'\n');
    for(const field of matrix.fields.filter(f=>f.expected!=='empty'))assert.equal(await page.getByTestId(field.syntheticid).isVisible(),true,field.syntheticid);
  }finally{await page.close();}
});
test('generic blank native compatibility never authorizes empty unknown renderer subtrees',async()=>{
  const page=await fixture();
  try {
    const result=await page.evaluate(()=>{
      const a=document.querySelector('[contenteditable]').parentElement,out=[];
      for(const type of ['user','number','date','rich-text','future'])for(const [html,expected] of [['<input value="">','empty'],['<div data-component-selector="synthetic-unknown-renderer"></div>','unknown'],['<div data-component-selector="synthetic-unknown-renderer"><span>None</span></div>','present']]){
        a.dataset.testid='work-item-field.'+type+'.customfield_49000.unpinned-field';a.innerHTML='<label data-testid="field.label">Synthetic label</label>'+html;
        out.push({type,expected,state:JiraTrimDOM.classifyField(a).state});
      }
      return out;
    });
    for(const resultCase of result)assert.equal(resultCase.state,resultCase.expected,resultCase.type+' '+resultCase.expected);
  }finally{await page.close();}
});
test('presentation and inline adapters require value renderer markers and preserve unknown component descendants',async()=>{
  const page=await fixture();
  try {
    for(const contract of fieldContracts.filter(c=>c.state==='empty')){
      await page.setContent(contractMarkup(contract));
      const result=await page.evaluate(()=>{
        const a=document.querySelector('main > div > [data-testid]'),tags=a.querySelector('[data-testid$=".tag-group"]');
        tags.insertAdjacentHTML('beforeend','<div data-component-selector="synthetic-unknown-renderer"></div>');return JiraTrimDOM.classifyField(a).state;
      });
      assert.notEqual(result,'empty','unknown renderer #'+contract.index);
    }
    await page.setContent(contractMarkup(fieldContracts.find(c=>c.type==='multi-fix-version')));
    await page.evaluate(()=>document.querySelector('[data-component-selector="jira-issue-view-select-inline-edit-read-view-container"]').removeAttribute('data-component-selector'));
    assert.notEqual(await page.evaluate(()=>JiraTrimDOM.classifyField(document.querySelector('main > div > [data-testid]')).state),'empty');
  }finally{await page.close();}
});
const semanticCases=[
  ['spinbutton zero','<div role="spinbutton" aria-valuenow="0" style="width:80px;height:20px"></div>',false],
  ['spinbutton false','<span role="spinbutton" aria-valuenow="false"></span>',false],
  ['value text','<div aria-valuetext="Saved choice"></div>',false],
  ['value text false','<span aria-valuetext="false"></span>',false],
  ['value now without role','<span aria-valuenow="0"></span>',false],
  ['selected tree','<div role="tree"><span role="treeitem" aria-selected="true" aria-label="Saved choice"></span></div>',false],
  ['selected labelled item','<span role="option" aria-selected="true" aria-label="Saved choice"></span>',false],
  ['selected labelled item without role','<span aria-selected="true" aria-label="Saved choice"></span>',false],
  ['value text zero','<span aria-valuetext="0"></span>',false],
  ...['tree','treeitem','spinbutton','slider','combobox','listbox','checkbox','switch','button','future-widget','future-widget spinbutton','presentation tree'].map(role=>['unknown '+role,'<div role="'+role+'"></div>',false]),
  ['selected labelled button','<span role="button" aria-label="Saved choice"></span>',false],
  ['widget inside icon chrome','<span data-testid="field.icon" role="img"><span role="tree"></span></span>',false],
  ['widget inside edit chrome','<button data-testid="field-edit-button"><span role="spinbutton" aria-valuenow="0"></span></button>',false],
  ['native zero','<label><input type="number" value="0"></label>',false],
  ['native false','<label><input value="false"></label>',false],
  ['image','<img alt="Saved media">',false],
  ['typed None','<span>None</span>',false],
  ['typed zero','<span>0</span>',false],
  ['typed false','<span>false</span>',false],
  ['empty native','<label><input value=""></label>',true],
  ['known icons','<span data-testid="field.icon" role="img" aria-label="Field type"><svg role="img"><title>Field type</title></svg></span>',true],
  ['known edit affordance','<button data-testid="field-edit-button" role="button" aria-label="Edit"><svg></svg></button>',true],
  ['presentation','<div role="presentation"><span role="none"></span></div>',true],
  ['label aria metadata','<span aria-label="Field type"></span>',true]
];
test('semantic widgets fail open under plain tags and explicit field labels without treating every aria-label as a value',async()=>{
  const page=await fixture();
  try {
    const results=await page.evaluate(cases=>{
      const D=JiraTrimDOM,anchor=document.querySelector('[contenteditable]').parentElement;
      return [false,true].flatMap(wrapped=>cases.map(([name,html,expected])=>{
        // Text inside explicit label chrome is intentionally ignored; widget/native/media descendants are not.
        anchor.innerHTML=wrapped?'<label data-testid="field.label">Choices <span>'+html+'</span></label>':'<label data-testid="field.label">Choices</label>'+html;
        const rule=D.makeRule({anchor,element:anchor},'block','empty');
        return {name,wrapped,expected,empty:D.fieldIsEmpty(anchor),automatic:D.emptyFieldTargets().includes(D.wrapper(anchor)),conditional:D.resolveRule(rule).includes(anchor)};
      }));
    },semanticCases.filter(([name])=>!name.startsWith('typed ')));
    for(const result of results)assert.deepEqual(result,{...result,empty:result.expected,automatic:result.expected,conditional:result.expected},result.name+' wrapped='+result.wrapped);
    for(const nested of [false,true]){
      await page.setContent(richMarkup(undefined,nested));
      assert.equal(await page.evaluate(()=>JiraTrimDOM.emptyFieldTargets().length),1,'exact Jira FORM/None is still empty');
    }
  }finally{await page.close();}
});
for(const wrapped of [false,true])test('automatic Compact retains semantic widget values '+(wrapped?'inside explicit labels':'after labels')+' without manual rules',async()=>{
  const page=await fixture();
  try {
    const cases=semanticCases.filter(([name])=>!wrapped || !name.startsWith('typed '));
    await page.setContent('<style>[role="spinbutton"]::before{content:attr(aria-valuenow)}</style><main><article>'+cases.map(([name,html],index)=>'<section data-testid="work-item-field.custom.semantic_'+index+'.unpinned-field">'+(wrapped?'<label data-testid="semantic_'+index+'.label">'+name+' <span>'+html+'</span></label>':'<label data-testid="semantic_'+index+'.label">'+name+'</label>'+html)+'</section>').join('')+'<p>Retained neighbor</p></article></main>');
    await contentFixture(page);
    assert.equal((await page.evaluate(()=>testSend('JIRA_TRIM_SET_MODE','compact'))).ok,true);
    const results=await page.evaluate(()=>Array.from(document.querySelectorAll('section[data-testid]'),anchor=>({marked:anchor.hasAttribute('data-jira-trim-hidden'),visible:anchor.getClientRects().length>0})));
    for(const [index,[name,,empty]] of cases.entries())assert.deepEqual(results[index],{marked:empty,visible:!empty},name);
    assert.equal(await page.evaluate(()=>testSite.profiles.compact.rules.length),0);
    assert.equal(await page.locator('main p').isVisible(),true);
  }finally{await page.close();}
});
const richBase='work-item-field.rich-text.customfield_30001';
function richMarkup(value='<div><span>None</span></div>',nested=false) {
  const view=`<div role="presentation" data-read-view-fit-container-width="true">${value}</div>`;
  const form=`<form role="presentation"><div><div><button type="button" aria-label="Synthetic analysis, edit"></button>${nested?view:''}</div></div></form>`;
  return `<main><div><div role="button" aria-expanded="false" data-testid="${richBase}.unpinned-field"><div><label data-testid="${richBase}.label">Synthetic analysis</label><div data-testid="${richBase}.tag-group"><div><div data-component-selector="jira.issue-view.common.inline-edit.compact-wrapper-control"><div>${form}${nested?'':view}</div></div></div></div></div></div></div><p>Retained neighbor</p></main>`;
}
// Sanitized empty-state contracts only. Populated mutations below are synthetic
// safety controls, not captured Jira populated markup.
const addRichBase='work-item-field.rich-text.customfield_40001';
const addDateBase='work-item-field.date.duedate';
const addNumberBase='work-item-field.number.customfield_40003';
function numberMarkup() {
  const base=addNumberBase,id=base+'.admin-pinned-field';
  return `<main><div><div><div role="button" tabindex="0" aria-expanded="false" data-testid="${id}" data-drop-target-for-element="true"><div><div><label data-testid="${base}.label"><span aria-hidden="true"><svg role="presentation"><path d="M0 0h8v8z"></path></svg></span><div><div>Synthetic estimate</div></div></label><div data-testid="${base}.value-container"><div data-testid="${base}.tag-group"><div data-testid="fields.field-number.work-item-number-container"><div data-testid="issue-field-inline-edit-read-view-container.ui.container" role="presentation" data-vc="issue-field-inline-edit-read-view-container" data-vc-nvs="true"><button type="button" aria-label="Edit Synthetic estimate" aria-hidden="false"></button><span data-testid="issue-field-number-readview-full.ui.number.span"><span>Add number</span></span></div></div></div></div></div><div data-interactive="true" data-testid="${base}.trailing-actions"><div><button aria-live="polite" type="button" data-testid="${id}.pinned-reorder-drag-handle"><span><span aria-hidden="true"><svg role="presentation"><path d="M0 0h8v8z"></path></svg></span><span>Drag to reorder</span></span></button></div></div></div></div></div></div><p>Retained neighbor</p></main>`;
}
function addMarkup(kind) {
  if(kind==='number')return numberMarkup();
  const rich=kind==='rich',base=rich?addRichBase:addDateBase,label=rich?'Synthetic deliverables:':'Due date';
  const value=rich?
    `<div aria-hidden="true"></div><div><div role="presentation" data-testid="issue.views.field.rich-text.customfield_40001"><div><div data-component-selector="jira.issue-view.common.inline-edit.compact-wrapper-control"><div><form role="presentation"><div><div><button type="button" aria-label="Add ${label}, edit"></button><div role="presentation" data-read-view-fit-container-width="true"><div data-component-selector="jira-issue-view-rich-text-inline-edit-view-container"><span>Add text</span></div></div></div></div></form></div></div></div></div></div>`:
    '<div data-testid="issue-field-inline-edit-read-view-container.ui.container" role="presentation" data-vc="issue-field-inline-edit-read-view-container" data-vc-nvs="true"><button type="button" aria-label="Edit Due date" aria-hidden="false"></button><span>Add due date</span></div>';
  return `<main><div><div><div role="button" tabindex="0" aria-expanded="false" data-testid="${base}.unpinned-field"><div><div><label data-testid="${base}.label"><span aria-hidden="true"><svg role="presentation"><path d="M0 0h8v8z"></path></svg></span><div><div>${label}</div></div></label><div data-testid="${base}.value-container"><div data-testid="${base}.tag-group">${value}</div></div></div></div></div></div></div><p>Retained neighbor</p></main>`;
}
const addFieldSelector='[data-testid$=".unpinned-field"],[data-testid$=".admin-pinned-field"],[data-testid$=".pinned-field"]';
async function addClassification(page) {
  return page.evaluate(selector=>{
    const D=JiraTrimDOM,anchor=document.querySelector(selector);
    const rule={id:'a'.repeat(32),enabled:true,label:'Synthetic field',mode:'block',condition:'empty',ancestors:0,locator:{kind:'testid',value:anchor.dataset.testid}};
    return {empty:D.fieldIsEmpty(anchor),automatic:D.emptyFieldTargets().includes(D.wrapper(anchor)),conditional:D.resolveRule(rule).includes(anchor)};
  },addFieldSelector);
}
test('Add rich diagnostic isolates the legacy wrapper, edit-label and placeholder guards',async()=>{
  const page=await fixture();
  try {
    const cases=[
      ['legacy positive',richMarkup(undefined,true),true],
      ['wrapper only',addMarkup('rich').replace('Add Synthetic deliverables:, edit','Synthetic deliverables:, edit').replace('>Add text<','>None<'),false],
      ['Add edit label only',richMarkup(undefined,true).replace('Synthetic analysis, edit','Add Synthetic analysis, edit'),false],
      ['Add text only',richMarkup(undefined,true).replace('>None<','>Add text<'),false]
    ];
    for(const [name,html,expected] of cases){await page.setContent(html);assert.equal((await addClassification(page)).empty,expected,name);}
  }finally{await page.close();}
});
test('Add rich exact supplied empty contract is empty for automatic and conditional discovery',async()=>{
  const page=await fixture();
  try {await page.setContent(addMarkup('rich'));assert.deepEqual(await addClassification(page),{empty:true,automatic:true,conditional:true});}
  finally{await page.close();}
});
test('Add date diagnostic isolates its plain placeholder text from native edit chrome',async()=>{
  const page=await fixture();
  try {await page.setContent(addMarkup('date').replace('>Add due date<','><'));assert.deepEqual(await addClassification(page),{empty:true,automatic:true,conditional:true});}
  finally{await page.close();}
});
test('Add date exact supplied empty contract is empty for automatic and conditional discovery',async()=>{
  const page=await fixture();
  try {await page.setContent(addMarkup('date'));assert.deepEqual(await addClassification(page),{empty:true,automatic:true,conditional:true});}
  finally{await page.close();}
});
test('Add number diagnostic isolates placeholder and drag text as independent signals',async()=>{
  const page=await fixture();
  try {
    for(const [name,html,expected] of [
      ['placeholder alone',numberMarkup().replace('>Drag to reorder<','><'),true],
      ['drag text alone',numberMarkup().replace('>Add number<','><'),true],
      ['both blank',numberMarkup().replace('>Drag to reorder<','><').replace('>Add number<','><'),true]
    ]){await page.setContent(html);assert.equal((await addClassification(page)).empty,expected,name);}
  }finally{await page.close();}
});
test('Add number exact supplied empty contract is empty for automatic and conditional discovery',async()=>{
  const page=await fixture();
  try {await page.setContent(numberMarkup());assert.deepEqual(await addClassification(page),{empty:true,automatic:true,conditional:true});}
  finally{await page.close();}
});
const addContracts=[
  {kind:'rich',base:addRichBase,placeholder:'Add text',valueSelector:'[data-component-selector="jira-issue-view-rich-text-inline-edit-view-container"] > span'},
  {kind:'date',base:addDateBase,placeholder:'Add due date',valueSelector:'[data-testid="issue-field-inline-edit-read-view-container.ui.container"] > span'},
  {kind:'number',base:addNumberBase,placeholder:'Add number',valueSelector:'[data-testid="issue-field-number-readview-full.ui.number.span"] > span'}
];
for(const contract of addContracts)test('Add '+contract.kind+' unit fixture preserves the independent complete native-label contract',async()=>{
  const page=await fixture();
  try {
    const independent=fs.readFileSync(path.join(__dirname,'../e2e/add-placeholders.html'),'utf8');
    const shapes=await page.evaluate(({independent,unit,base})=>{
      function shape(node){
        if(node.nodeType===3)return node.textContent.trim()||null;
        if(node.nodeType!==1)return null;
        // Only synthetic CSS and SVG paint differ. Keep every element tag,
        // ordered wrapper, text leaf, stable marker and semantic attribute.
        const attrs=Array.from(node.attributes).filter(attr=>!['class','style'].includes(attr.name) && !(node.tagName.toLowerCase()==='path'&&attr.name==='d')).map(attr=>[attr.name,attr.value]).sort(([a],[b])=>a.localeCompare(b));
        return [node.tagName,attrs,Array.from(node.childNodes,shape).filter(node=>node!==null)];
      }
      function contract(html){
        const doc=new DOMParser().parseFromString(html,'text/html');
        const anchor=doc.querySelector('[data-testid="'+base+(base.includes('.number.')?'.admin-pinned-field':'.unpinned-field')+'"]');
        const label=anchor.querySelector('[data-testid="'+base+'.label"]');
        return {labelTag:label.tagName,labelChildren:Array.from(label.children,node=>node.tagName),outerTags:[anchor.parentElement.tagName,anchor.parentElement.parentElement.tagName],tree:shape(anchor.parentElement.parentElement)};
      }
      return {independent:contract(independent),unit:contract(unit)};
    },{independent,unit:addMarkup(contract.kind),base:contract.base});
    assert.equal(shapes.independent.labelTag,'LABEL');
    assert.deepEqual(shapes.independent.labelChildren,['SPAN','DIV']);
    assert.deepEqual(shapes.independent.outerTags,['DIV','DIV']);
    assert.deepEqual(shapes.unit,shapes.independent,contract.kind+' must retain every supplied wrapper and native label tag');
  }finally{await page.close();}
});
for(const contract of addContracts)test('Add '+contract.kind+' closed contract preserves malformed proof, values and unexpected chrome',async()=>{
  const page=await fixture();
  try {
    const results=await page.evaluate(({html,contract})=>{
      const D=JiraTrimDOM,out=[],selector='[data-testid="'+contract.base+(contract.kind==='number'?'.admin-pinned-field':'.unpinned-field')+'"]';
      function run(name,mutate,expected=false){
        document.body.innerHTML=html;
        const a=document.querySelector(selector),tags=a.querySelector('[data-testid$=".tag-group"]'),value=a.querySelector(contract.valueSelector);
        mutate(a,tags,value);
        const rule={id:'a'.repeat(32),enabled:true,label:'Synthetic field',mode:'block',condition:'empty',ancestors:0,locator:{kind:'testid',value:contract.base+(contract.kind==='number'?'.admin-pinned-field':'.unpinned-field')}};
        out.push({name,expected,empty:D.fieldIsEmpty(a),automatic:D.emptyFieldTargets().includes(D.wrapper(a)),conditional:D.resolveRule(rule).includes(a)});
      }
      document.body.innerHTML=html;
      const original=document.querySelector(selector);
      // Remove and mismatch each required stable proof marker independently.
      const proofNames=['data-testid','role','aria-expanded','aria-label','aria-hidden','type','aria-live','data-component-selector','data-read-view-fit-container-width'];
      const nodes=[original,...original.querySelectorAll('*')].filter(node=>node.tagName.toLowerCase()!=='path');
      for(const [index,node] of nodes.entries())for(const attr of proofNames.filter(attr=>node.hasAttribute(attr))){
        // Root identity loss must fail field candidacy as well as rule resolution.
        // Value proof is local. Cosmetic label/icon/drag metadata no longer
        // participates in emptiness; unknown roles and value markers still do.
        for(const missing of [true,false]){
          const id=node.getAttribute('data-testid')||'';
          const cosmetic=['aria-hidden','aria-live'].includes(attr) || attr==='role' && missing && node!==original && node.tagName!=='FORM' && !node.hasAttribute('data-read-view-fit-container-width') && node.getAttribute('data-testid')!=='issue-field-inline-edit-read-view-container.ui.container' || attr==='type' && id.endsWith('pinned-reorder-drag-handle') || attr==='data-testid' && (id.startsWith('issue.views.field.rich-text.') || contract.kind==='rich' && id.endsWith('.value-container'));
          run((missing?'missing ':'mismatch ')+index+' '+attr,a=>{
            const target=[a,...a.querySelectorAll('*')].filter(node=>node.tagName.toLowerCase()!=='path')[index];
            if(missing)target.removeAttribute(attr);else target.setAttribute(attr,attr==='data-testid'?'synthetic.unknown':attr==='role'?'future-widget':'unexpected');
          },cosmetic);
        }
      }
      for(const text of ['0','-3','false','None','Add text','Add due date','Add number'])run('typed '+text,(_a,_tags,value)=>{value.dataset.testid='issue-internal-fields.text-area.text-content-area';value.firstChild.data=text;});
      for(const text of ['0','-3','false','None','A saved value'])run('plain value '+text,(_a,_tags,value)=>value.firstChild.data=text);
      for(const html of ['<input value="0">','<textarea>false</textarea>','<select><option value="saved" selected>Saved</option></select>','<img alt="Synthetic media">','<div role="future-widget"></div>','<div role="spinbutton" aria-valuenow="0"></div>','<span aria-valuetext="false"></span>','<span aria-selected="true"></span>','<div contenteditable="true"></div>','<synthetic-widget></synthetic-widget>']){
        run('value '+html,(_a,tags)=>tags.insertAdjacentHTML('beforeend',html));
        run('label '+html,a=>a.querySelector('[data-testid$=".label"]').insertAdjacentHTML('beforeend',html));
      }
      run('expanded editor',a=>a.setAttribute('aria-expanded','true'));
      run('extra empty sibling',a=>a.firstElementChild.append(document.createElement('div')),true);
      run('extra content sibling',a=>a.firstElementChild.insertAdjacentHTML('beforeend','<div>Retained content</div>'));
      run('extra empty wrapper',(_a,tags,value)=>{const parent=value.parentElement,div=document.createElement('div');value.replaceWith(div);div.append(value);},true);
      run('removed value wrapper',a=>{const value=a.querySelector('[data-testid$=".value-container"]');value.replaceWith(...value.childNodes);},contract.kind==='rich');
      run('duplicate field identity',a=>a.parentElement.after(a.parentElement.cloneNode(true)));
      run('duplicate canonical label',a=>a.after(a.querySelector('[data-testid$=".label"]').cloneNode(true)),true);
      for(const tag of ['div','span','section'])run('non-native label replacement '+tag,a=>{
        const label=a.querySelector('[data-testid$=".label"]'),replacement=document.createElement(tag);
        for(const attr of label.attributes)replacement.setAttribute(attr.name,attr.value);
        replacement.append(...label.childNodes);label.replaceWith(replacement);
      },true);
      run('duplicate canonical tags',a=>a.after(a.querySelector('[data-testid$=".tag-group"]').cloneNode(true)),true);
      run('extra id on anonymous wrapper',a=>a.firstElementChild.id='synthetic-replacement',true);
      run('icon descendant ARIA content',a=>a.querySelector('svg path').setAttribute('aria-label','Saved icon content'),true);
      for(const value of ['0','false'])run('native button value '+value,a=>a.querySelector('button').value=value);
      if(contract.kind==='number')run('native drag button value',a=>a.querySelector('[data-testid$="pinned-reorder-drag-handle"]').value='0');
      for(const selector of ['[data-testid$=".label"] > span',...(contract.kind==='rich'?['[data-testid$=".tag-group"] > div:first-child']:[]),...(contract.kind==='number'?['[data-testid$=".trailing-actions"]','[data-testid$="pinned-reorder-drag-handle"]']:[])]){
        for(const html of ['Retained decoration','<span aria-label="Saved decoration"></span>','<span aria-valuenow="0"></span>','<input value="false">','<div role="future-widget"></div>','<img alt="Synthetic media">'])run('decorated '+selector+' '+html,a=>a.querySelector(selector).insertAdjacentHTML('beforeend',html),html==='<span aria-label="Saved decoration"></span>' || html==='Retained decoration' && selector==='[data-testid$=".label"] > span');
      }
      if(contract.kind==='number'){
        run('unexpected drag text',a=>a.querySelector('[data-testid$="pinned-reorder-drag-handle"] > span > span:last-child').firstChild.data='A saved action');
        run('trailing action outside row',a=>a.append(a.querySelector('[data-testid$=".trailing-actions"]')),true);
      }
      return out;
    },{html:addMarkup(contract.kind),contract});
    if(process.env.TRIM_CLASSIFIER_EVIDENCE)fs.appendFileSync(process.env.TRIM_CLASSIFIER_EVIDENCE,JSON.stringify({kind:contract.kind,cases:results.map(({name,expected})=>({name,expectedEmpty:expected}))})+'\n');
    for(const result of results)assert.deepEqual(result,{name:result.name,expected:result.expected,empty:result.expected,automatic:result.expected,conditional:result.expected},result.name);
    // Blank active native controls remain visible, including inside the label.
    await page.setContent(addMarkup(contract.kind));
    await page.evaluate(base=>{const input=document.createElement('input');document.querySelector('[data-testid="'+base+'.label"]').append(input);input.focus();},contract.base);
    assert.deepEqual(await addClassification(page),{empty:false,automatic:false,conditional:false});
  }finally{await page.close();}
});
for(const contract of addContracts)for(const automatic of [true,false])test('Add '+contract.kind+' text-only fill clear and remount in '+(automatic?'automatic Compact':'conditional Custom'),async()=>{
  const page=await fixture();
  try {
    await page.setContent(addMarkup(contract.kind));
    const id=contract.base+(contract.kind==='number'?'.admin-pinned-field':'.unpinned-field');
    const rule=await page.evaluate(id=>{const anchor=document.querySelector('[data-testid="'+id+'"]');return JiraTrimDOM.makeRule({anchor,element:anchor},'block','empty');},id);
    await contentFixture(page,automatic?[]:[rule]);
    if(automatic)assert.equal((await page.evaluate(()=>testSend('JIRA_TRIM_SET_MODE','compact'))).ok,true);
    async function settled(hidden){
      await page.waitForFunction(({id,hidden})=>{const a=document.querySelector('[data-testid="'+id+'"]');return a.hasAttribute('data-jira-trim-hidden')===hidden && (a.getClientRects().length===0)===hidden;},{id,hidden},{timeout:5000});
      assert.equal(await page.getByTestId(id).isVisible(),!hidden);
      assert.equal(await page.locator('main > p').isVisible(),true);
    }
    await settled(true);
    for(const text of ['A saved value','0','-3','false','None']){
      await page.evaluate(({selector,text})=>document.querySelector(selector).firstChild.data=text,{selector:contract.valueSelector,text});await settled(false);
      await page.evaluate(({selector,text})=>document.querySelector(selector).firstChild.data=text,{selector:contract.valueSelector,text:contract.placeholder});await settled(true);
    }
    await page.evaluate(id=>{const a=document.querySelector('[data-testid="'+id+'"]'),copy=a.cloneNode(true);copy.removeAttribute('data-jira-trim-hidden');a.replaceWith(copy);},id);await settled(true);
    await page.evaluate(({selector})=>document.querySelector(selector).firstChild.data='Remounted saved value',{selector:contract.valueSelector});await settled(false);
    await page.evaluate(({selector,text})=>document.querySelector(selector).firstChild.data=text,{selector:contract.valueSelector,text:contract.placeholder});await settled(true);
    // All fill/clear operations above use only Text.data, without state requests,
    // forced refreshes, input/change events, or visibility-based value checks.
    assert.equal(await page.evaluate(()=>testSite.profiles.compact.rules.length),0);
    assert.equal(await page.evaluate(()=>testSite.profiles.custom.rules.length),automatic?0:1);
  }finally{await page.close();}
});
for(const contract of addContracts)for(const automatic of [true,false])for(const attribute of ['aria-hidden','type',...(contract.kind==='number'?['aria-live']:[])])test('Add '+contract.kind+' '+attribute+' value-proof or cosmetic attribute-only reconciliation in '+(automatic?'automatic Compact':'conditional Custom'),async()=>{
  const page=await fixture();
  try {
    await page.setContent(addMarkup(contract.kind));
    const id=contract.base+(contract.kind==='number'?'.admin-pinned-field':'.unpinned-field');
    const rule=await page.evaluate(id=>{const anchor=document.querySelector('[data-testid="'+id+'"]');return JiraTrimDOM.makeRule({anchor,element:anchor},'block','empty');},id);
    await contentFixture(page,automatic?[]:[rule]);
    if(automatic)assert.equal((await page.evaluate(()=>testSend('JIRA_TRIM_SET_MODE','compact'))).ok,true);
    const selector=attribute==='aria-hidden'?'[data-testid="'+contract.base+'.label"] > span':attribute==='type'?'[data-testid="'+id+'"] button':'[data-testid$="pinned-reorder-drag-handle"]';
    const original=await page.locator(selector).first().getAttribute(attribute);
    async function settled(hidden){
      await page.waitForFunction(({id,hidden})=>{const a=document.querySelector('[data-testid="'+id+'"]');return a.hasAttribute('data-jira-trim-hidden')===hidden && (a.getClientRects().length===0)===hidden;},{id,hidden},{timeout:2000});
      assert.equal(await page.getByTestId(id).isVisible(),!hidden);
    }
    async function attributeOnly(value){await page.evaluate(({selector,attribute,value})=>{const node=document.querySelector(selector);if(value===null)node.removeAttribute(attribute);else node.setAttribute(attribute,value);},{selector,attribute,value});}
    await settled(true);
    await attributeOnly(attribute==='aria-hidden'?'false':attribute==='type'?'submit':'off');await page.waitForTimeout(80);await settled(attribute!=='type');
    await attributeOnly(original);await settled(true);
    await attributeOnly(null);await page.waitForTimeout(80);await settled(attribute!=='type');
    await attributeOnly(original);await settled(true);
    assert.equal(await page.locator('main > p').isVisible(),true);
    // No context/state request, forced refresh or input/change event after boot.
  }finally{await page.close();}
});
for(const contract of addContracts)for(const automatic of [true,false])test('Add '+contract.kind+' existing proof attributes recompute without refresh in '+(automatic?'automatic Compact':'conditional Custom'),async()=>{
  const page=await fixture();
  try {
    await page.setContent(addMarkup(contract.kind));
    const rule=await page.evaluate(base=>{
      window.proofAnchor=document.querySelector('[data-testid="'+base+(base.includes('.number.')?'.admin-pinned-field':'.unpinned-field')+'"]');
      window.proofNodes=[proofAnchor,...proofAnchor.querySelectorAll('*')];
      return JiraTrimDOM.makeRule({anchor:proofAnchor,element:proofAnchor},'block','empty');
    },contract.base);
    await contentFixture(page,automatic?[]:[rule]);
    if(automatic)assert.equal((await page.evaluate(()=>testSend('JIRA_TRIM_SET_MODE','compact'))).ok,true);
    const proofs=await page.evaluate(kind=>proofNodes.flatMap((node,index)=>['data-testid','role','aria-expanded','aria-label','data-component-selector','data-read-view-fit-container-width'].filter(attribute=>node.hasAttribute(attribute)).map(attribute=>{const id=node.getAttribute('data-testid')||'';return {index,attribute,original:node.getAttribute(attribute),cosmetic:attribute==='data-testid' && (id.startsWith('issue.views.field.rich-text.') || kind==='rich' && id.endsWith('.value-container')),missingCosmetic:attribute==='role' && node!==proofAnchor && node.tagName!=='FORM' && !node.hasAttribute('data-read-view-fit-container-width') && node.getAttribute('data-testid')!=='issue-field-inline-edit-read-view-container.ui.container'};})),contract.kind);
    async function settled(hidden){await page.waitForFunction(hidden=>proofAnchor.hasAttribute('data-jira-trim-hidden')===hidden && (proofAnchor.getClientRects().length===0)===hidden,hidden,{timeout:2000});}
    async function attributeOnly(index,attribute,value){await page.evaluate(({index,attribute,value})=>{const node=proofNodes[index];if(value===null)node.removeAttribute(attribute);else node.setAttribute(attribute,value);},{index,attribute,value});}
    await settled(true);
    for(const {index,attribute,original,cosmetic,missingCosmetic} of proofs){
      await attributeOnly(index,attribute,attribute==='role'?'future-widget':'synthetic.unknown');await page.waitForTimeout(50);await settled(cosmetic);
      await attributeOnly(index,attribute,original);await settled(true);
      await attributeOnly(index,attribute,null);await page.waitForTimeout(50);await settled(cosmetic || missingCosmetic);
      await attributeOnly(index,attribute,original);await settled(true);
    }
    await attributeOnly(1,'id','synthetic-unexpected-wrapper');await page.waitForTimeout(50);await settled(true);
    await attributeOnly(1,'id',null);await settled(true);
    await page.evaluate(()=>proofNodes.find(node=>node.tagName.toLowerCase()==='path').setAttribute('aria-label','Saved icon content'));await page.waitForTimeout(50);await settled(true);
    await page.evaluate(()=>proofNodes.find(node=>node.tagName.toLowerCase()==='path').removeAttribute('aria-label'));await settled(true);
    const buttons=await page.evaluate(()=>proofNodes.flatMap((node,index)=>node.tagName==='BUTTON'?[index]:[]));
    for(const index of buttons)for(const value of ['0','false']){
      await page.evaluate(({index,value})=>proofNodes[index].value=value,{index,value});await settled(false);
      await attributeOnly(index,'value',null);await settled(true);
    }
    assert.equal(await page.locator('main > p').isVisible(),true);
  }finally{await page.close();}
});
test('Add contracts coexist with repeated local read-view IDs and do not depend on incidental metadata',async()=>{
  const page=await fixture();
  try {
    await page.setContent('<main>'+addContracts.map(({kind})=>addMarkup(kind).replace(/^<main>|<\/main>$/g,'')).join('')+'</main>');
    assert.equal(await page.evaluate(()=>JiraTrimDOM.emptyFieldTargets().length),3);
    await page.evaluate(()=>document.querySelectorAll('*').forEach(node=>['data-vc','data-vc-nvs','tabindex','data-drop-target-for-element','data-interactive'].forEach(attribute=>node.removeAttribute(attribute))));
    assert.equal(await page.evaluate(()=>JiraTrimDOM.emptyFieldTargets().length),3);
  }finally{await page.close();}
});
const ariaLifecycles=[
  {attribute:'aria-valuenow',empty:'',values:['0','false']},
  {attribute:'aria-valuetext',empty:'',values:['Saved','0','false']},
  {attribute:'aria-selected',empty:'false',values:['true','true']}
];
for(const automatic of [true,false])for(const {attribute,empty,values} of ariaLifecycles)test('ARIA attribute-only fill and clear: '+attribute+' in '+(automatic?'automatic Compact':'conditional Custom'),async()=>{
  const page=await fixture();
  try {
    const ids=['direct','label'].map(name=>'work-item-field.custom.aria_'+name+'.unpinned-field');
    const fields=ids.map((id,index)=>{
      // No always-nonempty widget role: these exact shapes transition between empty and populated.
      const value='<span class="aria-value" aria-label="Saved choice" '+attribute+'="'+empty+'"></span>';
      return '<section data-testid="'+id+'">'+(index?'<label data-testid="aria_'+index+'.label">Choices <span>'+value+'</span></label>':'<label data-testid="aria_'+index+'.label">Choices</label>'+value)+'</section>';
    }).join('');
    await page.setContent('<style>.aria-value::before{content:attr(aria-valuenow) attr(aria-valuetext)}[aria-selected="true"]::before{content:"Saved item"}</style>'+richMarkup().replace('<main>','<main><article>'+fields+'</article>'));
    const rules=await page.evaluate(ids=>[...ids,'work-item-field.rich-text.customfield_30001.unpinned-field'].map(id=>{
      const anchor=document.querySelector('[data-testid="'+id+'"]');return JiraTrimDOM.makeRule({anchor,element:anchor},'block','empty');
    }),ids);
    await contentFixture(page,automatic?[]:rules);
    if(automatic)assert.equal((await page.evaluate(()=>testSend('JIRA_TRIM_SET_MODE','compact'))).ok,true);
    assert.equal(await page.evaluate(()=>testSite.profiles.compact.rules.length),0);
    async function settled(hidden){
      await page.waitForFunction(({ids,hidden})=>ids.every(id=>{
        const field=document.querySelector('[data-testid="'+id+'"]');
        return field.hasAttribute('data-jira-trim-hidden')===hidden && (field.getClientRects().length===0)===hidden;
      }),{ids,hidden},{timeout:5000});
      for(const id of ids)assert.equal(await page.getByTestId(id).isVisible(),!hidden,id);
      assert.equal(await page.getByTestId(richBase+'.unpinned-field').isVisible(),false,'strict FORM/None positive stays hidden');
      assert.equal(await page.locator('main > p').isVisible(),true,'unrelated neighbor stays visible');
    }
    async function attributeOnly(value){
      await page.evaluate(({attribute,value})=>document.querySelectorAll('.aria-value').forEach(node=>{
        if(value===null)node.removeAttribute(attribute);else node.setAttribute(attribute,value);
      }),{attribute,value});
      // No refresh, active-state request, input/change event, or unrelated DOM mutation may reconcile these changes.
    }
    await settled(true);
    for(const [index,value] of values.entries()){
      await attributeOnly(value);await settled(false);
      const saved=await page.locator('.aria-value').evaluateAll((nodes,attribute)=>nodes.map(node=>node.getAttribute(attribute)),attribute);
      assert.deepEqual(saved,[value,value]);
      await attributeOnly(index===values.length-1?null:empty);await settled(true);
    }
  }finally{await page.close();}
});
test('Jira presentation form can contain the sibling edit button and read view inside its inner div',async()=>{
  const page=await fixture();
  try {
    await page.setContent(richMarkup(undefined,true));
    assert.equal(await page.evaluate(()=>JiraTrimDOM.fieldIsEmpty(document.querySelector('[aria-expanded]'))),true);
    for(const value of ['None','1','0','false']){
      await page.setContent(richMarkup('<div><div data-testid="issue-internal-fields.text-area.text-content-area">'+value+'</div></div>',true));
      assert.equal(await page.evaluate(()=>JiraTrimDOM.fieldIsEmpty(document.querySelector('[aria-expanded]'))),false,value);
    }
  }finally{await page.close();}
});
test('exact Jira rich text presentation form and None read view are empty together only',async()=>{
  const page=await fixture();
  try {
    await page.setContent(richMarkup());
    const result=await page.evaluate(()=>{
      const D=JiraTrimDOM,a=document.querySelector('[aria-expanded]');
      const rule=D.makeRule(D.candidateFrom(a),'block','empty');
      return {empty:D.fieldIsEmpty(a),targets:D.resolveRule(rule).length};
    });
    assert.deepEqual(result,{empty:true,targets:1});
  } finally {await page.close();}
});
test('rich read-view recognition is closed and preserves real values and unknown chrome',async()=>{
  const page=await fixture();
  try {
    const cases=[
      ['form only',richMarkup('<div><span></span></div>'),false],
      ['None only',richMarkup().replace(/<form.*?<\/form>/,''),false],
      ['both removed (unproven renderer)',richMarkup('<div><span></span></div>').replace(/<form.*?<\/form>/,''),false],
      ...['None','1','0','false'].map(value=>[value,richMarkup('<div><div data-testid="issue-internal-fields.text-area.text-content-area">'+value+'</div></div>'),false]),
      ['explicit value read view',richMarkup().replace('role="presentation" data-read-view-fit-container-width','data-testid="issue-internal-fields.text-area.text-content-area" role="presentation" data-read-view-fit-container-width'),false],
      ['explicit value wrapper around None',richMarkup('<div data-testid="issue-internal-fields.text-area.text-content-area"><span>None</span></div>'),false],
      ['image',richMarkup('<div><img alt="Synthetic media"></div>'),false],
      ['unknown form',richMarkup('<div></div>'),false],
      ['unknown widget',richMarkup('<details></details>'),false],
      ...['role="button"','aria-expanded="false"','data-testid="'+richBase+'.label"','data-testid="'+richBase+'.tag-group"','data-component-selector="jira.issue-view.common.inline-edit.compact-wrapper-control"','data-read-view-fit-container-width="true"'].map(marker=>['missing '+marker,richMarkup().replace(marker,''),false]),
      ['mismatched tag identity',richMarkup().replace(richBase+'.tag-group','other.tag-group'),false],
      ['nonempty edit button',richMarkup().replace('</button>','Actual value</button>'),false],
      ['label input',richMarkup().replace('</label>','<input value="Saved"></label>'),false],
      ['edit chrome input',richMarkup().replace('</button>','<input value="Saved"></button>'),false],
      ['native value',richMarkup('<div><input value="0"></div>'),false]
    ];
    for(const [name,html,expected] of cases){
      await page.setContent(html);
      assert.equal(await page.evaluate(()=>JiraTrimDOM.fieldIsEmpty(document.querySelector('[aria-expanded], [data-testid$="unpinned-field"]'))),expected,name);
    }
    await page.setContent(richMarkup().replace('</label>','<input></label>'));
    await page.locator('input').focus();
    assert.equal(await page.evaluate(()=>JiraTrimDOM.fieldIsEmpty(document.querySelector('[aria-expanded]'))),false,'active blank control inside label');
  } finally {await page.close();}
});
test('rich read-view rules restore filled values while hidden and reapply after clear and serialized reload',async()=>{
  const page=await fixture();
  try {
    await page.setContent(richMarkup());await contentFixture(page);await openEditor(page);
    await page.getByTestId(richBase+'.label').click();await page.getByTestId('trim-only-empty').check();await page.getByTestId('trim-hide-block').click();await page.getByTestId('trim-save').click();
    const field=page.locator('[aria-expanded]');
    await page.waitForFunction(()=>document.querySelector('[aria-expanded]').hasAttribute('data-jira-trim-hidden'));
    const saved=await page.evaluate(()=>JSON.parse(JSON.stringify(testSite.profiles.custom.rules)));
    await page.evaluate(()=>document.querySelector('[data-read-view-fit-container-width]').innerHTML='<div><div data-testid="issue-internal-fields.text-area.text-content-area">1</div></div>');
    await page.waitForFunction(()=>!document.querySelector('[aria-expanded]').hasAttribute('data-jira-trim-hidden'));
    assert.equal(await field.isVisible(),true);
    await page.evaluate(()=>document.querySelector('[data-read-view-fit-container-width]').innerHTML='<div><span>None</span></div>');
    await page.waitForFunction(()=>document.querySelector('[aria-expanded]').hasAttribute('data-jira-trim-hidden'));
    const second=await fixture();
    try {await second.setContent(richMarkup());await contentFixture(second,saved);assert.equal(await second.locator('[aria-expanded]').isVisible(),false);assert.equal(await second.locator('p').isVisible(),true);}finally{await second.close();}
    await openEditor(page);await page.getByRole('button',{name:'Restore Synthetic analysis',exact:true}).click();assert.equal(await field.isVisible(),true);
    await page.getByTestId('trim-undo').click();assert.equal(await field.isVisible(),false);
    await page.getByTestId('trim-cancel').click();assert.equal(await field.isVisible(),false);
  } finally {await page.close();}
});
const actionIds=['work-item-layout.layout-header.content-panel-quick-action--trigger','work-item-quick-add.dropdown--trigger','work-item-deeplink-button.button'];
function actionMarkup(){
  const button=(i)=>`<button type="button" data-testid="${actionIds[i]}"><span><svg width="12" height="12"><path d="M0 0h12v12z"></path></svg></span><span>Synthetic action ${i+1}</span></button>`;
  return '<nav>Reserved navigation</nav><main>'+'<div>'.repeat(30)+'<div><div><div><div role="presentation">'+button(0)+'</div><div><div><div role="presentation">'+button(1)+'</div></div></div><div>'+button(2)+'</div></div></div></div><p>Retained neighbor <input value="Retained input"></p><button id="retained-action">Retained action</button>'+'</div>'.repeat(30)+'</main>';
}
async function actionOracle(page){
  await page.evaluate(()=>{
    window.hostActionEvents={pointerdown:0,pointerup:0,mousedown:0,mouseup:0,click:0};
    document.querySelectorAll('main button').forEach(button=>Object.keys(hostActionEvents).forEach(type=>button.addEventListener(type,()=>hostActionEvents[type]++)));
  });
}
const noHostActions={pointerdown:0,pointerup:0,mousedown:0,mouseup:0,click:0};
for(const finish of ['trim-cancel','trim-save'])test('picker blocks real pointerup on native button, span and SVG and restores host events after '+finish,async()=>{
  const page=await fixture();
  try {
    await page.setContent(actionMarkup());await actionOracle(page);
    await contentFixture(page);await openEditor(page);
    const button=page.getByTestId(actionIds[0]);
    for(const target of [button,button.locator('span').last(),button.locator('svg')]){
      await target.click(target===button?{position:{x:2,y:2}}:{});
      assert.match(await page.getByTestId('trim-selected').textContent(),new RegExp(actionIds[0].replace(/[.]/g,'\\.')));
      assert.deepEqual(await page.evaluate(()=>hostActionEvents),noHostActions,'picking must not activate any host event');
    }
    await page.getByTestId(finish).click();
    await page.waitForFunction(()=>!document.getElementById('jira-trim-root'));
    await button.locator('span').last().click();
    assert.deepEqual(await page.evaluate(()=>hostActionEvents),{pointerdown:1,pointerup:1,mousedown:1,mouseup:1,click:1},'destroy removes each interceptor exactly once');
  }finally{await page.close();}
});
test('native button, icon, path and text picks all anchor the unique button and never activate Jira',async()=>{
  const page=await fixture();
  try {
    await page.setContent(actionMarkup());
    const result=await page.evaluate(()=>{
      const D=JiraTrimDOM,buttons=Array.from(document.querySelectorAll('button[data-testid]'));
      return buttons.map(button=>[button,button.querySelector('svg'),button.querySelector('path'),button.firstElementChild,button.lastElementChild].map(node=>{
        const candidate=D.candidateFrom(node);
        const rule=D.makeRule(candidate,'block');
        return {button:candidate.anchor===button,target:D.resolveRule(rule)[0]===button};
      }));
    });
    assert.deepEqual(result,actionIds.map(()=>Array(5).fill({button:true,target:true})));
    await page.evaluate(()=>{
      window.hostActivations=0;
      document.querySelectorAll('button').forEach(button=>['click','pointerdown','pointerup','mousedown','mouseup'].forEach(type=>button.addEventListener(type,()=>hostActivations++)));
    });
    await contentFixture(page);await openEditor(page);
    for(const suffix of ['', ' svg',' > span:last-child']){
      await page.getByTestId(actionIds[0]).locator(suffix||'xpath=.').click(suffix?{}:{position:{x:2,y:2}});
      assert.match(await page.getByTestId('trim-selected').textContent(),new RegExp(actionIds[0].replace(/[.]/g,'\\.')));
      assert.equal(await page.getByTestId('trim-only-empty').isDisabled(),true);
    }
    assert.equal(await page.evaluate(()=>hostActivations),0);
    await page.getByTestId('trim-hide-heading').click();
    assert.match(await page.getByRole('status').textContent(),/No safe heading/);
    assert.equal(await page.getByTestId(actionIds[0]).isVisible(),true);
    for(const id of actionIds){await page.getByTestId(id).click();await page.getByTestId('trim-hide-block').click();assert.equal(await page.getByTestId(id).isVisible(),false);}
    assert.equal(await page.locator('main input').inputValue(),'Retained input');
    assert.equal(await page.locator('#retained-action').isVisible(),true);
    await page.getByTestId('trim-cancel').click();
    for(const id of actionIds)assert.equal(await page.getByTestId(id).isVisible(),true);
  } finally {await page.close();}
});
test('Wider reaches the anonymous action group from every button at depth thirty without a parent identity',async()=>{
  const page=await fixture();
  try {
    await page.setContent(actionMarkup());
    const result=await page.evaluate(()=>{
      const D=JiraTrimDOM,buttons=Array.from(document.querySelectorAll('button[data-testid]'));
      const group=buttons[0].parentElement.parentElement;
      return buttons.map(button=>{
        let candidate=D.candidateFrom(button),steps=0;
        while(candidate && candidate.element!==group && steps++<8)candidate=D.wider(candidate);
        if(!candidate)return {reached:false};
        const rule=JiraTrimCore.validateRules(JSON.parse(JSON.stringify([D.makeRule(candidate,'block')])))[0];
        const narrower=D.narrower(candidate);
        return {reached:candidate.element===group,kind:rule.locator.kind,ancestors:rule.ancestors,resolved:D.resolveRule(rule)[0]===group,narrower:!!narrower&&group.contains(narrower.element)&&narrower.element!==group};
      });
    });
    assert.deepEqual(result,actionIds.map(()=>({reached:true,kind:'button-group',ancestors:0,resolved:true,narrower:true})));
  } finally {await page.close();}
});
test('button action boundaries fail open on ambiguous membership, structure drift and reparented retained content',async()=>{
  const page=await fixture();
  try {
    const outcomes=[];
    for(const mutation of ['extra input','extra empty node','reordered','missing member','duplicate identity','nonbutton identity','removed wrapper','selected target replaced','reparent retained']){
      await page.setContent(actionMarkup());
      outcomes.push(await page.evaluate(mutation=>{
        const D=JiraTrimDOM,buttons=Array.from(document.querySelectorAll('button[data-testid]')),group=buttons[0].parentElement.parentElement;
        const rule=D.makeRule({anchor:buttons[0],element:group},'block');
        if(mutation==='extra input'){const input=document.createElement('input');input.value='Retained';group.append(input);}
        if(mutation==='extra empty node')group.append(document.createElement('div'));
        if(mutation==='reordered')group.prepend(group.lastElementChild);
        if(mutation==='missing member')buttons[1].remove();
        if(mutation==='duplicate identity')group.after(buttons[1].cloneNode(true));
        if(mutation==='nonbutton identity'){const span=document.createElement('span');span.dataset.testid=buttons[1].dataset.testid;buttons[1].replaceWith(span);}
        if(mutation==='removed wrapper')buttons[1].parentElement.replaceWith(buttons[1]);
        if(mutation==='selected target replaced'){const section=document.createElement('section');section.append(...group.childNodes);group.replaceWith(section);}
        if(mutation==='reparent retained')group.append(document.querySelector('main p'));
        let unsafeCreate=false;
        try{D.makeRule({anchor:buttons[0],element:group},'block');}catch{unsafeCreate=true;}
        return {mutation,resolved:D.resolveRule(rule).length,unsafeCreate};
      },mutation));
    }
    for(const item of outcomes){assert.equal(item.resolved,0,item.mutation);if(['extra input','duplicate identity','nonbutton identity','reparent retained'].includes(item.mutation))assert.equal(item.unsafeCreate,true,'refuse new ambiguous boundary: '+item.mutation);}
  } finally {await page.close();}
});
test('anonymous action group Hide block, Narrower, Undo, Restore, Cancel and Done preserve neighbors and reload',async()=>{
  const page=await fixture();
  try {
    await page.setContent(actionMarkup());await actionOracle(page);
    await page.evaluate(()=>window.actionGroup=document.querySelector('button[data-testid]').parentElement.parentElement);
    await contentFixture(page);await openEditor(page);
    await page.getByTestId(actionIds[1]).locator('span').last().click();
    for(let i=0;i<4;i++)await page.getByTestId('trim-widen').click();
    assert.equal(await page.getByTestId('trim-widen').isDisabled(),true);
    assert.equal(await page.getByTestId('trim-only-empty').isDisabled(),true);
    await page.getByTestId('trim-narrow').click();await page.getByTestId('trim-widen').click();
    await page.getByTestId('trim-hide-block').click();
    assert.equal(await page.evaluate(()=>actionGroup.hasAttribute('data-jira-trim-hidden')),true);
    assert.deepEqual(await page.evaluate(()=>hostActionEvents),noHostActions,'whole-group Hide must not activate host actions');
    assert.equal(await page.locator('main p').isVisible(),true);
    assert.equal(await page.locator('main input').inputValue(),'Retained input');
    assert.equal(await page.locator('#retained-action').isVisible(),true);
    await page.getByTestId('trim-undo').click();assert.equal(await page.getByTestId(actionIds[0]).isVisible(),true);
    await page.getByTestId('trim-hide-block').click();await page.getByTestId('trim-cancel').click();
    for(const id of actionIds)assert.equal(await page.getByTestId(id).isVisible(),true);
    await openEditor(page);await page.getByTestId(actionIds[1]).click();
    for(let i=0;i<4;i++)await page.getByTestId('trim-widen').click();
    await page.getByTestId('trim-hide-block').click();await page.getByTestId('trim-save').click();
    await page.waitForFunction(()=>!document.getElementById('jira-trim-root'));
    assert.deepEqual(await page.evaluate(()=>hostActionEvents),noHostActions,'group picking and editor controls stay isolated through Done');
    const saved=await page.evaluate(()=>structuredClone(testSite.profiles.custom.rules));
    assert.equal(saved[0].locator.kind,'button-group');assert.equal(saved[0].ancestors,0);
    await openEditor(page);await page.getByRole('button',{name:'Restore '+actionIds[1],exact:true}).click();
    for(const id of actionIds)assert.equal(await page.getByTestId(id).isVisible(),true);
    await page.getByTestId('trim-cancel').click();
    const second=await fixture();
    try {
      await second.setContent(actionMarkup());await contentFixture(second,saved);
      for(const id of actionIds)assert.equal(await second.getByTestId(id).isVisible(),false);
      await second.evaluate(()=>{const first=document.querySelector('button[data-testid]');const group=first.parentElement.parentElement;group.replaceWith(group.cloneNode(true));});
      await second.waitForTimeout(150);
      for(const id of actionIds)assert.equal(await second.getByTestId(id).isVisible(),false);
      await second.evaluate(()=>document.querySelector('button[data-testid]').parentElement.parentElement.append(document.querySelector('main p')));
      await second.waitForTimeout(150);
      assert.equal(await second.locator('main p').isVisible(),true,'orphan hidden marker clears on reparented retained content');
      assert.equal(await second.locator('main input').inputValue(),'Retained input');
      for(const id of actionIds)assert.equal(await second.getByTestId(id).isVisible(),true);
    }finally{await second.close();}
  }finally{await page.close();}
});
test('action picking retains strict unique identities, finite group bounds and root/navigation/own-UI guards',async()=>{
  const page=await fixture();
  try {
    await page.setContent(actionMarkup());
    const result=await page.evaluate(()=>{
      const D=JiraTrimDOM,first=document.querySelector('button[data-testid]');
      const buttonRule=D.makeRule(D.candidateFrom(first),'block');
      let emptyRejected=false;try{D.makeRule(D.candidateFrom(first),'block','empty');}catch{emptyRejected=true;}
      first.after(first.cloneNode(true));const duplicatePick=D.candidateFrom(first.querySelector('span'));first.nextElementSibling.remove();
      const nav=document.querySelector('nav');nav.append(first.cloneNode(true));const navPick=D.candidateFrom(nav.querySelector('button'));nav.replaceChildren();
      const own=document.createElement('div');own.id='jira-trim-root';own.append(first.cloneNode(true));document.documentElement.append(own);const ownPick=D.candidateFrom(own.querySelector('button'));own.remove();
      return {emptyRejected,emptyTargets:D.resolveRule({...buttonRule,condition:'empty'}).length,supportsEmpty:D.supportsEmpty(buttonRule),duplicatePick:!!duplicatePick,navPick:!!navPick,ownPick:!!ownPick,roots:['html','body','main','nav'].map(selector=>D.safe(document.querySelector(selector)))};
    });
    assert.deepEqual(result,{emptyRejected:true,emptyTargets:0,supportsEmpty:false,duplicatePick:false,navPick:false,ownPick:false,roots:[false,false,false,false]});
    for(const variant of ['many members','deep members','many nodes','app root']){
      await page.setContent(actionMarkup());
      const blocked=await page.evaluate(variant=>{
        const D=JiraTrimDOM,first=document.querySelector('button[data-testid]'),group=first.parentElement.parentElement;
        if(variant==='many members')for(let i=0;i<4;i++){const button=document.createElement('button');button.id='extra-'+i;group.append(button);}
        if(variant==='deep members'){let parent=first.parentElement;first.remove();for(let i=0;i<7;i++){const div=document.createElement('div');parent.append(div);parent=div;}parent.append(first);}
        if(variant==='many nodes')for(let i=0;i<81;i++)group.append(document.createElement('span'));
        if(variant==='app root')group.id='app';
        try{D.makeRule({anchor:first,element:group},'block');return false;}catch{return true;}
      },variant);
      assert.equal(blocked,true,variant);
    }
  }finally{await page.close();}
});
async function contentFixture(page,rules=[]) {
  await page.evaluate(rules=>{
    window.testSite={id:'one',baseUrl:'https://jira.example',scope:'issues',enabled:true,profiles:{compact:{rules:[]},custom:{rules}}};
    window.testSite=JiraTrimCore.validateConfig({version:2,sites:[testSite]}).sites[0];
    window.testListeners=[];
    window.chrome={runtime:{id:'test-id',getURL:path=>'chrome-extension://test-id/'+path,onMessage:{addListener:fn=>testListeners.push(fn)},sendMessage:async message=>{
      if(message.type==='JIRA_TRIM_GET_CONTEXT') return {ok:true,protocolVersion:2,configVersion:2,site:structuredClone(testSite)};
      if(message.type==='JIRA_TRIM_SAVE_PROFILES') {if(window.failSave) return {ok:false,protocolVersion:2,configVersion:2,error:'Synthetic save failure'};if(JSON.stringify(message.expectedSite)!==JSON.stringify(testSite))return {ok:false,protocolVersion:2,configVersion:2,conflict:true,error:'Site settings changed. Reopen the editor.'};testSite.profiles=message.profiles;return {ok:true,protocolVersion:2,configVersion:2,site:structuredClone(testSite)};}
      return {ok:true};
    }}};
  },rules);
  for(const name of ['editor.js','content.js']) if(fs.existsSync(path.join(ext,name))) await page.addScriptTag({path:path.join(ext,name)});
  await page.evaluate(async()=>{
    window.testDeliver=m=>new Promise(resolve=>testListeners[0]({protocolVersion:2,...m},{id:'test-id',url:'chrome-extension://test-id/background.js'},resolve));
    window.testSend=async(type,mode)=>{const state=await testDeliver({type:'JIRA_TRIM_GET_ACTIVE_STATE'});return testDeliver({type,mode,expectedTarget:state.target,expectedUrl:location.href});};
    await __jiraTrimController.refresh();await testSend('JIRA_TRIM_SET_MODE','custom');
  });
}
async function openEditor(page) {
  const result=await page.evaluate(()=>testSend('JIRA_TRIM_EDIT'));assert.equal(result.ok,true,JSON.stringify(result));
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
  assert.equal(await page.evaluate(()=>testSite.profiles.custom.rules.length),0);
  await page.getByTestId('trim-cancel').click();
  assert.equal(await page.locator('.field-shell').isVisible(),true);
  await openEditor(page);
  await page.locator('[data-testid="work-item-field.rich-text.environment.unpinned-field.label"]').click();
  await page.getByTestId('trim-hide-block').click();
  await page.getByTestId('trim-save').click();
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(()=>testSite.profiles.custom.rules.length),1);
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
  await page.evaluate(()=>testSend('JIRA_TRIM_SET_MODE','custom'));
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
  assert.equal(await page.evaluate(()=>testSite.profiles.custom.rules.length),0);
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
      if(payload.type!=='JIRA_TRIM_SAVE_PROFILES')return original(payload);
      const result={ok:true,protocolVersion:2,configVersion:2,site:{...testSite,profiles:payload.profiles}};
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
  await page.evaluate(()=>{testSite=null;testListeners.forEach(fn=>fn({type:'JIRA_TRIM_REFRESH',protocolVersion:2},{id:'test-id',url:'chrome-extension://test-id/background.js'},()=>{}));});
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
  assert.equal(await page.evaluate(()=>testSite.profiles.custom.rules.length),2);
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
  await page.evaluate(()=>history.pushState({},'','/browse/ABC-2'));await page.waitForTimeout(600);await page.evaluate(()=>testSend('JIRA_TRIM_SET_MODE','custom'));assert.equal(await shell.isVisible(),false);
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
  await page.getByTestId('trim-save').click();assert.equal(await page.evaluate(()=>testSite.profiles.custom.rules[0].condition),'empty');
  await openEditor(page);await page.getByTestId('trim-rule-only-empty').uncheck();assert.equal(await page.locator('.field-shell').isVisible(),false);
  await page.getByTestId('trim-cancel').click();assert.equal(await page.locator('.field-shell').isVisible(),true);assert.equal(await page.evaluate(()=>testSite.profiles.custom.rules[0].condition),'empty');
  await openEditor(page);await page.getByTestId('trim-rule-only-empty').uncheck();await page.getByTestId('trim-save').click();assert.equal(await page.evaluate(()=>testSite.profiles.custom.rules[0].condition),'always');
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
test('automatic empty discovery reuses strict FORM/None classification and never promotes unknown content',async()=>{
 const page=await fixture();try{
  await page.setContent(richMarkup());assert.equal(await page.evaluate(()=>JiraTrimDOM.emptyFieldTargets().length),1);
  for(const value of ['None','0','false']){
   await page.setContent(richMarkup('<div><div data-testid="issue-internal-fields.text-area.text-content-area">'+value+'</div></div>'));
   assert.equal(await page.evaluate(()=>JiraTrimDOM.emptyFieldTargets().length),0);
  }
  await page.setContent(richMarkup().replace('role="presentation"','role="unknown"'));assert.equal(await page.evaluate(()=>JiraTrimDOM.emptyFieldTargets().length),0);
  await page.setContent('<main><article><section id="comments"><form></form><span>None</span></section></article></main>');assert.equal(await page.evaluate(()=>JiraTrimDOM.emptyFieldTargets().length),0);
 }finally{await page.close();}
});
