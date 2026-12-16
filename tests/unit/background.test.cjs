'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '../../extension');
function harness(initial, tabs=[{id:7,url:'https://jira.example/browse/ABC-1'}]) {
  const listeners = {}, calls = {registered:[], injected:[], messages:[], options:0, writes:[], access:[]}, stored = {jiraTrimConfig: initial};
  let registered=[],granted=true,active=tabs[0]?.id;const states=new Map(tabs.map(tab=>[tab.id,{ok:true,protocolVersion:2,configVersion:2,allowed:true,mode:'compact',target:{documentToken:'doc-'+tab.id,navigationEpoch:0},revision:0}]));
  const chrome = {runtime:{id:'test-id',getURL:p=>'chrome-extension://test-id/'+p,onMessage:{addListener:fn=>listeners.message=fn},onInstalled:{addListener:fn=>listeners.install=fn},onStartup:{addListener:fn=>listeners.start=fn},sendMessage:async()=>{},openOptionsPage:async()=>calls.options++}, storage:{local:{get:async()=>stored,set:async value=>{calls.writes.push(structuredClone(value));Object.assign(stored,value);},setAccessLevel:async value=>{calls.access.push(value.accessLevel);} },onChanged:{addListener:fn=>listeners.change=fn}},commands:{onCommand:{addListener:fn=>listeners.command=fn}},permissions:{onAdded:{addListener:fn=>listeners.added=fn},contains:async()=>true,onRemoved:{addListener:fn=>listeners.removed=fn}},scripting:{getRegisteredContentScripts:async()=>registered,unregisterContentScripts:async({ids})=>{registered=registered.filter(script=>!ids.includes(script.id));},registerContentScripts:async scripts=>{registered.push(...scripts);calls.registered.push(...scripts);},executeScript:async args=>calls.injected.push(args)},tabs:{onUpdated:{addListener:fn=>listeners.tabUpdated=fn},onRemoved:{addListener:fn=>listeners.tabRemoved=fn},query:async query=>query?.active?tabs.filter(tab=>tab.id===active):tabs,get:async id=>tabs.find(tab=>tab.id===id),sendMessage:async(id,message)=>{calls.messages.push({id,message});const state=states.get(id);if(message.type==='JIRA_TRIM_SET_MODE')state.mode=message.mode;if(message.type==='JIRA_TRIM_CYCLE_MODE'){const modes=['compact','custom','showAll'];state.mode=modes[(modes.indexOf(state.mode)+1)%3];}return structuredClone(state);}}};
  const context = vm.createContext({chrome,console,URL,setTimeout,clearTimeout,structuredClone});
  context.importScripts = name=>vm.runInContext(fs.readFileSync(path.join(dir,name),'utf8'),context);
  const source = fs.existsSync(path.join(dir,'background.js')) ? fs.readFileSync(path.join(dir,'background.js'),'utf8') : '';
  vm.runInContext(source,context);
  chrome.permissions.contains=async()=>granted;
  return {chrome,states,activate:id=>active=id,calls,stored,listeners,revoke:()=>{granted=false;return listeners.removed();},registered:()=>registered, async send(message,sender){assert.equal(typeof listeners.message,'function','background must handle requests');return new Promise(resolve=>listeners.message({protocolVersion:2,...message},sender,resolve));}};
}
const config = ()=>({version:2, sites:[{id:'one',baseUrl:'https://jira.example',scope:'issues',enabled:true,profiles:{compact:{rules:[]},custom:{rules:[]}}}]});
const extensionSender = {id:'test-id',url:'chrome-extension://test-id/options.html'};
const contentSender = {id:'test-id',url:'https://jira.example/browse/ABC-1',frameId:0,tab:{id:7}};

test('enhanced session OPEN uses the passive worker route without legacy capture, refresh or injection',async()=>{
  const h=harness(config()),target={documentToken:'c'.repeat(32),navigationEpoch:0},activated=[];
  h.chrome.tabs.update=async(id,change)=>{activated.push({id,change});};
  h.chrome.tabs.sendMessage=async(id,message,options)=>{
    h.calls.messages.push({id,message,options});
    return {ok:true,diagnosticVersion:2,allowed:true,editorOpen:false,target};
  };
  for(const sender of [contentSender,{...extensionSender,id:'other'},{...extensionSender,url:'chrome-extension://test-id/popup.html'}])assert.equal((await h.send({type:'JIRA_TRIM_SESSION_OPEN',tabId:7},sender)).ok,false);
  const result=await h.send({type:'JIRA_TRIM_SESSION_OPEN',tabId:7},extensionSender);
  assert.equal(result.ok,true);
  assert.deepEqual(h.calls.messages.map(call=>call.message.type),['JIRA_TRIM_SESSION_PROBE','JIRA_TRIM_SESSION_OPEN']);
  assert.ok(h.calls.messages.every(call=>call.options.frameId===0));
  assert.deepEqual(JSON.parse(JSON.stringify(activated)),[{id:7,change:{active:true}}]);
  assert.equal(h.calls.injected.length,0);assert.equal(h.calls.writes.length,0);
});

