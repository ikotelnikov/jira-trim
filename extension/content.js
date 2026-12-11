/* One isolated controller per top-level document. No page data leaves the tab. */
(function () {
  'use strict';
  // Old controllers have closed-over v1 modules. Refresh makes them fail closed;
  // only reloading the document can upgrade those closures safely.
  if(window.__jiraTrimController) {window.__jiraTrimController.refresh();return;}
  const Core=window.JiraTrimCore, DOM=window.JiraTrimDOM;
  const MARK='data-jira-trim-hidden', modes=['compact','custom','showAll'];
  const documentToken=Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
  const style=document.createElement('style'); style.id='jira-trim-style';
  style.textContent='['+MARK+']{display:none!important}';
  let site=null, editor=null, observer=null, timer=null, refreshSequence=0;
  let lastUrl=location.href, hidden=new Set(), activeMode='compact', navigationEpoch=0, revision=0;
  let actions=Promise.resolve(), latestRefresh=Promise.resolve();
  function pageKey(value) {
    const url=new URL(value),issue=url.pathname.match(/\/(?:browse|issues)\/([A-Z][A-Z0-9_]*-\d+)(?:\/|$)/i)?.[1] || ((/\/issues\/?$/.test(url.pathname)||/\/projects\//.test(url.pathname))?url.searchParams.get('selectedIssue'):null);
    return url.origin+(issue?'|issue:'+issue.toUpperCase():url.pathname+url.search);
  }
  function target(){return {documentToken,navigationEpoch};}
  function state(){return {ok:true,allowed:!!site,mode:activeMode,editorOpen:!!editor,target:target(),revision};}
  function changed(){revision++;chrome.runtime.sendMessage({type:'JIRA_TRIM_STATE_CHANGED',protocolVersion:2}).catch(()=>{});}
  async function message(payload) {
    const result=await chrome.runtime.sendMessage({...payload,protocolVersion:2});
    if(result?.protocolVersion!==2 || result?.configVersion!==2)throw new Error('Jira Trim was updated. Reload the extension and this page.');
    if(!result.ok) throw new Error(result.error || 'Extension unavailable. Reload the page.');
    return result;
  }
  function restore() {
    for(const node of hidden) node.removeAttribute(MARK);
    hidden.clear();
    document.querySelectorAll('['+MARK+']').forEach(node=>node.removeAttribute(MARK));
  }
  function apply() {
    if(!document.documentElement) return;
    if(!style.isConnected && site) document.documentElement.append(style);
    const next=new Set();
    if(site && Core.matchesSite(site,location.href) && activeMode!=='showAll') {
      const profiles=editor?.profiles || site.profiles;
      for(const rule of profiles[activeMode].rules.filter(rule=>rule.enabled))for(const node of DOM.resolveRule(rule))next.add(node);
      if(activeMode==='compact')for(const node of DOM.emptyFieldTargets())next.add(node);
    }
    for(const node of hidden) if(!next.has(node)) node.removeAttribute(MARK);
    document.querySelectorAll('['+MARK+']').forEach(node=>{if(!next.has(node)) node.removeAttribute(MARK);});
    for(const node of next) if(!node.hasAttribute(MARK)) node.setAttribute(MARK,'');
    hidden=next;
  }
  function setMode(mode) {
    if(!modes.includes(mode))throw new Error('Invalid display mode.');
    if(activeMode!==mode){activeMode=mode;editor?.setMode(mode);apply();changed();}
  }
  function scheduleApply() {
    if(!site)return;
    clearTimeout(timer);
    timer=setTimeout(()=>{if(location.href!==lastUrl) urlChanged();else {apply();editor?.ensureMounted();}},60);
  }
  for(const name of ['input','change','focusin','focusout'])document.addEventListener(name,event=>{
    if(DOM.field(event.target))scheduleApply();
  },true);
  function observe() {
    if(observer) return;
    observer=new MutationObserver(records=>{
      if(!records.some(record=>record.type==='attributes' || record.type==='characterData' || Array.from(record.addedNodes).some(node=>node!==style && node.id!=='jira-trim-root') || Array.from(record.removedNodes).some(node=>node===style||node.id==='jira-trim-root'||node.nodeType===1||node.nodeType===3))) return;
      scheduleApply();
    });
    observer.observe(document,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['data-testid','id','value','checked','selected','contenteditable','role','aria-expanded','data-read-view-fit-container-width','data-component-selector','aria-label','aria-valuenow','aria-valuetext','aria-selected','aria-hidden','aria-live','type']});
  }
  function closeEditor() {if(editor) {editor.destroy();editor=null;changed();}}
  function deactivate(){closeEditor();site=null;restore();observer?.disconnect();observer=null;style.remove();}
  function refresh() {
    const sequence=++refreshSequence,requestedUrl=location.href,epoch=navigationEpoch;
    const run=async()=>{try {
      const result=await message({type:'JIRA_TRIM_GET_CONTEXT'});
      if(sequence!==refreshSequence)return latestRefresh;
      if(requestedUrl!==location.href || epoch!==navigationEpoch)return;
      const next=result.site && Core.matchesSite(result.site,location.href) ? Core.validateConfig({version:2,sites:[result.site]}).sites[0]:null;
      const different=JSON.stringify(next)!==JSON.stringify(site),newIdentity=next?.id!==site?.id;
      if(editor && different)closeEditor();
      if(newIdentity)activeMode='compact';
      site=next;
      if(!site)deactivate();else {observe();apply();}
      if(different)changed();
    } catch {
      if(sequence!==refreshSequence)return latestRefresh;
      if(requestedUrl!==location.href || epoch!==navigationEpoch)return;
      deactivate();changed();
    }};
    latestRefresh=run();return latestRefresh;
  }
  function urlChanged() {
    if(location.href===lastUrl) return;
    const previous=lastUrl;lastUrl=location.href;navigationEpoch++;closeEditor();restore();
    if(pageKey(previous)!==pageKey(lastUrl))activeMode='compact';
    changed();return refresh();
  }
  setInterval(urlChanged,400);
  window.addEventListener('popstate',urlChanged);window.addEventListener('hashchange',urlChanged);
  function openEditor() {
    if(editor){editor.ensureMounted();return;}
    const editingUrl=location.href,epoch=navigationEpoch,expectedSite=JSON.parse(JSON.stringify(site));
    const session=window.JiraTrimEditor.create({site,profiles:site.profiles,mode:activeMode,onCycle:()=>queueAction({type:'JIRA_TRIM_CYCLE_MODE',expectedTarget:target(),expectedUrl:location.href}).catch(()=>{}),onModeChange:mode=>queueAction({type:'JIRA_TRIM_SET_MODE',mode,expectedTarget:target(),expectedUrl:location.href}).catch(()=>{}),onDraftChange:apply,
      onCancel(){if(editor===session){closeEditor();apply();}},
      async onSave(profiles){
        if(editor!==session)return;
        await message({type:'JIRA_TRIM_SAVE_PROFILES',siteId:expectedSite.id,expectedSite,profiles});
        if(editor!==session || JSON.stringify(site)!==JSON.stringify(expectedSite) || location.href!==editingUrl || navigationEpoch!==epoch || !Core.matchesSite(site,location.href))return;
        await refresh();
        if(editor===session){closeEditor();apply();}
      }
    });
    editor=session;changed();
  }
  function queueAction(payload) {
    const requestedUrl=location.href,pending=urlChanged(),epoch=navigationEpoch;
    const run=async()=>{
      await (pending || refresh());
      if(location.href!==requestedUrl || location.href!==lastUrl || epoch!==navigationEpoch || payload.expectedUrl!==undefined && payload.expectedUrl!==location.href || payload.expectedTarget && JSON.stringify(payload.expectedTarget)!==JSON.stringify(target())) {
        urlChanged();throw new Error('Page changed. Reopen the editor or try again on the current page.');
      }
      if(payload.type==='JIRA_TRIM_GET_ACTIVE_STATE')return state();
      if(!site)throw new Error('Approve this site in Settings first.');
      if(!payload.expectedTarget)throw new Error('Page identity is missing. Try again.');
      if(payload.type==='JIRA_TRIM_SET_MODE')setMode(payload.mode);
      if(payload.type==='JIRA_TRIM_CYCLE_MODE')setMode(modes[(modes.indexOf(activeMode)+1)%modes.length]);
      if(payload.type==='JIRA_TRIM_EDIT')openEditor();
      return state();
    };
    const result=actions.then(run);actions=result.catch(()=>{});return result;
  }
  chrome.runtime.onMessage.addListener((payload,sender,respond)=>{
    const trusted=sender.id===chrome.runtime.id && typeof sender.url==='string' && sender.url.startsWith(chrome.runtime.getURL(''));
    if(!trusted) return false;
    const reply=result=>respond({...result,protocolVersion:2,configVersion:2});
    if(payload.protocolVersion!==2){reply({ok:false,reloadRequired:true,error:'Reload this Jira tab after updating Jira Trim.'});return false;}
    if(payload.type==='JIRA_TRIM_REFRESH') {refresh().then(()=>reply(state()));return true;}
    if(!['JIRA_TRIM_GET_ACTIVE_STATE','JIRA_TRIM_SET_MODE','JIRA_TRIM_CYCLE_MODE','JIRA_TRIM_EDIT'].includes(payload.type))return false;
    queueAction(payload).then(reply,error=>reply({ok:false,error:error.message}));return true;
  });
  window.__jiraTrimController={protocolVersion:2,refresh};
  refresh();
})();
