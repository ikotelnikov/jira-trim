'use strict';
// Controller logic with explicitly mocked producer/Panel/runtime/legacy adapters.
// Real DOM producer integration lives in diagnostics-controller.browser.cjs.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const filename=path.resolve(__dirname,'../../extension/diagnostics-controller.js');
const P='JIRA_TRIM_SESSION_';
const target={documentToken:'a'.repeat(32),navigationEpoch:0};
const clone=x=>JSON.parse(JSON.stringify(x));
function fixture(options={}) {
  let time=0,id=0,callbacks,state,renderState,active=false,hooks,legacy={closed:true};
  const work={snapshots:0};
  const timers=new Map(),events=new Map(),calls=[],counts={panel:0,perf:0,store:0,perfStops:0,perfDestroys:0,storeDestroys:0,starts:0,stops:0};
  const context={allowed:true,url:'https://synthetic.invalid/issue',target:clone(target),editorOpen:false};
  const win={performance:{now:()=>time},crypto:require('node:crypto').webcrypto,document:{getElementById:()=>options.hostRemoved?null:{}},
    setTimeout(fn,ms){timers.set(++id,{fn,at:time+ms});return id},clearTimeout:id=>timers.delete(id),
    setInterval(fn,ms){timers.set(++id,{fn,at:time+ms,ms});return id},clearInterval:id=>timers.delete(id),
    addEventListener:(name,fn)=>events.set(name,fn),removeEventListener:(name,fn)=>{if(events.get(name)===fn)events.delete(name)}};
  const modules={JiraTrimDiagnosticsPanel:{create(w,cb){counts.panel++;callbacks=cb;return {render:s=>{renderState=s;state=clone(s)},destroy(){},owns:()=>false}}},
    JiraTrimDiagnosticsPerformance:{create(){counts.perf++;return {stop(){counts.perfStops++;return {state:'stopped',collectionWorkMs:2}},destroy(){counts.perfDestroys++}}}},
    JiraTrimDiagnosticsTargets:{create(w,opt){counts.store++;let consent=false,mr=0,cr=0,marks=[],nonce;return {
      setConsent(v){if(v===consent)return false;consent=v;cr++;if(!v){marks=[];mr++}nonce=null;return true},
      add(node,input){if(!consent||!node||!opt.isAuthorized())return null;marks.push({id:marks.length+1,...input,phase:opt.canCollectSources()?'post-recording':'recording'});mr++;return marks.at(-1).id},
      remove(id){const i=marks.findIndex(m=>m.id===id);if(i<0)return false;marks.splice(i,1);mr++;return true},
      updateComment(id,comment){const mark=marks.find(m=>m.id===id);if(!mark)return false;mark.comment=comment;mr++;return true},
      snapshot:()=>{work.snapshots++;time+=options.snapshotCost||0;return clone({consent,markRevision:mr,consentRevision:cr,marks})},
      prepareSources(){if(!opt.canCollectSources()||!consent||!marks.length)return null;nonce='b'.repeat(32);return {recordingToken:opt.recordingToken,nonce,markRevision:mr,consentRevision:cr,markIds:marks.map(m=>m.id)}},
      finishSources(n){calls.push(['finishSources',n]);nonce=null},destroy(){counts.storeDestroys++}
    }}},JiraTrimDiagnosticsPolicy:{base:(raw,meta)=>({raw:clone(raw),meta})}};
  const sandbox={...modules,module:{exports:{}},Uint8Array,Object,JSON,Number,Array,Promise,Error,TypeError};
  vm.runInNewContext(fs.readFileSync(filename,'utf8'),sandbox,{filename});
  const adapters={getContext:()=>context,isOwnNode:()=>false,manifestVersion:'0.4.0',
    send:async msg=>{calls.push(clone(msg));return options.send?options.send(msg):{ok:true,reviewOpened:true}},
    startLegacy(o){counts.starts++;active=true;hooks=o;legacy={closed:false};if(options.startError)throw new Error('PRIVATE_ERROR');o.onSampleCost(7);time+=options.initialCost||0;return {recordingToken:o.recordingToken}},
    stopLegacy(reason){counts.stops++;if(active){active=false;legacy={closed:true,reason};if(reason)hooks.onFinish(reason)}if(reason===null&&options.discardError)throw new Error('PRIVATE_DISCARD_ERROR')},readLegacy:()=>legacy};
  const controller=sandbox.module.exports.create(win,adapters);
  return {controller,context,calls,counts,work,timers,events,options,get callbacks(){return callbacks},get state(){return state},get renderState(){return renderState},get hooks(){return hooks},get active(){return active},legacy,
    async open(){return controller.handle({type:P+'OPEN',protocolVersion:2,expectedTarget:clone(context.target),expectedUrl:context.url})},
    capture(){return calls.filter(m=>m.type===P+'BIND').at(-1)?.capture},
    jump(ms){time+=ms},
    advance(ms){const end=time+ms;while(true){const next=[...timers].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;const [tid,t]=next;time=t.at;if(t.ms)t.at+=t.ms;else timers.delete(tid);t.fn()}time=end},
    legacyFinish(reason='duration'){active=false;legacy={closed:true,reason};hooks.onFinish(reason)}};
}
const rpc=(f,op,capture=f.capture())=>f.controller.handle({type:P+op,protocolVersion:2,capture});
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('countdown and FENCE reuse compact annotations after explicit mutations without target snapshots',async()=>{
  const f=fixture();await f.open();await f.callbacks.start();await f.callbacks.consent(true);
  await f.callbacks.add({}, {intent:'behavior',comment:'  literal <script>\nкомментарий  ',structure:{nodes:['x'.repeat(1000000)]}});
  const snapshots=f.work.snapshots;
  f.advance(1000);
  for(let i=0;i<8;i++){
    const fence=rpc(f,'FENCE');assert.equal(fence.consent,true);assert.equal(fence.markRevision,1);assert.deepEqual(clone(fence.markIds),[1]);
  }
  assert.equal(f.work.snapshots,snapshots,'unchanged countdown/FENCE must not serialize target structures');
  const marks=f.renderState.marks;assert.equal(Object.hasOwn(marks[0],'structure'),false,'dock cache must not retain full target structures');
  f.advance(500);assert.equal(f.renderState.marks,marks,'countdown preserves compact mark object identity');
  await f.callbacks.updateComment(1,'  replacement\n ');const updated=f.work.snapshots;
  assert.equal(f.state.marks[0].comment,'  replacement\n ');assert.equal(rpc(f,'FENCE').markRevision,2);
  f.advance(500);assert.equal(f.work.snapshots,updated);await f.callbacks.stop();assert.equal(f.work.snapshots,updated);
  await f.callbacks.remove(1);assert.deepEqual(clone(rpc(f,'FENCE').markIds),[]);
  await f.callbacks.consent(false);assert.equal(rpc(f,'FENCE').consent,false);assert.equal(f.controller.hasCapture,true);
  f.controller.dispose();assert.equal(f.timers.size,0);
});

