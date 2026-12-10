'use strict';
importScripts('core.js');
const Core = globalThis.JiraTrimCore;
const KEY = 'jiraTrimConfig';
// Content scripts cannot read or write storage directly.
chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'}).catch(console.error);
const extensionSender = sender => sender.id === chrome.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(chrome.runtime.getURL(''));
const contentSender = sender => sender.id === chrome.runtime.id && sender.frameId === 0 && Number.isInteger(sender.tab?.id) && /^https?:\/\//.test(sender.url || '');
async function readConfig() {
  const stored = await chrome.storage.local.get(KEY);
  return Core.validateConfig(stored[KEY] || Core.emptyConfig());
}
async function allowedSite(config, url) {
  const matches = config.sites.filter(site => Core.matchesSite(site,url)).sort((a,b)=>b.baseUrl.length-a.baseUrl.length);
  for (const site of matches) {
    if (await chrome.permissions.contains({origins:[new URL(site.baseUrl).origin+'/*']})) return site;
  }
  return null;
}
async function contentSite(sender, config) {
  if (!contentSender(sender)) throw new Error('Недопустимый отправитель.');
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
async function handle(message,sender) {
  if (!message || typeof message.type !== 'string') throw new Error('Некорректный запрос.');
  if (message.type === 'JIRA_TRIM_GET_CONTEXT') {
    const site = await contentSite(sender,await readConfig());
    return {ok:true,site};
  }
  if (message.type === 'JIRA_TRIM_SAVE_RULES') return serialized(async()=>{
    const config=await readConfig(), site=await contentSite(sender,config);
    if (!site || site.id !== message.siteId) throw new Error('Сайт больше не разрешён.');
    const expected=Core.validateConfig({version:1,sites:[message.expectedSite]}).sites[0];
    // Validate the editor's opening snapshot inside the write queue, not when
    // receiving the request: settings or another editor may have won meanwhile.
    if(JSON.stringify(expected)!==JSON.stringify(site))return {ok:false,conflict:true,error:'Настройки сайта изменились. Откройте редактор заново.'};
    site.rules=Core.validateRules(message.rules);
    await chrome.storage.local.set({[KEY]:config});
    return {ok:true,site};
  });
  if (!extensionSender(sender)) throw new Error('Доступ только из расширения.');
  if (message.type === 'JIRA_TRIM_SET_CONFIG') return serialized(async()=>{
    const config=Core.validateConfig(message.config);
    const expected=Core.validateConfig(message.expectedConfig),current=await readConfig();
    // Compare inside the same queue as content saves. Never merge an older
    // snapshot: that could resurrect an explicitly deleted site or rule.
    if(JSON.stringify(expected)!==JSON.stringify(current))return {ok:false,conflict:true,error:'Настройки изменились в другой вкладке. Повторите действие.'};
    for (const site of config.sites.filter(site=>site.enabled)) {
      const retained=current.sites.find(previous=>previous.id===site.id && previous.enabled && previous.baseUrl===site.baseUrl && previous.scope===site.scope);
      // Revoked entries may stay dormant while the user cleans up settings.
      // Only a new approval/enabled scope needs a grant at write time.
      if (!retained && !await chrome.permissions.contains({origins:[new URL(site.baseUrl).origin+'/*']})) throw new Error('Сначала разрешите доступ к сайту.');
    }
    await chrome.storage.local.set({[KEY]:config});
    await syncSites();
    return {ok:true,config};
  });
  if (message.type === 'JIRA_TRIM_GET_CONFIG') return {ok:true,config:await readConfig()};
  if (message.type === 'JIRA_TRIM_EDIT') {
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab || !await allowedSite(await readConfig(),tab.url)) {
      await chrome.runtime.openOptionsPage();
      return {ok:true,onboarding:true};
    }
    await chrome.tabs.sendMessage(tab.id,{type:'JIRA_TRIM_EDIT'});
    return {ok:true};
  }
  throw new Error('Неизвестный запрос.');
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
      try { await chrome.tabs.sendMessage(tab.id,{type:'JIRA_TRIM_REFRESH'}); } catch { /* No content script in unrelated tabs. */ }
      const origin=(()=>{try{return new URL(tab.url).origin+'/*';}catch{return null;}})();
      if (origin && origins.includes(origin)) {
        try {
          await chrome.scripting.executeScript({target:{tabId:tab.id},files:['core.js','dom.js','editor.js','content.js']});
          await chrome.tabs.sendMessage(tab.id,{type:'JIRA_TRIM_REFRESH'});
        } catch { /* A tab may close or navigate during synchronization. */ }
      }
    }));
  };
  const result=syncing.then(run); syncing=result.catch(console.error); return result;
}
chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes[KEY]) syncSites().catch(console.error);});
chrome.permissions.onRemoved.addListener(()=>syncSites().catch(console.error));
chrome.runtime.onStartup.addListener(()=>syncSites().catch(console.error));
chrome.runtime.onInstalled.addListener(async details=>{
  if(details.reason==='install') await chrome.runtime.openOptionsPage();
  await syncSites();
});
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  handle(message,sender).then(respond,error=>respond({ok:false,error:error.message}));
  return true;
});