for(const event of ['loading','url','close','permission','config'])test('enhanced native '+event+' invalidation is immediate and independent of the legacy diagnostic queue',async()=>{
  const h=harness(config()),capture={documentToken:'d'.repeat(32),navigationEpoch:0,recordingToken:'e'.repeat(32)},sender={...contentSender,documentId:'native-session-document'};
  h.chrome.tabs.sendMessage=async()=>({ok:true,diagnosticVersion:2,target:{documentToken:capture.documentToken,navigationEpoch:0},recordingToken:capture.recordingToken,phase:'starting',measurementStopped:false,consent:false,markRevision:0,consentRevision:0,markIds:[]});
  assert.equal((await h.send({type:'JIRA_TRIM_SESSION_BIND',capture},sender)).ok,true);
  if(event==='loading')h.listeners.tabUpdated(7,{status:'loading'});
  if(event==='url')h.listeners.tabUpdated(7,{url:'https://jira.example/browse/OTHER-2'});
  if(event==='close')h.listeners.tabRemoved(7);
  if(event==='permission')h.listeners.removed();
  if(event==='config')h.listeners.change({jiraTrimConfig:{newValue:config()}},'local');
  const after=await h.send({type:'JIRA_TRIM_SESSION_CANCEL',capture},sender);
  assert.equal(after.code,'RESTART_REQUIRED','the enhanced owner is gone before queued legacy invalidation drains');
});