test('explicit REPORT takes a fresh full snapshot and charges its cost plus annotation cache refreshes',async()=>{
  const f=fixture({snapshotCost:13});await f.open();await f.callbacks.start();await f.callbacks.consent(true);
  await f.callbacks.add({}, {intent:'gap',comment:' literal\n ',structure:{nodes:[{tag:'div'}]}});await f.callbacks.stop();
  const snapshots=f.work.snapshots,elapsed=f.state.elapsedMs;
  const report=rpc(f,'REPORT').report.raw;
  assert.equal(f.work.snapshots,snapshots+1,'REPORT must not reuse the compact dock cache');
  assert.deepEqual(clone(report.annotations.marks[0].structure),{nodes:[{tag:'div'}]});
  assert.equal(report.annotations.marks[0].comment,' literal\n ');assert.equal(report.elapsedMs,elapsed);
  assert.deepEqual(clone(report.instrumentation.targetSnapshots),{count:f.work.snapshots+1,totalMs:f.work.snapshots*13,maxMs:13},'charge each expensive snapshot, including the current REPORT, plus the original add operation');
  const second=rpc(f,'REPORT').report.raw.instrumentation.targetSnapshots;
  assert.equal(second.count,report.instrumentation.targetSnapshots.count+1);assert.equal(second.totalMs,report.instrumentation.targetSnapshots.totalMs+13);
  f.controller.dispose();
});

