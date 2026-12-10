/* One isolated controller per top-level document. No page data leaves the tab. */
(function () {
  'use strict';
  if(window.__jiraTrimController) {window.__jiraTrimController.refresh();return;}
  const Core=window.JiraTrimCore, DOM=window.JiraTrimDOM;
  const MARK='data-jira-trim-hidden';
  const style=document.createElement('style'); style.id='jira-trim-style';
  style.textContent='['+MARK+']{display:none!important}';
  let site=null, editor=null, observer=null, timer=null, refreshSequence=0;
  let lastUrl=location.href, hidden=new Set();
  async function message(payload) {
    const result=await chrome.runtime.sendMessage(payload);
    if(!result?.ok) throw new Error(result?.error || 'Extension unavailable. Reload the page.');
    return result;
  }
  function restore() {
    for(const node of hidden) node.removeAttribute(MARK);
    hidden.clear();
    // React may have cloned a marked wrapper before replacing it.
    document.querySelectorAll('['+MARK+']').forEach(node=>node.removeAttribute(MARK));
  }
  function apply(rules=editor?.rules || site?.rules || []) {
    if(!document.documentElement) return;
    if(!style.isConnected) document.documentElement.append(style);
    const next=new Set();
    if(site && Core.matchesSite(site,location.href)) for(const rule of rules.filter(rule=>rule.enabled)) {
      for(const node of DOM.resolveRule(rule)) next.add(node);
    }
    for(const node of hidden) if(!next.has(node)) node.removeAttribute(MARK);
    // Clear orphan markers left by cloned nodes, without changing React child trees.
    document.querySelectorAll('['+MARK+']').forEach(node=>{if(!next.has(node)) node.removeAttribute(MARK);});
    for(const node of next) if(!node.hasAttribute(MARK)) node.setAttribute(MARK,'');
    hidden=next;
  }
  function scheduleApply() {
    if(!site)return;
    clearTimeout(timer);
    timer=setTimeout(()=>{if(location.href!==lastUrl) urlChanged();else {apply();editor?.ensureMounted();}},60);
  }
  // Value properties do not produce attribute mutations. These events also
  // keep an active blank editor visible until focus leaves the field.
  for(const name of ['input','change','focusin','focusout'])document.addEventListener(name,event=>{
    if(DOM.field(event.target))scheduleApply();
  },true);
  function observe() {
    if(observer) return;
    observer=new MutationObserver(records=>{
      if(!records.some(record=>record.type==='attributes' || record.type==='characterData' || Array.from(record.addedNodes).some(node=>node!==style && node.id!=='jira-trim-root') || Array.from(record.removedNodes).some(node=>node===style||node.id==='jira-trim-root'||node.nodeType===1||node.nodeType===3))) return;
      scheduleApply();
    });
    observer.observe(document,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['data-testid','id','value','checked','selected','contenteditable','role']});
  }
  function closeEditor() {if(editor) {editor.destroy();editor=null;}}
  async function refresh() {
    const sequence=++refreshSequence;
    try {
      const result=await message({type:'JIRA_TRIM_GET_CONTEXT'});
      if(sequence!==refreshSequence) return;
      const next=result.site && Core.matchesSite(result.site,location.href) ? result.site:null;
      // A settings change invalidates drafts; do not overwrite new permissions with stale edits.
      if(editor && (!next || next.id!==site?.id || JSON.stringify(next)!==JSON.stringify(site))) closeEditor();
      site=next;
      if(!site) {closeEditor();restore();observer?.disconnect();observer=null;style.remove();return;}
      observe();apply();
    } catch {closeEditor();site=null;restore();observer?.disconnect();observer=null;style.remove();}
  }
  function urlChanged() {
    if(location.href===lastUrl) return;
    lastUrl=location.href;closeEditor();restore();
    return refresh();
  }
  // URL-only polling is cheap and catches pushState in the page's isolated JS world.
  setInterval(urlChanged,400);
  window.addEventListener('popstate',urlChanged);window.addEventListener('hashchange',urlChanged);
  chrome.runtime.onMessage.addListener((payload,sender,respond)=>{
    const trusted=sender.id===chrome.runtime.id && typeof sender.url==='string' && sender.url.startsWith(chrome.runtime.getURL(''));
    if(!trusted) return false;
    if(payload.type==='JIRA_TRIM_REFRESH') {refresh().then(()=>respond({ok:true}));return true;}
    if(payload.type==='JIRA_TRIM_EDIT') {
      const requestedUrl=location.href;
      // Reconcile pending navigation before a new session owns the current URL.
      (urlChanged() || refresh()).then(()=>{
        if(location.href!==requestedUrl || location.href!==lastUrl) {
          urlChanged();
          return respond({ok:false,error:'Page changed. Reopen the editor on the current page.'});
        }
        if(!site) return respond({ok:false,error:'Approve this site in Settings first.'});
        if(editor) {closeEditor();apply();}
        else if(window.JiraTrimEditor) {
          const editingUrl=location.href,expectedSite=JSON.parse(JSON.stringify(site));
          const session=window.JiraTrimEditor.create({site,apply,rules:site.rules,
            onCancel(){if(editor===session){closeEditor();apply();}},
            async onSave(rules){
              if(editor!==session)return;
              await message({type:'JIRA_TRIM_SAVE_RULES',siteId:expectedSite.id,expectedSite,rules});
              // A successful write is not authority for this document's current
              // lifecycle. Never install a delayed snapshot over newer context.
              if(editor!==session || JSON.stringify(site)!==JSON.stringify(expectedSite) || location.href!==editingUrl || !Core.matchesSite(site,location.href))return;
              // Recheck live permissions/scope instead of trusting the save reply.
              await refresh();
              if(editor===session){closeEditor();apply();}
            }
          });
          editor=session;
        }
        respond({ok:true});
      });
      return true;
    }
    return false;
  });
  window.__jiraTrimController={refresh};
  refresh();
})();