test('passive diagnostics require exact Settings sender and start without active-state routing or injection',async()=>{
  const h=harness(config()),target={documentToken:'a'.repeat(32),navigationEpoch:0};
  h.chrome.tabs.sendMessage=async(id,message,options)=>{
    h.calls.messages.push({id,message,options});
    return {ok:true,diagnosticVersion:1,allowed:true,target,recordingToken:'b'.repeat(32)};
  };
  for(const sender of [contentSender,{...extensionSender,id:'other'},{...extensionSender,url:extensionSender.url+'/evil'},{...extensionSender,url:'chrome-extension://test-id/popup.html'}]){
    assert.equal((await h.send({type:'JIRA_TRIM_DIAGNOSTICS_START',tabId:7},sender)).ok,false);
  }
  const list=await h.send({type:'JIRA_TRIM_DIAGNOSTICS_LIST'},extensionSender);
  assert.equal(list.ok,true);assert.deepEqual(JSON.parse(JSON.stringify(list.tabs)),[{tabId:7,hostname:'jira.example'}]);
  assert.equal(h.calls.messages.length,0,'listing does not contact a controller');
  assert.equal((await h.send({type:'JIRA_TRIM_DIAGNOSTICS_START',tabId:7},extensionSender)).ok,true);
  assert.deepEqual(h.calls.messages.map(call=>call.message.type),['JIRA_TRIM_DIAGNOSTICS_PROBE','JIRA_TRIM_DIAGNOSTICS_START']);
  assert.ok(h.calls.messages.every(call=>call.options.frameId===0));
  assert.equal(h.calls.injected.length,0);assert.equal(h.calls.writes.length,0);
});
test('diagnostic stop/report revalidate permission and document and censor the worker boundary',async()=>{
  const tabs=[{id:7,url:'https://jira.example/browse/ABC-1'}],h=harness(config(),tabs),target={documentToken:'a'.repeat(32),navigationEpoch:0};
  let recording=true;
  h.chrome.runtime.getManifest=()=>({version:'0.3.2'});
  h.chrome.tabs.sendMessage=async(id,message,options)=>{
    h.calls.messages.push({id,message,options});if(message.type==='JIRA_TRIM_DIAGNOSTICS_STOP')recording=false;
    return {ok:true,diagnosticVersion:1,allowed:true,target,recordingToken:'b'.repeat(32),recording,report:{elapsedMs:50,state:{allowed:true,mode:'compact'},secret:'PRIVATE_CANARY',fields:[{type:'PRIVATE_CANARY'}],events:[]}};
  };
  const started=await h.send({type:'JIRA_TRIM_DIAGNOSTICS_START',tabId:7},extensionSender);assert.equal(started.ok,true);
  const stop=await h.send({type:'JIRA_TRIM_DIAGNOSTICS_STOP',capture:started.capture},extensionSender);assert.equal(stop.ok,true);assert.equal(stop.recording,false);
  const report=await h.send({type:'JIRA_TRIM_DIAGNOSTICS_REPORT',capture:started.capture},extensionSender);assert.equal(report.ok,true);assert.equal(report.report.schemaVersion,1);assert.equal(JSON.stringify(report.report).includes('PRIVATE'),false);
  h.chrome.permissions.contains=async()=>false;
  assert.equal((await h.send({type:'JIRA_TRIM_DIAGNOSTICS_REPORT',capture:started.capture},extensionSender)).ok,false);
  assert.ok(h.calls.messages.some(call=>call.message.type==='JIRA_TRIM_DIAGNOSTICS_DISCARD'));
  assert.equal(h.calls.injected.length,0);assert.equal(h.calls.writes.length,0);
});
for(const race of ['navigation','document','permission'])test('diagnostic report rejects '+race+' during its read fence',async()=>{
  const tabs=[{id:7,url:'https://jira.example/browse/ABC-1'}],h=harness(config(),tabs),target={documentToken:'a'.repeat(32),navigationEpoch:0};h.chrome.runtime.getManifest=()=>({version:'0.3.2'});
  h.chrome.tabs.sendMessage=async(id,message)=>{
    if(message.type==='JIRA_TRIM_DIAGNOSTICS_REPORT'){
      if(race==='navigation')tabs[0].url='https://jira.example/browse/OTHER-2';
      if(race==='permission')h.chrome.permissions.contains=async()=>false;
    }
    return {ok:true,diagnosticVersion:1,allowed:true,target:race==='document'&&message.type==='JIRA_TRIM_DIAGNOSTICS_REPORT'?{...target,documentToken:'c'.repeat(32)}:target,recordingToken:'b'.repeat(32),report:{}};
  };
  const started=await h.send({type:'JIRA_TRIM_DIAGNOSTICS_START',tabId:7},extensionSender);
  const result=await h.send({type:'JIRA_TRIM_DIAGNOSTICS_REPORT',capture:started.capture},extensionSender);assert.equal(result.ok,false);assert.equal(result.report,undefined);
});
// Stateful content stand-in: stale targets/tokens cannot discard a replacement.
// A held reply is already computed, matching the real transport race.
function diagnosticInvalidationHarness() {
  const tabs=[{id:7,url:'https://jira.example/browse/ABC-1'},{id:8,url:'https://jira.example/browse/ABC-2'}],h=harness(config(),tabs),documents=new Map();
  let generation=0,recording=100,heldReport=null;
  const hex=value=>value.toString(16).padStart(32,'0');
  const mount=id=>{const document={target:{documentToken:hex(++generation),navigationEpoch:0},capture:null};documents.set(id,document);return document;};
  tabs.forEach(tab=>mount(tab.id));h.chrome.runtime.getManifest=()=>({version:'0.3.2'});
  h.chrome.tabs.sendMessage=async(id,message,options)=>{
    h.calls.messages.push({id,message:structuredClone(message),options});
    const document=documents.get(id),tab=tabs.find(tab=>tab.id===id);
    if(!document || !tab)throw new Error('Synthetic closed document.');
    const base={ok:true,diagnosticVersion:1,target:structuredClone(document.target)};
    if(message.type==='JIRA_TRIM_DIAGNOSTICS_PROBE')return {...base,allowed:true};
    const matches=JSON.stringify(message.expectedTarget)===JSON.stringify(document.target);
    if(message.type==='JIRA_TRIM_DIAGNOSTICS_START'){
      if(!matches || message.expectedUrl!==tab.url)return {ok:false,code:'TARGET_CHANGED'};
      document.capture={recordingToken:hex(++recording),recording:true};
    } else if(!matches || message.recordingToken!==document.capture?.recordingToken)return {ok:false,code:'TARGET_CHANGED'};
    if(message.type==='JIRA_TRIM_DIAGNOSTICS_DISCARD'){document.capture=null;return base;}
    if(message.type==='JIRA_TRIM_DIAGNOSTICS_STOP')document.capture.recording=false;
    const result={...base,...structuredClone(document.capture),report:{state:{allowed:true,mode:'compact'},events:[],fields:[]}};
    if(message.type==='JIRA_TRIM_DIAGNOSTICS_REPORT' && heldReport){const gate=heldReport;heldReport=null;gate.enter();await gate.released;}
    return result;
  };
  return {...h,tabs,documents,mount,holdReport(){
    let enter,release;const entered=new Promise(resolve=>enter=resolve),released=new Promise(resolve=>release=resolve);
    heldReport={enter,released};return {entered,release};
  }};
}
for(const scenario of ['navigation other tab','close other tab','navigation same tab new document','loading same tab new recording'])test('diagnostic tab invalidation preserves queued replacement after '+scenario,async()=>{
  const h=diagnosticInvalidationHarness(),old=await h.send({type:'JIRA_TRIM_DIAGNOSTICS_START',tabId:7},extensionSender);
  assert.equal(old.ok,true);assert.equal((await h.send({type:'JIRA_TRIM_DIAGNOSTICS_STOP',capture:old.capture},extensionSender)).ok,true);
  const gate=h.holdReport(),oldRead=h.send({type:'JIRA_TRIM_DIAGNOSTICS_REPORT',capture:old.capture},extensionSender);await gate.entered;
  const newTab=scenario.includes('same tab')?7:8,newStart=h.send({type:'JIRA_TRIM_DIAGNOSTICS_START',tabId:newTab},extensionSender);
  if(scenario.startsWith('close')){h.tabs.splice(h.tabs.findIndex(tab=>tab.id===7),1);h.listeners.tabRemoved(7);}
  else if(scenario.startsWith('loading'))h.listeners.tabUpdated(7,{status:'loading'});
  else {h.tabs[0].url='https://jira.example/browse/ABC-3';if(newTab===7)h.mount(7);h.listeners.tabUpdated(7,{url:h.tabs[0].url});}
  gate.release();const oldResult=await oldRead,started=await newStart;
  assert.equal(oldResult.ok,scenario.startsWith('loading'),'the exact old read fence still applies');
  if(!oldResult.ok)assert.equal(oldResult.code,'TARGET_CHANGED');
  assert.equal(started.ok,true,'the legitimate queued replacement Start must succeed');
  assert.notEqual(started.capture.recordingToken,old.capture.recordingToken);
  // LIST is queued after the event, so this is an explicit drain barrier.
  assert.equal((await h.send({type:'JIRA_TRIM_DIAGNOSTICS_LIST'},extensionSender)).ok,true);
  assert.equal(h.calls.messages.filter(call=>call.message.type==='JIRA_TRIM_DIAGNOSTICS_DISCARD' && call.message.recordingToken===started.capture.recordingToken).length,0,'old event must not discard the new session, even in the same tab/document');
  const report=await h.send({type:'JIRA_TRIM_DIAGNOSTICS_REPORT',capture:started.capture},extensionSender);
  assert.equal(report.ok,true);assert.equal(report.recording,true);assert.equal(h.documents.get(newTab).capture.recordingToken,started.capture.recordingToken);
  assert.equal(h.calls.injected.length,0);assert.equal(h.calls.writes.length,0);assert.ok(h.calls.messages.every(call=>call.message.type.startsWith('JIRA_TRIM_DIAGNOSTICS_') && call.options.frameId===0));
});
for(const event of ['navigation','loading','close'])for(const state of ['recording','stopped'])test('diagnostic tab invalidation discards current '+state+' target on '+event,async()=>{
  const h=diagnosticInvalidationHarness(),started=await h.send({type:'JIRA_TRIM_DIAGNOSTICS_START',tabId:7},extensionSender);assert.equal(started.ok,true);
  if(state==='stopped')assert.equal((await h.send({type:'JIRA_TRIM_DIAGNOSTICS_STOP',capture:started.capture},extensionSender)).ok,true);
  if(event==='close'){h.tabs.splice(0,1);h.listeners.tabRemoved(7);}
  else if(event==='navigation'){h.tabs[0].url='https://jira.example/browse/ABC-3';h.listeners.tabUpdated(7,{url:h.tabs[0].url});}
  else h.listeners.tabUpdated(7,{status:'loading'});
  await h.send({type:'JIRA_TRIM_DIAGNOSTICS_LIST'},extensionSender);
  const discarded=h.calls.messages.filter(call=>call.message.type==='JIRA_TRIM_DIAGNOSTICS_DISCARD');
  assert.equal(discarded.length,1);assert.equal(discarded[0].id,7);assert.equal(discarded[0].message.recordingToken,started.capture.recordingToken);
  assert.deepEqual(discarded[0].message.expectedTarget,started.capture.target);
  assert.equal((await h.send({type:'JIRA_TRIM_DIAGNOSTICS_REPORT',capture:started.capture},extensionSender)).ok,false);
});
test('diagnostic tab invalidation survives a queued STOP mutating the exact current session',async()=>{
  const h=diagnosticInvalidationHarness(),started=await h.send({type:'JIRA_TRIM_DIAGNOSTICS_START',tabId:7},extensionSender);assert.equal(started.ok,true);
  const gate=h.holdReport(),read=h.send({type:'JIRA_TRIM_DIAGNOSTICS_REPORT',capture:started.capture},extensionSender);await gate.entered;
  const stopped=h.send({type:'JIRA_TRIM_DIAGNOSTICS_STOP',capture:started.capture},extensionSender);
  h.listeners.tabUpdated(7,{status:'loading'});gate.release();assert.equal((await read).ok,true);assert.equal((await stopped).recording,false);
  await h.send({type:'JIRA_TRIM_DIAGNOSTICS_LIST'},extensionSender);
  assert.equal(h.documents.get(7).capture,null,'recording flag mutation does not change session identity');
  assert.equal(h.calls.messages.filter(call=>call.message.type==='JIRA_TRIM_DIAGNOSTICS_DISCARD').length,1);
});
async function setConfig(h,config){
  const expectedConfig=structuredClone((await h.send({type:'JIRA_TRIM_GET_CONFIG'},extensionSender)).config);
  return h.send({type:'JIRA_TRIM_SET_CONFIG',config,expectedConfig},extensionSender);
}

