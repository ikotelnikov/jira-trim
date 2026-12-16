'use strict';
// Actual native Chromium DOM/layout; NOT MV3 permissions or debugger-CDP proof.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {spawnSync}=require('node:child_process');
const {chromium}=require('@playwright/test');
const modulePath=path.resolve(__dirname,'../../extension/diagnostics-targets.js');
const policyPath=path.resolve(__dirname,'../../extension/diagnostics-policy.js');
const corePath=path.resolve(__dirname,'../../extension/core.js');
const domPath=path.resolve(__dirname,'../../extension/dom.js');
async function fixture(run,beforeImport) {
  // Deliberately retain the original SHORT SYNTHETIC marker below. Canonical
  // TYPE.KEY.SUFFIX coverage is independently specified in the regression cases.
  const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><title>Synthetic target evidence</title><main><section><div id="fixture"><div id="RAW_ID_CANARY" class="RAW_CLASS_CANARY" data-testid="work-item-field.customfield_000123.unpinned-field" style="width:220px;padding:12px;margin-bottom:18px"><button aria-expanded="false" aria-label="RAW_LABEL_CANARY">RAW_TEXT_CANARY</button><input value="RAW_VALUE_CANARY"><a href="https://example.invalid/RAW_URL_CANARY">RAW_LINK_CANARY</a><span class="RAW_CLASS_CANARY">RAW_CONTENT_CANARY</span></div><div id="neighbor">Synthetic neighbor</div></div></section></main><div id="own">Synthetic extension UI</div><iframe></iframe>');});
  let browser;
  try {
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    const executablePath=process.env.CHROMIUM_PATH||process.env.CHROME_PATH;
    browser=await chromium.launch({channel:'chromium',headless:true,...(executablePath?{executablePath}:{}),args:['--no-sandbox']});
    const page=await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    if(beforeImport)await beforeImport(page);
    await page.evaluate(fs.readFileSync(corePath,'utf8'));
    await page.evaluate(fs.readFileSync(domPath,'utf8'));
    await page.evaluate(fs.readFileSync(policyPath,'utf8'));
    await page.evaluate(fs.readFileSync(modulePath,'utf8'));
    await run(page);
  } finally {if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
}
async function setup(page) {
  await page.evaluate(()=>{
    window.original=document.getElementById('RAW_ID_CANARY');
    window.own=document.getElementById('own');window.allowed=true;window.stopped=false;window.clock=100;
    window.options={isOwnNode:n=>n===own||own.contains(n),isAuthorized:()=>allowed,canCollectSources:()=>stopped,recordingToken:'a'.repeat(32),now:()=>clock};
    window.store=JiraTrimDiagnosticsTargets.create(window,options);
  });
}
test('explicit invalid CHROMIUM_PATH fails the browser harness rather than falling back to a host cache',()=>{
  const env={...process.env,CHROMIUM_PATH:path.join(__dirname,'missing-chromium'),CHROME_PATH:''};delete env.NODE_TEST_CONTEXT;
  const child=spawnSync(process.execPath,['--test','--test-name-pattern=real Core DOM Targets',__filename],{
    env,encoding:'utf8',timeout:30000
  });
  assert.equal(child.error,undefined);assert.notEqual(child.status,0,child.stdout+child.stderr);
  assert.match(child.stdout+child.stderr,/missing-chromium/);
});
test('real Core DOM Targets classify only the exact selected stable target, never its surrounding evidence',async()=>{
  await fixture(async page=>{
    await setup(page);
    const result=await page.evaluate(()=>{
      const button=document.createElement('button');button.id='RAW_STABLE_BUTTON';
      button.setAttribute('aria-label','RAW_LABEL_CANARY');button.textContent='RAW_TEXT_CANARY';
      const icon=document.createElement('span');button.append(icon);original.append(button);
      store.setConsent(true);store.add(button,{intent:'locator',comment:''});
      return {snapshot:store.snapshot(),realCandidate:JiraTrimDOM.candidateFrom(button)?.element===button,
        safe:JiraTrimDOM.safe(button),kind:JiraTrimDOM.locatorFor(button).kind,locate:typeof JiraTrimDOM.locate};
    });
    assert.equal(result.locate,'undefined');assert.equal(result.realCandidate,true);assert.equal(result.safe,true);assert.equal(result.kind,'id');
    assert.equal(result.snapshot.marks[0].structure.nodes[0].locator,'eligible');
    assert.ok(result.snapshot.marks[0].structure.nodes.slice(1).every(node=>node.locator==='unknown'));
    assert.equal(JSON.stringify(result.snapshot).includes('RAW_'),false);
  });
});
test('real duplicate identities report a closed duplicate rejection, generated buttons unsafe, missing identity missing and unresolved selections unknown',async()=>{
  await fixture(async page=>{
    await setup(page);
    const result=await page.evaluate(()=>{
      original.replaceChildren();
      const add=(tag,id,parent=original)=>{const node=document.createElement(tag);if(id)node.id=id;parent.append(node);return node;};
      const stable=add('button','RAW_STABLE_BUTTON'),unsafe=add('button','RAW_123456789012'),duplicate=add('button','RAW_DUPLICATE_BUTTON');
      add('button','RAW_DUPLICATE_BUTTON');const missing=add('button'),icon=add('span','RAW_ICON',stable),anonymous=add('span');
      const api=JiraTrimDOM;
      const rejected=[unsafe,duplicate,missing].map(node=>api.candidateFrom(node)?.element!==node&&!api.safe(node));
      store.setConsent(true);
      for(const node of [duplicate,unsafe,missing,icon,anonymous])store.add(node,{intent:'locator',comment:''});
      window.JiraTrimDOM=undefined;store.add(stable,{intent:'locator',comment:''});window.JiraTrimDOM=api;
      return {snapshot:store.snapshot(),rejected,iconRetargets:api.candidateFrom(icon).element===stable};
    });
    assert.deepEqual(result.rejected,[true,true,true]);assert.equal(result.iconRetargets,true);
    assert.deepEqual(result.snapshot.marks.map(mark=>mark.structure.nodes[0].locator),['duplicate','unsafe','missing','unknown','unknown','unknown']);
    const duplicate=result.snapshot.marks[0].structure;
    assert.ok(duplicate.nodes.some(node=>node.relation==='sibling'&&node.tokens.id===duplicate.nodes[0].tokens.id));
    assert.equal(JSON.stringify(result.snapshot).includes('RAW_'),false);
  });
});
test('real canonical field identity is eligible only when the editor candidate preserves the exact selected boundary',async()=>{
  await fixture(async page=>{
    await setup(page);
    const result=await page.evaluate(()=>{
      original.replaceChildren();
      const field=document.createElement('div');field.setAttribute('data-testid','work-item-field.text.customfield_000123.unpinned-field');original.append(field);
      store.setConsent(true);store.add(field,{intent:'locator',comment:''});
      const wrapper=document.createElement('div');wrapper.style.padding='12px';original.append(wrapper);
      const promoted=document.createElement('div');promoted.setAttribute('data-testid','work-item-field.text.customfield_000124.unpinned-field');wrapper.append(promoted);
      store.add(promoted,{intent:'locator',comment:''});
      return {snapshot:store.snapshot(),exact:JiraTrimDOM.candidateFrom(field).element===field,
        widened:JiraTrimDOM.candidateFrom(promoted).element===wrapper};
    });
    assert.equal(result.exact,true);assert.equal(result.widened,true);
    assert.deepEqual(result.snapshot.marks.map(mark=>mark.structure.nodes[0].locator),['eligible','unknown']);
    assert.deepEqual(result.snapshot.marks.map(mark=>mark.structure.nodes[0].fieldKey),['customfield_000123','customfield_000124']);
    assert.equal(JSON.stringify(result.snapshot).includes('work-item-field.'),false);
  });
});
test('locator probing refuses oversized metadata before invoking real editor APIs and records the omission',async()=>{
  await fixture(async page=>{
    await setup(page);
    const result=await page.evaluate(()=>{
      original.replaceChildren();
      const field=document.createElement('section');field.setAttribute('data-testid','work-item-field.text.customfield_000123.unpinned-field');original.append(field);
      original.append(document.createTextNode('x'.repeat(JiraTrimDiagnosticsTargets.LIMITS.string+1)));
      const calls={safe:0,candidateFrom:0,locatorFor:0};
      for(const name of Object.keys(calls)){const actual=JiraTrimDOM[name];JiraTrimDOM[name]=function(...args){calls[name]++;return actual(...args);};}
      store.setConsent(true);store.add(field,{intent:'locator',comment:''});return {calls,structure:store.snapshot().marks[0].structure};
    });
    assert.equal(result.structure.nodes[0].locator,'unknown');assert.ok(result.structure.reasons.includes('string'));
    assert.deepEqual(result.calls,{safe:0,candidateFrom:0,locatorFor:0});
  });
});
test('real editor probes run once per mark, not per evidence node; oversized documents and depth stay unknown',async()=>{
  await fixture(async page=>{
    await setup(page);
    const result=await page.evaluate(()=>{
      original.replaceChildren();const target=document.createElement('button');target.id='RAW_BOUNDED_BUTTON';original.append(target);
      for(let i=0;i<200;i++)target.append(document.createElement('span'));
      const calls={safe:0,candidateFrom:0,locatorFor:0,labelFor:0,makeRule:0,fieldIsEmpty:0};
      for(const name of Object.keys(calls)){const actual=JiraTrimDOM[name];JiraTrimDOM[name]=function(...args){calls[name]++;return actual(...args);};}
      store.setConsent(true);store.add(target,{intent:'locator',comment:''});
      for(let i=0;i<5;i++)store.snapshot();const initial={...calls};
      const oversized=document.createElement('div');original.after(oversized);
      for(let i=0;i<JiraTrimDiagnosticsTargets.LIMITS.walk+1;i++)oversized.append(document.createElement('span'));
      store.add(target,{intent:'locator',comment:''});oversized.remove();
      const deep=document.createElement('div');original.after(deep);let parent=deep;
      for(let i=0;i<JiraTrimDiagnosticsTargets.LIMITS.locatorDepth+1;i++){const node=document.createElement('div');parent.append(node);parent=node;}
      store.add(target,{intent:'locator',comment:''});
      return {snapshot:store.snapshot(),initial,calls};
    });
    assert.deepEqual(result.initial,{safe:1,candidateFrom:1,locatorFor:1,labelFor:0,makeRule:0,fieldIsEmpty:0});
    assert.deepEqual(result.calls,result.initial,'over-budget marks must not invoke unbounded editor APIs');
    const first=result.snapshot.marks[0].structure;
    assert.ok(first.nodes.length>100&&first.nodes.length<=160);
    assert.ok(first.reasons.includes('nodes')||first.reasons.includes('bytes'));
    assert.deepEqual(result.snapshot.marks.map(mark=>mark.structure.nodes[0].locator),['eligible','unknown','unknown']);
    for(const mark of result.snapshot.marks.slice(1))assert.ok(mark.structure.reasons.includes('walk'));
    for(const mark of result.snapshot.marks)assert.ok(mark.structure.nodes.slice(1).every(node=>node.locator==='unknown'));
    assert.equal(JSON.stringify(result.snapshot).includes('RAW_'),false);
  });
});
test('captured native nodes remain WeakRefs after locator evaluation and can be collected while sanitized evidence remains',async()=>{
  await fixture(async page=>{
    await setup(page);
    await page.evaluate(()=>{
      const target=document.createElement('button');target.id='RAW_WEAK_BUTTON';original.append(target);
      window.targetWeak=new WeakRef(target);store.setConsent(true);store.add(target,{intent:'locator',comment:''});target.remove();
    });
    await page.requestGC();await page.requestGC();
    const result=await page.evaluate(()=>({collected:targetWeak.deref()===undefined,snapshot:store.snapshot()}));
    assert.equal(result.collected,true);assert.equal(result.snapshot.marks.length,1);
    assert.equal(result.snapshot.marks[0].structure.nodes[0].locator,'eligible');
    assert.equal(result.snapshot.marks[0].structure.sourceStatus,'stale');
    assert.equal(JSON.stringify(result.snapshot).includes('RAW_'),false);
  });
});
test('canonical public TYPE.KEY.SUFFIX markers preserve closed renderer metadata and literal numeric keys without exporting system keys',async()=>{
  // Literal markers copied from the independently sanitized 40-field fixture
  // tests/e2e/value-field-matrix.json; 10191 also occurs in tests/e2e/fixture.html.
  const cases=[
    ['work-item-field.rich-text.customfield_40002.unpinned-field','rich-text','customfield_40002','unpinned','canonical'],
    ['work-item-field.rich-text.customfield_10191.unpinned-field','rich-text','customfield_10191','unpinned','canonical'],
    ['work-item-field.user.customfield_40008.unpinned-field','user','customfield_40008','unpinned','canonical'],
    ['work-item-field.date.duedate.unpinned-field','date',null,'unpinned','canonical'],
    ['work-item-field.labels.labels.admin-pinned-field','labels',null,'admin-pinned','canonical'],
    ['work-item-field.priority.priority.admin-pinned-field','priority',null,'admin-pinned','canonical'],
    ['work-item-field.number.customfield_40019.admin-pinned-field','number','customfield_40019','admin-pinned','canonical'],
    ['work-item-field.single-select.customfield_40021.admin-pinned-field','single-select','customfield_40021','admin-pinned','canonical'],
    ['work-item-field.cascading-select.customfield_40027.admin-pinned-field','cascading-select','customfield_40027','admin-pinned','canonical'],
    // Synthetic extensions of that exact grammar, not observations from Jira.
    ['work-item-field.rich-text.customfield_000123.user-pinned-field','rich-text','customfield_000123','user-pinned','canonical'],
    ['work-item-field.text.RAW_SYSTEM_KEY_CANARY.pinned-field','text',null,'pinned','canonical'],
    ['work-item-field.select.RAW_SYSTEM_SELECT_CANARY.unpinned-field','select',null,'unpinned','canonical'],
    ['work-item-field.status.RAW_SYSTEM_STATUS_CANARY.unpinned-field','status',null,'unpinned','canonical'],
    ['work-item-field.RAW_RENDERER_CANARY.customfield_000123.user-pinned-field','unknown','customfield_000123','user-pinned','canonical'],
    ['work-item-field.rich-text.customfield_12_suffix.user-pinned-field','rich-text',null,'user-pinned','canonical'],
    ['work-item-field.rich-text.customfield_12345678901234567.user-pinned-field','rich-text',null,'user-pinned','canonical'],
    ['work-item-field.rich-text.customfield_12\n.user-pinned-field','rich-text',null,'user-pinned','canonical'],
    ['work-item-field.customfield_000123.user-pinned-field','unknown','customfield_000123','user-pinned','short-synthetic']
  ];
  await fixture(async page=>{
    await setup(page);
    const result=await page.evaluate(markers=>{
      original.replaceChildren();
      for(const marker of markers){const node=document.createElement('section');node.setAttribute('data-testid',marker);original.append(node);}
      store.setConsent(true);store.add(original,{intent:'locator',comment:''});
      const structure=store.snapshot().marks[0].structure;
      return {structure,rebuilt:JiraTrimDiagnosticsTargets.sanitize(structure)};
    },cases.map(row=>row[0]));
    const nodes=result.structure.nodes.filter(n=>n.relation==='descendant');assert.equal(nodes.length,cases.length);
    cases.forEach((row,index)=>{
      const node=nodes[index];assert.deepEqual([node.fieldType,node.fieldKey,node.fieldSuffix,node.fieldMarker],row.slice(1),row[0]);
      assert.equal(node.fieldPrefix,'work-item-field');
    });
    assert.deepEqual(result.rebuilt,result.structure,'worker reconstruction retains the exact closed metadata');
    assert.equal(JSON.stringify(result).includes('RAW_'),false);
  });
});
test('native control types remain distinct from renderer categories and never copy control values',async()=>{
  const cases=[['input','text','text'],['input','password','password'],['input','number','number'],['input','date','date'],['input','checkbox','checkbox'],['select',null,'select'],['textarea',null,'textarea'],['input','rich-text','unknown']];
  await fixture(async page=>{
    await setup(page);
    const result=await page.evaluate(rows=>{
      original.replaceChildren();
      for(const [tag,type] of rows){const node=document.createElement(tag);if(type)node.setAttribute('type',type);node.value='RAW_NATIVE_VALUE_CANARY';node.setAttribute('data-testid','work-item-field.priority.RAW_NATIVE_SYSTEM_KEY.user-pinned-field');original.append(node);}
      store.setConsent(true);store.add(original,{intent:'locator',comment:''});return store.snapshot();
    },cases);
    const nodes=result.marks[0].structure.nodes.filter(n=>n.relation==='descendant');
    assert.deepEqual(nodes.map(n=>n.fieldType),cases.map(row=>row[2]));
    assert.ok(nodes.every(n=>n.fieldMarker==='canonical'&&n.fieldKey===null&&n.fieldSuffix==='user-pinned'));
    assert.equal(JSON.stringify(result).includes('RAW_'),false);
  });
});
test('exact nonce bridge resolves original renamed node, never an id decoy; disconnected or reparented evidence is stale',async()=>{
  await fixture(async page=>{
    await setup(page);
    const result=await page.evaluate(()=>{
      store.setConsent(true);const id=store.add(original,{intent:'behavior',comment:''});
      const early=store.prepareSources();stopped=true;const request=store.prepareSources();
      const bridge=globalThis.__jiraTrimDiagnosticsBridgeV2;
      const args=[request.recordingToken,request.nonce,request.markRevision,request.consentRevision];
      const inspected=bridge.inspect(...args);
      original.id='renamed';const decoy=document.createElement('div');decoy.id='RAW_ID_CANARY';original.after(decoy);
      const same=bridge.node(...args,id,0)===original;
      const wrong=bridge.node('b'.repeat(32),...args.slice(1),id,0);
      const descriptor=Object.getOwnPropertyDescriptor(globalThis,'__jiraTrimDiagnosticsBridgeV2');
      const originalParent=original.parentElement;document.querySelector('section').append(original);
      const moved=bridge.node(...args,id,0);const stale=store.snapshot();
      originalParent.append(original);original.remove();
      const gone=bridge.node(...args,id,0);const evidence=store.snapshot();
      return {id,early,request,inspected,same,wrong,moved,gone,stale,evidence,enumerable:descriptor.enumerable,frozen:Object.isFrozen(bridge)};
    });
    assert.equal(result.early,null);assert.equal(typeof result.id,'number');assert.match(result.request.nonce,/^[a-f0-9]{32}$/);
    assert.equal(result.inspected.ok,true);assert.deepEqual(result.inspected.markIds,[result.id]);
    assert.deepEqual(result.inspected.scopes[0],{markId:result.id,index:0,kind:'target',depth:0});
    assert.ok(result.inspected.scopes.some(s=>s.index===5&&s.kind==='document'));
    assert.equal(result.same,true);assert.equal(result.wrong,null);assert.equal(result.moved,null);assert.equal(result.gone,null);
    assert.equal(result.stale.marks[0].structure.sourceStatus,'stale');assert.equal(result.evidence.marks.length,1);
    assert.equal(result.enumerable,false);assert.equal(result.frozen,true);
  });
});
test('edits/removal/withdrawal/finish/destroy invalidate nonce, enforce one active store and expiry',async()=>{
  await fixture(async page=>{
    await setup(page);
    const result=await page.evaluate(()=>{
      const denied=[];store.setConsent(true);const id=store.add(original,{intent:'empty',comment:''});stopped=true;
      const bridge=__jiraTrimDiagnosticsBridgeV2;
      const args=r=>[r.recordingToken,r.nonce,r.markRevision,r.consentRevision];
      const check=r=>bridge.node(...args(r),id,0)!==null;
      let r=store.prepareSources();const before=store.snapshot();store.updateComment(id,'Текст\n<script>literal</script>');denied.push(!check(r));
      const edited=store.snapshot();r=store.prepareSources();store.finishSources('wrong');const still=check(r);store.finishSources(r.nonce);denied.push(!check(r));
      r=store.prepareSources();store.remove(id);denied.push(!check(r));
      const id2=store.add(original,{intent:'locator',comment:''});r=store.prepareSources();store.setConsent(false);denied.push(!check(r));const withdrawn=store.snapshot();
      store.setConsent(true);store.add(original,{intent:'behavior',comment:''});r=store.prepareSources();allowed=false;denied.push(!check(r));allowed=true;
      r=store.prepareSources();history.pushState({},'',location.pathname+'?synthetic-navigation');denied.push(!check(r));history.back();
      // Restore URL synchronously; authorization epoch is also the parent's responsibility.
      history.replaceState({},'','/');clock=300101;denied.push(!check(r));
      let overlap=false;try{JiraTrimDiagnosticsTargets.create(window,options);}catch{overlap=true;}
      store.destroy();denied.push(bridge.node(...args(r),id2,0)===null);const destroyed=store.snapshot();
      window.store=JiraTrimDiagnosticsTargets.create(window,options);const replacement=store.snapshot();store.destroy();
      return {denied,still,before,edited,withdrawn,overlap,destroyed,replacement};
    });
    assert.ok(result.denied.every(Boolean));assert.equal(result.still,true);assert.equal(result.overlap,true);
    assert.equal(result.edited.markRevision,result.before.markRevision+1);
    assert.equal(result.edited.marks[0].comment,'Текст\n<script>literal</script>');
    assert.equal(result.withdrawn.marks.length,0);assert.equal(result.withdrawn.consent,false);
    assert.equal(result.destroyed.marks.length,0);assert.equal(result.destroyed.consent,false);assert.equal(result.replacement.marks.length,0);
  });
});
test('private inventory includes only bounded native external executable HTTP(S) scripts, never normal snapshots',async()=>{
  await fixture(async page=>{
    await setup(page);
    const result=await page.evaluate(()=>{
      const template=document.createElement('template');
      template.innerHTML='<script src="/approved.js?literal=RAW_SOURCE_QUERY"></script><script type="module" src="https://cdn.example.invalid/bundle.js"></script><script type="application/json" src="/config.js"></script><script src="data:text/javascript,secret"></script><script src="blob:synthetic"></script><script src="https://user:pass@example.invalid/private.js"></script><script>RAW_INLINE_CANARY</script>';
      document.head.append(template.content);store.setConsent(true);store.add(original,{intent:'locator',comment:''});stopped=true;
      let r=store.prepareSources();const args=r=>[r.recordingToken,r.nonce,r.markRevision,r.consentRevision];
      const inventory=__jiraTrimDiagnosticsBridgeV2.inspect(...args(r));
      for(let i=0;i<520;i++){const node=document.createElement('script');node.type='application/json';document.head.append(node);}
      const bounded=__jiraTrimDiagnosticsBridgeV2.inspect(...args(r));
      return {inventory,bounded,snapshot:store.snapshot()};
    });
    assert.equal(result.inventory.scripts.length,2);
    assert.ok(result.inventory.scripts[0].endsWith('/approved.js?literal=RAW_SOURCE_QUERY'));
    assert.equal(result.inventory.scripts[1],'https://cdn.example.invalid/bundle.js');
    assert.equal(result.inventory.inventoryTruncated,false);assert.equal(result.bounded.inventoryTruncated,true);
    assert.ok(result.bounded.scripts.length<=512);assert.equal(JSON.stringify(result.snapshot).includes('RAW_SOURCE_QUERY'),false);
  });
});
test('native safety guards reject foreign/shadow/root/own nodes; host overrides stay unknown and comments remain literal',async()=>{
  await fixture(async page=>{
    await setup(page);
    const result=await page.evaluate(()=>{
      store.setConsent(true);stopped=true;clock=45000;
      let invoked=0;original.getAttribute=()=>{invoked++;throw Error('host override');};original.getBoundingClientRect=()=>{invoked++;throw Error('host override');};
      const shadow=own.attachShadow({mode:'open'});const inside=document.createElement('button');shadow.append(inside);
      const frame=document.querySelector('iframe');const foreign=frame.contentDocument.createElement('div');frame.contentDocument.body.append(foreign);
      const invalid=[document.documentElement,document.body,document.head,document.createElement('script'),document.createElement('style'),own,inside,shadow,foreign,document.createElement('div'),{}].map(node=>store.add(node,{intent:'gap',comment:''}));
      const id=store.add(original,{intent:'locator',comment:'literal <img onerror="never">'});
      let badComment=false;try{store.updateComment(id,{toString(){invoked++;return 'coerced';}});}catch{badComment=true;}
      let longComment=false;try{store.updateComment(id,'x'.repeat(2001));}catch{longComment=true;}
      const shallow=document.createElement('button');document.body.append(shallow);const shallowId=store.add(shallow,{intent:'behavior',comment:''});
      const r=store.prepareSources();const shallowSame=__jiraTrimDiagnosticsBridgeV2.node(r.recordingToken,r.nonce,r.markRevision,r.consentRevision,shallowId,0)===shallow;
      return {invalid,id,invoked,badComment,longComment,snapshot:store.snapshot(),shallowSame};
    });
    assert.ok(result.invalid.every(value=>value===null));assert.equal(result.invoked,0);assert.equal(result.badComment,true);assert.equal(result.longComment,true);
    assert.equal(result.shallowSame,true);assert.equal(result.snapshot.marks[0].phase,'post-recording');assert.equal(result.snapshot.marks[0].tMs,44900);
    assert.equal(result.snapshot.marks[0].structure.nodes[0].locator,'unknown');assert.equal(JSON.stringify(result.snapshot).includes('RAW_'),false);
  });
});
test('native nearby siblings, own-subtree rejection and class omission flags remain bounded across eight marks',async()=>{
  await fixture(async page=>{
    await setup(page);
    const result=await page.evaluate(()=>{
      store.destroy();options.isOwnNode=n=>n===own;store=JiraTrimDiagnosticsTargets.create(window,options);store.setConsent(true);
      const privateChild=document.createElement('button');own.append(privateChild);const denied=store.add(privateChild,{intent:'gap',comment:''});
      for(let i=0;i<80;i++){const sibling=document.createElement('div');sibling.style.width=(10+i)+'px';original.before(sibling);}
      original.className=Array.from({length:25},(_,i)=>'t'+i).join(' ');
      for(let i=0;i<300;i++){const child=document.createElement('span');child.id='SYNTHETIC_OPAQUE_'+i;child.className=Array.from({length:24},(_,j)=>'t'+i+'_'+j).join(' ');original.append(child);}
      const ids=[];for(let i=0;i<9;i++)ids.push(store.add(original,{intent:'gap',comment:'x'.repeat(2000)}));
      const snapshot=store.snapshot();return {denied,ids,snapshot};
    });
    assert.equal(result.denied,null);assert.equal(result.snapshot.marks.length,8);assert.equal(result.ids[8],null);
    const structure=result.snapshot.marks[0].structure;
    assert.ok(structure.nodes.length<=160);assert.equal(structure.truncated,true);assert.ok(structure.reasons.includes('classes'));
    assert.ok(structure.reasons.includes('nodes'));assert.ok(structure.reasons.includes('tokens'));
    const siblings=structure.nodes.filter(n=>n.relation==='sibling');assert.ok(siblings.length<=24);assert.ok(siblings.some(n=>n.rect.width===89));
    for(const mark of result.snapshot.marks)assert.ok(Buffer.byteLength(JSON.stringify(mark))<=128000);
    assert.ok(Buffer.byteLength(JSON.stringify(result.snapshot))<=1000000);
    assert.equal(JSON.stringify(result.snapshot).includes('SYNTHETIC_OPAQUE_'),false);
  });
});
test('import/idle/create never install observers or timers; wrong nonce/revision/phase and superseded preparation deny access',async()=>{
  await fixture(async page=>{
    assert.deepEqual(await page.evaluate(()=>installs),{observer:0,timer:0,raf:0});
    assert.equal(await page.evaluate(()=>Object.hasOwn(globalThis,'__jiraTrimDiagnosticsBridgeV2')),false);
    await setup(page);
    const result=await page.evaluate(()=>{
      store.setConsent(true);const id=store.add(original,{intent:'gap',comment:''});stopped=true;
      const a=store.prepareSources(),b=store.prepareSources(),bridge=__jiraTrimDiagnosticsBridgeV2;
      const args=[b.recordingToken,b.nonce,b.markRevision,b.consentRevision];
      const deny=[bridge.node(a.recordingToken,a.nonce,a.markRevision,a.consentRevision,id,0)===null];
      for(const [index,value] of [[0,'c'.repeat(32)],[1,'d'.repeat(32)],[2,b.markRevision+1],[3,b.consentRevision+1]]){const wrong=args.slice();wrong[index]=value;deny.push(bridge.node(...wrong,id,0)===null);deny.push(bridge.inspect(...wrong).ok===false);}
      stopped=false;deny.push(bridge.node(...args,id,0)===null);stopped=true;
      store.add(original,{intent:'gap',comment:''});deny.push(bridge.node(...args,id,0)===null);
      store.destroy();return {deny,installs};
    });
    assert.ok(result.deny.every(Boolean));assert.deepEqual(result.installs,{observer:0,timer:0,raf:0});
  },page=>page.evaluate(()=>{
    window.installs={observer:0,timer:0,raf:0};
    for(const name of ['MutationObserver','PerformanceObserver']){const native=window[name];window[name]=new Proxy(native,{construct(target,args){installs.observer++;return Reflect.construct(target,args);}});}
    for(const name of ['setTimeout','setInterval','requestAnimationFrame']){const native=window[name];window[name]=function(...args){installs[name==='requestAnimationFrame'?'raf':'timer']++;return native.apply(window,args);};}
  }));
});
test('captured ancestor/sibling topology is explicit and depth truncation is visible',async()=>{
  await fixture(async page=>{
    await setup(page);
    const result=await page.evaluate(()=>{
      let parent=original;for(let i=0;i<12;i++){const node=document.createElement('div');parent.append(node);parent=node;}
      store.setConsent(true);store.add(original,{intent:'gap',comment:''});return store.snapshot().marks[0].structure;
    });
    assert.equal(result.nodes[0].parent,result.nodes.find(n=>n.relation==='ancestor'&&n.depth===1).index);
    for(const node of result.nodes.filter(n=>n.relation==='sibling'))assert.equal(node.parent,result.nodes[0].parent);
    assert.equal(result.truncated,true);assert.ok(result.reasons.includes('depth'));assert.ok(result.nodes.every(n=>n.depth<=8));
  });
});
test('recording timestamps clamp at measurement window, post-stop annotations retain bounded later time',async()=>{
  await fixture(async page=>{
    await setup(page);
    const result=await page.evaluate(()=>{
      store.setConsent(true);clock=45100;store.add(original,{intent:'gap',comment:''});
      stopped=true;store.add(original,{intent:'behavior',comment:''});clock=900100;store.add(original,{intent:'behavior',comment:''});
      return {snapshot:store.snapshot(),request:store.prepareSources()};
    });
    assert.deepEqual(result.snapshot.marks.map(m=>[m.phase,m.tMs]),[['recording',30000],['post-recording',45000],['post-recording',300000]]);
    assert.equal(result.request,null);
  });
});
test('native target capture requires consent, preserves topology/geometry/key/tokens but no page literals',async()=>{
  await fixture(async page=>{
    await setup(page);
    assert.equal(await page.evaluate(()=>store.add(original,{intent:'gap',comment:''})),null);
    const out=await page.evaluate(()=>{
      store.setConsent(true);clock=251;
      window.markId=store.add(original,{intent:'gap',comment:'expand by default\n<b>literal comment</b>'});
      return {id:markId,snapshot:store.snapshot(),expanded:original.querySelector('button').getAttribute('aria-expanded')};
    });
    assert.ok(out.id);assert.equal(out.expanded,'false');
    const snap=out.snapshot,m=snap.marks[0],nodes=m.structure.nodes;
    assert.equal(snap.consent,true);assert.equal(m.phase,'recording');assert.equal(m.tMs,151);
    assert.equal(m.comment,'expand by default\n<b>literal comment</b>');
    assert.equal(nodes[0].fieldKey,'customfield_000123');assert.equal(nodes[0].rect.width,244);
    assert.equal(nodes[0].spacing.paddingTop,12);assert.ok(nodes.some(n=>n.relation==='ancestor'));assert.ok(nodes.some(n=>n.relation==='sibling'));
    assert.ok(nodes.some(n=>n.relation==='descendant'&&n.parent===0));
    const span=nodes.find(n=>n.tag==='span');assert.equal(span.tokens.classes[0],nodes[0].tokens.classes[0]);
    assert.equal(JSON.stringify(snap).includes('RAW_'),false);
    assert.equal(await page.evaluate(()=>Object.isFrozen(store)),true);
  });
});