test('explicit Start binds a starting fence then freezes both producers once on manual Stop',async()=>{
  let release;const f=fixture({send:msg=>msg.type===P+'BIND'?new Promise(r=>release=r):{ok:true}});await f.open();await f.callbacks.consent(true);
  const pending=f.callbacks.start();const capture=f.capture();assert.match(capture.recordingToken,/^[a-f0-9]{32}$/);assert.equal(f.counts.starts,0);
  const starting=await rpc(f,'FENCE');assert.equal(starting.phase,'starting');assert.equal(starting.measurementStopped,false);assert.equal(starting.markRevision,0);
  release({ok:true});await pending;assert.equal(f.state.phase,'recording');assert.equal(f.counts.starts,1);assert.equal(f.counts.store,1);assert.equal(f.counts.perf,1);
  assert.equal(f.hooks.recordingToken,capture.recordingToken);assert.equal(f.hooks.sampleMs,1000);assert.equal((await rpc(f,'FENCE')).consent,true);
  await f.callbacks.stop();f.hooks.onFinish('duration');assert.equal(f.state.phase,'stopped');assert.equal(f.counts.perfStops,1);assert.equal(f.counts.stops,1);
  assert.equal([...f.timers.values()].filter(t=>t.ms).length,0);
  const report=await rpc(f,'REPORT');assert.equal(report.ok,true);assert.equal(report.report.raw.reason,'manual');assert.equal(report.report.raw.trim.closed,true);
  assert.deepEqual(clone(report.report.raw.instrumentation.legacySampling),{count:1,totalMs:7,maxMs:7});assert.equal(report.report.meta.manifestVersion,'0.4.0');
  f.controller.dispose();assert.equal(f.timers.size,0);assert.equal(f.counts.storeDestroys,1);assert.equal(f.counts.perfDestroys,1);
});

test('common 30-second deadline includes synchronous initial sampling cost and seals legacy fallback once',async()=>{
  const f=fixture({initialCost:7000});await f.open();await f.callbacks.start();f.advance(22999);assert.equal(f.active,true);f.advance(1);
  assert.equal(f.active,false);assert.equal(f.state.phase,'stopped');assert.equal(f.counts.perfStops,1);assert.equal((await rpc(f,'REPORT')).report.raw.elapsedMs,30000);
  f.hooks.onFinish('manual');assert.equal(f.counts.perfStops,1);f.controller.dispose();assert.equal(f.timers.size,0);
  const g=fixture();await g.open();await g.callbacks.start();g.legacyFinish();assert.equal(g.state.phase,'stopped');assert.equal(g.counts.perfStops,1);g.controller.dispose();
});

test('absolute five-minute capture expiry releases stopped and pending-binding resources',async()=>{
  const f=fixture();await f.open();await f.callbacks.start();await f.callbacks.stop();f.advance(300000);
  assert.equal(f.controller.hasCapture,false);assert.equal(f.controller.isOpen,false);assert.equal(f.timers.size,0);assert.equal(f.events.size,0);assert.equal(f.calls.at(-1).type,P+'CANCEL');
  let release;const g=fixture({send:msg=>msg.type===P+'BIND'?new Promise(r=>release=r):{ok:true}});await g.open();const pending=g.callbacks.start();g.advance(300000);release({ok:true});await pending;
  assert.equal(g.counts.starts,0);assert.equal(g.controller.isOpen,false);assert.equal(g.timers.size,0);
});

test('held BIND replies cannot revive Close or a changed document',async()=>{
  for(const action of ['close','navigation']){
    let release;const f=fixture({send:msg=>msg.type===P+'BIND'?new Promise(r=>release=r):{ok:true}});await f.open();const pending=f.callbacks.start();
    if(action==='close')f.controller.dispose();else f.context.target={...target,navigationEpoch:1};
    release({ok:true});await pending;assert.equal(f.counts.starts,0);assert.equal(f.controller.hasCapture,false);assert.equal(f.controller.isOpen,false);assert.equal(f.timers.size,0);
  }
});

test('exact captures reject malformed tokens, stale DISCARD and removed-host OPEN without losing current data',async()=>{
  const f=fixture();await f.open();await f.callbacks.start();const old=f.capture();await f.callbacks.stop();f.controller.dispose();await f.open();await f.callbacks.start();
  assert.equal((await rpc(f,'DISCARD',old)).ok,false);assert.equal(f.controller.hasCapture,true);
  for(const capture of [{...f.capture(),extra:1},{...f.capture(),recordingToken:f.capture().recordingToken+'\n'},{target,...f.capture()}])assert.equal((await rpc(f,'FENCE',capture)).ok,false);
  f.options.hostRemoved=true;assert.equal((await f.open()).ok,false);assert.equal(f.controller.hasCapture,true);
  const current=f.calls.filter(m=>m.type===P+'BIND').at(-1).capture;
  const cancels=f.calls.filter(m=>m.type===P+'CANCEL').length;assert.equal((await rpc(f,'DISCARD',current)).ok,true);
  assert.equal(f.controller.hasCapture,false);assert.equal(f.calls.filter(m=>m.type===P+'CANCEL').length,cancels);assert.equal(f.timers.size,0);
});