test('background enforces sender, URL and schema before a content rule save', async()=>{
  const h=harness(config());
  assert.equal((await h.send({type:'JIRA_TRIM_SET_CONFIG',config:config()},contentSender)).ok,false);
  assert.equal((await h.send({type:'JIRA_TRIM_SAVE_PROFILES',siteId:'one',expectedSite:config().sites[0],profiles:{compact:{rules:[]},custom:{rules:[]}}},{...contentSender,id:'evil'})).ok,false);
  assert.equal((await h.send({type:'JIRA_TRIM_SAVE_PROFILES',siteId:'one',expectedSite:config().sites[0],profiles:{compact:{rules:[]},custom:{rules:[]}}},{...contentSender,url:'https://evil.example/browse/ABC-1'})).ok,false);
  assert.equal((await h.send({type:'JIRA_TRIM_SAVE_PROFILES',siteId:'one',expectedSite:config().sites[0],profiles:{compact:{rules:[]},custom:{rules:[]}}},contentSender)).ok,true);
  assert.equal((await h.send({type:'JIRA_TRIM_EDIT'},contentSender)).ok,false);
  assert.equal((await h.send({type:'JIRA_TRIM_EDIT'},extensionSender)).ok,true);
  assert.ok(h.calls.messages.some(c=>c.id===7&&c.message.type==='JIRA_TRIM_EDIT'));
});

