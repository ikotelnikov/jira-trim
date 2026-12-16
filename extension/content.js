/* One isolated controller per document. Engine work stays local; opt-in diagnostics cross only the authenticated extension boundary. */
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
  let site=null, editor=null, observer=null, timer=null, queuedAt=null, refreshSequence=0, contextUrl=null;
  let lastUrl=location.href, hidden=new Set(), activeMode='compact', navigationEpoch=0, revision=0;
  let actions=Promise.resolve(), latestRefresh=Promise.resolve();
  // Ordinary updates classify only dirty anchors. Cached automatic targets are
  // always unioned with freshly resolved manual rules, never used as stickiness.
  const fields=new Map(), identities=new Map(), dirtyFields=new Set(), automaticTargets=new Map();
  const MAX_UPDATE_WAIT_MS=60; // Non-resetting engine deadline, not a real-time guarantee.
  function dirtyIdentity(id){for(const anchor of identities.get(id)||[])dirtyFields.add(anchor);}
  function trackField(anchor) {
    const previous=fields.get(anchor),id=anchor.isConnected && DOM.isField(anchor)?anchor.getAttribute('data-testid'):null;
    if(previous===id)return;
    if(previous!==undefined){const peers=identities.get(previous);peers.delete(anchor);if(!peers.size)identities.delete(previous);fields.delete(anchor);dirtyIdentity(previous);}
    if(id!==null){fields.set(anchor,id);if(!identities.has(id))identities.set(id,new Set());identities.get(id).add(anchor);dirtyIdentity(id);}
    dirtyFields.add(anchor);
  }
  function discoverFields(root) {
    if(root.nodeType!==1)return;
    if(DOM.isField(root) || fields.has(root)){trackField(root);dirtyFields.add(root);}
    for(const node of root.querySelectorAll('[data-testid]'))if(DOM.isField(node) || fields.has(node)){trackField(node);dirtyFields.add(node);}
  }
  function resetFields() {fields.clear();identities.clear();dirtyFields.clear();automaticTargets.clear();}
  function cancelUpdate(){clearTimeout(timer);timer=null;queuedAt=null;dirtyFields.clear();}
  // Passive, opt-in telemetry stays in this isolated world. No idle buffers,
  // observers or timers; read/start/stop never enter the engine's action queue.
  let diagnostics=null, diagnosticResult=null, diagnosticIdentity=null;
  const diagnosticGeneration='diag-controller-1';
  function diagnosticDiscard(){diagnostics?.finish(null);diagnostics=null;diagnosticResult=null;diagnosticIdentity=null;}
  function diagnosticStart(options) {
    diagnosticDiscard();
    const started=performance.now(),url=location.href,ids=new Map(),classified=new WeakMap(),lastSnapshots=new Map();
    const data={generations:{controller:diagnosticGeneration,core:Core.diagnosticGeneration,dom:DOM.diagnosticGeneration},elapsedMs:0,reason:'recording',state:{},stats:{requests:0,resets:0,applies:0,totalApplyMs:0,maxApplyMs:0,maxPendingAgeMs:0},fields:[],events:[],mutations:[],truncated:{}};
    let pendingSince=queuedAt,sampler=null,deadline=null,active=true,classificationCount=0;
    const elapsed=()=>Math.min(30000,Math.max(0,performance.now()-started));
    const event=entry=>{if(data.events.length<400)data.events.push({t:elapsed(),...entry});else data.truncated.events=true;};
    const increment=(key)=>{data.stats[key]=Math.min(1e9,data.stats[key]+1);};
    function pendingAge(){const age=pendingSince===null?0:performance.now()-pendingSince;data.stats.maxPendingAgeMs=Math.max(data.stats.maxPendingAgeMs,age);return age;}
    function snapshotState(){data.state={allowed:!!site,mode:activeMode,navigationEpoch,editorOpen:!!editor};data.elapsedMs=elapsed();}
    function sample() {
      if(!active)return;
      if(location.href!==url || !site){diagnosticDiscard();return;}
      // Wall elapsed work includes computed-style/possible forced-layout cost.
      const sampleStarted=performance.now();
      try {sampleWork();} finally {
        try {options?.onSampleCost?.(Math.max(0,performance.now()-sampleStarted));}catch{/* Diagnostic hooks cannot affect the engine. */}
      }
    }
    function sampleWork() {
      snapshotState();
      let expectedRule=false;
      try {expectedRule=Array.from(style.sheet?.cssRules||[]).some(rule=>rule.selectorText==='['+MARK+']' && rule.style?.display==='none' && rule.style.getPropertyPriority('display')==='important');}catch{/* Disconnected style. */}
      event({kind:'sample',pendingAgeMs:pendingAge(),styleCount:document.querySelectorAll('#jira-trim-style').length,styleConnected:style.isConnected,expectedRule,...data.state});
      const walker=document.createTreeWalker(document.documentElement,NodeFilter.SHOW_ELEMENT),found=new Map();
      let node=walker.currentNode,scanned=0;
      while(node && scanned++<4000) {
        if(DOM.isField(node)) {
          const key=node.getAttribute('data-testid');
          if(key.length>512){data.truncated.fields=true;node=walker.nextNode();continue;}
          if(ids.has(key) || ids.size<64) {
            if(!ids.has(key)) {const id=ids.size+1;ids.set(key,id);const type=key.split('.')[1];data.fields.push({id,type:['rich-text','text','number','date','user','select','labels','status','priority'].includes(type)?type:'other'});}
            const previous=found.get(key);if(previous)previous.count++;else found.set(key,{node,count:1});
          } else data.truncated.fields=true;
        }
        node=walker.nextNode();
      }
      if(node)data.truncated.scan=true;
      for(const [key,item] of found) {
        const node=item.node;let ancestor=node.parentElement,ancestorMarked=false,ancestorHidden=false,depth=0;
        while(ancestor && depth++<32){
          if(ancestor.hasAttribute(MARK))ancestorMarked=true;
          const computed=getComputedStyle(ancestor);if(computed.display==='none' || computed.visibility==='hidden')ancestorHidden=true;
          ancestor=ancestor.parentElement;
        }
        const focus=document.activeElement;
        let focusType='none';
        if(node.contains(focus))focusType=focus.matches('input')?'input':focus.matches('textarea')?'textarea':focus.matches('select')?'select':focus.matches('[contenteditable]:not([contenteditable="false"])')?'contenteditable':focus.matches('[role="textbox"]')?'textbox':focus.matches('button')?'button':'other';
        const bounds=node.getBoundingClientRect();
        const entry={kind:'field',field:ids.get(key),duplicates:item.count,classification:classified.get(node)||'unknown',marked:node.hasAttribute(MARK),ancestorMarked,ancestorHidden,visible:bounds.height>0 && bounds.width>0 && getComputedStyle(node).visibility!=='hidden',height:bounds.height,focus:focusType};
        const signature=JSON.stringify(entry);if(lastSnapshots.get(key)!==signature){event(entry);lastSnapshots.set(key,signature);}
      }
    }
    const recorder={
      // requests counts relevant engine requests; coalescing is not a reset.
      // schema-v1 resets remains zero for this non-resetting scheduler.
      request(since){increment('requests');if(pendingSince===null)pendingSince=since;pendingAge();},
      applyStart(){increment('applies');pendingAge();pendingSince=null;return performance.now();},
      applyEnd(start){const duration=performance.now()-start;data.stats.totalApplyMs+=duration;data.stats.maxApplyMs=Math.max(data.stats.maxApplyMs,duration);event({kind:'apply',durationMs:duration});},
      context(outcome){event({kind:'context',outcome});},
      mutations(records){
        if(records.length>200)data.truncated.mutations=true;
        for(const record of records.slice(0,200)) {
          const type=['childList','characterData','attributes'].includes(record.type)?record.type:'other';
          const attribute=Core.diagnosticAttributes.includes(record.attributeName)?record.attributeName:'other';
          const inField=!!DOM.field(record.target.nodeType===1?record.target:record.target.parentElement);
          let entry=data.mutations.find(item=>item.type===type && item.attribute===attribute && item.inField===inField);
          if(!entry){entry={type,attribute,inField,count:0};data.mutations.push(entry);}entry.count=Math.min(1e9,entry.count+1);
        }
      },
      report(){snapshotState();pendingAge();return Core.censorDiagnosticReport(data,{manifestVersion:chrome.runtime.getManifest().version});},
      finish(reason){
        if(!active)return;active=false;clearInterval(sampler);clearTimeout(deadline);DOM.setDiagnosticClassification(null);
        if(reason){snapshotState();pendingAge();data.reason=reason;diagnosticResult=Core.censorDiagnosticReport(data,{manifestVersion:chrome.runtime.getManifest().version});}
        ids.clear();lastSnapshots.clear();if(diagnostics===recorder)diagnostics=null;
        try {options?.onFinish?.(reason);}catch{/* Diagnostic hooks cannot affect cleanup. */}
      }
    };
    diagnostics=recorder;diagnosticIdentity={url,target:target(),recordingToken:options?.recordingToken ?? Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('')};
    DOM.setDiagnosticClassification((node,result,info)=>{
      // Only fixed enums cross into telemetry. A legacy false is not proof of
      // population; unknown widgets/editors must remain explicitly unknown.
      const classification=info?.state==='present'?'filled':info?.state==='empty' || result?'empty':'unknown';
      if(classified.has(node))classified.set(node,classification);
      else if(classificationCount<128){classified.set(node,classification);classificationCount++;}
      else data.truncated.fields=true;
    });
    sample();if(!active || diagnostics!==recorder)return;
    sampler=setInterval(sample,options?.sampleMs ?? 250);deadline=setTimeout(()=>recorder.finish('duration'),30000);
  }
  function diagnosticMessage(payload) {
    const supported=Core.diagnosticGeneration==='diag-core-1' && DOM.diagnosticGeneration==='diag-dom-1' && typeof DOM.setDiagnosticClassification==='function';
    const fail=code=>({ok:false,diagnosticVersion:1,code});
    if(!supported)return fail('RELOAD_REQUIRED');
    if(payload.type==='JIRA_TRIM_DIAGNOSTICS_PROBE')return {ok:true,diagnosticVersion:1,allowed:!!site && location.href===lastUrl,target:target()};
    if(payload.type==='JIRA_TRIM_DIAGNOSTICS_START') {
      if(location.href!==lastUrl || payload.expectedUrl!==location.href || JSON.stringify(payload.expectedTarget)!==JSON.stringify(target()) || !site || !Core.matchesSite(site,location.href))return fail('TARGET_CHANGED');
      if(diagnostics || enhancedDiagnostics?.isOpen)return fail('RECORDING_EXISTS');diagnosticStart();
      return {ok:true,diagnosticVersion:1,target:target(),recordingToken:diagnosticIdentity.recordingToken};
    }
    if(!diagnosticIdentity)return fail('NO_RECORDING');
    if(location.href!==diagnosticIdentity.url || JSON.stringify(target())!==JSON.stringify(diagnosticIdentity.target)){diagnosticDiscard();return fail('TARGET_CHANGED');}
    if(JSON.stringify(payload.expectedTarget)!==JSON.stringify(diagnosticIdentity.target) || payload.recordingToken!==diagnosticIdentity.recordingToken)return fail('TARGET_CHANGED');
    if(payload.type==='JIRA_TRIM_DIAGNOSTICS_DISCARD'){diagnosticDiscard();return {ok:true,diagnosticVersion:1};}
    if(payload.type==='JIRA_TRIM_DIAGNOSTICS_STOP')diagnostics?.finish('manual');
    if(!['JIRA_TRIM_DIAGNOSTICS_STOP','JIRA_TRIM_DIAGNOSTICS_REPORT'].includes(payload.type))return fail('UNKNOWN_REQUEST');
    return {ok:true,diagnosticVersion:1,target:target(),recordingToken:diagnosticIdentity.recordingToken,recording:!!diagnostics,report:diagnostics?diagnostics.report():diagnosticResult};
  }
  function disposeDiagnostics(){
    // The particular factory instance owns its generations; disposal is local
    // and must not enter the action queue or destroy a freshly opened panel.
    const controller=enhancedDiagnostics;
    try {controller?.dispose();}catch{/* Lifecycle cleanup must remain local. */}
    diagnosticDiscard();
  }
  window.addEventListener('pagehide',disposeDiagnostics);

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
  function apply(full=true) {
    if(!document.documentElement) return;
    if(full){cancelUpdate();resetFields();discoverFields(document.documentElement);}
    const batch=Array.from(dirtyFields);dirtyFields.clear();
    const diagnosticApply=diagnostics,diagnosticApplyStart=diagnosticApply?.applyStart();
    if(!style.isConnected && site) document.documentElement.append(style);
    const next=new Set();
    if(site && Core.matchesSite(site,location.href) && activeMode!=='showAll') {
      const profiles=editor?.profiles || site.profiles;
      for(const rule of profiles[activeMode].rules.filter(rule=>rule.enabled))for(const node of DOM.resolveRule(rule))next.add(node);
      if(activeMode==='compact') {
        for(const anchor of batch)automaticTargets.delete(anchor);
        const anchors=batch.filter(anchor=>fields.has(anchor) && anchor.isConnected);
        // The iterable API reconciles just this batch, retaining actual identity
        // collision and wrapper safety checks in the shared DOM policy.
        const targets=DOM.emptyFieldTargets(anchors);
        for(const anchor of anchors){const target=targets.find(node=>node===anchor || node.contains(anchor));if(target)automaticTargets.set(anchor,target);}
        for(const [anchor,node] of automaticTargets)if(anchor.isConnected && node.isConnected)next.add(node);else automaticTargets.delete(anchor);
      }
    }
    for(const node of hidden) if(!next.has(node)) node.removeAttribute(MARK);
    if(full)document.querySelectorAll('['+MARK+']').forEach(node=>{if(!next.has(node))node.removeAttribute(MARK);});
    for(const node of next) if(!node.hasAttribute(MARK)) node.setAttribute(MARK,'');
    hidden=next;
    diagnosticApply?.applyEnd(diagnosticApplyStart);
  }
  function setMode(mode) {
    if(!modes.includes(mode))throw new Error('Invalid display mode.');
    if(activeMode!==mode){activeMode=mode;editor?.setMode(mode);apply();changed();}
  }
  function scheduleApply() {
    if(!site || location.href===lastUrl && contextUrl!==lastUrl)return;
    if(timer===null)queuedAt=performance.now();
    diagnostics?.request(queuedAt);
    // A queued batch owns its deadline: later requests coalesce, never defer it.
    if(timer!==null)return;
    timer=setTimeout(()=>{timer=null;queuedAt=null;if(location.href!==lastUrl) urlChanged();else if(site && contextUrl===lastUrl){apply(false);editor?.ensureMounted();}},MAX_UPDATE_WAIT_MS);
  }
  for(const name of ['input','change','focusin','focusout'])document.addEventListener(name,event=>{
    const anchor=DOM.field(event.target);
    if(anchor){if(DOM.isField(anchor)){trackField(anchor);dirtyFields.add(anchor);}scheduleApply();}
  },true);
  function extensionUINode(node) {
    const element=node?.nodeType===1?node:node?.parentElement;
    if(!element)return false;
    const selector='#jira-trim-root,#jira-trim-diagnostics-root';
    if(element.closest(selector))return true;
    // Shadow descendants are not native children of their host, including after
    // removal. No reference to an active editor instance is needed for cleanup.
    const host=element.getRootNode?.().host;
    return !!host?.matches(selector);
  }
  function hostMutationRecords(records) {
    const result=[];
    for(const record of records) {
      if(extensionUINode(record.target))continue;
      if(record.type!=='childList'){result.push(record);continue;}
      const addedNodes=Array.from(record.addedNodes).filter(node=>!extensionUINode(node));
      const removedNodes=Array.from(record.removedNodes).filter(node=>!extensionUINode(node));
      if(!addedNodes.length && !removedNodes.length)continue;
      // Preserve mixed host/UI records; do not hide genuine native mutations.
      result.push(addedNodes.length===record.addedNodes.length && removedNodes.length===record.removedNodes.length?record:{type:'childList',target:record.target,addedNodes,removedNodes});
    }
    return result;
  }
  function observe() {
    if(observer) return;
    observer=new MutationObserver(rawRecords=>{
      const records=hostMutationRecords(rawRecords);
      diagnostics?.mutations(records);
      let relevant=false;
      for(const record of records) {
        const node=record.target.nodeType===1?record.target:record.target.parentElement;
        if(!node || node===style || node.closest('#jira-trim-root'))continue;
        const anchor=DOM.field(node);
        if(anchor){if(DOM.isField(anchor)){trackField(anchor);dirtyFields.add(anchor);}relevant=true;}
        if(record.type==='attributes' && record.attributeName==='data-testid') {
          if(fields.has(node) || DOM.isField(node)){trackField(node);relevant=true;}
        }
        // The spacing parent is part of an automatic target's proof, even when
        // the changed node is outside the value/field subtree.
        if(record.type!=='childList')for(const field of fields.keys())if(field.parentElement===node || record.type==='attributes' && ['id','role'].includes(record.attributeName) && node.contains(field)){dirtyFields.add(field);relevant=true;}
        if(record.type==='childList') {
          // Removed/moved anchors are pruned from the index, not rediscovered by
          // a page-wide selector. Added subtrees alone need identity discovery.
          if(record.removedNodes.length)for(const field of fields.keys())if(!field.isConnected){trackField(field);relevant=true;}
          for(const added of record.addedNodes)if(added.nodeType===1 && added!==style && added.id!=='jira-trim-root'){
            discoverFields(added);
            // Host cloneNode copies our marker too. Adopt only marks in the
            // added subtree so reconciliation can remove inherited hiding.
            if(added.hasAttribute(MARK)){hidden.add(added);relevant=true;}
            for(const marked of added.querySelectorAll('['+MARK+']')){hidden.add(marked);relevant=true;}
          }
          // A direct parent change can invalidate a previously safe wrapper.
          for(const field of fields.keys())if(field.parentElement===node){dirtyFields.add(field);relevant=true;}
          if(!style.isConnected || editor && !document.getElementById('jira-trim-root'))relevant=true;
        }
        // Manual locators/boundaries/conditional rules can depend on surrounding
        // structure. Resolve them afresh without reclassifying the auto cache.
        if((editor?.profiles || site?.profiles)?.[activeMode]?.rules.some(rule=>rule.enabled))relevant=true;
      }
      if(relevant || dirtyFields.size)scheduleApply();
    });
    observer.observe(document,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['data-testid','id','class','style','value','checked','selected','href','multiple','contenteditable','role','aria-expanded','data-read-view-fit-container-width','data-component-selector','aria-label','aria-valuenow','aria-valuetext','aria-selected','aria-hidden','aria-live','type']});
  }
  function closeEditor() {if(editor) {editor.destroy();editor=null;changed();}}
  function deactivate(){cancelUpdate();resetFields();disposeDiagnostics();closeEditor();site=null;contextUrl=null;restore();observer?.disconnect();observer=null;style.remove();}
  function refresh() {
    const sequence=++refreshSequence,requestedUrl=location.href,epoch=navigationEpoch;
    const run=async()=>{try {
      const result=await message({type:'JIRA_TRIM_GET_CONTEXT'});
      diagnostics?.context(sequence!==refreshSequence?'superseded':requestedUrl!==location.href || epoch!==navigationEpoch?'navigation':result.site?'allowed':'denied');
      if(sequence!==refreshSequence)return latestRefresh;
      if(requestedUrl!==location.href || epoch!==navigationEpoch)return;
      const next=result.site && Core.matchesSite(result.site,location.href) ? Core.validateConfig({version:2,sites:[result.site]}).sites[0]:null;
      const different=JSON.stringify(next)!==JSON.stringify(site),newIdentity=next?.id!==site?.id;
      if(editor && different)closeEditor();
      if(newIdentity)activeMode='compact';
      site=next;contextUrl=next?requestedUrl:null;
      if(!site)deactivate();else {observe();apply();}
      if(different)changed();
    } catch {
      diagnostics?.context('unavailable');
      if(sequence!==refreshSequence)return latestRefresh;
      if(requestedUrl!==location.href || epoch!==navigationEpoch)return;
      deactivate();changed();
    }};
    latestRefresh=run();return latestRefresh;
  }
  function urlChanged() {
    if(location.href===lastUrl) return;
    cancelUpdate();resetFields();contextUrl=null;disposeDiagnostics();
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
      if(payload.type==='JIRA_TRIM_EDIT'){
        if(enhancedDiagnostics?.isOpen)throw new Error('Finish or close diagnostics before opening the editor.');
        openEditor();
      }
      return state();
    };
    const result=actions.then(run);actions=result.catch(()=>{});return result;
  }
  chrome.runtime.onMessage.addListener((payload,sender,respond)=>{
    if(payload?.type?.startsWith('JIRA_TRIM_SESSION_')) {
      if(sender.id!==chrome.runtime.id || sender.url!==chrome.runtime.getURL('background.js') || payload.protocolVersion!==2)return false;
      const reply=result=>respond({...result,protocolVersion:2,configVersion:2});
      if(!enhancedDiagnostics || Core.diagnosticGeneration!=='diag-core-1' || DOM.diagnosticGeneration!=='diag-dom-1' || typeof DOM.setDiagnosticClassification!=='function'){
        reply({ok:false,diagnosticVersion:2,code:'RELOAD_REQUIRED'});return false;
      }
      const controller=enhancedDiagnostics,unavailable=()=>reply({ok:false,diagnosticVersion:2,error:'unavailable'});
      try {Promise.resolve(controller.handle(payload)).then(reply,unavailable);}catch{unavailable();return false;}
      return true;
    }
    if(payload?.type?.startsWith('JIRA_TRIM_DIAGNOSTICS_')) {
      if(sender.id!==chrome.runtime.id || sender.url!==chrome.runtime.getURL('background.js') || payload.protocolVersion!==2)return false;
      respond({...diagnosticMessage(payload),protocolVersion:2,configVersion:2});return false;
    }
    const trusted=sender.id===chrome.runtime.id && typeof sender.url==='string' && sender.url.startsWith(chrome.runtime.getURL(''));
    if(!trusted) return false;
    const reply=result=>respond({...result,protocolVersion:2,configVersion:2});
    if(payload.protocolVersion!==2){reply({ok:false,reloadRequired:true,error:'Reload this Jira tab after updating Jira Trim.'});return false;}
    if(payload.type==='JIRA_TRIM_EDIT' && enhancedDiagnostics?.isOpen){reply({ok:false,error:'Finish or close diagnostics before opening the editor.'});return false;}
    if(payload.type==='JIRA_TRIM_REFRESH') {refresh().then(()=>reply(state()));return true;}
    if(!['JIRA_TRIM_GET_ACTIVE_STATE','JIRA_TRIM_SET_MODE','JIRA_TRIM_CYCLE_MODE','JIRA_TRIM_EDIT'].includes(payload.type))return false;
    queueAction(payload).then(reply,error=>reply({ok:false,error:error.message}));return true;
  });
  let enhancedDiagnostics=null;
  if(typeof window.JiraTrimDiagnosticsController?.create==='function')enhancedDiagnostics=window.JiraTrimDiagnosticsController.create(window,{
    getContext:()=>({allowed:!!site && location.href===lastUrl && contextUrl===lastUrl,url:location.href,target:target(),editorOpen:!!editor}),
    isOwnNode:extensionUINode,
    manifestVersion:chrome.runtime.getManifest?.().version,
    async send(payload){
      const result=await chrome.runtime.sendMessage({...payload,protocolVersion:2});
      if(result?.protocolVersion!==2 || result?.configVersion!==2)throw new Error('unavailable');
      // Typed failures are controller recovery signals, not generic exceptions.
      return result;
    },
    startLegacy(options){
      if(diagnostics)throw Object.assign(new Error('A diagnostic recording already exists.'),{code:'RECORDING_EXISTS'});
      if(typeof options?.recordingToken!=='string' || !/^[0-9a-f]{32}$/.test(options.recordingToken))throw new Error('Invalid diagnostic recording token.');
      if(options.sampleMs!==1000)throw new Error('Unsupported diagnostic sample interval.');
      const {recordingToken,onFinish,onSampleCost}=options;
      diagnosticStart({recordingToken,sampleMs:1000,onFinish,onSampleCost});return {recordingToken};
    },
    stopLegacy(reason){if(reason===null)diagnosticDiscard();else diagnostics?.finish(reason);},
    readLegacy:()=>diagnostics?diagnostics.report():diagnosticResult
  });
  window.__jiraTrimController={protocolVersion:2,refresh};
  refresh();
})();
