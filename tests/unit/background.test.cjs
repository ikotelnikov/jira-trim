'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '../../extension');
function harness(initial, tabs=[{id:7,url:'https://jira.example/browse/ABC-1'}]) {
  const listeners = {}, calls = {registered:[], injected:[], messages:[], options:0}, stored = {jiraTrimConfig: initial};
  let registered=[],granted=true;
  const chrome = {runtime:{id:'test-id',getURL:p=>'chrome-extension://test-id/'+p,onMessage:{addListener:fn=>listeners.message=fn},onInstalled:{addListener:fn=>listeners.install=fn},onStartup:{addListener:fn=>listeners.start=fn},openOptionsPage:async()=>calls.options++}, storage:{local:{get:async()=>stored,set:async value=>Object.assign(stored,value),setAccessLevel:async()=>{}},onChanged:{addListener:fn=>listeners.change=fn}},permissions:{contains:async()=>true,onRemoved:{addListener:fn=>listeners.removed=fn}},scripting:{getRegisteredContentScripts:async()=>registered,unregisterContentScripts:async({ids})=>{registered=registered.filter(script=>!ids.includes(script.id));},registerContentScripts:async scripts=>{registered.push(...scripts);calls.registered.push(...scripts);},executeScript:async args=>calls.injected.push(args)},tabs:{query:async()=>tabs,get:async id=>tabs.find(tab=>tab.id===id),sendMessage:async(id,message)=>calls.messages.push({id,message})}};
  const context = vm.createContext({chrome,console,URL,setTimeout,clearTimeout,structuredClone});
  context.importScripts = name=>vm.runInContext(fs.readFileSync(path.join(dir,name),'utf8'),context);
  const source = fs.existsSync(path.join(dir,'background.js')) ? fs.readFileSync(path.join(dir,'background.js'),'utf8') : '';
  vm.runInContext(source,context);
  chrome.permissions.contains=async()=>granted;
  return {calls,stored,listeners,revoke:()=>{granted=false;return listeners.removed();},registered:()=>registered, async send(message,sender){assert.equal(typeof listeners.message,'function','background must handle requests');return new Promise(resolve=>listeners.message(message,sender,resolve));}};
}
const config = ()=>({version:1, sites:[{id:'one',baseUrl:'https://jira.example',scope:'issues',enabled:true,rules:[]}]});
const extensionSender = {id:'test-id',url:'chrome-extension://test-id/options.html'};
const contentSender = {id:'test-id',url:'https://jira.example/browse/ABC-1',frameId:0,tab:{id:7}};
async function setConfig(h,config){
  const expectedConfig=structuredClone((await h.send({type:'JIRA_TRIM_GET_CONFIG'},extensionSender)).config);
  return h.send({type:'JIRA_TRIM_SET_CONFIG',config,expectedConfig},extensionSender);
}

test('background enforces sender, URL and schema before a content rule save', async()=>{
  const h=harness(config());
  assert.equal((await h.send({type:'JIRA_TRIM_SET_CONFIG',config:config()},contentSender)).ok,false);
  assert.equal((await h.send({type:'JIRA_TRIM_SAVE_RULES',siteId:'one',expectedSite:config().sites[0],rules:[]},{...contentSender,id:'evil'})).ok,false);
  assert.equal((await h.send({type:'JIRA_TRIM_SAVE_RULES',siteId:'one',expectedSite:config().sites[0],rules:[]},{...contentSender,url:'https://evil.example/browse/ABC-1'})).ok,false);
  assert.equal((await h.send({type:'JIRA_TRIM_SAVE_RULES',siteId:'one',expectedSite:config().sites[0],rules:[]},contentSender)).ok,true);
  assert.equal((await h.send({type:'JIRA_TRIM_EDIT'},contentSender)).ok,false);
  assert.equal((await h.send({type:'JIRA_TRIM_EDIT'},extensionSender)).ok,true);
  assert.ok(h.calls.messages.some(c=>c.id===7&&c.message.type==='JIRA_TRIM_EDIT'));
});