test('content saves require an exact editor baseline and serialize competing editors',async()=>{
  const h=harness(config()),baseline=structuredClone(config().sites[0]);
  const rule=id=>({id,label:id,enabled:true,mode:'block',locator:{kind:'testid',value:'environment'},ancestors:0});
  const results=await Promise.all(['first','second'].map(id=>h.send({type:'JIRA_TRIM_SAVE_PROFILES',siteId:'one',expectedSite:baseline,profiles:{compact:{rules:[rule(id)]},custom:{rules:[]}}},contentSender)));
  assert.deepEqual(results.map(result=>({ok:result.ok,conflict:result.conflict})),[{ok:true,conflict:undefined},{ok:false,conflict:true}]);
  assert.equal(h.stored.jiraTrimConfig.sites[0].profiles.compact.rules[0].id,'first','the stale second editor never overwrites the first');
  const latest=structuredClone(h.stored.jiraTrimConfig.sites[0]);
  for(const expectedSite of [undefined,null,{...latest,scope:'all'},{...latest,baseUrl:'https://jira.example/other'},{...latest,enabled:false},{...latest,id:'other'}]){
    const result=await h.send({type:'JIRA_TRIM_SAVE_PROFILES',siteId:'one',expectedSite,profiles:{compact:{rules:[]},custom:{rules:[]}}},contentSender);
    assert.equal(result.ok,false,'missing, malformed or semantically different baselines never authorize saves');
    assert.equal(h.stored.jiraTrimConfig.sites[0].profiles.compact.rules[0].id,'first');
  }
});
test('condition metadata survives worker roundtrips and participates in CAS without adding legacy defaults',async()=>{
  const initial=config(),rule={id:'legacy',enabled:true,label:'Original Jira label',mode:'block',locator:{kind:'testid',value:'work-item-field.rich-text.environment.unpinned-field'},ancestors:0};
  initial.sites[0].profiles.compact.rules=[rule];const h=harness(initial);
  const baseline=JSON.parse(JSON.stringify((await h.send({type:'JIRA_TRIM_GET_CONTEXT'},contentSender)).site));
  assert.deepEqual(baseline,initial.sites[0]);assert.equal(Object.hasOwn(baseline.profiles.compact.rules[0],'condition'),false);
  const saved=await h.send({type:'JIRA_TRIM_SAVE_PROFILES',siteId:'one',expectedSite:baseline,profiles:{compact:{rules:[{...rule,condition:'empty'}]},custom:{rules:[]}}},contentSender);assert.equal(saved.ok,true);
  const latest=JSON.parse(JSON.stringify((await h.send({type:'JIRA_TRIM_GET_CONFIG'},extensionSender)).config));assert.equal(latest.sites[0].profiles.compact.rules[0].condition,'empty');
  const stale=await h.send({type:'JIRA_TRIM_SAVE_PROFILES',siteId:'one',expectedSite:baseline,profiles:{compact:{rules:[rule]},custom:{rules:[]}}},contentSender);assert.equal(stale.conflict,true);assert.match(stale.error,/Site settings changed/);
  const desired=structuredClone(latest);desired.sites[0].profiles.compact.rules[0].enabled=false;
  assert.equal((await h.send({type:'JIRA_TRIM_SET_CONFIG',config:desired,expectedConfig:latest},extensionSender)).ok,true);
  assert.deepEqual(JSON.parse(JSON.stringify(h.stored.jiraTrimConfig)),desired,'settings writes preserve the condition and worker durable readback matches');
});
test('settings compare-and-set rejects stale snapshots, missing baselines and deleted-site resurrection',async()=>{
  const h=harness(config());
  const before=structuredClone((await h.send({type:'JIRA_TRIM_GET_CONFIG'},extensionSender)).config);
  const rule={id:'r1',label:'Environment',enabled:true,mode:'block',locator:{kind:'testid',value:'environment'},ancestors:0};
  assert.equal((await h.send({type:'JIRA_TRIM_SAVE_PROFILES',siteId:'one',expectedSite:config().sites[0],profiles:{compact:{rules:[rule]},custom:{rules:[]}}},contentSender)).ok,true);
  const desired=structuredClone(before);desired.sites[0].enabled=false;
  const stale=await h.send({type:'JIRA_TRIM_SET_CONFIG',config:desired,expectedConfig:before},extensionSender);
  assert.equal(stale.conflict,true);
  assert.equal(h.stored.jiraTrimConfig.sites[0].profiles.compact.rules[0].id,'r1');
  assert.equal((await h.send({type:'JIRA_TRIM_SET_CONFIG',config:desired},extensionSender)).ok,false,'unguarded full writes are forbidden');
  const latest=structuredClone(h.stored.jiraTrimConfig);
  assert.equal((await h.send({type:'JIRA_TRIM_SET_CONFIG',config:{version:2,sites:[]},expectedConfig:latest},extensionSender)).ok,true);
  assert.equal((await h.send({type:'JIRA_TRIM_SET_CONFIG',config:latest,expectedConfig:latest},extensionSender)).conflict,true);
  assert.equal(h.stored.jiraTrimConfig.sites.length,0);
});
for(const cleanup of ['disable','remove'])test('revoked shared-origin scopes allow sequential '+cleanup+' without regrant',async()=>{
  const initial={version:2,sites:['a','b'].map(id=>({id,baseUrl:'https://jira.example/'+id,enabled:true,scope:'issues',profiles:{compact:{rules:[]},custom:{rules:[]}}}))};
  const h=harness(initial,[{id:7,url:'https://jira.example/a/browse/ABC-1'}]);
  assert.equal((await setConfig(h,initial)).ok,true);
  assert.equal(h.registered().length,1);
  const injected=h.calls.injected.length;
  await h.revoke();
  assert.equal(h.registered().length,0);
  assert.equal((await h.send({type:'JIRA_TRIM_GET_CONTEXT'},{...contentSender,url:'https://jira.example/a/browse/ABC-1'})).site,null);
  for(const id of ['a','b']){
    const desired=structuredClone(h.stored.jiraTrimConfig);
    if(cleanup==='disable')desired.sites.find(site=>site.id===id).enabled=false;
    else desired.sites=desired.sites.filter(site=>site.id!==id);
    const result=await setConfig(h,desired);
    assert.equal(result.ok,true,JSON.stringify(result));
    assert.deepEqual(JSON.parse(JSON.stringify(h.stored.jiraTrimConfig)),desired,'cleanup persists');
    assert.equal(h.registered().length,0,'revoked retained scopes must not register');
  }
  const reenable=structuredClone(initial);
  assert.equal((await setConfig(h,reenable)).ok,false,'reenabling or reapproving requires a live host grant');
  assert.equal(h.calls.injected.length,injected,'cleanup never injects on revoked origins');
});
test('approved sites register document-start scripts and changes refresh existing tabs',async()=>{
  const h=harness({version:2,sites:[]});
  assert.equal((await setConfig(h,config())).ok,true);
  const registered=h.calls.registered.at(-1);
  assert.equal(registered.runAt,'document_start');
  for(const name of ['core.js','dom.js','editor.js','diagnostics-performance.js','diagnostics-policy.js','diagnostics-targets.js','diagnostics-panel.js','diagnostics-controller.js','content.js'])assert.ok(registered.js.includes(name),'runtime dependency is registered: '+name);
  assert.equal(registered.js[0],'core.js');assert.equal(registered.js.at(-1),'content.js');
  assert.equal(registered.js.includes('diagnostics-debugger.js'),false,'privileged source collector stays worker-only');
  assert.deepEqual(Array.from(h.calls.injected.find(call=>call.target.tabId===7).files),Array.from(registered.js),'reinjection uses the same dependency order');
  assert.deepEqual(Array.from(registered.matches),['https://jira.example/*']);
  assert.equal(h.stored.jiraTrimConfig.sites.length,1);
  assert.ok(h.calls.injected.some(c=>c.target.tabId===7));
  assert.ok(h.calls.messages.some(c=>c.message.type==='JIRA_TRIM_REFRESH'));
  assert.equal((await setConfig(h,config())).ok,true);
  assert.equal(h.calls.registered.length,1,'unchanged origins must not lose document-start registration during rule edits');
  await h.listeners.install({reason:'install'});
  assert.equal(h.calls.options,1);
});
test('a newly approved open non-issue tab gets a dormant SPA controller; URL-less tabs receive revocation',async()=>{
  const h=harness({version:2,sites:[]},[{id:7,url:'https://jira.example/projects/X'},{id:8}]);
  assert.equal((await setConfig(h,config())).ok,true);
  assert.ok(h.calls.injected.some(call=>call.target.tabId===7));
  assert.ok(h.calls.messages.some(call=>call.id===8&&call.message.type==='JIRA_TRIM_REFRESH'));
  assert.equal((await h.send({type:'JIRA_TRIM_SAVE_PROFILES',siteId:'one',expectedSite:config().sites[0],profiles:{compact:{rules:[]},custom:{rules:[]}}},contentSender)).ok,false);
});
test('startup migrates once before concurrent reads and rejects legacy protocol without replacing data',async()=>{
  const legacy={version:1,sites:[{id:'one',baseUrl:'https://jira.example',scope:'issues',enabled:true,rules:[]}]},h=harness(legacy);
  const replies=await Promise.all(Array.from({length:8},()=>h.send({type:'JIRA_TRIM_GET_CONFIG',protocolVersion:2},extensionSender)));
  for(const reply of replies){assert.equal(reply.ok,true);assert.equal(reply.protocolVersion,2);assert.equal(reply.config.version,2);assert.deepEqual(JSON.parse(JSON.stringify(reply.config.sites[0].profiles)),{compact:{rules:[]},custom:{rules:[]}});}
  assert.deepEqual(h.calls.access,['TRUSTED_CONTEXTS']);assert.equal(h.calls.writes.length,1);
  const after=structuredClone(h.stored.jiraTrimConfig),restart=harness(after);
  await restart.send({type:'JIRA_TRIM_GET_CONFIG',protocolVersion:2},extensionSender);assert.equal(restart.calls.writes.length,0);
  for(const type of ['JIRA_TRIM_GET_CONTEXT','JIRA_TRIM_SAVE_RULES']){
    const result=await h.send({type,protocolVersion:undefined,siteId:'one',expectedSite:legacy.sites[0],profiles:{compact:{rules:[]},custom:{rules:[]}}},contentSender);
    assert.equal(result.ok,false);assert.equal(result.reloadRequired,true);assert.match(result.error,/reload/i);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(h.stored.jiraTrimConfig)),after);
});

