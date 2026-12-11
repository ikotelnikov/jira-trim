'use strict';
importScripts('core.js');
const Core = globalThis.JiraTrimCore;
const KEY = 'jiraTrimConfig';
// Content scripts cannot read or write storage directly.
const upgrade=()=>({ok:false,code:'UPGRADE_REQUIRED',reloadRequired:true,error:'Jira Trim was updated. Reload this Jira tab or settings page before configuring it.'});
const extensionSender = sender => sender.id === chrome.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(chrome.runtime.getURL(''));
const contentSender = sender => sender.id === chrome.runtime.id && sender.frameId === 0 && Number.isInteger(sender.tab?.id) && /^https?:\/\//.test(sender.url || '');
async function readConfig() {
  await ready;
  const stored = await chrome.storage.local.get(KEY);
  return Core.validateConfig(stored[KEY]);
}
async function allowedSite(config, url) {
  const matches = config.sites.filter(site => Core.matchesSite(site,url)).sort((a,b)=>b.baseUrl.length-a.baseUrl.length);
  for (const site of matches) {
    if (await chrome.permissions.contains({origins:[new URL(site.baseUrl).origin+'/*']})) return site;
  }
  return null;
}
async function contentSite(sender, config) {
  if (!contentSender(sender)) throw new Error('Invalid sender.');
  const tab = await chrome.tabs.get(sender.tab.id);
  // Recheck the live tab as well as the sending document after SPA navigation.
  const site = await allowedSite(config, sender.url);
  if (!site || !Core.matchesSite(site,tab.url)) return null;
  return site;
}
let writes = Promise.resolve();
function serialized(work) {
  const result = writes.then(work);
  writes = result.catch(()=>{});
  return result;
}
// Initialization is the first writer; reads never expose an unmigrated baseline.
const ready=serialized(async()=>{
  await chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
  const raw=(await chrome.storage.local.get(KEY))[KEY];
  const config=raw===undefined?Core.emptyConfig():Core.migrateConfig(raw);
  if(raw===undefined || raw.version===1)await chrome.storage.local.set({[KEY]:config});
});
// Keep initialization failures observable to callers without an unhandled rejection.
ready.catch(()=>{});
const routedTypes=['JIRA_TRIM_GET_ACTIVE_STATE','JIRA_TRIM_SET_MODE','JIRA_TRIM_CYCLE_MODE','JIRA_TRIM_EDIT'];
let routing=Promise.resolve();
function broadcastState(){return chrome.runtime.sendMessage({type:'JIRA_TRIM_ACTIVE_STATE_CHANGED',protocolVersion:2}).catch(()=>{});}
function routeActive(message) {
  const run=async()=>{
    await ready;
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    const requestedUrl=tab?.url;
    const site=tab && await allowedSite(await readConfig(),requestedUrl);
    if(!site) {
      if(message.type==='JIRA_TRIM_EDIT'){await chrome.runtime.openOptionsPage();return {ok:true,onboarding:true};}
      if(message.type==='JIRA_TRIM_GET_ACTIVE_STATE')return {ok:true,allowed:false};
      throw new Error('Approve the active site in Settings first.');
    }
    let state;
    try {state=await chrome.tabs.sendMessage(tab.id,{type:'JIRA_TRIM_GET_ACTIVE_STATE',protocolVersion:2},{frameId:0});}
    catch {return upgrade();}
    if(state?.protocolVersion!==2 || state?.configVersion!==2 || !state.target?.documentToken || !Number.isInteger(state.target.navigationEpoch))return upgrade();
    if(!state.ok)return state;
    const [active]=await chrome.tabs.query({active:true,currentWindow:true}),live=await chrome.tabs.get(tab.id);
    const currentSite=live && await allowedSite(await readConfig(),live.url);
    if(active?.id!==tab.id || live?.url!==requestedUrl || currentSite?.id!==site.id)throw new Error('Active page or permission changed. Try again.');
    if(message.type==='JIRA_TRIM_GET_ACTIVE_STATE')return {...state,tabId:tab.id};
    if(message.type==='JIRA_TRIM_SET_MODE' && !['compact','custom','showAll'].includes(message.mode))throw new Error('Invalid display mode.');
    const result=await chrome.tabs.sendMessage(tab.id,{type:message.type,protocolVersion:2,...(message.mode===undefined?{}:{mode:message.mode}),expectedTarget:state.target,expectedUrl:requestedUrl},{frameId:0});
    if(result?.protocolVersion!==2)return upgrade();
    await broadcastState();return {...result,tabId:tab.id};
  };
  const result=routing.then(run);routing=result.catch(()=>{});return result;
}
async function handle(message,sender) {
  if (!message || typeof message.type !== 'string') throw new Error('Invalid request.');
  if(message.protocolVersion!==2 || message.type==='JIRA_TRIM_SAVE_RULES')return upgrade();
  if(routedTypes.includes(message.type)){if(!extensionSender(sender))throw new Error('Access is restricted to the extension.');return routeActive(message);}
  await ready;
  if(message.type==='JIRA_TRIM_STATE_CHANGED'){if(!contentSender(sender))throw new Error('Invalid sender.');await broadcastState();return {ok:true};}
  if (message.type === 'JIRA_TRIM_GET_CONTEXT') {
    const site = await contentSite(sender,await readConfig());
    return {ok:true,site};
  }
  if (message.type === 'JIRA_TRIM_SAVE_PROFILES') return serialized(async()=>{
    const config=await readConfig(), site=await contentSite(sender,config);
    if (!site || site.id !== message.siteId) throw new Error('This site is no longer approved.');
    if(message.expectedSite && Object.hasOwn(message.expectedSite,'rules'))return upgrade();
    const expected=Core.validateConfig({version:2,sites:[message.expectedSite]}).sites[0];
    // Validate the editor's opening snapshot inside the write queue, not when
    // receiving the request: settings or another editor may have won meanwhile.
    if(JSON.stringify(expected)!==JSON.stringify(site))return {ok:false,conflict:true,error:'Site settings changed. Reopen the editor.'};
    site.profiles=Core.validateProfiles(message.profiles);
    await chrome.storage.local.set({[KEY]:config});
    return {ok:true,site};
  });
  if (!extensionSender(sender)) throw new Error('Access is restricted to the extension.');
  if (message.type === 'JIRA_TRIM_SET_CONFIG') return serialized(async()=>{
    if(message.config?.version===1 || message.expectedConfig?.version===1)return upgrade();
    const config=Core.validateConfig(message.config);
    const expected=Core.validateConfig(message.expectedConfig),current=await readConfig();
    // Compare inside the same queue as content saves. Never merge an older
    // snapshot: that could resurrect an explicitly deleted site or rule.
    if(JSON.stringify(expected)!==JSON.stringify(current))return {ok:false,conflict:true,error:'Settings changed in another tab. Try again.'};
    for (const site of config.sites.filter(site=>site.enabled)) {
      const retained=current.sites.find(previous=>previous.id===site.id && previous.enabled && previous.baseUrl===site.baseUrl && previous.scope===site.scope);
      // Revoked entries may stay dormant while the user cleans up settings.
      // Only a new approval/enabled scope needs a grant at write time.
      if (!retained && !await chrome.permissions.contains({origins:[new URL(site.baseUrl).origin+'/*']})) throw new Error('Approve access to the site first.');
    }
    await chrome.storage.local.set({[KEY]:config});
    await syncSites();
    return {ok:true,config};
  });
  if (message.type === 'JIRA_TRIM_GET_CONFIG') return {ok:true,config:await readConfig()};
  throw new Error('Unknown request.');
}
let syncing = Promise.resolve();
function syncSites() {
  const run = async()=>{
    const config=await readConfig();
    const origins=[];
    for (const site of config.sites.filter(site=>site.enabled)) {
      const origin=new URL(site.baseUrl).origin+'/*';
      if (!origins.includes(origin) && await chrome.permissions.contains({origins:[origin]})) origins.push(origin);
    }
    const desired=origins.sort().map((origin,index)=>({id:'jira-trim-'+index,matches:[origin],js:['core.js','dom.js','editor.js','content.js'],runAt:'document_start',allFrames:false,persistAcrossSessions:true}));
    const old=(await chrome.scripting.getRegisteredContentScripts()).filter(script=>script.id.startsWith('jira-trim-'));
    const same=(left,right)=>left?.id===right.id && left.runAt===right.runAt && JSON.stringify(left.matches)===JSON.stringify(right.matches) && JSON.stringify(left.js)===JSON.stringify(right.js);
    const obsolete=old.filter(script=>!desired.some(target=>same(script,target)));
    const added=desired.filter(target=>!old.some(script=>same(script,target)));
    if(obsolete.length)await chrome.scripting.unregisterContentScripts({ids:obsolete.map(script=>script.id)});
    if(added.length)await chrome.scripting.registerContentScripts(added);
    const tabs=await chrome.tabs.query({});
    await Promise.all(tabs.filter(tab=>Number.isInteger(tab.id)).map(async tab=>{
      // Notify even removed/disabled sites so already injected scripts restore the page.
      try { await chrome.tabs.sendMessage(tab.id,{type:'JIRA_TRIM_REFRESH',protocolVersion:2}); } catch { /* No content script in unrelated tabs. */ }
      const origin=(()=>{try{return new URL(tab.url).origin+'/*';}catch{return null;}})();
      if (origin && origins.includes(origin)) {
        try {
          await chrome.scripting.executeScript({target:{tabId:tab.id},files:['core.js','dom.js','editor.js','content.js']});
          await chrome.tabs.sendMessage(tab.id,{type:'JIRA_TRIM_REFRESH',protocolVersion:2});
        } catch { /* A tab may close or navigate during synchronization. */ }
      }
    }));
  };
  const result=syncing.then(run); syncing=result.catch(console.error); return result;
}
chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes[KEY]) syncSites().catch(console.error);});
chrome.commands.onCommand.addListener(command=>{if(command==='cycle-mode')return routeActive({type:'JIRA_TRIM_CYCLE_MODE'}).catch(console.error);});
chrome.permissions.onAdded.addListener(()=>syncSites().catch(console.error));
chrome.permissions.onRemoved.addListener(()=>syncSites().catch(console.error));
chrome.runtime.onStartup.addListener(()=>syncSites().catch(console.error));
chrome.runtime.onInstalled.addListener(async details=>{
  if(details.reason==='install') await chrome.runtime.openOptionsPage();
  await syncSites();
});
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  handle(message,sender).then(result=>respond({...result,protocolVersion:2,configVersion:2}),error=>respond({ok:false,protocolVersion:2,configVersion:2,error:error.message}));
  return true;
});