test('consented annotation mutations remain available after Stop and revoke artifacts with CHANGED, never CANCEL',async()=>{
  const f=fixture();await f.open();await f.callbacks.start();
  await assert.rejects(async()=>f.callbacks.add({}, {intent:'behavior',comment:'not consented'}));
  await f.callbacks.consent(true);await f.callbacks.add({}, {intent:'behavior',comment:'  literal <script>\nкомментарий  '});await f.callbacks.stop();
  await f.callbacks.add({}, {intent:'gap',comment:'post stop'});assert.equal(f.state.marks[1].phase,'post-recording');
  await f.callbacks.updateComment(1,'  replacement\n ');await f.callbacks.remove(2);
  assert.equal(f.state.marks[0].comment,'  replacement\n ');
  await assert.rejects(async()=>f.callbacks.add(null,{intent:'gap',comment:'retain draft'}));
  assert.equal(f.calls.filter(m=>m.type===P+'CHANGED').length,5);assert.equal(f.calls.some(m=>m.type===P+'CANCEL'),false);
  // Three add attempts, five explicit cache refreshes and the fresh REPORT.
  assert.equal((await rpc(f,'REPORT')).report.raw.instrumentation.targetSnapshots.count,9);
  await f.callbacks.consent(false);assert.equal(f.state.marks.length,0);assert.equal(f.state.consent,false);f.controller.dispose();
});

test('Review is post-stop only, nonce-fenced COLLECT permits REPORT and preserves stopped annotations',async()=>{
  let release;const f=fixture({send:msg=>msg.type===P+'COLLECT'?new Promise(r=>release=r):{ok:true}});await f.open();await f.callbacks.start();
  await f.callbacks.consent(true);await f.callbacks.add({}, {intent:'behavior',comment:'literal'});
  await assert.rejects(async()=>f.callbacks.review());assert.equal(f.calls.some(m=>m.type===P+'COLLECT'),false);
  await f.callbacks.stop();const pending=f.callbacks.review();const request=f.calls.at(-1);assert.equal(request.type,P+'COLLECT');assert.equal(request.capture.recordingToken,f.capture().recordingToken);assert.equal(Object.hasOwn(request,'recordingToken'),false);
  const fence=await rpc(f,'FENCE');assert.equal(fence.phase,'collecting');assert.equal(fence.measurementStopped,true);assert.equal(fence.sourceNonce,request.nonce);assert.equal((await rpc(f,'REPORT')).ok,true);
  await assert.rejects(async()=>f.callbacks.updateComment(1,'locked'));release({ok:true,reviewOpened:true,serialized:'SECRET_RAW_SOURCE'});await pending;
  assert.equal(f.state.phase,'stopped');assert.equal(f.state.status,'Review opened in a private extension tab.');assert.equal(JSON.stringify(f.state).includes('SECRET_RAW_SOURCE'),false);
  assert.equal(Object.hasOwn(await rpc(f,'FENCE'),'sourceNonce'),false);assert.equal(f.calls.at(-1)[0],'finishSources');await f.callbacks.updateComment(1,'still editable');f.controller.dispose();
});

test('metrics-only Review sends exact PREVIEW and recovers worker restart with one fresh native BIND retry',async()=>{
  let previews=0;const f=fixture({send:msg=>msg.type===P+'PREVIEW'&&++previews===1?{ok:false,code:'RESTART_REQUIRED'}:{ok:true,reviewOpened:true}});await f.open();await f.callbacks.start();await f.callbacks.stop();await f.callbacks.review();
  const operations=f.calls.filter(m=>m.type).map(m=>m.type.slice(P.length));assert.deepEqual(operations,['BIND','PREVIEW','BIND','PREVIEW']);
  const requests=f.calls.filter(m=>m.type===P+'PREVIEW');assert.deepEqual(Object.keys(requests[0]).sort(),['type','protocolVersion','capture','markRevision','consentRevision'].sort());
  assert.deepEqual(requests[0],requests[1]);assert.equal(f.state.phase,'stopped');f.controller.dispose();
});

test('held Review cannot revive Close or navigation and typed failure allows a deliberate retry',async()=>{
  for(const action of ['close','navigation','failure']){
    let release;const f=fixture({send:msg=>msg.type===P+'PREVIEW'?new Promise(r=>release=r):{ok:true}});await f.open();await f.callbacks.start();await f.callbacks.stop();const pending=f.callbacks.review();
    if(action==='close')f.controller.dispose();if(action==='navigation')f.context.url+='?new';release(action==='failure'?{ok:false,error:'RAW_PRIVATE_ERROR'}:{ok:true,reviewOpened:true});await pending;
    if(action==='failure'){assert.equal(f.state.phase,'stopped');assert.equal(f.controller.hasCapture,true);assert.equal(f.state.status.includes('RAW_PRIVATE_ERROR'),false);f.controller.dispose();}
    else{assert.equal(f.controller.isOpen,false);assert.equal(f.controller.hasCapture,false);assert.equal(f.timers.size,0);}
  }
});

