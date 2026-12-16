'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const modulePath = path.resolve(__dirname, '../../extension/diagnostics-debugger.js');
const request = () => ({tabId: 7, documentId: 'native-document', navigationEpoch: 0, documentToken: 'a'.repeat(32), recordingToken: 'b'.repeat(32), nonce: 'c'.repeat(32), markRevision: 1, consentRevision: 2, markIds: [1]});
function event() {
  const listeners = new Set();
  return {addListener: f => listeners.add(f), removeListener: f => listeners.delete(f), hasListeners: () => !!listeners.size,
    emit: (...args) => { for (const f of [...listeners]) f(...args); }, listeners};
}
function mock(options = {}) {
  const onEvent = event(), onDetach = event(), calls = [], source = '/* complete synthetic source */\nconst synthetic = 1;';
  let attached = false;
  const contexts = [
    {id: 1, uniqueId: 'main-unique', origin: 'https://synthetic.invalid', auxData: {frameId: 'top', isDefault: true, type: 'default'}},
    {id: 2, uniqueId: 'own-unique', name: 'Same display name', origin: 'chrome-extension://own', auxData: {frameId: 'top', isDefault: false, type: 'isolated'}},
    {id: 3, uniqueId: 'foreign-unique', name: 'Same display name', origin: 'chrome-extension://foreign', auxData: {frameId: 'top', isDefault: false, type: 'isolated'}}
  ];
  const api = {runtime: {id: 'own'}, debugger: {onEvent, onDetach,
    async attach(target) { calls.push(['attach', target]); if (options.attach) await options.attach(); attached = true; },
    // Native Chrome's successful own API detach resolves without onDetach.
    // External detach stimuli are dispatched separately by nativeDetach().
    async detach(target) { calls.push(['detach', target]); if (options.detach) await options.detach(); attached = false; },
    async sendCommand(target, method, params = {}) {
      calls.push([method, params]);
      if (options.command) { const result = await options.command(method, params, api); if (result !== undefined) return result; }
      if (method === 'Page.getFrameTree') return {frameTree: {frame: {id: 'top', url: 'https://synthetic.invalid/document'}}};
      if (method === 'Runtime.enable') { for (const context of contexts) onEvent.emit(target, 'Runtime.executionContextCreated', {context}); return {}; }
      if (method === 'Runtime.evaluate') {
        assert.equal(params.contextId, 2, 'never evaluate MAIN or same-name foreign world');
        if (params.expression.includes('.inspect(')) return {result: {value: {ok: true, markIds: [1], scopes: [{markId: 1, index: 0, kind: 'target', depth: 0}, {markId: 1, index: 5, kind: 'document', depth: 0}], scripts: ['https://cdn.synthetic.invalid/loaded.js?q=literal'], inventoryTruncated: false}}};
        return {result: {subtype: 'node', objectId: params.expression.includes(',1,5)') ? 'isolated-doc' : 'isolated-node'}};
      }
      if (method.startsWith('DOM.')) assert.equal(onEvent.hasListeners(), false, 'no event subscribers in private DOM phase');
      if (method === 'DOM.getDocument') return {root: {nodeType: 9, children: []}};
      if (method === 'DOM.requestNode') return {nodeId: params.objectId === 'isolated-doc' ? 11 : 10};
      if (method === 'DOM.resolveNode') { assert.equal(params.executionContextId, 1); return {object: {subtype: 'node', objectId: 'main-' + params.nodeId}}; }
      if (method === 'Debugger.enable') {
        onEvent.emit(target, 'Debugger.scriptParsed', {scriptId: 'linked', executionContextId: 1, url: 'https://cdn.synthetic.invalid/loaded.js?q=literal', startLine: 0, startColumn: 0, length: source.length, hasSourceURL: false});
        return {};
      }
      if (method === 'DOMDebugger.getEventListeners') return {listeners: [{type: params.objectId === 'main-11' ? 'keydown' : 'click', scriptId: 'linked', lineNumber: 0, columnNumber: 2, handler: {objectId: 'handler', get description() { throw Error('private description'); }}}]};
      if (method === 'Debugger.getScriptSource') return {scriptSource: source};
      return {};
    }} };
  return {api, calls, source, contexts, get attached() { return attached; },
    nativeDetach(target,reason) {if(target.tabId===7 && !target.sessionId)attached=false;onDetach.emit(target,reason);}};
}
function load() {
  assert.equal(fs.existsSync(modulePath), true, 'missing bounded related-source collector');
  return require(modulePath);
}
test('mocked API vertical tracer: idle collector → private original-node mapping → complete linked CDN source → detach', async () => {
  const {create} = load(), m = mock();
  const collector = create(m.api, {authorize: async r => { assert.ok(Object.isFrozen(r)); assert.ok(Object.isFrozen(r.markIds)); return true; }});
  assert.equal(collector.busy, false); assert.deepEqual(m.calls, []); assert.equal(m.api.debugger.onEvent.hasListeners(), false);
  const result = await collector.collect(request());
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(Object.keys(result).sort(), ['durationMs', 'items', 'ok', 'omissions', 'phase', 'truncated']);
  assert.equal(result.phase, 'post-recording'); assert.equal(result.items.length, 1);
  assert.deepEqual(result.items[0], {id: 1, code: m.source, bytes: Buffer.byteLength(m.source), links: [{markId: 1, kind: 'target', depth: 0, event: 'click', line: 0, column: 2}, {markId: 1, kind: 'document', depth: 0, event: 'keydown', line: 0, column: 2}]});
  assert.equal(m.attached, false); assert.equal(collector.busy, false);
  assert.equal(m.api.debugger.onEvent.hasListeners(), false); assert.equal(m.api.debugger.onDetach.hasListeners(), false);
  assert.equal(m.calls.filter(c => c[0] === 'Debugger.getScriptSource').length, 1);
  assert.equal(JSON.stringify(result).includes('synthetic.invalid'), false);
});
test('mocked API: depth-one native backend association is not a recursive subtree scan', async () => {
  const m = mock({command: async method => method === 'DOMDebugger.getEventListeners' ? {listeners:[{backendNodeId:42,type:'click',scriptId:'linked',lineNumber:0,columnNumber:0}]} : undefined});
  const result = await load().create(m.api,{authorize:async()=>true}).collect(request());
  assert.equal(result.ok,true); assert.equal(result.items.length,1);
  assert.ok(m.calls.filter(c=>c[0]==='DOMDebugger.getEventListeners').every(c=>c[1].depth===1&&c[1].pierce===false));
});
const deferred = () => { let resolve, reject; const promise = new Promise((a,b)=>{resolve=a;reject=b;}); return {promise,resolve,reject}; };
const tick = () => new Promise(resolve=>setImmediate(resolve));
async function until(predicate) { for(let i=0;i<100;i++){if(predicate())return;await tick();} assert.fail('asynchronous gate did not settle'); }
test('mocked API: pending attach cancel returns immediately, fences overlap, late successful attach detaches exact target', async () => {
  const gate=deferred(), m=mock({attach:()=>gate.promise}), c=load().create(m.api,{authorize:async()=>true});
  const p=c.collect(request());await until(()=>m.calls.some(x=>x[0]==='attach'));
  c.cancel();
  const early=await Promise.race([p,new Promise(resolve=>setTimeout(()=>resolve('BLOCKED'),30))]);
  assert.notEqual(early,'BLOCKED','cancel must not wait behind pending attach');assert.equal(early.code,'CANCELLED');
  assert.equal(c.busy,true);assert.equal((await c.collect(request())).code,'BUSY');assert.equal(m.calls.some(x=>x[0]==='detach'),false);
  gate.resolve();await until(()=>!c.busy);assert.equal(m.attached,false);
  assert.deepEqual(m.calls.filter(x=>x[0]==='detach'),[['detach',{tabId:7}]]);
});
test('mocked API: cancellation detaches while a source command is hung, late bytes suppressed and ownership remains fenced', async () => {
  const gate=deferred(), m=mock({command:method=>method==='Debugger.getScriptSource'?gate.promise:undefined}), c=load().create(m.api,{authorize:async()=>true});
  const p=c.collect(request());await until(()=>m.calls.some(x=>x[0]==='Debugger.getScriptSource'));c.cancel();
  const result=await p;assert.equal(result.code,'CANCELLED');assert.deepEqual(result.items,[]);
  await until(()=>!m.attached);assert.equal(c.busy,true);assert.equal((await c.collect(request())).code,'BUSY');
  gate.resolve({scriptSource:'LATE_SOURCE_DO_NOT_EXPORT'});await until(()=>!c.busy);assert.deepEqual(result.items,[]);
});
test('mocked API: ten-second deadline invalidates a pending attachment immediately and later cleans it', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const gate=deferred(),m=mock({attach:()=>gate.promise}),c=load().create(m.api,{authorize:async()=>true});
  let result;const p=c.collect(request()).then(r=>{result=r;});await until(()=>m.calls.length>0);
  t.mock.timers.tick(9999);await tick();assert.equal(result,undefined);
  t.mock.timers.tick(1);await tick();assert.equal(result?.code,'DEADLINE');assert.equal(c.busy,true);
  gate.resolve();await p;await until(()=>!c.busy);assert.equal(m.attached,false);
});
test('mocked API: Chrome onDetach immediately suppresses a pending source command', async () => {
  const gate=deferred(),m=mock({command:method=>method==='Debugger.getScriptSource'?gate.promise:undefined}),c=load().create(m.api,{authorize:async()=>true});
  const p=c.collect(request());await until(()=>m.calls.some(x=>x[0]==='Debugger.getScriptSource'));
  m.api.debugger.onDetach.emit({tabId:7},'canceled_by_user');
  const early=await Promise.race([p,new Promise(resolve=>setTimeout(()=>resolve('BLOCKED'),30))]);
  assert.notEqual(early,'BLOCKED');assert.equal(early.code,'DETACHED');assert.deepEqual(early.items,[]);
  gate.resolve({scriptSource:'REVOKED'});await until(()=>!c.busy);assert.equal(m.calls.some(x=>x[0]==='detach'),false);
});
test('mocked API: untrusted error fields are never read or exported; attach rejection never detaches someone else', async () => {
  const hostile={safeCode:'RAW_SECRET_MUST_NOT_EXPORT',get message(){throw Error('message touched');}};
  const m=mock({attach:async()=>{throw hostile;}}),c=load().create(m.api,{authorize:async()=>true});
  const result=await c.collect(request());assert.equal(result.code,'COLLECTION_FAILED');assert.deepEqual(result.items,[]);
  assert.equal(m.calls.some(x=>x[0]==='detach'),false);assert.equal(c.busy,false);assert.equal(JSON.stringify(result).includes('RAW_SECRET'),false);
});
test('mocked API: maximum 8×6 scopes, 64 listeners each keeps ≤256 links and ≤400 total commands including handle cleanup', async () => {
  const r={...request(),markIds:[1,2,3,4,5,6,7,8]};let listeners=0;
  const m=mock({command:async(method,params)=>{
    if(method==='Runtime.evaluate'&&params.expression.includes('.inspect(')) return {result:{value:{ok:true,markIds:r.markIds,scopes:r.markIds.flatMap(markId=>Array.from({length:6},(_,index)=>({markId,index,kind:index===0?'target':index===5?'document':'ancestor',depth:index>0&&index<5?index:0}))),scripts:['https://cdn.synthetic.invalid/loaded.js?q=literal'],inventoryTruncated:false}}};
    if(method==='DOMDebugger.getEventListeners'){const n=++listeners;return {listeners:Array.from({length:64},(_,i)=>({scriptId:'linked',type:'click',lineNumber:i,columnNumber:0,handler:{objectId:`handler-${n}-${i}`},originalHandler:{objectId:`original-${n}-${i}`}}))};}
  }});
  const result=await load().create(m.api,{authorize:async()=>true}).collect(r);
  assert.equal(result.ok,true,JSON.stringify(result));assert.equal(result.items[0].links.length,256);assert.equal(result.truncated,true);
  assert.ok(m.calls.filter(c=>!['attach','detach'].includes(c[0])).length<=400,'all CDP commands including releases bounded');
  assert.ok(m.calls.some(c=>c[0]==='Runtime.releaseObjectGroup'),'group releases also cover unretained overflow handles');
});
test('mocked API: unsolicited console/exception payloads never read; paused callframes never read and pending command aborts immediately', async () => {
  const gate=deferred(),m=mock({command:method=>method==='Debugger.getScriptSource'?gate.promise:undefined}),c=load().create(m.api,{authorize:async()=>true});
  const p=c.collect(request());await until(()=>m.calls.some(x=>x[0]==='Debugger.getScriptSource'));
  const params=new Proxy({}, {get(){throw Error('raw params were accessed');},ownKeys(){throw Error('raw params copied');}});
  m.api.debugger.onEvent.emit({tabId:7},'Runtime.consoleAPICalled',params);
  m.api.debugger.onEvent.emit({tabId:7},'Runtime.exceptionThrown',params);
  m.api.debugger.onEvent.emit({tabId:7},'Debugger.paused',params);
  const early=await Promise.race([p,new Promise(resolve=>setTimeout(()=>resolve('BLOCKED'),30))]);
  assert.notEqual(early,'BLOCKED');assert.equal(early.code,'PAUSED');assert.deepEqual(early.items,[]);
  assert.ok(m.calls.some(x=>x[0]==='Debugger.resume'));await until(()=>!m.attached);
  gate.resolve({scriptSource:'PAUSE_LATE_BYTES'});await until(()=>!c.busy);
});
test('mocked API: a timed-out first detach cannot later detach a new collection after a retry succeeds', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const late=deferred();let count=0;
  const m=mock({detach:()=>++count===1?late.promise:undefined}),c=load().create(m.api,{authorize:async()=>true});
  const p=c.collect(request());await until(()=>count===1);
  t.mock.timers.tick(500);await until(()=>count===2);const result=await p;
  assert.equal(result.ok,true);assert.equal(c.busy,true,'unsettled detach effect must fence admission');
  assert.equal((await c.collect(request())).code,'BUSY');late.resolve();await until(()=>!c.busy);
});
test('mocked API: accessor request fields are rejected without invoking caller code', async () => {
  let accessed=false;const r=request();Object.defineProperty(r,'nonce',{enumerable:true,get(){accessed=true;return 'c'.repeat(32);}});
  const m=mock(), result=await load().create(m.api,{authorize:async()=>true}).collect(r);
  assert.equal(result.code,'INVALID_REQUEST');assert.equal(accessed,false);assert.deepEqual(m.calls,[]);
});
test('mocked API: exact own-world destruction immediately invalidates pending output, not merely future evaluates', async () => {
  const gate=deferred(),m=mock({command:method=>method==='Debugger.getScriptSource'?gate.promise:undefined}),c=load().create(m.api,{authorize:async()=>true});
  const p=c.collect(request());await until(()=>m.calls.some(x=>x[0]==='Debugger.getScriptSource'));
  m.api.debugger.onEvent.emit({tabId:7},'Runtime.executionContextDestroyed',{executionContextId:2});
  const early=await Promise.race([p,new Promise(resolve=>setTimeout(()=>resolve('BLOCKED'),30))]);
  assert.notEqual(early,'BLOCKED');assert.equal(early.code,'CONTEXT_CHANGED');await until(()=>!m.attached);
  gate.resolve({scriptSource:'STALE_CONTEXT_BYTES'});await until(()=>!c.busy);
});
test('mocked API: foreign subscriber appearing at authorization await aborts before any DOM mapping command and is never removed', async () => {
  const m=mock(),foreign=()=>{};let injected=false;
  const c=load().create(m.api,{authorize:async()=>{
    if(!injected&&m.calls.some(x=>x[0]==='Runtime.disable')&&!m.api.debugger.onEvent.hasListeners()){injected=true;m.api.debugger.onEvent.addListener(foreign);}return true;
  }});
  const result=await c.collect(request());assert.equal(result.code,'SUBSCRIBER_CONFLICT');
  assert.equal(m.calls.some(x=>x[0]==='DOM.enable'),false);assert.equal(m.api.debugger.onEvent.listeners.has(foreign),true);
  m.api.debugger.onEvent.removeListener(foreign);
});
const invalidCases = [
  ['extra field',{extra:'no'}],['tab string',{tabId:'7'}],['negative tab',{tabId:-1}],['fractional tab',{tabId:1.5}],
  ['empty native document',{documentId:''}],['long native document',{documentId:'x'.repeat(129)}],
  ['uppercase document token',{documentToken:'A'.repeat(32)}],['malformed token',{recordingToken:'x'.repeat(32)}],['expression nonce',{nonce:'c);hostFunction();//'}],
  ['negative epoch',{navigationEpoch:-1}],['fractional epoch',{navigationEpoch:0.1}],['negative consent',{consentRevision:-1}],['unsafe revision',{markRevision:Number.MAX_SAFE_INTEGER+1}],
  ['no marks',{markIds:[]}],['too many marks',{markIds:[1,2,3,4,5,6,7,8,9]}],['duplicate marks',{markIds:[1,1]}],['zero mark',{markIds:[0]}],['oversized mark',{markIds:[1000000001]}],['string mark',{markIds:['1']}]
];
for(const [name,fields] of invalidCases) test('mocked API validation: '+name,async()=>{
  const m=mock(),r=await load().create(m.api,{authorize:async()=>true}).collect({...request(),...fields});
  assert.equal(r.code,'INVALID_REQUEST');assert.deepEqual(m.calls,[]);assert.deepEqual(r.items,[]);
});
test('mocked API: authorization receives exact immutable clone including native ID, literal tokens and navigation epoch', async()=>{
  const r={...request(),documentId:'Opaque%2F Native DOCUMENT',navigationEpoch:27};let seen;
  const m=mock(),c=load().create(m.api,{authorize:async x=>{seen=x;return true;}}),p=c.collect(r);
  r.markIds[0]=99;r.nonce='e'.repeat(32);const result=await p;
  assert.equal(result.ok,true);assert.equal(seen.markIds[0],1);assert.equal(seen.nonce,'c'.repeat(32));assert.equal(seen.navigationEpoch,27);assert.equal(seen.documentId,'Opaque%2F Native DOCUMENT');assert.ok(Object.isFrozen(seen));assert.ok(Object.isFrozen(seen.markIds));
});
for(const phase of ['before attach','source response','cleanup completion']) test('mocked API revocation: '+phase,async()=>{
  let allowed=phase!=='before attach';
  const m=mock({command:async method=>{if(phase==='source response'&&method==='Debugger.getScriptSource'){allowed=false;return {scriptSource:'REVOKED_BYTES'};}},detach:async()=>{if(phase==='cleanup completion')allowed=false;}});
  const c=load().create(m.api,{authorize:async()=>allowed}),r=await c.collect(request());
  assert.equal(r.code,'NOT_AUTHORIZED');assert.deepEqual(r.items,[]);assert.equal(m.attached,false);assert.equal(c.busy,false);
});
test('mocked API: detach finite retries report failure and leave admission fenced instead of claiming cleanup', async()=>{
  const m=mock({detach:async()=>{throw Error('DO_NOT_EXPORT');}}),c=load().create(m.api,{authorize:async()=>true});
  const r=await c.collect(request());assert.equal(r.code,'CLEANUP_FAILED');assert.deepEqual(r.items,[]);assert.equal(c.busy,true);assert.equal(m.calls.filter(x=>x[0]==='detach').length,3);assert.equal((await c.collect(request())).code,'BUSY');
});
for(const change of ['foreign origin','wrong frame','default world','ambiguous own']) test('mocked API context authentication: '+change,async()=>{
  const m=mock();if(change==='foreign origin')m.contexts[1].origin='chrome-extension://other';
  if(change==='wrong frame')m.contexts[1].auxData.frameId='child';if(change==='default world')m.contexts[1].auxData.type='default';
  if(change==='ambiguous own')m.contexts.push({...m.contexts[1],id:5,uniqueId:'duplicate'});
  const r=await load().create(m.api,{authorize:async()=>true}).collect(request());assert.equal(r.code,'CONTEXT_UNPROVEN');assert.equal(m.calls.some(x=>x[0]==='Runtime.evaluate'),false);assert.equal(m.attached,false);
});
test('mocked API: context uniqueId replacement during subscriber-free gap invalidates all wrappers',async()=>{
  const m=mock({command:async method=>{if(method==='DOM.disable')m.contexts[1].uniqueId='replaced';}});
  const r=await load().create(m.api,{authorize:async()=>true}).collect(request());assert.equal(r.code,'CONTEXT_CHANGED');assert.deepEqual(r.items,[]);await until(()=>!m.attached);
});
test('mocked API: an obviously oversized source response is skipped before allocating a UTF-8 copy',async()=>{
  const original=globalThis.TextEncoder;let encodedOversize=false;
  globalThis.TextEncoder=class extends original {encode(s){if(s.length>4000000)encodedOversize=true;return super.encode(s);}};
  try {
    const m=mock({command:async method=>method==='Debugger.getScriptSource'?{scriptSource:'x'.repeat(4000001)}:undefined});
    const r=await load().create(m.api,{authorize:async()=>true}).collect(request());
    assert.equal(r.ok,true);assert.equal(r.items.length,0);assert.ok(r.omissions.some(o=>o.reason==='SOURCE_TOO_LARGE'));assert.equal(encodedOversize,false);
  } finally {globalThis.TextEncoder=original;}
});
test('mocked API: script-metadata cap immediately cancels a hung command and cannot disable the deadline resolver',async()=>{
  const gate=deferred(),m=mock({command:method=>method==='Debugger.getScriptSource'?gate.promise:undefined}),c=load().create(m.api,{authorize:async()=>true});
  const p=c.collect(request());await until(()=>m.calls.some(x=>x[0]==='Debugger.getScriptSource'));
  for(let i=0;i<4096;i++)m.api.debugger.onEvent.emit({tabId:7},'Debugger.scriptParsed',{scriptId:'extra-'+i,url:'https://synthetic.invalid/unused.js',executionContextId:1,startLine:0,startColumn:0,length:1});
  const early=await Promise.race([p,new Promise(resolve=>setTimeout(()=>resolve('BLOCKED'),30))]);assert.notEqual(early,'BLOCKED');assert.equal(early.code,'METADATA_LIMIT');
  gate.resolve({scriptSource:'OVER_CAP_LATE'});await until(()=>!c.busy);assert.equal(m.attached,false);
});
function sourceMock({count=1, code='/* inert complete source */', metadata={}, inventory, eventType='click'}={}) {
  const urls=Array.from({length:count},(_,i)=>'https://cdn.synthetic.invalid/source'+i+'.js?exact=1');
  return mock({command:async(method,params,api)=>{
    if(method==='Runtime.evaluate'&&params.expression.includes('.inspect(')) return {result:{value:{ok:true,markIds:[1],scopes:[{markId:1,index:0,kind:'target',depth:0},{markId:1,index:5,kind:'document',depth:0}],scripts:inventory||urls,inventoryTruncated:false}}};
    if(method==='Debugger.enable'){for(let i=0;i<count;i++)api.debugger.onEvent.emit({tabId:7},'Debugger.scriptParsed',{scriptId:'file-'+i,executionContextId:1,url:urls[i],startLine:0,startColumn:0,length:code.length,hasSourceURL:false,...metadata});return {};}
    if(method==='DOMDebugger.getEventListeners')return {listeners:Array.from({length:count},(_,i)=>({scriptId:'file-'+i,type:eventType,lineNumber:0,columnNumber:i}))};
    if(method==='Debugger.getScriptSource')return {scriptSource:code};
  }});
}
for(const [name,opts,reason,files] of [
  ['metadata oversized before fetching',{metadata:{length:4000001}},'SOURCE_TOO_LARGE',0],
  ['UTF-8 oversized complete file',{code:'€'.repeat(1333334)},'SOURCE_TOO_LARGE',0],
  ['aggregate complete files only',{count:3,code:'x'.repeat(3000000)},'TOTAL_SOURCE_LIMIT',2],
  ['max eight complete source files',{count:9},'FILE_LIMIT',8]
])test('mocked API source budget: '+name,async()=>{
  const m=sourceMock(opts),r=await load().create(m.api,{authorize:async()=>true}).collect(request());
  assert.equal(r.ok,true);assert.equal(r.items.length,files);assert.equal(r.truncated,true);assert.ok(r.omissions.some(o=>o.reason===reason));
  assert.ok(r.items.every(i=>i.code===opts.code||i.code==='/* inert complete source */'));assert.ok(r.items.reduce((n,i)=>n+i.bytes,0)<=8000000);
  if(opts.metadata)assert.equal(m.calls.some(x=>x[0]==='Debugger.getScriptSource'),false);
});
for(const [name,opts] of [
  ['eval sourceURL',{metadata:{hasSourceURL:true}}],['iframe/other world',{metadata:{executionContextId:99}}],
  ['inline offsets',{metadata:{startLine:2}}],['missing script inventory',{inventory:[]}],
  ['different literal query',{inventory:['https://cdn.synthetic.invalid/source0.js?exact=2']}],
  ['credential URL',{inventory:['https://name:secret@cdn.synthetic.invalid/source0.js?exact=1'],metadata:{url:'https://name:secret@cdn.synthetic.invalid/source0.js?exact=1'}}],
  ['blob scheme',{inventory:['blob:https://synthetic.invalid/opaque'],metadata:{url:'blob:https://synthetic.invalid/opaque'}}],
  ['extension scheme',{inventory:['chrome-extension://other/code.js'],metadata:{url:'chrome-extension://other/code.js'}}]
])test('mocked API provenance: '+name,async()=>{
  const m=sourceMock(opts),r=await load().create(m.api,{authorize:async()=>true}).collect(request());
  assert.equal(r.ok,true);assert.deepEqual(r.items,[]);assert.ok(r.omissions.some(o=>o.reason==='SOURCE_UNPROVEN'));assert.equal(m.calls.some(x=>x[0]==='Debugger.getScriptSource'),false);
});
test('mocked API: arbitrary native event names map to closed other; source strings are never expression fragments',async()=>{
  const code='/* SOURCE_LITERAL */ globalThis.pageFunction(); </script> const x="'+String.fromCharCode(0)+'";';
  const m=sourceMock({code,eventType:'PRIVATE_USER_EVENT'}),r=await load().create(m.api,{authorize:async()=>true}).collect(request());
  assert.equal(r.items[0].code,code);assert.ok(r.items[0].links.every(l=>l.event==='other'));
  assert.equal(JSON.stringify(r).includes('PRIVATE_USER_EVENT'),false);assert.ok(m.calls.filter(x=>x[0]==='Runtime.evaluate').every(x=>!x[1].expression.includes('SOURCE_LITERAL')));
});
test('mocked API: 512 inventory URLs hard cap rejects oversized bridge inventories',async()=>{
  const m=sourceMock({inventory:Array.from({length:513},(_,i)=>'https://synthetic.invalid/'+i+'.js')}),r=await load().create(m.api,{authorize:async()=>true}).collect(request());
  assert.equal(r.code,'BRIDGE_UNAVAILABLE');assert.deepEqual(r.items,[]);assert.equal(m.attached,false);
});
test('mocked API: listener metadata beyond 64 is not walked, overflow handles inherit releasable private group',async()=>{
  let visitedOverflow=false;const overflow=new Proxy({}, {get(){visitedOverflow=true;throw Error('overflow metadata touched');}});
  const first={scriptId:'linked',type:'click',lineNumber:0,columnNumber:0};
  const m=mock({command:async method=>method==='DOMDebugger.getEventListeners'?{listeners:[...Array(64).fill(first),overflow]}:undefined});
  const r=await load().create(m.api,{authorize:async()=>true}).collect(request());
  assert.equal(r.ok,true);assert.equal(visitedOverflow,false);assert.ok(r.omissions.some(o=>o.reason==='LISTENER_LIMIT'));assert.ok(m.calls.some(c=>c[0]==='Runtime.releaseObjectGroup'));
});
test('mocked API: same numeric context ID with a new uniqueId during source response cannot publish old handles',async()=>{
  const m=mock({command:async(method,params,api)=>{if(method==='Debugger.getScriptSource'){api.debugger.onEvent.emit({tabId:7},'Runtime.executionContextCreated',{context:{...m.contexts[1],uniqueId:'new-incarnation'}});return {scriptSource:'STALE_HANDLE_BYTES'};}}});
  const c=load().create(m.api,{authorize:async()=>true}),r=await c.collect(request());assert.equal(r.code,'CONTEXT_CHANGED');assert.deepEqual(r.items,[]);await until(()=>!c.busy);assert.equal(m.attached,false);
});
test('mocked API: Chrome onDetach while attach is pending invalidates immediately and still cleans a late attach success',async()=>{
  const gate=deferred(),m=mock({attach:()=>gate.promise}),c=load().create(m.api,{authorize:async()=>true});
  const p=c.collect(request());await until(()=>m.calls.some(x=>x[0]==='attach'));
  m.api.debugger.onDetach.emit({tabId:7},'target_closed');
  const early=await Promise.race([p,new Promise(resolve=>setTimeout(()=>resolve('BLOCKED'),30))]);assert.notEqual(early,'BLOCKED');assert.equal(early.code,'DETACHED');
  gate.resolve();await until(()=>!c.busy);assert.equal(m.attached,false);assert.equal(m.calls.filter(x=>x[0]==='detach').length,1);
});
test('mocked API: eight-file budget also bounds source reads when every returned UTF-8 file is omitted as oversized',async()=>{
  const m=sourceMock({count:9,code:'€'.repeat(1333334)}),r=await load().create(m.api,{authorize:async()=>true}).collect(request());
  assert.equal(r.ok,true);assert.deepEqual(r.items,[]);assert.ok(r.omissions.some(o=>o.reason==='FILE_LIMIT'));
  assert.equal(m.calls.filter(x=>x[0]==='Debugger.getScriptSource').length,8);
});
test('mocked API: monotonic wall budget is rechecked even when timer delivery is delayed behind awaited microtasks',async()=>{
  const original=globalThis.performance;let now=0;globalThis.performance={now:()=>now};
  try {
    const m=mock({command:async method=>{if(method==='Debugger.getScriptSource'){now=10001;return {scriptSource:'AFTER_DEADLINE'};}}});
    const r=await load().create(m.api,{authorize:async()=>true}).collect(request());assert.equal(r.code,'DEADLINE');assert.deepEqual(r.items,[]);assert.equal(m.attached,false);
  } finally {globalThis.performance=original;}
});
test('mocked API: deadline after cleanup is not mislabeled as authorization loss',async()=>{
  const original=globalThis.performance;let now=0;globalThis.performance={now:()=>now};
  try {const m=mock({detach:async()=>{now=10001;}}),r=await load().create(m.api,{authorize:async()=>true}).collect(request());assert.equal(r.code,'DEADLINE');assert.deepEqual(r.items,[]);assert.equal(m.attached,false);} finally {globalThis.performance=original;}
});
test('mocked API: document-URL scripts are excluded even when a src tag happens to name the document URL',async()=>{
  const url='https://synthetic.invalid/document',m=sourceMock({inventory:[url],metadata:{url}}),r=await load().create(m.api,{authorize:async()=>true}).collect(request());
  assert.equal(r.ok,true);assert.deepEqual(r.items,[]);assert.ok(r.omissions.some(o=>o.reason==='SOURCE_UNPROVEN'));assert.equal(m.calls.some(x=>x[0]==='Debugger.getScriptSource'),false);
});
test('mocked API: incomplete event API is unsupported without attachment or subscriptions',async()=>{
  const m=mock();m.api.debugger.onEvent={};const c=load().create(m.api,{authorize:async()=>true}),r=await c.collect(request());assert.equal(r.code,'UNSUPPORTED');assert.deepEqual(m.calls,[]);assert.equal(c.busy,false);
});
test('mocked API: duplicate pause notifications coalesce an outstanding resume instead of overrunning the command budget',async()=>{
  const source=deferred(),resume=deferred(),m=mock({command:method=>method==='Debugger.getScriptSource'?source.promise:method==='Debugger.resume'?resume.promise:undefined}),c=load().create(m.api,{authorize:async()=>true});
  const p=c.collect(request());await until(()=>m.calls.some(x=>x[0]==='Debugger.getScriptSource'));
  for(let i=0;i<1000;i++)m.api.debugger.onEvent.emit({tabId:7},'Debugger.paused',new Proxy({}, {get(){throw Error('callframes read');}}));
  assert.equal((await p).code,'PAUSED');assert.equal(m.calls.filter(x=>x[0]==='Debugger.resume').length,1);
  resume.resolve({});source.resolve({scriptSource:'ABORTED'});await until(()=>!c.busy);assert.equal(m.attached,false);
});
// Coupled security tracer: real collector + coordinator + closed report policy.
// Only the native Chrome transport is mocked; report comments are intentional data.
function coupled(options = {}) {
  const m=mock(options), r=request(), reviews=[], assemblies=[];
  require('../../extension/core.js');
  require('../../extension/diagnostics-performance.js');
  require('../../extension/diagnostics-targets.js');
  const policy=require('../../extension/diagnostics-policy.js');
  const capture={documentToken:r.documentToken,navigationEpoch:r.navigationEpoch,recordingToken:r.recordingToken};
  const sender={id:'own',frameId:0,documentId:r.documentId,tab:{id:r.tabId},url:'https://synthetic.invalid/document'};
  const fence={ok:true,diagnosticVersion:2,target:{documentToken:r.documentToken,navigationEpoch:0},recordingToken:r.recordingToken,phase:'collecting',measurementStopped:true,consent:true,markRevision:r.markRevision,consentRevision:r.consentRevision,markIds:r.markIds,sourceNonce:r.nonce};
  const report={elapsedMs:30,reason:'manual',annotations:{consent:true,markRevision:r.markRevision,consentRevision:r.consentRevision,marks:[{id:1,intent:'behavior',comment:'SYNTHETIC_PRIVATE_COMMENT_AFTER_NATIVE_CANCEL',phase:'post-recording',tMs:50,structure:{nodes:[{tag:'button',relation:'target'}]}}]}};
  Object.assign(m.api.runtime,{getURL:p=>'chrome-extension://own/'+p,sendMessage:async()=>{}});
  m.api.tabs={sendMessage:async(id,message)=>message.type==='JIRA_TRIM_SESSION_REPORT'?{...fence,report}:{...fence},create:async info=>{reviews.push(info);return {id:19};}};
  let session,sourceResult;
  const native=load().create(m.api,{authorize:req=>session.authorize(req)});
  const collector={get busy(){return native.busy;},cancel:()=>native.cancel(),collect:async req=>{sourceResult=await native.collect(req);return sourceResult;}};
  session=require('../../extension/diagnostics-session.js').create(m.api,{allowedTab:async()=>({tab:{id:7,url:sender.url},site:{id:'site'}}),collector,sanitizeBase:raw=>policy.base(raw),assemble:(base,source)=>{const bytes=policy.assemble(base,source);assemblies.push(bytes);return bytes;}});
  const send=(op,fields={},actor=sender)=>session.handle({type:'JIRA_TRIM_SESSION_'+op,protocolVersion:2,...fields},actor);
  return {m,r,capture,session,native,reviews,assemblies,send,get sourceResult(){return sourceResult;},fields:{capture,nonce:r.nonce,markRevision:r.markRevision,consentRevision:r.consentRevision,markIds:r.markIds}};
}
async function assertNoCancelledArtifact(f,pending,expectedDetaches=[]) {
  const result=await pending;
  assert.equal(result.ok,false,'native cancellation must not become a reviewable fallback');
  assert.equal(result.code,'DEBUGGER_CANCELLED');
  await until(()=>!f.native.busy);
  assert.equal(f.sourceResult.ok,false);assert.equal(f.sourceResult.code,'DETACHED');assert.deepEqual(f.sourceResult.items,[]);
  assert.equal(f.m.attached,false,'native cancellation already removed this attachment');
  assert.equal(f.assemblies.length,0);assert.equal(f.reviews.length,0);
  assert.deepEqual(f.m.calls.filter(c=>c[0]==='detach'),expectedDetaches,'unexpected native detach must not trigger another detach');
  const artifactToken='e'.repeat(32),actor={id:'own',frameId:0,documentId:'review-document',tab:{id:19},url:'chrome-extension://own/diagnostics-review.html?id='+artifactToken};
  for(const op of ['READ_REVIEW','DOWNLOAD_FENCE']) {
    const reply=await f.send(op,{artifactToken,capture:f.capture},actor);
    assert.equal(reply.ok,false);assert.equal(reply.serialized,undefined);
  }
  assert.equal((await f.send('COLLECT',f.fields)).code,'RESTART_REQUIRED','cancellation revokes capture authority, not only bytes');
}
test('SEC-01 coupled: unexpected native cancellation in object-group cleanup revokes collected source and artifact authority',async()=>{
  const f=coupled({command:async method=>{if(method==='Runtime.releaseObjectGroup'){f.m.nativeDetach({tabId:7},'canceled_by_user');return {};}}});
  try {
    assert.deepEqual(await f.send('BIND',{capture:f.capture}),{ok:true});
    await assertNoCancelledArtifact(f,f.send('COLLECT',f.fields));
  } finally {f.session.invalidate();}
});
test('SEC-01 coupled: native cancellation during source read never exports comments as unavailable-source fallback',async()=>{
  const f=coupled({command:async method=>{if(method==='Debugger.getScriptSource'){f.m.nativeDetach({tabId:7},'canceled_by_user');return {scriptSource:'NEVER_EXPORT_RAW'};}}});
  try {
    assert.deepEqual(await f.send('BIND',{capture:f.capture}),{ok:true});
    await assertNoCancelledArtifact(f,f.send('COLLECT',f.fields));
  } finally {f.session.invalidate();}
});
test('SEC-01 coupled: canceled held source remains busy until late settlement, cannot authorize or auto-reattach',async()=>{
  const source=deferred(),f=coupled({command:method=>method==='Debugger.getScriptSource'?source.promise:undefined});
  try {
    await f.send('BIND',{capture:f.capture});const pending=f.send('COLLECT',f.fields);
    await until(()=>f.m.calls.some(c=>c[0]==='Debugger.getScriptSource'));
    f.m.nativeDetach({tabId:7},'canceled_by_user');
    assert.equal((await pending).code,'DEBUGGER_CANCELLED');assert.equal(f.native.busy,true);
    assert.equal((await f.send('COLLECT',f.fields)).code,'RESTART_REQUIRED');
    assert.equal(await f.session.authorize(f.r),false);
    source.resolve({scriptSource:'LATE_REVOKED_SOURCE'});await until(()=>!f.native.busy);
    assert.equal(f.assemblies.length,0);assert.equal(f.reviews.length,0);assert.equal(f.m.attached,false);
    assert.equal(f.m.calls.filter(c=>c[0]==='attach').length,1);assert.equal(f.m.calls.some(c=>c[0]==='detach'),false);
  } finally {source.resolve({});f.session.invalidate();}
});
test('SEC-01 coupled positive: typed source availability failure without cancellation remains reviewable with comments',async()=>{
  const f=coupled({command:async method=>{if(method==='Debugger.getScriptSource')throw Error('PRIVATE_NATIVE_ERROR');}});
  try {
    await f.send('BIND',{capture:f.capture});assert.deepEqual(await f.send('COLLECT',f.fields),{ok:true,reviewOpened:true});
    const artifactToken=new URL(f.reviews[0].url).searchParams.get('id');
    const actor={id:'own',frameId:0,documentId:'review-document',tab:{id:19},url:f.reviews[0].url};
    const read=await f.send('READ_REVIEW',{artifactToken},actor),packet=JSON.parse(read.serialized);
    assert.equal(packet.sourceCapture.state,'unavailable');assert.equal(packet.sourceCapture.code,'COLLECTION_FAILED');
    assert.equal(packet.annotations.marks[0].comment,'SYNTHETIC_PRIVATE_COMMENT_AFTER_NATIVE_CANCEL');
    assert.deepEqual(await f.send('DOWNLOAD_FENCE',{artifactToken,capture:read.capture},actor),{ok:true});
    assert.equal(f.native.busy,false);assert.equal(f.m.attached,false);assert.equal(read.serialized.includes('PRIVATE_NATIVE_ERROR'),false);
  } finally {f.session.invalidate();}
});
test('SEC-01 collector: target closure during an issued own detach is still cancellation, not its expected completion',async()=>{
  const m=mock({detach:async()=>{m.nativeDetach({tabId:7},'target_closed');}});
  const c=load().create(m.api,{authorize:async()=>true}),result=await c.collect(request());
  assert.equal(result.ok,false);assert.equal(result.code,'DETACHED');assert.deepEqual(result.items,[]);
  await until(()=>!c.busy);assert.equal(m.attached,false);
});
test('SEC-01 collector positive: unrelated native detach events during cleanup do not revoke this owned attachment',async()=>{
  const m=mock({command:async(method,params,api)=>{if(method==='Runtime.releaseObjectGroup'){
    api.debugger.onDetach.emit({tabId:8},'canceled_by_user');
    api.debugger.onDetach.emit({tabId:7,sessionId:'foreign-child-session'},'canceled_by_user');
  }}});
  const c=load().create(m.api,{authorize:async()=>true}),result=await c.collect(request());
  assert.equal(result.ok,true);assert.equal(result.items[0].code,m.source);
  assert.deepEqual(m.calls.filter(c=>c[0]==='detach'),[['detach',{tabId:7}]]);assert.equal(c.busy,false);
});
test('SEC-01 remaining coupled: user cancellation while own detach is pending then rejects cannot publish source or comments', {timeout:5000}, async()=>{
  const held=deferred(),entered=deferred(),f=coupled({detach:()=>{entered.resolve();return held.promise;}});
  try {
    await f.send('BIND',{capture:f.capture});const pending=f.send('COLLECT',f.fields);
    await entered.promise;
    assert.equal(f.m.attached,true);assert.equal(f.native.busy,true);
    f.m.nativeDetach({tabId:7},'canceled_by_user');
    held.reject(Error('PRIVATE_NATIVE_DETACH_LOST_RACE'));
    await assertNoCancelledArtifact(f,pending,[['detach',{tabId:7}]]);
    assert.equal(await f.session.authorize(f.r),false);
    assert.equal(f.m.calls.filter(c=>c[0]==='attach').length,1);
  } finally {held.resolve();f.session.invalidate();}
});
test('SEC-01 remaining coupled: pending own detach late success cannot restore user-canceled artifact authority', {timeout:5000}, async()=>{
  const held=deferred(),entered=deferred(),f=coupled({detach:()=>{entered.resolve();return held.promise;}});
  try {
    await f.send('BIND',{capture:f.capture});const pending=f.send('COLLECT',f.fields);
    await entered.promise;
    f.m.nativeDetach({tabId:7},'canceled_by_user');
    const early=await Promise.race([pending,new Promise(resolve=>setTimeout(()=>resolve('BLOCKED'),30))]);
    // Settle even on the RED path, without leaving a held native effect behind.
    const busy=f.native.busy;held.resolve();
    assert.notEqual(early,'BLOCKED','native cancellation must not await our unrelated detach settlement');
    assert.equal(early.code,'DEBUGGER_CANCELLED');assert.equal(busy,true,'pending own effect still fences overlap');
    await assertNoCancelledArtifact(f,Promise.resolve(early),[['detach',{tabId:7}]]);
    assert.equal(f.m.calls.filter(c=>c[0]==='attach').length,1);
  } finally {held.resolve();f.session.invalidate();}
});
test('SEC-01 remaining coupled positive: wrong-target/session events while own detach is pending do not revoke; own success emits no event', {timeout:5000}, async()=>{
  const held=deferred(),entered=deferred(),f=coupled({detach:()=>{entered.resolve();return held.promise;}});
  const events=[];f.m.api.debugger.onDetach.addListener((...args)=>events.push(args));
  try {
    await f.send('BIND',{capture:f.capture});const pending=f.send('COLLECT',f.fields);
    await entered.promise;
    f.m.nativeDetach({tabId:8},'canceled_by_user');
    f.m.nativeDetach({tabId:7,sessionId:'foreign-child-session'},'canceled_by_user');
    assert.equal(f.m.attached,true);assert.equal(f.native.busy,true);
    assert.equal((await f.native.collect(f.r)).code,'BUSY');
    const externalEvents=events.length;held.resolve();
    assert.deepEqual(await pending,{ok:true,reviewOpened:true});
    assert.equal(events.length,externalEvents,'successful own detach invents no native event');
    assert.equal(f.native.busy,false);assert.equal(f.m.attached,false);assert.equal(f.sourceResult.ok,true);
    const artifactToken=new URL(f.reviews[0].url).searchParams.get('id');
    const actor={id:'own',frameId:0,documentId:'review-document',tab:{id:19},url:f.reviews[0].url};
    const read=await f.send('READ_REVIEW',{artifactToken},actor),packet=JSON.parse(read.serialized);
    assert.equal(packet.sourceCapture.state,'complete');assert.equal(packet.sourceCapture.items[0].code,f.m.source);
    assert.equal(packet.annotations.marks[0].comment,'SYNTHETIC_PRIVATE_COMMENT_AFTER_NATIVE_CANCEL');
    assert.deepEqual(await f.send('DOWNLOAD_FENCE',{artifactToken,capture:read.capture},actor),{ok:true});
    assert.deepEqual(f.m.calls.filter(c=>c[0]==='detach'),[['detach',{tabId:7}]]);
  } finally {held.resolve();f.session.invalidate();}
});
for(const reason of [undefined,'unknown_future_native_reason'])test('SEC-01 remaining coupled: unknown native cancellation reason fails closed during pending own detach: '+String(reason), {timeout:5000}, async()=>{
  const held=deferred(),entered=deferred(),f=coupled({detach:()=>{entered.resolve();return held.promise;}});
  try {
    await f.send('BIND',{capture:f.capture});const pending=f.send('COLLECT',f.fields);await entered.promise;
    f.m.nativeDetach({tabId:7},reason);held.resolve();
    await assertNoCancelledArtifact(f,pending,[['detach',{tabId:7}]]);
  } finally {held.resolve();f.session.invalidate();}
});
module.exports = {mock, request};