test('content saves require an exact editor baseline and serialize competing editors',async()=>{
  const h=harness(config()),baseline=structuredClone(config().sites[0]);
  const rule=id=>({id,label:id,enabled:true,mode:'block',locator:{kind:'testid',value:'environment'},ancestors:0});
  const results=await Promise.all(['first','second'].map(id=>h.send({type:'JIRA_TRIM_SAVE_RULES',siteId:'one',expectedSite:baseline,rules:[rule(id)]},contentSender)));
  assert.deepEqual(results.map(result=>({ok:result.ok,conflict:result.conflict})),[{ok:true,conflict:undefined},{ok:false,conflict:true}]);
  assert.equal(h.stored.jiraTrimConfig.sites[0].rules[0].id,'first','the stale second editor never overwrites the first');
  const latest=structuredClone(h.stored.jiraTrimConfig.sites[0]);
  for(const expectedSite of [undefined,null,{...latest,scope:'all'},{...latest,baseUrl:'https://jira.example/other'},{...latest,enabled:false},{...latest,id:'other'}]){
    const result=await h.send({type:'JIRA_TRIM_SAVE_RULES',siteId:'one',expectedSite,rules:[]},contentSender);
    assert.equal(result.ok,false,'missing, malformed or semantically different baselines never authorize saves');
    assert.equal(h.stored.jiraTrimConfig.sites[0].rules[0].id,'first');
  }
});
test('condition metadata survives worker roundtrips and participates in CAS without adding legacy defaults',async()=>{
  const initial=config(),rule={id:'legacy',enabled:true,label:'Original Jira label',mode:'block',locator:{kind:'testid',value:'work-item-field.rich-text.environment.unpinned-field'},ancestors:0};
  initial.sites[0].rules=[rule];const h=harness(initial);
  const baseline=JSON.parse(JSON.stringify((await h.send({type:'JIRA_TRIM_GET_CONTEXT'},contentSender)).site));
  assert.deepEqual(baseline,initial.sites[0]);assert.equal(Object.hasOwn(baseline.rules[0],'condition'),false);
  const saved=await h.send({type:'JIRA_TRIM_SAVE_RULES',siteId:'one',expectedSite:baseline,rules:[{...rule,condition:'empty'}]},contentSender);assert.equal(saved.ok,true);
  const latest=JSON.parse(JSON.stringify((await h.send({type:'JIRA_TRIM_GET_CONFIG'},extensionSender)).config));assert.equal(latest.sites[0].rules[0].condition,'empty');
  const stale=await h.send({type:'JIRA_TRIM_SAVE_RULES',siteId:'one',expectedSite:baseline,rules:[rule]},contentSender);assert.equal(stale.conflict,true);assert.match(stale.error,/Site settings changed/);
  const desired=structuredClone(latest);desired.sites[0].rules[0].enabled=false;
  assert.equal((await h.send({type:'JIRA_TRIM_SET_CONFIG',config:desired,expectedConfig:latest},extensionSender)).ok,true);
  assert.deepEqual(JSON.parse(JSON.stringify(h.stored.jiraTrimConfig)),desired,'settings writes preserve the condition and worker durable readback matches');
});
test('settings compare-and-set rejects stale snapshots, missing baselines and deleted-site resurrection',async()=>{
  const h=harness(config());
  const before=structuredClone((await h.send({type:'JIRA_TRIM_GET_CONFIG'},extensionSender)).config);
  const rule={id:'r1',label:'Environment',enabled:true,mode:'block',locator:{kind:'testid',value:'environment'},ancestors:0};
  assert.equal((await h.send({type:'JIRA_TRIM_SAVE_RULES',siteId:'one',expectedSite:config().sites[0],rules:[rule]},contentSender)).ok,true);
  const desired=structuredClone(before);desired.sites[0].enabled=false;
  const stale=await h.send({type:'JIRA_TRIM_SET_CONFIG',config:desired,expectedConfig:before},extensionSender);
  assert.equal(stale.conflict,true);
  assert.equal(h.stored.jiraTrimConfig.sites[0].rules[0].id,'r1');
  assert.equal((await h.send({type:'JIRA_TRIM_SET_CONFIG',config:desired},extensionSender)).ok,false,'unguarded full writes are forbidden');
  const latest=structuredClone(h.stored.jiraTrimConfig);
  assert.equal((await h.send({type:'JIRA_TRIM_SET_CONFIG',config:{version:1,sites:[]},expectedConfig:latest},extensionSender)).ok,true);
  assert.equal((await h.send({type:'JIRA_TRIM_SET_CONFIG',config:latest,expectedConfig:latest},extensionSender)).conflict,true);
  assert.equal(h.stored.jiraTrimConfig.sites.length,0);
});
for(const cleanup of ['disable','remove'])test('revoked shared-origin scopes allow sequential '+cleanup+' without regrant',async()=>{
  const initial={version:1,sites:['a','b'].map(id=>({id,baseUrl:'https://jira.example/'+id,enabled:true,scope:'issues',rules:[]}))};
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
  const h=harness({version:1,sites:[]});
  assert.equal((await setConfig(h,config())).ok,true);
  const registered=h.calls.registered.at(-1);
  assert.equal(registered.runAt,'document_start');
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
  const h=harness({version:1,sites:[]},[{id:7,url:'https://jira.example/projects/X'},{id:8}]);
  assert.equal((await setConfig(h,config())).ok,true);
  assert.ok(h.calls.injected.some(call=>call.target.tabId===7));
  assert.ok(h.calls.messages.some(call=>call.id===8&&call.message.type==='JIRA_TRIM_REFRESH'));
  assert.equal((await h.send({type:'JIRA_TRIM_SAVE_RULES',siteId:'one',expectedSite:config().sites[0],rules:[]},contentSender)).ok,false);
});