test('active-tab FIFO routes direct selection and native command cycles from live controller state only',async()=>{
 const tabs=[{id:7,url:'https://jira.example/browse/ABC-1'},{id:8,url:'https://jira.example/browse/ABC-2'}],h=harness(config(),tabs);
 const replies=await Promise.all([
  h.send({type:'JIRA_TRIM_CYCLE_MODE'},extensionSender),
  h.send({type:'JIRA_TRIM_SET_MODE',mode:'compact',tabId:8},extensionSender),
  h.send({type:'JIRA_TRIM_CYCLE_MODE'},extensionSender)
 ]);
 assert.deepEqual(replies.map(r=>r.mode),['custom','compact','custom']);
 assert.equal(h.states.get(8).mode,'compact');assert.equal(h.states.get(7).mode,'custom');
 await h.listeners.command('cycle-mode');assert.equal(h.states.get(7).mode,'showAll');
 assert.equal((await h.send({type:'JIRA_TRIM_CYCLE_MODE'},contentSender)).ok,false);
 h.activate(8);await h.listeners.command('cycle-mode');assert.equal(h.states.get(8).mode,'custom');assert.equal(h.states.get(7).mode,'showAll');
 assert.ok(h.calls.messages.filter(c=>c.message.type==='JIRA_TRIM_CYCLE_MODE').every(c=>c.message.expectedTarget?.documentToken==='doc-'+c.id));
});

