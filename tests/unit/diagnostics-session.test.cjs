'use strict';
// MOCKED Chrome transport/collector; real coordinator and held-Promise races.
const {test:nodeTest} = require('node:test');
const test=(name,fn)=>nodeTest(name,{timeout:5000},fn);
const assert = require('node:assert/strict');
const {create} = require('../../extension/diagnostics-session.js');
const prefix = 'JIRA_TRIM_SESSION_';
const token = n => n.toString(16).padStart(32, '0');
const capture = {documentToken:token(1), navigationEpoch:0, recordingToken:token(2)};
const target = {documentToken:capture.documentToken, navigationEpoch:0};
const deferred = () => {let resolve; const promise = new Promise(r=>{resolve=r;}); return {promise,resolve};};
function fixture() {
  const calls = [], notices = [], reviews = [];
  const live = {tab:{id:7,url:'https://jira.example.test/browse/TEST-1',windowId:3},site:{id:'site'}};
  const content = {id:'extension',frameId:0,documentId:'native-document',tab:{id:7},url:live.tab.url};
  const options = {id:'extension',url:'chrome-extension://extension/options.html',tab:{id:1}};
  const state = {ok:true,diagnosticVersion:2,target,recordingToken:capture.recordingToken,phase:'stopped',measurementStopped:true,consent:true,markRevision:1,consentRevision:1,markIds:[1],sourceNonce:token(3)};
  const f = {calls,notices,reviews,live,content,options,state,allowed:true,allowCalls:0};
  const chrome = {
    runtime:{id:'extension',getURL:path=>'chrome-extension://extension/'+path,sendMessage:async m=>{notices.push(m);}},
    tabs:{
      sendMessage:async (id,m,route)=>{
        calls.push({id,m,route});
        if(f.transport)return f.transport(id,m,route);
        if(m.type===prefix+'PROBE')return {ok:true,diagnosticVersion:2,allowed:true,target,editorOpen:false};
        if(m.type===prefix+'OPEN')return {ok:true,diagnosticVersion:2,target};
        if(m.type===prefix+'FENCE')return {...state};
        if(m.type===prefix+'REPORT')return {...state,report:{numeric:17,source:'UNTRUSTED_CONTENT_SOURCE'}};
        return {ok:true};
      },
      update:async (id,patch)=>{calls.push({update:id,patch});},
      create:async info=>{reviews.push(info);return {id:19};}
    },
    windows:{update:async (id,patch)=>{calls.push({window:id,patch});}}
  };
  const collector = {busy:false,collect:async request=>{f.sourceRequest=request;return {status:'complete',files:['TRUSTED_SOURCE']};},cancel:()=>{f.cancelled=(f.cancelled||0)+1;}};
  f.collector=collector; f.chrome=chrome;
  f.session=create(chrome,{
    allowedTab:async id=>{f.allowCalls++;return f.allowed && id===7 ? live : null;},
    collector,
    sanitizeBase:raw=>f.sanitize ? f.sanitize(raw) : ({numeric:raw.numeric}),
    assemble:(base,source)=>{f.assemblies=(f.assemblies||0)+1;f.assembled={base,source};return f.assemble ? f.assemble(base,source) : JSON.stringify({base,source});}
  });
  f.send=(op,fields={},sender=content)=>f.session.handle({type:prefix+op,protocolVersion:2,...fields},sender);
  return f;
}
test('MOCKED BIND requires native top-frame metadata, exact capture, native-document FENCE', async()=>{
  const f=fixture();
  for(const sender of [f.options,{...f.content,frameId:1},{...f.content,documentId:''},{...f.content,url:f.content.url+'#stale'},{...f.content,id:'other'}]) {
    assert.equal((await f.send('BIND',{capture},sender)).ok,false);
  }
  assert.equal((await f.send('BIND',{capture:{...capture,tabId:7}})).code,'INVALID_REQUEST');
  assert.deepEqual(await f.send('BIND',{capture}),{ok:true});
  const fence=f.calls.find(c=>c.m?.type===prefix+'FENCE');
  assert.deepEqual(fence.route,{documentId:f.content.documentId});
  assert.deepEqual(fence.m,{type:prefix+'FENCE',protocolVersion:2,capture});
  assert.deepEqual(await f.send('BIND',{capture}),{ok:true});
  assert.equal((await f.send('BIND',{capture:{...capture,recordingToken:token(99)}})).code,'OWNER_EXISTS');
  assert.equal((await f.send('BIND',{capture},{...f.content,documentId:'other-native'})).code,'OWNER_EXISTS');
  assert.equal(f.sourceRequest,undefined);
});
test('MOCKED pending BIND cannot establish authority after a live URL changed', async()=>{
  const f=fixture(), held=deferred(), entered=deferred();
  f.transport=async (id,m)=>{entered.resolve(); await held.promise; return {...f.state};};
  const binding=f.send('BIND',{capture});
  await entered.promise;
  f.live.tab.url+='?navigated'; held.resolve();
  assert.equal((await binding).code,'TARGET_CHANGED');
});
test('LIFE-01 pending admission is authenticated synchronously before the first BIND await',async()=>{
  const f=fixture(),pending=f.send('BIND',{capture});
  const rejections=[
    [{capture},f.options,'INVALID_SENDER'],
    [{capture},{...f.content,documentId:'other-native'},'TARGET_CHANGED'],
    [{capture},{...f.content,tab:{id:8}},'TARGET_CHANGED'],
    [{capture},{...f.content,url:f.content.url+'#other'},'TARGET_CHANGED'],
    [{capture:{...capture,documentToken:token(99)}},f.content,'TARGET_CHANGED'],
    [{capture:{...capture,navigationEpoch:1}},f.content,'TARGET_CHANGED'],
    [{capture:{...capture,recordingToken:token(99)}},f.content,'TARGET_CHANGED']
  ].map(([fields,actor,code])=>({reply:f.send('CANCEL',fields,actor),code}));
  // Every cancellation above runs before the first BIND continuation.
  assert.equal(f.cancelled,undefined);
  for(const {reply,code} of rejections)assert.equal((await reply).code,code);
  assert.deepEqual(await pending,{ok:true});
  f.session.invalidate();
  const initial=f.send('BIND',{capture});
  const cancelling=f.send('CANCEL',{capture});
  assert.equal(f.cancelled,2,'authenticated CANCEL revokes pending generation before caller awaits');
  assert.deepEqual(await cancelling,{ok:true});
  assert.equal((await initial).code,'TARGET_CHANGED');
  assert.deepEqual(await f.send('BIND',{capture}),{ok:true});
});
test('LIFE-01 held old BIND cannot install ownership or clear replacement admission after authenticated Close',async()=>{
  const f=fixture(),enteredOld=deferred(),heldOld=deferred(),enteredNew=deferred(),heldNew=deferred();
  const next={...capture,recordingToken:token(88)},oldState={...f.state};let count=0;
  f.transport=async(id,m)=>{
    if(m.type===prefix+'FENCE' && ++count===1){enteredOld.resolve();await heldOld.promise;return oldState;}
    if(m.type===prefix+'FENCE' && count===2){enteredNew.resolve();await heldNew.promise;}
    return {...f.state};
  };
  const old=f.send('BIND',{capture});await enteredOld.promise;
  assert.equal((await f.send('CANCEL',{capture},{...f.content,documentId:'other-document'})).code,'TARGET_CHANGED');
  assert.equal((await f.send('BIND',{capture})).code,'BUSY');
  const cancelling=f.send('CANCEL',{capture});assert.equal(f.cancelled,1);assert.deepEqual(await cancelling,{ok:true});
  f.state.recordingToken=next.recordingToken;
  const replacement=f.send('BIND',{capture:next});
  assert.equal(await Promise.race([enteredNew.promise.then(()=>'entered'),replacement.then(r=>r.code)]),'entered');
  heldOld.resolve();assert.equal((await old).code,'TARGET_CHANGED');
  assert.equal((await f.send('BIND',{capture:next})).code,'BUSY','old finally cannot clear replacement proof lock');
  assert.equal((await f.send('CANCEL',{capture})).code,'TARGET_CHANGED','old capture cannot cancel pending replacement');
  heldNew.resolve();assert.deepEqual(await replacement,{ok:true});
  assert.equal((await f.send('CANCEL',{capture})).code,'TARGET_CHANGED');
  assert.deepEqual(await f.send('BIND',{capture:next}),{ok:true});
});
test('LIFE-01 admission retains exact native actor and capture copies across the first await',async()=>{
  const f=fixture(),tuple={...capture},actor={...f.content,tab:{...f.content.tab}};
  const binding=f.send('BIND',{capture:tuple},actor);
  tuple.documentToken=token(99);tuple.navigationEpoch=99;tuple.recordingToken=token(99);
  actor.tab.id=8;actor.documentId='mutated-native';actor.url+='#mutated';
  assert.deepEqual(await binding,{ok:true});
  const fence=f.calls.find(c=>c.m?.type===prefix+'FENCE');
  assert.deepEqual(fence.m.capture,capture);assert.deepEqual(fence.route,{documentId:f.content.documentId});
  assert.equal((await f.send('CANCEL',{capture:tuple},actor)).code,'TARGET_CHANGED');
  assert.deepEqual(await f.send('CANCEL',{capture}),{ok:true});
});
test('MOCKED CANCEL validates exact owner synchronously and never clears a replacement on late work', async()=>{
  const f=fixture(); await f.send('BIND',{capture});
  assert.equal((await f.send('CANCEL',{capture},f.options)).code,'INVALID_SENDER');
  assert.equal((await f.send('CANCEL',{capture:{...capture,recordingToken:token(99)}})).code,'TARGET_CHANGED');
  assert.equal(f.cancelled,undefined);
  const cancelled=f.send('CANCEL',{capture});
  assert.equal(f.cancelled,1,'cancel must happen before caller awaits');
  assert.deepEqual(await cancelled,{ok:true});
  const next={...capture,recordingToken:token(12)}; f.state.recordingToken=next.recordingToken;
  assert.deepEqual(await f.send('BIND',{capture:next}),{ok:true});
  assert.equal((await f.send('CANCEL',{capture})).code,'TARGET_CHANGED');
  assert.deepEqual(await f.send('BIND',{capture:next}),{ok:true});
});
test('MOCKED immediate native invalidation fences a held BIND without queueing', async()=>{
  const f=fixture(), held=deferred(), entered=deferred();
  f.transport=async ()=>{entered.resolve(); await held.promise; return {...f.state};};
  const binding=f.send('BIND',{capture}); await entered.promise;
  f.session.onTabUpdated(8,{status:'loading'});
  assert.equal(f.cancelled,undefined);
  f.session.onTabUpdated(7,{status:'loading'});
  assert.equal(f.cancelled,1);
  held.resolve(); assert.equal((await binding).ok,false);
  f.transport=null;
  const next={...capture,recordingToken:token(12)}; f.state.recordingToken=next.recordingToken;
  assert.deepEqual(await f.send('BIND',{capture:next}),{ok:true});
  for(const event of ['onPermissionRemoved','onConfigChanged']) {
    f.session[event](); assert.equal((await f.send('CANCEL',{capture:next})).code,'RESTART_REQUIRED');
    assert.deepEqual(await f.send('BIND',{capture:next}),{ok:true});
  }
  f.session.onTabRemoved(7);
  assert.equal((await f.send('CANCEL',{capture:next})).code,'RESTART_REQUIRED');
});
const collectFields = () => ({capture:{...capture},nonce:token(3),markRevision:1,consentRevision:1,markIds:[1]});
test('MOCKED COLLECT freezes sanitized base plus trusted source privately, opening only extension review', async()=>{
  const f=fixture();
  assert.equal((await f.send('COLLECT',collectFields())).code,'RESTART_REQUIRED');
  await f.send('BIND',{capture});
  assert.deepEqual(await f.send('COLLECT',{...collectFields(),report:{source:'ATTACK'}}),{ok:true,reviewOpened:true});
  assert.deepEqual(f.sourceRequest,{tabId:7,documentId:f.content.documentId,...capture,nonce:token(3),markRevision:1,consentRevision:1,markIds:[1]});
  assert.equal(f.assemblies,1);
  assert.match(f.reviews[0].url,/^chrome-extension:\/\/extension\/diagnostics-review\.html\?id=[a-f0-9]{32}$/);
  const report=f.calls.find(c=>c.m?.type===prefix+'REPORT');
  assert.deepEqual(report.route,{documentId:f.content.documentId});
  assert.deepEqual(report.m.capture,capture);
  assert.equal(f.notices.some(n=>JSON.stringify(n).includes('TRUSTED_SOURCE')),false);
});
test('MOCKED COLLECT refuses live consent/measurement/revision/nonce/mark mismatch before source work', async()=>{
  for(const patch of [{consent:false},{measurementStopped:false},{phase:'recording'},{markRevision:2},{consentRevision:2},{sourceNonce:token(9)},{markIds:[2]}]) {
    const f=fixture();await f.send('BIND',{capture});Object.assign(f.state,patch);
    assert.equal((await f.send('COLLECT',collectFields())).code,'TARGET_CHANGED');
    assert.equal(f.sourceRequest,undefined);assert.equal(f.reviews.length,0);
  }
});
test('MOCKED authorize gates exact in-flight request with fresh native fences, including held invalidation', async()=>{
  const f=fixture(), source=deferred(), entered=deferred(); await f.send('BIND',{capture});
  f.collector.collect=async req=>{f.sourceRequest=req;entered.resolve();return source.promise;};
  const collecting=f.send('COLLECT',collectFields());await entered.promise;
  assert.equal(await f.session.authorize(f.sourceRequest),true);
  const before=f.calls.length;
  assert.equal(await f.session.authorize({...f.sourceRequest,documentId:'other'}),false);
  assert.equal(await f.session.authorize({...f.sourceRequest,rawSource:'ATTACK'}),false);
  assert.equal(f.calls.length,before);
  const fence=deferred(), atFence=deferred();
  f.transport=async ()=>{atFence.resolve();await fence.promise;return {...f.state};};
  const checking=f.session.authorize(f.sourceRequest);await atFence.promise;
  f.session.onPermissionRemoved();assert.equal(f.cancelled,1);
  fence.resolve();assert.equal(await checking,false);
  source.resolve({files:['STALE_SOURCE']});assert.equal((await collecting).ok,false);
  assert.equal(f.reviews.length,0);assert.equal(f.assemblies,undefined);
});
test('MOCKED held source cancellation cannot publish or clear a replacement; pending cleanup blocks new COLLECT', async()=>{
  const f=fixture(), source=deferred(), entered=deferred(); await f.send('BIND',{capture});
  f.collector.collect=async req=>{f.sourceRequest=req;entered.resolve();return source.promise;};
  const old=f.send('COLLECT',collectFields());await entered.promise;
  assert.equal((await f.send('COLLECT',collectFields())).code,'BUSY');
  const cancelling=f.send('CANCEL',{capture});assert.equal(f.cancelled,1);await cancelling;
  const next={...capture,recordingToken:token(88)}; f.state.recordingToken=next.recordingToken;
  assert.deepEqual(await f.send('BIND',{capture:next}),{ok:true});
  assert.equal((await f.send('COLLECT',{...collectFields(),capture:next})).code,'BUSY');
  source.resolve({files:['STALE_SOURCE']});assert.equal((await old).code,'TARGET_CHANGED');
  assert.equal(f.reviews.length,0);
  f.collector.busy=true;
  assert.equal((await f.send('COLLECT',{...collectFields(),capture:next})).code,'BUSY');
  f.collector.busy=false; f.collector.collect=async()=>({status:'complete',files:[]});
  assert.deepEqual(await f.send('COLLECT',{...collectFields(),capture:next}),{ok:true,reviewOpened:true});
  assert.equal(f.reviews.length,1);
});
test('MOCKED immediate failed source stays private during pending/failed cleanup; retry only after actual drain', async()=>{
  for(const code of ['PAUSED','CLEANUP_FAILED']) {
    const f=fixture(),drained=deferred();await f.send('BIND',{capture});let collections=0;
    drained.promise.then(()=>{f.collector.busy=false;});
    const raw='UNVERIFIED_RAW_SOURCE';
    f.collector.collect=async request=>{
      collections++;f.sourceRequest=request;f.collector.busy=true;
      return {ok:false,code,phase:'post-recording',durationMs:1,items:[{id:1,code:raw,bytes:Buffer.byteLength(raw),links:[]}],omissions:[],truncated:false};
    };
    const result=await f.send('COLLECT',collectFields());
    assert.equal(result.code,'SOURCE_CLEANUP_PENDING');assert.equal(result.ok,false);
    assert.equal(f.collector.busy,true,'collect result is settled but native effects remain held');
    assert.equal(f.assemblies,undefined);assert.equal(f.reviews.length,0);assert.equal(collections,1);
    assert.equal(JSON.stringify(result).includes(raw),false);assert.equal(f.cancelled,undefined);
    assert.equal(await f.session.authorize(f.sourceRequest),false);
    const artifactToken=token(90),actor={...f.options,frameId:0,tab:{id:19},documentId:'native-review',url:f.chrome.runtime.getURL('diagnostics-review.html')+'?id='+artifactToken};
    const read=await f.send('READ_REVIEW',{artifactToken},actor);
    assert.equal(read.code,'RESTART_REQUIRED');assert.equal(read.serialized,undefined);
    assert.equal((await f.send('COLLECT',collectFields())).code,'BUSY');assert.equal(collections,1);
    assert.deepEqual(await f.send('BIND',{capture}),{ok:true},'cleanup gate must retain the current capture');
    if(code==='CLEANUP_FAILED') {
      assert.equal((await f.send('PREVIEW',previewFields())).code,'BUSY');
      assert.equal((await f.send('COLLECT',collectFields())).code,'BUSY');
      assert.equal(f.collector.busy,true);assert.equal(collections,1);assert.equal(f.reviews.length,0);
      continue; // Failed native cleanup stays held; do not pretend it detached.
    }
    drained.resolve();await drained.promise;
    assert.equal(f.collector.busy,false);assert.equal(collections,1,'cleanup completion must not auto-collect or auto-attach');
    const success={ok:true,phase:'post-recording',durationMs:1,items:[],omissions:[],truncated:false};
    f.collector.collect=async request=>{collections++;f.sourceRequest=request;return success;};
    f.state.sourceNonce=token(4);
    assert.deepEqual(await f.send('COLLECT',{...collectFields(),nonce:token(4)}),{ok:true,reviewOpened:true});
    assert.equal(collections,2);assert.equal(f.assemblies,1);assert.equal(f.reviews.length,1);
    const retried=await f.send('READ_REVIEW',{artifactToken:reviewToken(f)},reviewActor(f));
    assert.equal(retried.ok,true);assert.deepEqual(JSON.parse(retried.serialized).source,success);
    assert.equal(retried.serialized.includes(raw),false);
  }
});
test('MOCKED final publication checks cleanup again after a held native FENCE for both COLLECT and PREVIEW', async()=>{
  for(const operation of ['COLLECT','PREVIEW']) {
    const f=fixture(),entered=deferred(),held=deferred();let ready=false;
    if(operation==='PREVIEW') {f.state.markIds=[];f.state.consent=false;}
    await f.send('BIND',{capture});
    f.collector.collect=async()=>{ready=true;return {ok:true,phase:'post-recording',durationMs:1,items:[],omissions:[],truncated:false};};
    f.transport=async(id,message)=>{
      if(message.type===prefix+'REPORT') {
        if(operation==='PREVIEW')ready=true;
        return {...f.state,report:{numeric:17}};
      }
      if(message.type===prefix+'FENCE' && ready) {entered.resolve();await held.promise;}
      return {...f.state};
    };
    const publishing=f.send(operation,operation==='COLLECT'?collectFields():previewFields());
    await entered.promise;f.collector.busy=true;held.resolve();
    assert.equal((await publishing).code,'SOURCE_CLEANUP_PENDING');
    assert.equal(f.reviews.length,0);assert.equal(f.assemblies,undefined);
    assert.deepEqual(await f.send('BIND',{capture}),{ok:true});
  }
});
function reviewActor(f,index=0) {return {id:'extension',frameId:0,tab:{id:19},documentId:'review-document',url:f.reviews[index].url};}
function reviewToken(f,index=0) {return new URL(f.reviews[index].url).searchParams.get('id');}
test('MOCKED READ_REVIEW discloses immutable exact bytes only to one native extension review document', async()=>{
  const f=fixture();await f.send('BIND',{capture});await f.send('COLLECT',collectFields());
  const artifactToken=reviewToken(f), actor=reviewActor(f);
  for(const sender of [f.content,f.options,{...actor,url:actor.url+'&extra=x'},{...actor,frameId:1},{...actor,documentId:''},{...actor,id:'other'}]) {
    assert.equal((await f.send('READ_REVIEW',{artifactToken},sender)).code,'INVALID_SENDER');
  }
  assert.equal((await f.send('READ_REVIEW',{artifactToken:token(99)},actor)).ok,false);
  delete f.state.sourceNonce;
  const read=await f.send('READ_REVIEW',{artifactToken},actor);
  assert.equal(read.ok,true);assert.equal(read.artifactToken,artifactToken);
  assert.equal(read.ownerTabId,7,'native owner tab is private control metadata, not report data');
  assert.deepEqual(Object.keys(read.capture).sort(),['artifactGeneration','consentRevision','documentToken','markRevision','navigationEpoch','recordingToken']);
  assert.equal(Object.hasOwn(read.capture,'ownerTabId'),false);
  assert.deepEqual(JSON.parse(read.serialized),{base:{numeric:17},source:{status:'complete',files:['TRUSTED_SOURCE']}});
  assert.equal(read.serialized.includes('UNTRUSTED_CONTENT_SOURCE'),false);
  assert.equal(JSON.stringify(read.capture).includes('jira.example'),false);
  assert.equal((await f.send('READ_REVIEW',{artifactToken},{...actor,documentId:'another-review'})).code,'INVALID_SENDER');
  assert.equal((await f.send('READ_REVIEW',{artifactToken},actor)).serialized,read.serialized);
  assert.equal(f.assemblies,1);
});
test('MOCKED page READ can bind before held native tabs.create response resolves', async()=>{
  const f=fixture(), creating=deferred(), created=deferred();await f.send('BIND',{capture});
  f.chrome.tabs.create=async info=>{f.reviews.push(info);creating.resolve();return created.promise;};
  const collection=f.send('COLLECT',collectFields());await creating.promise;
  assert.equal(await f.session.authorize(f.sourceRequest),false,'source authority ends before review tab creation completes');
  const read=await f.send('READ_REVIEW',{artifactToken:reviewToken(f)},reviewActor(f));
  assert.equal(read.ok,true);
  created.resolve({id:19});assert.equal((await collection).ok,true);
});
test('MOCKED READ_ACK drops cache but preserves exact review-only download authority until CLOSE', async()=>{
  const f=fixture();await f.send('BIND',{capture});await f.send('COLLECT',collectFields());
  const actor=reviewActor(f), artifactToken=reviewToken(f);
  assert.equal((await f.send('DOWNLOAD_FENCE',{artifactToken,capture},actor)).ok,false);
  const read=await f.send('READ_REVIEW',{artifactToken},actor), handle={artifactToken,capture:read.capture};
  assert.deepEqual(await f.send('READ_ACK',handle,actor),{ok:true});
  assert.equal((await f.send('READ_REVIEW',{artifactToken},actor)).code,'CACHE_RELEASED');
  delete f.state.sourceNonce;
  for(const op of ['DOWNLOAD_FENCE','REVIEW_PING']) {
    assert.deepEqual(await f.send(op,handle,actor),{ok:true});
    assert.equal((await f.send(op,{...handle,capture:{...handle.capture,markRevision:99}},actor)).code,'TARGET_CHANGED');
    assert.equal((await f.send(op,handle,{...actor,tab:{id:20}})).code,'INVALID_SENDER');
    assert.equal((await f.send(op,handle,f.content)).code,'INVALID_SENDER');
  }
  assert.deepEqual(await f.send('REVIEW_CLOSE',handle,actor),{ok:true});
  assert.equal((await f.send('DOWNLOAD_FENCE',handle,actor)).code,'RESTART_REQUIRED');
  assert.deepEqual(await f.send('BIND',{capture}),{ok:true},'review close must retain content capture');
  assert.equal(f.assemblies,1);assert.equal(f.cancelled,undefined);
});
test('MOCKED changed revision invalidates review bytes and broadcasts no report/source', async()=>{
  const f=fixture();await f.send('BIND',{capture});await f.send('COLLECT',collectFields());
  const actor=reviewActor(f), artifactToken=reviewToken(f),read=await f.send('READ_REVIEW',{artifactToken},actor);
  f.state.consentRevision++;
  assert.equal((await f.send('DOWNLOAD_FENCE',{artifactToken,capture:read.capture},actor)).code,'TARGET_CHANGED');
  assert.equal((await f.send('READ_REVIEW',{artifactToken},actor)).code,'RESTART_REQUIRED');
  assert.deepEqual(f.notices.at(-1),{type:prefix+'INVALIDATED',protocolVersion:2,artifactToken,code:'TARGET_CHANGED'});
  const restarted=fixture();
  assert.equal((await restarted.send('DOWNLOAD_FENCE',{artifactToken,capture:read.capture},actor)).code,'RESTART_REQUIRED');
  assert.equal((await restarted.send('BIND',{capture},actor)).code,'INVALID_SENDER');
});
test('MOCKED new collection revokes prior artifact even at identical revisions', async()=>{
  const f=fixture();await f.send('BIND',{capture});await f.send('COLLECT',collectFields());
  const actor=reviewActor(f),artifactToken=reviewToken(f),read=await f.send('READ_REVIEW',{artifactToken},actor);
  await f.send('COLLECT',collectFields());
  assert.notEqual(reviewToken(f,1),artifactToken);
  assert.equal((await f.send('DOWNLOAD_FENCE',{artifactToken,capture:read.capture},actor)).ok,false);
  assert.equal(f.notices.at(-1).code,'REPLACED');
  assert.equal((await f.send('READ_REVIEW',{artifactToken:reviewToken(f,1)},reviewActor(f,1))).ok,true);
});
test('MOCKED pending collector.cancel cleanup remains BUSY even without a collector busy property', async()=>{
  const f=fixture(), cleanup=deferred();delete f.collector.busy;
  f.collector.cancel=()=>cleanup.promise;
  await f.send('BIND',{capture});await f.send('CANCEL',{capture});
  const next={...capture,recordingToken:token(77)};f.state.recordingToken=next.recordingToken;
  await f.send('BIND',{capture:next});
  assert.equal((await f.send('COLLECT',{...collectFields(),capture:next})).code,'BUSY');
  cleanup.resolve();await Promise.resolve();
  assert.equal((await f.send('COLLECT',{...collectFields(),capture:next})).ok,true);
});
test('MOCKED failed review tab creation revokes cached artifact without leaking error text', async()=>{
  const f=fixture();await f.send('BIND',{capture});
  f.chrome.tabs.create=async info=>{f.reviews.push(info);throw new Error('PRIVATE_CHROME_ERROR');};
  const result=await f.send('COLLECT',collectFields());assert.equal(result.ok,false);
  assert.equal(JSON.stringify(result).includes('PRIVATE_CHROME_ERROR'),false);
  assert.equal((await f.send('READ_REVIEW',{artifactToken:reviewToken(f)},reviewActor(f))).code,'RESTART_REQUIRED');
  assert.equal(f.notices.at(-1).code,'REVIEW_UNAVAILABLE');
});
test('MOCKED cache TTL is enforced by elapsed time even before a delayed timeout callback', async t=>{
  t.mock.timers.enable({apis:['Date'],now:100000});
  const f=fixture();await f.send('BIND',{capture});await f.send('COLLECT',collectFields());
  t.mock.timers.tick(60000);
  assert.equal((await f.send('READ_REVIEW',{artifactToken:reviewToken(f)},reviewActor(f))).code,'RESTART_REQUIRED');
  assert.equal(f.notices.at(-1).code,'EXPIRED');
  assert.deepEqual(await f.send('BIND',{capture}),{ok:true},'cache expiry is not capture expiry');
  f.session.invalidate();
});
test('MOCKED active capture lifetime is absolute five minutes and PING or duplicate BIND cannot extend it', async t=>{
  t.mock.timers.enable({apis:['Date'],now:100000});
  const f=fixture();await f.send('BIND',{capture});await f.send('COLLECT',collectFields());
  const actor=reviewActor(f),artifactToken=reviewToken(f),read=await f.send('READ_REVIEW',{artifactToken},actor), handle={artifactToken,capture:read.capture};
  await f.send('READ_ACK',handle,actor);
  t.mock.timers.tick(299999);
  assert.deepEqual(await f.send('BIND',{capture}),{ok:true});
  assert.deepEqual(await f.send('REVIEW_PING',handle,actor),{ok:true});
  t.mock.timers.tick(1);
  assert.equal((await f.send('REVIEW_PING',handle,actor)).code,'RESTART_REQUIRED');
  assert.equal(f.cancelled,1);assert.equal(f.notices.at(-1).code,'EXPIRED');
});
test('MOCKED unavailable source produces a typed omission, including a missing collector result', async()=>{
  for(const mode of ['reject','missing']) {
    const f=fixture();await f.send('BIND',{capture});
    f.collector.collect=async()=>{if(mode==='reject')throw new Error('PRIVATE_DEBUGGER_ERROR');};
    assert.deepEqual(await f.send('COLLECT',collectFields()),{ok:true,reviewOpened:true});
    const read=await f.send('READ_REVIEW',{artifactToken:reviewToken(f)},reviewActor(f));
    assert.deepEqual(JSON.parse(read.serialized),{base:{numeric:17},source:{status:'unavailable',omissions:[{code:'SOURCE_UNAVAILABLE'}]}});
  }
});
test('MOCKED invalidation codes stay typed; same-URL non-navigation events leave ownership intact', async()=>{
  const f=fixture();await f.send('BIND',{capture});await f.send('COLLECT',collectFields());
  f.session.onTabUpdated(7,{url:f.live.tab.url});
  assert.equal(f.cancelled,undefined);
  f.session.invalidate('PRIVATE_ERROR_TEXT');
  assert.equal(f.notices.at(-1).code,'INVALIDATED');
});
test('MOCKED serialized artifacts obey exact UTF-8 byte budget and are never regenerated for download', async()=>{
  for(const [text,ok] of [['"'+'a'.repeat(11999998)+'"',true],['"'+'é'.repeat(6000000)+'"',false]]) {
    const f=fixture();await f.send('BIND',{capture});f.assemble=()=>text;
    const result=await f.send('COLLECT',collectFields());
    assert.equal(result.ok,ok);
    if(ok) {
      const actor=reviewActor(f),artifactToken=reviewToken(f),read=await f.send('READ_REVIEW',{artifactToken},actor);
      assert.equal(read.serialized,text);
      assert.deepEqual(await f.send('DOWNLOAD_FENCE',{artifactToken,capture:read.capture},actor),{ok:true});
    } else {assert.equal(result.code,'ARTIFACT_TOO_LARGE');assert.equal(f.reviews.length,0);}
    assert.equal(f.assemblies,1);f.session.invalidate();
  }
});
test('MOCKED first READ must match the native-created review tab when its response is already known', async()=>{
  const f=fixture();await f.send('BIND',{capture});await f.send('COLLECT',collectFields());
  const artifactToken=reviewToken(f),actor=reviewActor(f);
  assert.equal((await f.send('READ_REVIEW',{artifactToken},{...actor,tab:{id:20}})).code,'INVALID_SENDER');
  assert.equal((await f.send('READ_REVIEW',{artifactToken},actor)).ok,true);
  f.session.onTabRemoved(19);
  assert.equal((await f.send('DOWNLOAD_FENCE',{artifactToken,capture},actor)).code,'RESTART_REQUIRED');
  assert.deepEqual(await f.send('BIND',{capture}),{ok:true});
});
test('MOCKED held old READ never discloses bytes or invalidates a replacement review', async()=>{
  const f=fixture();await f.send('BIND',{capture});await f.send('COLLECT',collectFields());
  const oldActor=reviewActor(f),oldToken=reviewToken(f),entered=deferred(),held=deferred(),oldState={...f.state};
  f.transport=async()=>{entered.resolve();await held.promise;return oldState;};
  const reading=f.send('READ_REVIEW',{artifactToken:oldToken},oldActor);await entered.promise;
  f.session.invalidate('TARGET_CHANGED');f.transport=null;
  const next={...capture,recordingToken:token(44)};f.state.recordingToken=next.recordingToken;
  await f.send('BIND',{capture:next});await f.send('COLLECT',{...collectFields(),capture:next});
  const notices=f.notices.length;
  held.resolve();const stale=await reading;assert.equal(stale.ok,false);assert.equal(stale.serialized,undefined);
  assert.equal(f.notices.length,notices,'late read may not invalidate new artifact');
  const actor=reviewActor(f,1),artifactToken=reviewToken(f,1),read=await f.send('READ_REVIEW',{artifactToken},actor);
  assert.equal(read.ok,true);assert.equal(read.capture.recordingToken,next.recordingToken);
  assert.deepEqual(await f.send('DOWNLOAD_FENCE',{artifactToken,capture:read.capture},actor),{ok:true});
});
test('MOCKED held REPORT is canceled before privileged source collection and leaves new owner intact', async()=>{
  const f=fixture();await f.send('BIND',{capture});const held=deferred(),entered=deferred(),oldState={...f.state};
  f.transport=async(id,m)=>{
    if(m.type===prefix+'REPORT') {entered.resolve();await held.promise;return {...oldState,report:{numeric:17}};}
    return {...f.state};
  };
  const reporting=f.send('COLLECT',collectFields());await entered.promise;
  await f.send('CANCEL',{capture});
  const next={...capture,recordingToken:token(45)};f.state.recordingToken=next.recordingToken;
  assert.deepEqual(await f.send('BIND',{capture:next}),{ok:true});
  held.resolve();assert.equal((await reporting).code,'TARGET_CHANGED');
  assert.equal(f.sourceRequest,undefined);assert.equal(f.reviews.length,0);
  assert.deepEqual(await f.send('BIND',{capture:next}),{ok:true});
});
test('MOCKED native FENCE target token, epoch and recording token compare exactly', async()=>{
  for(const patch of [{target:{...target,documentToken:token(8)}},{target:{...target,navigationEpoch:1}},{recordingToken:token(8)},{diagnosticVersion:1}]) {
    const f=fixture();Object.assign(f.state,patch);
    assert.equal((await f.send('BIND',{capture})).code,'TARGET_CHANGED');
    assert.equal((await f.send('COLLECT',collectFields())).code,'RESTART_REQUIRED');
  }
});
test('MOCKED legacy handles and source requests cannot recover a fresh worker owner', async()=>{
  const f=fixture();
  assert.equal((await f.send('BIND',{capture:{tabId:7,target,recordingToken:capture.recordingToken}})).code,'INVALID_REQUEST');
  assert.equal(await f.session.authorize({tabId:7,documentId:f.content.documentId,...capture,...collectFields()}),false);
  assert.equal((await f.session.handle({type:'JIRA_TRIM_DIAGNOSTICS_START',protocolVersion:2},f.options)).code,'UNKNOWN_REQUEST');
  assert.equal((await f.session.handle({type:prefix+'BIND',protocolVersion:1,capture},f.content)).code,'UPGRADE_REQUIRED');
  assert.equal(f.calls.length,0);
});
test('MOCKED positive numeric mark identities pass unchanged from native FENCE to source collector', async()=>{
  const f=fixture();f.state.markIds=[1,2];
  assert.deepEqual(await f.send('BIND',{capture}),{ok:true});
  assert.deepEqual(await f.send('COLLECT',{...collectFields(),markIds:[1,2]}),{ok:true,reviewOpened:true});
  assert.deepEqual(f.sourceRequest.markIds,[1,2]);
  assert.equal(Object.isFrozen(f.sourceRequest.markIds),true);
});
test('MOCKED mark identities reject strings, fractional, unsafe and out-of-bound tokens without normalization', async()=>{
  for(const markIds of [['1'],['mark-1'],[1.5],[0],[-1],[1000000001],[Number.MAX_SAFE_INTEGER+1],[1,1],[1,2,3,4,5,6,7,8,9]]) {
    const f=fixture();await f.send('BIND',{capture});
    assert.equal((await f.send('COLLECT',{...collectFields(),markIds})).code,'INVALID_REQUEST',JSON.stringify(markIds));
    assert.equal(f.sourceRequest,undefined);assert.equal(f.reviews.length,0);
    await f.send('CANCEL',{capture});f.state.markIds=markIds;
    assert.equal((await f.send('BIND',{capture})).code,'TARGET_CHANGED','native FENCE also rejects malformed IDs');
  }
  const f=fixture();f.state.markIds=[1000000000];await f.send('BIND',{capture});
  assert.equal((await f.send('COLLECT',{...collectFields(),markIds:[1000000000]})).ok,true);
  assert.deepEqual(f.sourceRequest.markIds,[1000000000]);
});
const previewFields=()=>({capture:{...capture},markRevision:1,consentRevision:1});
test('MOCKED PREVIEW privately freezes metrics-only capture without consent, nonce or source authority', async()=>{
  const f=fixture();f.state.markIds=[];f.state.consent=false;delete f.state.sourceNonce;
  assert.equal((await f.send('PREVIEW',previewFields())).code,'RESTART_REQUIRED');
  assert.deepEqual(await f.send('BIND',{capture}),{ok:true});
  f.collector.collect=()=>{assert.fail('PREVIEW must never call collector.collect');};
  assert.deepEqual(await f.send('PREVIEW',previewFields()),{ok:true,reviewOpened:true});
  assert.equal(f.sourceRequest,undefined);
  assert.equal(await f.session.authorize({tabId:7,documentId:f.content.documentId,...capture,nonce:token(3),markRevision:1,consentRevision:1,markIds:[]}),false);
  const actor=reviewActor(f),artifactToken=reviewToken(f),read=await f.send('READ_REVIEW',{artifactToken},actor);
  assert.equal(read.ok,true);assert.equal(read.ownerTabId,7);
  assert.deepEqual(JSON.parse(read.serialized),{base:{numeric:17},source:{status:'not-requested',items:[],omissions:[]}});
  assert.equal(read.serialized.includes('UNTRUSTED_CONTENT_SOURCE'),false);
  const handle={artifactToken,capture:read.capture};
  assert.deepEqual(await f.send('READ_ACK',handle,actor),{ok:true});
  assert.deepEqual(await f.send('REVIEW_PING',handle,actor),{ok:true});
  assert.deepEqual(await f.send('DOWNLOAD_FENCE',handle,actor),{ok:true});
  assert.equal(f.assemblies,1);assert.equal(f.cancelled,undefined);
  assert.deepEqual(await f.send('REVIEW_CLOSE',handle,actor),{ok:true});
});
test('MOCKED PREVIEW accepts only owner capture and exact revision-only request, never nonce/mark/report input', async()=>{
  const f=fixture();f.state.markIds=[];f.state.consent=false;delete f.state.sourceNonce;
  await f.send('BIND',{capture});
  for(const extra of [{nonce:token(3)},{markIds:[]},{report:{numeric:999,source:'ATTACK'}},{consent:false}]) {
    assert.equal((await f.send('PREVIEW',{...previewFields(),...extra})).code,'INVALID_REQUEST');
  }
  for(const fields of [{...previewFields(),markRevision:undefined},{...previewFields(),consentRevision:1.5}]) {
    assert.equal((await f.send('PREVIEW',fields)).code,'INVALID_REQUEST');
  }
  assert.equal((await f.send('PREVIEW',previewFields(),f.options)).code,'INVALID_SENDER');
  assert.equal((await f.send('PREVIEW',previewFields(),{...f.content,documentId:'another-native-doc'})).code,'TARGET_CHANGED');
  assert.equal((await f.send('PREVIEW',{...previewFields(),capture:{...capture,recordingToken:token(99)}})).code,'TARGET_CHANGED');
  assert.equal((await f.send('COLLECT',{...collectFields(),markIds:[]})).code,'TARGET_CHANGED');
  const noNonce={...collectFields(),markIds:[]};delete noNonce.nonce;
  assert.equal((await f.send('COLLECT',noNonce)).code,'INVALID_REQUEST');
  assert.equal(f.sourceRequest,undefined);assert.equal(f.reviews.length,0);
});
test('MOCKED PREVIEW refuses nonempty native marks and stale measurement/revisions before reading base', async()=>{
  for(const patch of [{markIds:[1]},{phase:'recording'},{measurementStopped:false},{markRevision:2},{consentRevision:2}]) {
    const f=fixture();f.state.markIds=[];f.state.consent=false;await f.send('BIND',{capture});Object.assign(f.state,patch);
    assert.equal((await f.send('PREVIEW',previewFields())).code,'TARGET_CHANGED');
    assert.equal(f.calls.some(c=>c.m?.type===prefix+'REPORT'),false);
    assert.equal(f.sourceRequest,undefined);assert.equal(f.reviews.length,0);
  }
});
test('MOCKED PREVIEW binds either original consent value and rejects changed consent even without a revision bump', async()=>{
  for(const consent of [false,true]) {
    const f=fixture();f.state.markIds=[];f.state.consent=consent;delete f.state.sourceNonce;
    await f.send('BIND',{capture});assert.deepEqual(await f.send('PREVIEW',previewFields()),{ok:true,reviewOpened:true});
    const actor=reviewActor(f),artifactToken=reviewToken(f),read=await f.send('READ_REVIEW',{artifactToken},actor);
    assert.equal(read.ok,true);const handle={artifactToken,capture:read.capture};
    await f.send('READ_ACK',handle,actor);assert.deepEqual(await f.send('DOWNLOAD_FENCE',handle,actor),{ok:true});
    f.state.consent=!consent;
    assert.equal((await f.send('REVIEW_PING',handle,actor)).code,'TARGET_CHANGED');
    assert.equal((await f.send('DOWNLOAD_FENCE',handle,actor)).code,'RESTART_REQUIRED');
    assert.equal(f.notices.at(-1).code,'TARGET_CHANGED');assert.equal(f.sourceRequest,undefined);
  }
});
test('MOCKED PREVIEW review loses authority on marks, revision, owner native document or permission changes', async()=>{
  for(const change of [f=>{f.state.markIds=[1];},f=>{f.state.markRevision++;},f=>{f.state.consentRevision++;},f=>{f.state.target={...target,documentToken:token(12)};},f=>{f.allowed=false;}]) {
    const f=fixture();f.state.markIds=[];f.state.consent=false;await f.send('BIND',{capture});await f.send('PREVIEW',previewFields());
    const actor=reviewActor(f),artifactToken=reviewToken(f),read=await f.send('READ_REVIEW',{artifactToken},actor);
    assert.equal(read.ok,true);change(f);
    assert.equal((await f.send('DOWNLOAD_FENCE',{artifactToken,capture:read.capture},actor)).code,'TARGET_CHANGED');
    assert.equal(f.sourceRequest,undefined);assert.equal(f.assemblies,1);assert.equal(f.notices.at(-1).artifactToken,artifactToken);
  }
});
test('MOCKED held PREVIEW REPORT rechecks consent, empty marks, revisions and site before publishing', async()=>{
  for(const change of [f=>{f.state.consent=true;},f=>{f.state.markIds=[1];},f=>{f.state.markRevision++;},f=>{f.state.consentRevision++;},f=>{f.allowed=false;}]) {
    const f=fixture();f.state.markIds=[];f.state.consent=false;await f.send('BIND',{capture});
    const held=deferred(),entered=deferred(),snapshot={...f.state};
    f.transport=async(id,m)=>{
      if(m.type===prefix+'REPORT') {entered.resolve();await held.promise;return {...snapshot,report:{numeric:17,source:'UNTRUSTED_CONTENT_SOURCE'}};}
      return {...f.state};
    };
    const previewing=f.send('PREVIEW',previewFields());await entered.promise;
    assert.equal(await f.session.authorize({tabId:7,documentId:f.content.documentId,...capture,nonce:token(3),markRevision:1,consentRevision:1,markIds:[]}),false);
    change(f);held.resolve();assert.equal((await previewing).code,'TARGET_CHANGED');
    assert.equal(f.reviews.length,0);assert.equal(f.assemblies,undefined);assert.equal(f.sourceRequest,undefined);
  }
});
test('MOCKED PREVIEW held REPORT invalidates immediately and its late finally preserves a replacement', async()=>{
  const f=fixture();f.state.markIds=[];f.state.consent=false;await f.send('BIND',{capture});
  const held=deferred(),entered=deferred(),snapshot={...f.state};
  f.transport=async(id,m)=>{
    if(m.type===prefix+'REPORT') {entered.resolve();await held.promise;return {...snapshot,report:{numeric:17}};}
    return {...f.state};
  };
  const old=f.send('PREVIEW',previewFields());await entered.promise;
  f.session.onTabUpdated(7,{status:'loading'});assert.equal(f.cancelled,1);
  const next={...capture,recordingToken:token(99)};f.state.recordingToken=next.recordingToken;
  assert.deepEqual(await f.send('BIND',{capture:next}),{ok:true});
  assert.equal((await f.send('PREVIEW',{...previewFields(),capture:next})).code,'BUSY');
  held.resolve();assert.equal((await old).code,'TARGET_CHANGED');assert.equal(f.reviews.length,0);
  f.transport=null;
  assert.deepEqual(await f.send('PREVIEW',{...previewFields(),capture:next}),{ok:true,reviewOpened:true});
  const read=await f.send('READ_REVIEW',{artifactToken:reviewToken(f)},reviewActor(f));
  assert.equal(read.ok,true);assert.equal(read.capture.recordingToken,next.recordingToken);assert.equal(f.sourceRequest,undefined);
});
test('MOCKED PREVIEW private READ and ACK can precede held tab creation without extending source authority', async()=>{
  const f=fixture();f.state.markIds=[];f.state.consent=false;await f.send('BIND',{capture});
  const entered=deferred(),held=deferred();f.chrome.tabs.create=async info=>{f.reviews.push(info);entered.resolve();return held.promise;};
  const opening=f.send('PREVIEW',previewFields());await entered.promise;
  const artifactToken=reviewToken(f),actor=reviewActor(f),read=await f.send('READ_REVIEW',{artifactToken},actor);
  assert.equal(read.ok,true);assert.equal(read.ownerTabId,7);
  const handle={artifactToken,capture:read.capture};await f.send('READ_ACK',handle,actor);
  assert.equal((await f.send('READ_REVIEW',{artifactToken},actor)).code,'CACHE_RELEASED');
  assert.deepEqual(await f.send('DOWNLOAD_FENCE',handle,actor),{ok:true});
  f.session.onTabRemoved(7);assert.equal(f.cancelled,1);assert.equal(f.notices.at(-1).code,'TAB_CLOSED');
  held.resolve({id:19});assert.equal((await opening).code,'TARGET_CHANGED');
  assert.equal((await f.send('DOWNLOAD_FENCE',handle,actor)).code,'RESTART_REQUIRED');assert.equal(f.sourceRequest,undefined);
});
test('MOCKED PREVIEW and COLLECT replace each other without reusing or granting old artifact authority', async()=>{
  const f=fixture();await f.send('BIND',{capture});await f.send('COLLECT',collectFields());
  const sourceToken=reviewToken(f),sourceActor=reviewActor(f),sourceRead=await f.send('READ_REVIEW',{artifactToken:sourceToken},sourceActor);
  f.state.markIds=[];f.state.markRevision=2;f.state.consent=false;f.state.consentRevision=2;delete f.state.sourceNonce;
  assert.equal((await f.send('PREVIEW',{...previewFields(),markRevision:2,consentRevision:2})).ok,true);
  assert.equal((await f.send('DOWNLOAD_FENCE',{artifactToken:sourceToken,capture:sourceRead.capture},sourceActor)).code,'TARGET_CHANGED');
  const baseToken=reviewToken(f,1),baseActor=reviewActor(f,1),baseRead=await f.send('READ_REVIEW',{artifactToken:baseToken},baseActor);
  assert.equal(JSON.parse(baseRead.serialized).source.status,'not-requested');
  f.state.markIds=[2];f.state.markRevision=3;f.state.consent=true;f.state.consentRevision=3;f.state.sourceNonce=token(4);
  assert.equal((await f.send('PREVIEW',{...previewFields(),markRevision:3,consentRevision:3})).code,'TARGET_CHANGED');
  assert.equal((await f.send('COLLECT',{...collectFields(),markIds:[2],markRevision:3,consentRevision:3,nonce:token(4)})).ok,true);
  assert.equal((await f.send('DOWNLOAD_FENCE',{artifactToken:baseToken,capture:baseRead.capture},baseActor)).code,'TARGET_CHANGED');
  const newRead=await f.send('READ_REVIEW',{artifactToken:reviewToken(f,2)},reviewActor(f,2));
  assert.equal(newRead.ok,true);assert.equal(JSON.parse(newRead.serialized).source.status,'complete');
  assert.equal(f.assemblies,3);
});
test('MOCKED CHANGED immediately revokes held source without DISCARD and preserves updated capture for metrics PREVIEW', async()=>{
  const f=fixture(),held=deferred(),entered=deferred();await f.send('BIND',{capture});
  f.collector.collect=async req=>{f.sourceRequest=req;entered.resolve();return held.promise;};
  const old=f.send('COLLECT',collectFields());await entered.promise;
  f.state.markRevision=2;f.state.consentRevision=2;f.state.consent=false;f.state.markIds=[];delete f.state.sourceNonce;
  const calls=f.calls.length,allowed=f.allowCalls;
  const changed=f.send('CHANGED',{capture});
  assert.equal(f.cancelled,1,'revocation must not wait for held source or queue');
  assert.equal(f.calls.length,calls,'CHANGED performs no native message or DISCARD');
  assert.equal(f.allowCalls,allowed,'CHANGED is immediate revocation, not asynchronous authorization');
  assert.deepEqual(await changed,{ok:true});
  assert.equal(await f.session.authorize(f.sourceRequest),false);
  assert.deepEqual(await f.send('BIND',{capture}),{ok:true},'updated native owner remains bound');
  const fields={...previewFields(),markRevision:2,consentRevision:2};
  assert.equal((await f.send('PREVIEW',fields)).code,'BUSY');
  held.resolve({status:'complete',files:['STALE_SOURCE']});assert.equal((await old).code,'TARGET_CHANGED');
  assert.equal(f.reviews.length,0);assert.equal(f.assemblies,undefined);
  assert.deepEqual(await f.send('PREVIEW',fields),{ok:true,reviewOpened:true});
  const read=await f.send('READ_REVIEW',{artifactToken:reviewToken(f)},reviewActor(f));
  assert.equal(read.ok,true);assert.equal(read.capture.markRevision,2);
  assert.deepEqual(JSON.parse(read.serialized).source,{status:'not-requested',items:[],omissions:[]});
  assert.equal(read.serialized.includes('STALE_SOURCE'),false);
  assert.equal(f.calls.some(c=>c.m?.type===prefix+'DISCARD'),false);
});
test('MOCKED CHANGED revokes a held duplicate BIND lock without letting its late finally clear new proof', async()=>{
  const f=fixture();await f.send('BIND',{capture});
  const enteredOld=deferred(),heldOld=deferred(),enteredNew=deferred(),heldNew=deferred();let count=0;
  f.transport=async(id,m)=>{
    if(m.type===prefix+'FENCE') {
      count++;
      if(count===1) {enteredOld.resolve();await heldOld.promise;}
      else if(count===2) {enteredNew.resolve();await heldNew.promise;}
    }
    return {...f.state};
  };
  const old=f.send('BIND',{capture});await enteredOld.promise;
  f.state.markRevision++;
  assert.deepEqual(await f.send('CHANGED',{capture}),{ok:true});
  const replacement=f.send('BIND',{capture});
  // Race actual IPC entry against an early BUSY response, not a guessed delay.
  const admission=await Promise.race([enteredNew.promise.then(()=>'entered'),replacement.then(result=>result.code)]);
  assert.equal(admission,'entered','CHANGED must release only the obsolete BIND admission lock');
  heldOld.resolve();assert.equal((await old).code,'TARGET_CHANGED');
  assert.equal((await f.send('BIND',{capture})).code,'BUSY','old finally may not release the new proof lock');
  heldNew.resolve();assert.deepEqual(await replacement,{ok:true});
});
test('MOCKED CHANGED validates exact native owner before revoking old review and never discards updated data', async()=>{
  const f=fixture();
  assert.equal((await f.send('CHANGED',{capture})).code,'RESTART_REQUIRED');
  await f.send('BIND',{capture});await f.send('COLLECT',collectFields());
  const artifactToken=reviewToken(f),actor=reviewActor(f),read=await f.send('READ_REVIEW',{artifactToken},actor),handle={artifactToken,capture:read.capture};
  for(const sender of [f.options,{...f.content,frameId:1},{...f.content,id:'other'}]) {
    assert.equal((await f.send('CHANGED',{capture},sender)).code,'INVALID_SENDER');
  }
  assert.equal((await f.send('CHANGED',{capture},{...f.content,documentId:'other-native'})).code,'TARGET_CHANGED');
  assert.equal((await f.send('CHANGED',{capture:{...capture,recordingToken:token(99)}})).code,'TARGET_CHANGED');
  assert.equal((await f.send('CHANGED',{})).code,'TARGET_CHANGED');
  assert.equal(f.cancelled,undefined);assert.equal(f.notices.length,0);
  assert.deepEqual(await f.send('DOWNLOAD_FENCE',handle,actor),{ok:true});
  f.state.markRevision++;
  const changed=f.send('CHANGED',{capture});assert.equal(f.cancelled,1);assert.deepEqual(await changed,{ok:true});
  assert.deepEqual(f.notices.at(-1),{type:prefix+'INVALIDATED',protocolVersion:2,artifactToken,code:'SELECTION_CHANGED'});
  assert.equal((await f.send('READ_REVIEW',{artifactToken},actor)).code,'RESTART_REQUIRED');
  assert.equal((await f.send('DOWNLOAD_FENCE',handle,actor)).code,'RESTART_REQUIRED');
  assert.deepEqual(await f.send('BIND',{capture}),{ok:true});
  assert.equal(f.calls.some(c=>c.m?.type===prefix+'DISCARD'),false);
});
test('MOCKED CHANGED pending cleanup blocks fresh work, which requires explicit COLLECT and fresh native proof', async()=>{
  const f=fixture(),cleanup=deferred();delete f.collector.busy;await f.send('BIND',{capture});await f.send('COLLECT',collectFields());
  const previous=f.sourceRequest;f.collector.cancel=()=>cleanup.promise;f.state.markRevision=2;
  assert.deepEqual(await f.send('CHANGED',{capture}),{ok:true});
  assert.equal(await f.session.authorize(previous),false);assert.equal(f.sourceRequest,previous);
  assert.deepEqual(await f.send('BIND',{capture}),{ok:true});
  const request={...collectFields(),markRevision:2};
  assert.equal((await f.send('COLLECT',request)).code,'BUSY');
  cleanup.resolve();await Promise.resolve();
  assert.equal(f.sourceRequest,previous,'no automatic source collection after cleanup or duplicate BIND');
  assert.equal((await f.send('COLLECT',collectFields())).code,'TARGET_CHANGED','old revisions cannot authorize new source work');
  let proved=false;
  f.collector.collect=async req=>{proved=await f.session.authorize(req);return {status:'complete',files:[]};};
  assert.deepEqual(await f.send('COLLECT',request),{ok:true,reviewOpened:true});
  assert.equal(proved,true,'new explicit collection must pass its own native-document FENCE');
});
test('MOCKED CHANGED reschedules only remaining lifetime and cannot extend absolute capture deadline', async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:100000});
  const f=fixture();await f.send('BIND',{capture});
  t.mock.timers.tick(299990);f.state.markRevision++;
  assert.deepEqual(await f.send('CHANGED',{capture}),{ok:true});assert.equal(f.cancelled,1);
  t.mock.timers.tick(9);assert.equal(f.cancelled,1);
  t.mock.timers.tick(1);assert.equal(f.cancelled,2,'remaining timer must expire without any new RPC');
  assert.equal((await f.send('CHANGED',{capture})).code,'RESTART_REQUIRED');
});
test('MOCKED passive OPEN authenticates exact Options, opens Ready, never binds or collects', async()=>{
  const f=fixture();
  assert.equal(f.calls.length,0); assert.equal(f.allowCalls,0);
  assert.equal((await f.send('OPEN',{tabId:7},f.content)).code,'INVALID_SENDER');
  assert.equal((await f.send('OPEN',{tabId:7},{...f.options,url:f.options.url+'?x'})).code,'INVALID_SENDER');
  assert.deepEqual(await f.send('OPEN',{tabId:7},f.options),{ok:true});
  assert.deepEqual(f.calls.filter(c=>c.m).map(c=>c.m.type),[prefix+'PROBE',prefix+'OPEN']);
  assert.deepEqual(f.calls[1].m,{type:prefix+'OPEN',protocolVersion:2,expectedTarget:target,expectedUrl:f.live.tab.url});
  assert.deepEqual(f.calls[0].route,{frameId:0});
  assert.ok(f.allowCalls>=4);
  assert.equal(f.cancelled,undefined); assert.equal(f.sourceRequest,undefined);
});