test('initialization and passive Ready do not create producers, bind or timers',async()=>{
  const f=fixture();assert.equal(f.controller.isOpen,false);assert.equal(f.timers.size,0);assert.equal(f.events.size,0);
  const probe=await f.controller.handle({type:P+'PROBE',protocolVersion:2});assert.equal(probe.allowed,true);assert.deepEqual(clone(probe.target),target);
  assert.equal((await f.open()).ok,true);assert.equal(f.controller.isOpen,true);assert.equal(f.state.phase,'ready');
  await f.callbacks.consent(true);assert.equal(f.state.consent,true);
  assert.deepEqual(f.counts,{panel:1,perf:0,store:0,perfStops:0,perfDestroys:0,storeDestroys:0,starts:0,stops:0});assert.equal(f.calls.length,0);assert.equal(f.timers.size,0);
  f.controller.dispose();assert.equal(f.events.size,0);assert.equal(f.controller.isOpen,false);
});

test('Start cannot leave resources on rejection or native producer failure and never displays raw errors',async()=>{
  for(const send of [()=>({ok:false,code:'DENIED',error:'PRIVATE_ERROR'}),()=>{throw new Error('PRIVATE_ERROR')}]){
    const f=fixture({send});await f.open();await f.callbacks.start();assert.equal(f.controller.hasCapture,false);assert.equal(f.state.phase,'error');assert.equal(JSON.stringify(f.state).includes('PRIVATE_ERROR'),false);assert.equal(f.timers.size,0);f.controller.dispose();
  }
  const f=fixture({startError:true});await f.open();await f.callbacks.start();assert.equal(f.active,false);assert.equal(f.counts.storeDestroys,1);assert.equal(f.counts.perfDestroys,1);assert.equal(f.state.phase,'error');assert.equal(f.timers.size,0);f.controller.dispose();
});

test('scope loss while stopped rejects OPEN and proactively destroys stale authority on FENCE',async()=>{
  const f=fixture();await f.open();await f.callbacks.start();await f.callbacks.stop();f.context.target={...target,navigationEpoch:1};
  assert.equal((await f.open()).ok,false);assert.equal((await rpc(f,'FENCE')).ok,false);assert.equal(f.controller.hasCapture,false);assert.equal(f.timers.size,0);
});

test('expired stopped authority cannot be fenced when a suspended native timer has not run yet',async()=>{
  const f=fixture();await f.open();await f.callbacks.start();await f.callbacks.stop();f.jump(300000);
  assert.equal((await rpc(f,'REPORT')).ok,false);assert.equal(f.controller.hasCapture,false);assert.equal(f.timers.size,0);
});

test('dispose discards the frozen legacy recorder as well as an active one',async()=>{
  const f=fixture();await f.open();await f.callbacks.start();await f.callbacks.stop();assert.equal(f.counts.stops,1);
  f.controller.dispose();assert.equal(f.counts.stops,2);f.controller.dispose();assert.equal(f.counts.stops,2);
});

test('cleanup still destroys all resources when a native legacy discard adapter throws',async()=>{
  const f=fixture({discardError:true});await f.open();await f.callbacks.start();f.controller.dispose();
  assert.equal(f.controller.isOpen,false);assert.equal(f.counts.perfDestroys,1);assert.equal(f.counts.storeDestroys,1);assert.equal(f.events.size,0);assert.equal(f.timers.size,0);assert.equal(f.calls.at(-1).type,P+'CANCEL');
});

test('source Review retries worker restart only once while retaining the exact source nonce',async()=>{
  const f=fixture({send:msg=>msg.type===P+'COLLECT'?{ok:false,code:'RESTART_REQUIRED'}:{ok:true}});await f.open();await f.callbacks.start();await f.callbacks.consent(true);await f.callbacks.add({}, {intent:'gap',comment:'x'});await f.callbacks.stop();await f.callbacks.review();
  const requests=f.calls.filter(m=>m.type===P+'COLLECT');assert.equal(requests.length,2);assert.deepEqual(requests[0],requests[1]);assert.equal(f.calls.filter(m=>m.type===P+'BIND').length,2);assert.equal(f.state.phase,'stopped');assert.match(f.state.status,/could not/);f.controller.dispose();
});