test('malformed/future storage is not reset and old schema CAS is never upgraded on behalf of a client',async()=>{
 for(const value of [null,{version:3,sites:[]},{version:1,sites:[{id:'bad'}]}]){
  const h=harness(value),result=await h.send({type:'JIRA_TRIM_GET_CONFIG'},extensionSender);
  assert.equal(result.ok,false);assert.equal(h.calls.writes.length,0);assert.deepEqual(h.stored.jiraTrimConfig,value);
 }
 const h=harness(config()),legacy={version:1,sites:[{id:'one',baseUrl:'https://jira.example',scope:'issues',enabled:true,rules:[]}]};
 const stale=await h.send({type:'JIRA_TRIM_SET_CONFIG',config:legacy,expectedConfig:legacy},extensionSender);assert.equal(stale.ok,false);assert.equal(stale.reloadRequired,true);assert.equal(h.calls.writes.length,0);
 const save=await h.send({type:'JIRA_TRIM_SAVE_PROFILES',siteId:'one',expectedSite:legacy.sites[0],profiles:config().sites[0].profiles},contentSender);assert.equal(save.ok,false);assert.equal(save.reloadRequired,true);assert.equal(h.calls.writes.length,0);
});
test('both profiles are one site CAS transaction and migration completes before a first queued save',async()=>{
 const legacy={version:1,sites:[{id:'one',baseUrl:'https://jira.example',scope:'issues',enabled:true,rules:[]}]};
 const h=harness(legacy),baseline=config().sites[0],rule=id=>({id,label:id,enabled:true,mode:'block',locator:{kind:'id',value:id},ancestors:0});
 const profiles={compact:{rules:[rule('compact')]},custom:{rules:[rule('custom')]}};
 const result=await h.send({type:'JIRA_TRIM_SAVE_PROFILES',siteId:'one',expectedSite:baseline,profiles},contentSender);assert.equal(result.ok,true);assert.equal(h.calls.writes.length,2);
 assert.deepEqual(JSON.parse(JSON.stringify(h.stored.jiraTrimConfig.sites[0].profiles)),profiles);
 const stale=await h.send({type:'JIRA_TRIM_SAVE_PROFILES',siteId:'one',expectedSite:baseline,profiles:{compact:{rules:[]},custom:{rules:[]}}},contentSender);assert.equal(stale.conflict,true);
 assert.deepEqual(JSON.parse(JSON.stringify(h.stored.jiraTrimConfig.sites[0].profiles)),profiles);
});
for(const change of ['active tab','URL','permission'])test('routing rejects '+change+' changes during the controller handshake',async()=>{
 const tabs=[{id:7,url:'https://jira.example/browse/ABC-1'},{id:8,url:'https://jira.example/browse/ABC-2'}],h=harness(config(),tabs),original=h.chrome.tabs.sendMessage;
 let release,reached;const entered=new Promise(resolve=>reached=resolve);
 h.chrome.tabs.sendMessage=async(id,message,...args)=>{const result=await original(id,message,...args);if(message.type==='JIRA_TRIM_GET_ACTIVE_STATE'){reached();await new Promise(resolve=>release=resolve);}return result;};
 const pending=h.send({type:'JIRA_TRIM_CYCLE_MODE'},extensionSender);await entered;
 if(change==='active tab')h.activate(8);if(change==='URL')tabs[0].url='https://jira.example/browse/ABC-9';if(change==='permission')h.chrome.permissions.contains=async()=>false;
 release();const result=await pending;assert.equal(result.ok,false);assert.match(result.error,/changed/i);assert.equal(h.states.get(7).mode,'compact');assert.equal(h.states.get(8).mode,'compact');
});
test('unapproved tabs and incompatible controllers do not receive mutations or permission requests',async()=>{
 const h=harness(config(),[{id:7,url:'https://unrelated.example/browse/ABC-1'}]);
 assert.equal((await h.send({type:'JIRA_TRIM_GET_ACTIVE_STATE'},extensionSender)).allowed,false);
 assert.equal((await h.send({type:'JIRA_TRIM_CYCLE_MODE'},extensionSender)).ok,false);assert.equal(h.calls.messages.length,0);
 const old=harness(config());old.chrome.tabs.sendMessage=async()=>undefined;
 assert.equal((await old.send({type:'JIRA_TRIM_CYCLE_MODE'},extensionSender)).reloadRequired,true);
 assert.equal(old.states.get(7).mode,'compact');
});

test('startup access-level gate holds reads and CAS writes until migration without synchronization deadlock',async()=>{
 const legacy={version:1,sites:[{id:'one',baseUrl:'https://jira.example',scope:'issues',enabled:true,rules:[]}]},h=harness(legacy);
 let release,reached;const entered=new Promise(resolve=>reached=resolve),original=h.chrome.storage.local.setAccessLevel;
 h.chrome.storage.local.setAccessLevel=async args=>{reached();await new Promise(resolve=>release=resolve);return original(args);};
 let completed=0;const get=h.send({type:'JIRA_TRIM_GET_CONFIG'},extensionSender).then(result=>{completed++;return result;});
 const desired=config();desired.sites[0].scope='all';const set=h.send({type:'JIRA_TRIM_SET_CONFIG',config:desired,expectedConfig:config()},extensionSender).then(result=>{completed++;return result;});
 await entered;assert.equal(completed,0);assert.equal(h.calls.writes.length,0);release();
 const results=await Promise.all([get,set]);assert.ok(results.every(result=>result.ok));assert.equal(h.calls.writes.length,2);assert.equal(h.stored.jiraTrimConfig.sites[0].scope,'all');
});
