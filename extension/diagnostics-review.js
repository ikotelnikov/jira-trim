/* Private extension-only review. All report text remains inert and memory-only. */
(function() {
  'use strict';
  const PREFIX='JIRA_TRIM_SESSION_';
  const INTENTS=Object.freeze({gap:'Extra space after hiding',empty:'Empty field stays visible',locator:'Cannot identify this block',behavior:'Other requested behavior'});
  const MAX_ARTIFACT_BYTES=12000000,REVIEW_PING_MS=20000,MAX_REVIEW_MS=300000;
  const api=globalThis.chrome;
  const byId=id=>document.getElementById(id);
  const download=byId('download');
  let serialized=null,packet=null,capture=null,artifactToken=null,ownerTabId=null;
  let active=true,generation=0,pingTimer=null,expiryTimer=null,deadline=0,pingPending=false;
  const removers=[];
  const blobUrls=new Set();
  function setStatus(text,error=false) {
    const node=byId('status');node.textContent=text;node.classList.toggle('error',error);
  }
  const hex=value=>typeof value==='string' && /^[a-f0-9]{32}$/.test(value);
  const revision=value=>Number.isSafeInteger(value) && value>=0;
  function validCapture(value) {
    const keys=['documentToken','navigationEpoch','recordingToken','markRevision','consentRevision','artifactGeneration'];
    return value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key)) && hex(value.documentToken) && hex(value.recordingToken) && keys.slice(3).every(key=>revision(value[key])) && revision(value.navigationEpoch);
  }
  async function rpc(op,fields) {
    const reply=await api.runtime.sendMessage({type:PREFIX+op,protocolVersion:2,...fields});
    if(reply?.protocolVersion!==2 || reply.configVersion!==2 || reply.ok!==true)throw (reply?.code==='RESTART_REQUIRED'?'RESTART_REQUIRED':'UNAVAILABLE');
    return reply;
  }
  function clearPrivate() {
    serialized=null;packet=null;
    for(const node of document.querySelectorAll('textarea'))node.value='';
    for(const id of ['capture-summary','comments-summary','source-summary','comments','sources'])byId(id).textContent='';
    byId('review').hidden=true;download.disabled=true;
    for(const url of blobUrls)URL.revokeObjectURL(url);
    blobUrls.clear();
  }
  function deactivate() {
    if(!active)return;
    active=false;generation++;
    clearInterval(pingTimer);clearTimeout(expiryTimer);pingTimer=null;expiryTimer=null;deadline=0;
    for(const remove of removers.splice(0))remove();
    clearPrivate();
    if(capture && artifactToken) {
      try {rpc('REVIEW_CLOSE',{artifactToken,capture}).catch(()=>{});} catch { /* Best effort only. */ }
    }
    capture=null;artifactToken=null;ownerTabId=null;
  }
  function fail(error) {
    if(!active)return;
    deactivate();
    setStatus(error==='RESTART_REQUIRED'?'The background service restarted. Return to the recorder and choose Review again.':'Review unavailable. Return to the recorder and choose Review again.',true);
  }
  function listen(event,listener) {
    if(!event?.addListener)return;
    event.addListener(listener);removers.push(()=>event.removeListener(listener));
  }
  function lifecycle() {
    listen(api.runtime.onMessage,(message,sender)=>{
      // Filter the native extension identity before reading any message data.
      if(sender?.id!==api.runtime.id || sender.url!==api.runtime.getURL('background.js'))return;
      if(message?.type===PREFIX+'INVALIDATED' && message.protocolVersion===2 && message.artifactToken===artifactToken)fail();
    });
    listen(api.tabs?.onUpdated,(id,change)=>{
      if(id!==ownerTabId)return;
      if(change?.status==='loading' || typeof change?.url==='string')fail();
    });
    listen(api.tabs?.onRemoved,id=>{if(id===ownerTabId)fail();});
    listen(api.permissions?.onRemoved,()=>fail());
    listen(api.storage?.onChanged,(changes,area)=>{if(area==='local' && changes && Object.hasOwn(changes,'jiraTrimConfig'))fail();});
    const hide=()=>{deactivate();setStatus('Review closed. Return to the recorder to review again.');};
    window.addEventListener('pagehide',hide);removers.push(()=>window.removeEventListener('pagehide',hide));
  }
  function startHeartbeat() {
    deadline=Date.now()+MAX_REVIEW_MS;
    expiryTimer=setTimeout(()=>fail(),MAX_REVIEW_MS);
    pingTimer=setInterval(async()=>{
      if(!active)return;
      if(Date.now()>=deadline) {fail();return;}
      if(pingPending)return;
      const uiGeneration=generation;pingPending=true;
      try {await rpc('REVIEW_PING',{artifactToken,capture});}
      catch(error) {if(active && generation===uiGeneration)fail(error);}
      finally {pingPending=false;}
    },REVIEW_PING_MS);
  }
  function textArea(parent,label,value,kind,index) {
    const name=kind+'-'+index;
    const caption=document.createElement('label');caption.htmlFor=name;caption.textContent=label;
    const area=document.createElement('textarea');area.id=name;area.readOnly=true;area.spellcheck=false;area.rows=kind==='comment'?4:10;
    area.setAttribute('data-'+kind,'');area.value=value;
    parent.append(caption,area);
  }
  function render() {
    const marks=packet.annotations.marks;
    const measurement=packet.measurement;
    byId('capture-summary').textContent='Elapsed: '+(Number.isFinite(measurement.elapsedMs)?measurement.elapsedMs+' ms':'unavailable')+'. Target count: '+marks.length+'. Consent: '+(packet.annotations.consent===true?'included':'not given')+'.';
    byId('comments-summary').textContent=marks.length?marks.length+' marked targets. Comments are user-authored text.':'No marked targets or comments.';
    marks.forEach((mark,index)=>textArea(byId('comments'),'Target '+(typeof mark.id==='number'?mark.id:index+1)+' · '+(Object.hasOwn(INTENTS,mark.intent)?INTENTS[mark.intent]:'Unspecified intent')+' · '+(typeof mark.phase==='string'?mark.phase:'phase unavailable'),typeof mark.comment==='string'?mark.comment:'','comment',index));
    const source=packet.sourceCapture;
    const known=['not-requested','complete','partial','unavailable','none-found'].includes(source?.state);
    const state=known?source.state:'unavailable';
    const items=known && Array.isArray(source.items)?source.items:[];
    const omissions=known && Array.isArray(source.omissions)?source.omissions:[];
    const labels={'not-requested':'Not requested — no source collection requested',complete:'Complete — included source files',partial:'Partial — some sources could not be included',unavailable:'Unavailable — source collection unavailable','none-found':'None found — no eligible associated source files'};
    const fileCount=known && Array.isArray(source.items)?items.length:'unavailable';
    const omissionCount=known && Array.isArray(source.omissions)?omissions.length:'unavailable';
    const phase=known && source.phase==='post-recording'?'post-recording':'unavailable';
    byId('source-summary').textContent=labels[state]+'. Files: '+fileCount+'. Reported omissions: '+omissionCount+'. Collection phase: '+phase+'.';
    items.forEach((item,index)=>{
      if(typeof item.code==='string')textArea(byId('sources'),'Source '+(typeof item.id==='number'?item.id:index+1)+' · associations: '+(Array.isArray(item.links)?item.links.length:0),item.code,'source',index);
    });
    byId('exact-json').value=serialized;byId('review').hidden=false;
  }
  async function load() {
    const uiGeneration=generation;
    try {
      const expected=api.runtime.getURL('diagnostics-review.html');
      const match=/^\?id=([a-f0-9]{32})$/.exec(location.search);
      if(!match || location.href!==expected+'?id='+match[1])throw new Error('UNAVAILABLE');
      artifactToken=match[1];lifecycle();
      let reply=await rpc('READ_REVIEW',{artifactToken});
      if(!active || uiGeneration!==generation)return;
      if(reply.artifactToken!==artifactToken || !validCapture(reply.capture) || !Number.isInteger(reply.ownerTabId) || typeof reply.serialized!=='string' || new TextEncoder().encode(reply.serialized).byteLength>MAX_ARTIFACT_BYTES)throw new Error('UNAVAILABLE');
      capture=reply.capture;ownerTabId=reply.ownerTabId;serialized=reply.serialized;
      // Do not retain an IPC envelope containing raw bytes across the ACK await.
      reply=null;
      packet=JSON.parse(serialized);
      if(packet?.schemaVersion!==2 || packet.kind!=='jira-trim-session' || !Array.isArray(packet.annotations?.marks) || !packet.measurement)throw new Error('UNAVAILABLE');
      render();startHeartbeat();
      await rpc('READ_ACK',{artifactToken,capture});
      if(!active || uiGeneration!==generation)return;
      setStatus('Ready for private review. Download requires a fresh authorization check.');download.disabled=false;
    } catch(error) {fail(error);}
  }
  byId('close').addEventListener('click',()=>{
    deactivate();setStatus('Review closed. Return to the recorder to review again.');
    // getCurrent is native self-identity; never use the captured owner tab here.
    try {Promise.resolve(api.tabs?.getCurrent?.()).then(tab=>{
      if(Number.isInteger(tab?.id))return api.tabs.remove(tab.id);
    }).catch(()=>{});} catch { /* The cleared page can remain open. */ }
  });
  download.addEventListener('click',async event=>{
    if(!event.isTrusted || !active || download.disabled || serialized===null)return;
    const uiGeneration=generation;
    download.disabled=true;
    try {
      await rpc('DOWNLOAD_FENCE',{artifactToken,capture});
      if(!active || uiGeneration!==generation || serialized===null)return;
      if(Date.now()>=deadline) {fail();return;}
      // No await from this final local fence through the owned anchor click.
      const url=URL.createObjectURL(new Blob([serialized],{type:'application/json;charset=utf-8'}));blobUrls.add(url);
      const anchor=document.createElement('a');anchor.href=url;anchor.download='jira-trim-session-diagnostics.json';
      try {anchor.click();} finally {URL.revokeObjectURL(url);blobUrls.delete(url);}
      download.disabled=false;
    } catch(error) {fail(error);}
  });
  load();
})();
