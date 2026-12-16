/* Session-v2 coordinator. No import-time work or legacy diagnostics routes. */
(function(root) {
  'use strict';
  const PREFIX='JIRA_TRIM_SESSION_';
  const MAX_ARTIFACT_BYTES=12000000, ARTIFACT_TTL_MS=60000, MAX_OWNER_MS=300000;
  const hex=value=>typeof value==='string' && /^[a-f0-9]{32}$/.test(value);
  const targetValid=value=>!!value && hex(value.documentToken) && Number.isSafeInteger(value.navigationEpoch) && value.navigationEpoch>=0;
  const targetEqual=(a,b)=>targetValid(a) && targetValid(b) && a.documentToken===b.documentToken && a.navigationEpoch===b.navigationEpoch;
  const targetCopy=value=>({documentToken:value.documentToken,navigationEpoch:value.navigationEpoch});
  const failure=code=>({ok:false,code,error:'Diagnostics unavailable. Close and reopen diagnostics on the approved tab.'});
  const invalidationCodes=new Set(['CANCELLED','SELECTION_CHANGED','EXPIRED','TARGET_CHANGED','TAB_CLOSED','PERMISSION_REMOVED','CONFIG_CHANGED','DEBUGGER_CANCELLED','INVALIDATED']);
  function create(chromeApi,{allowedTab,collector,sanitizeBase,assemble}) {
    const optionsUrl=chromeApi.runtime.getURL('options.html');
    let generation=0, owner=null, binding=null, ownerTimer=null;
    let inFlight=null, artifact=null, artifactGeneration=0, artifactTimer=null, pendingCleanup=0;
    const reviewUrl=chromeApi.runtime.getURL('diagnostics-review.html');
    function ignore(work) {try {Promise.resolve(work()).catch(()=>{});}catch { /* Best effort owned cleanup. */ }}
    function invalidate(code='CANCELLED') {
      if(!invalidationCodes.has(code))code='INVALIDATED';
      const previous=owner;
      generation++; owner=null; binding=null;
      if(inFlight) {inFlight.base=null;inFlight.source=null;}
      clearArtifact(code);
      clearTimeout(ownerTimer); ownerTimer=null;
      cancelCollector();
      if(previous)ignore(()=>chromeApi.tabs.sendMessage(previous.tabId,{type:PREFIX+'DISCARD',protocolVersion:2,capture:captureCopy(previous.capture)},{documentId:previous.documentId}));
    }
    function cancelCollector() {
      // cancel() can own a late detach even when the optional busy flag is absent.
      pendingCleanup++;
      try {
        const cleanup=collector.cancel();
        if(cleanup && typeof cleanup.then==='function')Promise.resolve(cleanup).then(()=>{pendingCleanup--;},()=>{pendingCleanup--;});
        else pendingCleanup--;
      } catch {pendingCleanup--;}
    }
    function clearArtifact(code) {
      const previous=artifact; artifact=null; artifactGeneration++;
      if(previous)previous.serialized=null;
      clearTimeout(artifactTimer); artifactTimer=null;
      if(previous)ignore(()=>chromeApi.runtime.sendMessage({type:PREFIX+'INVALIDATED',protocolVersion:2,artifactToken:previous.token,code}));
    }
    function cancel(message,sender) {
      if(!contentSender(sender))return failure('INVALID_SENDER');
      const admission=owner || binding;
      if(!admission)return failure('RESTART_REQUIRED');
      if(!sameActor(admission,sender) || !captureEqual(admission.capture,message.capture))return failure('TARGET_CHANGED');
      invalidate('CANCELLED');
      return {ok:true};
    }
    function changed(message,sender) {
      if(!contentSender(sender))return failure('INVALID_SENDER');
      const previous=owner;
      if(!previous)return failure('RESTART_REQUIRED');
      if(!sameActor(previous,sender) || !captureEqual(previous.capture,message.capture))return failure('TARGET_CHANGED');
      // Revoke first, but retain the controller's already-updated native store.
      // Clone identity rather than mutating the object captured by held work.
      const next={...previous,generation:++generation};owner=next;binding=null;
      if(inFlight) {inFlight.base=null;inFlight.source=null;}
      clearArtifact('SELECTION_CHANGED');
      cancelCollector();
      clearTimeout(ownerTimer);
      ownerTimer=setTimeout(()=>{if(current(next))invalidate('EXPIRED');},Math.max(0,next.deadline-Date.now()));
      ownerTimer.unref?.();
      return {ok:true};
    }
    const exactKeys=(value,keys)=>!!value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));
    const captureValid=value=>exactKeys(value,['documentToken','navigationEpoch','recordingToken']) && targetValid(value) && hex(value.recordingToken);
    const captureCopy=value=>({...targetCopy(value),recordingToken:value.recordingToken});
    const captureEqual=(a,b)=>captureValid(a) && captureValid(b) && targetEqual(a,b) && a.recordingToken===b.recordingToken;
    const nativeDocument=value=>typeof value==='string' && /^[\x20-\x7e]{1,128}$/.test(value);
    const contentSender=sender=>sender?.id===chromeApi.runtime.id && sender.frameId===0 && Number.isInteger(sender.tab?.id) && /^https?:\/\//.test(sender.url||'') && nativeDocument(sender.documentId);
    const sameActor=(o,sender)=>contentSender(sender) && o.tabId===sender.tab.id && o.url===sender.url && o.documentId===sender.documentId;
    function current(o) {
      if(owner!==o || generation!==o.generation)return false;
      if(Date.now()>=o.deadline) {invalidate('EXPIRED');return false;}
      return true;
    }
    function expire() {
      if(owner)current(owner);
      if(artifact && !artifact.read && Date.now()>=artifact.expiresAt)clearArtifact('EXPIRED');
    }
    async function liveIdentity(o,checkCurrent=true) {
      if(checkCurrent && !current(o))return false;
      const live=await allowedTab(o.tabId);
      return (!checkCurrent || current(o)) && live?.tab.id===o.tabId && live.tab.url===o.url && live.site.id===o.siteId;
    }
    const envelope=(reply,o)=>reply?.ok===true && reply.diagnosticVersion===2 && targetEqual(reply.target,o.capture) && reply.recordingToken===o.capture.recordingToken;
    async function nativeFence(o,checkCurrent=true) {
      if(!await liveIdentity(o,checkCurrent))return null;
      const reply=await chromeApi.tabs.sendMessage(o.tabId,{type:PREFIX+'FENCE',protocolVersion:2,capture:captureCopy(o.capture)},{documentId:o.documentId});
      if(!await liveIdentity(o,checkCurrent) || !envelope(reply,o))return null;
      if(!['starting','recording','stopped','collecting'].includes(reply.phase) || typeof reply.measurementStopped!=='boolean' || typeof reply.consent!=='boolean' || !revisionValid(reply.markRevision) || !revisionValid(reply.consentRevision) || !marksValid(reply.markIds))return null;
      return {phase:reply.phase,measurementStopped:reply.measurementStopped,consent:reply.consent,markRevision:reply.markRevision,consentRevision:reply.consentRevision,markIds:reply.markIds.slice(),sourceNonce:hex(reply.sourceNonce)?reply.sourceNonce:undefined};
    }
    async function bind(message,sender) {
      if(!contentSender(sender))return failure('INVALID_SENDER');
      if(!captureValid(message.capture))return failure('INVALID_REQUEST');
      if(owner && (!sameActor(owner,sender) || !captureEqual(owner.capture,message.capture)))return failure('OWNER_EXISTS');
      if(binding)return failure('BUSY');
      // Retain exact native actor/capture synchronously: Close can revoke this
      // admission even before allowedTab or the first native FENCE has returned.
      const pending={tabId:sender.tab.id,url:sender.url,documentId:sender.documentId,capture:captureCopy(message.capture)}; binding=pending;
      const g=generation;
      try {
        const live=await allowedTab(pending.tabId);
        if(g!==generation || binding!==pending || !live || live.tab.id!==pending.tabId || live.tab.url!==pending.url)return failure('TARGET_CHANGED');
        const candidate=owner || {...pending,siteId:live.site.id};
        if(!await nativeFence(candidate,!!owner) || g!==generation || binding!==pending)return failure('TARGET_CHANGED');
        if(!owner) {
          candidate.generation=++generation; candidate.deadline=Date.now()+MAX_OWNER_MS; owner=candidate;
          ownerTimer=setTimeout(()=>{if(current(candidate))invalidate('EXPIRED');},MAX_OWNER_MS);
          ownerTimer.unref?.();
        }
        return {ok:true};
      } finally {if(binding===pending)binding=null;}
    }
    // Match Targets/source collector literally; never normalize malformed IDs.
    const marksValid=ids=>Array.isArray(ids) && ids.length<=8 && ids.every(id=>Number.isSafeInteger(id) && id>0 && id<=1000000000) && new Set(ids).size===ids.length;
    const revisionValid=value=>Number.isSafeInteger(value) && value>=0;
    const selectionValid=request=>hex(request.nonce) && revisionValid(request.markRevision) && revisionValid(request.consentRevision) && marksValid(request.markIds);
    const stoppedMatches=(fence,request)=>!!fence && fence.measurementStopped && ['stopped','collecting'].includes(fence.phase) && fence.markRevision===request.markRevision && fence.consentRevision===request.consentRevision && JSON.stringify(fence.markIds)===JSON.stringify(request.markIds);
    const selectionMatches=(fence,request,requireNonce=true)=>stoppedMatches(fence,request) && fence.consent===true && (!requireNonce || fence.sourceNonce===request.nonce);
    const previewMatches=(fence,request)=>stoppedMatches(fence,request) && fence.markIds.length===0 && fence.consent===request.consent;
    const sourceKeys=['tabId','documentId','documentToken','navigationEpoch','recordingToken','nonce','markRevision','consentRevision','markIds'];
    async function authorize(request) {
      const work=inFlight;
      if(!work?.collecting || !current(work.owner) || !exactKeys(request,sourceKeys))return false;
      const expected=work.request;
      if(sourceKeys.some(key=>key==='markIds' ? !marksValid(request[key]) || JSON.stringify(request[key])!==JSON.stringify(expected[key]) : request[key]!==expected[key]))return false;
      try {
        const valid=selectionMatches(await nativeFence(work.owner),expected);
        if(!valid && current(work.owner))invalidate('TARGET_CHANGED');
        return valid && work.collecting && inFlight===work && current(work.owner);
      } catch {if(current(work.owner))invalidate('TARGET_CHANGED');return false;}
    }
    function randomToken() {
      return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
    }
    async function readBase(work) {
      const {owner:o,request}=work;
      const reply=await chromeApi.tabs.sendMessage(o.tabId,{type:PREFIX+'REPORT',protocolVersion:2,capture:captureCopy(o.capture)},{documentId:o.documentId});
      if(!current(o) || !envelope(reply,o) || reply.markRevision!==request.markRevision || reply.consentRevision!==request.consentRevision)return false;
      // Drop the untrusted envelope before waiting on more IPC/source work.
      work.base=sanitizeBase(reply.report);
      return true;
    }
    async function publish(work,metricsOnly=false) {
      const {owner:o,request}=work;
      // A settled collection result is not proof that native effects detached.
      // Never serialize/publish while cleanup is unverified; retry is explicit.
      if(collector.busy || pendingCleanup)return failure('SOURCE_CLEANUP_PENDING');
      let serialized=assemble(work.base,work.source); work.base=null; work.source=null;
      if(typeof serialized!=='string' || new TextEncoder().encode(serialized).byteLength>MAX_ARTIFACT_BYTES)return failure('ARTIFACT_TOO_LARGE');
      JSON.parse(serialized);
      if(!current(o))return failure('TARGET_CHANGED');
      // The artifact never carries a source bridge nonce or source authority.
      const selection=Object.freeze({markRevision:request.markRevision,consentRevision:request.consentRevision,markIds:request.markIds,consent:metricsOnly?request.consent:true});
      const a={token:randomToken(),owner:o,request:selection,metricsOnly,serialized,generation:++artifactGeneration,expiresAt:Date.now()+ARTIFACT_TTL_MS,read:false};
      serialized=null; // ACK/invalidate can now release the only worker cache.
      artifact=a;
      artifactTimer=setTimeout(()=>{if(artifact===a)clearArtifact('EXPIRED');},ARTIFACT_TTL_MS); artifactTimer.unref?.();
      try {
        const created=await chromeApi.tabs.create({url:reviewUrl+'?id='+a.token});
        if(artifact===a) {
          if(!Number.isInteger(created?.id) || (a.actor && a.actor.tabId!==created.id)) {
            clearArtifact('REVIEW_UNAVAILABLE');return failure('REVIEW_UNAVAILABLE');
          }
          a.reviewTabId=created.id;
        }
      }
      catch {if(artifact===a)clearArtifact('REVIEW_UNAVAILABLE');return failure('REVIEW_UNAVAILABLE');}
      if(!current(o) || artifact!==a)return failure('TARGET_CHANGED');
      return {ok:true,reviewOpened:true};
    }
    async function collect(message,sender) {
      if(!contentSender(sender))return failure('INVALID_SENDER');
      const o=owner;
      if(!o)return failure('RESTART_REQUIRED');
      if(!sameActor(o,sender) || !captureEqual(o.capture,message.capture))return failure('TARGET_CHANGED');
      if(!selectionValid(message))return failure('INVALID_REQUEST');
      if(inFlight || pendingCleanup || collector.busy)return failure('BUSY');
      const request=Object.freeze({tabId:o.tabId,documentId:o.documentId,...captureCopy(o.capture),nonce:message.nonce,markRevision:message.markRevision,consentRevision:message.consentRevision,markIds:Object.freeze(message.markIds.slice())});
      const work={owner:o,request}; inFlight=work;
      clearArtifact('REPLACED');
      try {
        if(!selectionMatches(await nativeFence(o),request))return failure('TARGET_CHANGED');
        if(!await readBase(work))return failure('TARGET_CHANGED');
        if(!selectionMatches(await nativeFence(o),request))return failure('TARGET_CHANGED');
        let result; work.collecting=true;
        try {result=await collector.collect(request);}
        catch {result={status:'unavailable',omissions:[{code:'SOURCE_UNAVAILABLE'}]};}
        finally {work.collecting=false;}
        if(!current(o))return failure('TARGET_CHANGED');
        // Chrome cancellation revokes the whole capture, including intentional
        // comments. It must never become an exportable unavailable-source report.
        if(result?.ok===false && ['DETACHED','CANCELLED'].includes(result.code)) {
          result=null;invalidate('DEBUGGER_CANCELLED');return failure('DEBUGGER_CANCELLED');
        }
        work.source=result ?? {status:'unavailable',omissions:[{code:'SOURCE_UNAVAILABLE'}]}; result=null;
        if(!selectionMatches(await nativeFence(o),request,false))return failure('TARGET_CHANGED');
        return await publish(work);
      } finally {work.base=null;work.source=null;if(inFlight===work)inFlight=null;}
    }
    async function preview(message,sender) {
      if(!contentSender(sender))return failure('INVALID_SENDER');
      const o=owner;
      if(!o)return failure('RESTART_REQUIRED');
      if(!sameActor(o,sender) || !captureEqual(o.capture,message.capture))return failure('TARGET_CHANGED');
      if(!exactKeys(message,['type','protocolVersion','capture','markRevision','consentRevision']) || !revisionValid(message.markRevision) || !revisionValid(message.consentRevision))return failure('INVALID_REQUEST');
      if(inFlight || pendingCleanup || collector.busy)return failure('BUSY');
      const request=Object.freeze({markRevision:message.markRevision,consentRevision:message.consentRevision,markIds:Object.freeze([])});
      const work={owner:o,request};inFlight=work;
      clearArtifact('REPLACED');
      try {
        const fence=await nativeFence(o);
        if(!stoppedMatches(fence,request))return failure('TARGET_CHANGED');
        // Consent can be false, but its exact value and revision are still bound.
        work.request=Object.freeze({...request,consent:fence.consent});
        if(!await readBase(work))return failure('TARGET_CHANGED');
        if(!previewMatches(await nativeFence(o),work.request))return failure('TARGET_CHANGED');
        work.source={status:'not-requested',items:[],omissions:[]};
        return await publish(work,true);
      } finally {work.base=null;work.source=null;if(inFlight===work)inFlight=null;}
    }
    function reviewSender(sender,token) {
      return hex(token) && sender?.id===chromeApi.runtime.id && sender.frameId===0 && nativeDocument(sender.documentId) && Number.isInteger(sender.tab?.id) && sender.url===reviewUrl+'?id='+token;
    }
    function artifactCurrent(a) {expire();return artifact===a && a.generation===artifactGeneration && current(a.owner);}
    const reviewActorMatches=(a,sender)=>(a.reviewTabId===undefined || a.reviewTabId===sender.tab.id) && (!a.actor || (a.actor.tabId===sender.tab.id && a.actor.documentId===sender.documentId));
    function smallCapture(a) {
      return {...captureCopy(a.owner.capture),markRevision:a.request.markRevision,consentRevision:a.request.consentRevision,artifactGeneration:a.generation};
    }
    async function validArtifact(a) {
      if(!artifactCurrent(a))return false;
      let fence;
      try {fence=await nativeFence(a.owner);}catch { /* Fail closed. */ }
      if(!artifactCurrent(a))return false;
      if(!(a.metricsOnly?previewMatches(fence,a.request):selectionMatches(fence,a.request,false))) {invalidate('TARGET_CHANGED');return false;}
      return true;
    }
    async function readReview(message,sender) {
      if(!reviewSender(sender,message.artifactToken))return failure('INVALID_SENDER');
      const a=artifact;
      if(!a)return failure('RESTART_REQUIRED');
      if(a.token!==message.artifactToken)return failure('TARGET_CHANGED');
      if(!reviewActorMatches(a,sender))return failure('INVALID_SENDER');
      // Claim synchronously: competing READs must not both cross the native fence.
      if(!a.actor)a.actor={tabId:sender.tab.id,documentId:sender.documentId};
      if(!await validArtifact(a))return failure('TARGET_CHANGED');
      if(a.serialized===null)return failure('CACHE_RELEASED');
      a.read=true;
      clearTimeout(artifactTimer); artifactTimer=null;
      return {ok:true,serialized:a.serialized,capture:smallCapture(a),artifactToken:a.token,ownerTabId:a.owner.tabId};
    }
    async function reviewAction(message,sender) {
      if(!reviewSender(sender,message.artifactToken))return failure('INVALID_SENDER');
      const a=artifact;
      if(!a)return failure('RESTART_REQUIRED');
      if(a.token!==message.artifactToken)return failure('TARGET_CHANGED');
      if(!a.actor || !reviewActorMatches(a,sender))return failure('INVALID_SENDER');
      const expected=smallCapture(a);
      if(!exactKeys(message.capture,Object.keys(expected)) || Object.keys(expected).some(key=>message.capture[key]!==expected[key]))return failure('TARGET_CHANGED');
      if(message.type===PREFIX+'REVIEW_CLOSE') {clearArtifact('REVIEW_CLOSED');return {ok:true};}
      if(!await validArtifact(a))return failure('TARGET_CHANGED');
      if(message.type===PREFIX+'READ_ACK')a.serialized=null;
      return {ok:true};
    }
    async function open(message,sender) {
      if(sender?.id!==chromeApi.runtime.id || sender.url!==optionsUrl)return failure('INVALID_SENDER');
      if(!Number.isInteger(message.tabId))return failure('INVALID_REQUEST');
      const g=generation;
      const initial=await allowedTab(message.tabId);
      if(!initial || g!==generation)return failure('NOT_ALLOWED');
      // Copy the adapter result: no continuation trusts a mutable live snapshot.
      const expected={url:initial.tab.url,siteId:initial.site.id,windowId:initial.tab.windowId};
      async function valid() {
        const live=await allowedTab(message.tabId);
        return g===generation && live?.tab.id===message.tabId && live.tab.url===expected.url && live.site.id===expected.siteId;
      }
      if(!await valid())return failure('TARGET_CHANGED');
      const probe=await chromeApi.tabs.sendMessage(message.tabId,{type:PREFIX+'PROBE',protocolVersion:2},{frameId:0});
      if(!await valid())return failure('TARGET_CHANGED');
      if(!probe?.ok || probe.diagnosticVersion!==2 || probe.allowed!==true || !targetValid(probe.target))return failure('RELOAD_REQUIRED');
      if(probe.editorOpen!==false)return failure('EDITOR_OPEN');
      const expectedTarget=targetCopy(probe.target);
      const opened=await chromeApi.tabs.sendMessage(message.tabId,{type:PREFIX+'OPEN',protocolVersion:2,expectedTarget,expectedUrl:expected.url},{frameId:0});
      if(!await valid())return failure('TARGET_CHANGED');
      if(!opened?.ok || opened.diagnosticVersion!==2 || !targetEqual(opened.target,expectedTarget))return failure('RELOAD_REQUIRED');
      await chromeApi.tabs.update(message.tabId,{active:true});
      if(!await valid())return failure('TARGET_CHANGED');
      return {ok:true};
    }
    async function handle(message,sender) {
      try {
        if(!message || typeof message.type!=='string' || !message.type.startsWith(PREFIX))return failure('UNKNOWN_REQUEST');
        if(message.protocolVersion!==2)return failure('UPGRADE_REQUIRED');
        expire();
        if(message.type===PREFIX+'CANCEL')return cancel(message,sender);
        if(message.type===PREFIX+'CHANGED')return changed(message,sender);
        if(message.type===PREFIX+'COLLECT')return await collect(message,sender);
        if(message.type===PREFIX+'PREVIEW')return await preview(message,sender);
        if(message.type===PREFIX+'READ_REVIEW')return await readReview(message,sender);
        if(['DOWNLOAD_FENCE','REVIEW_PING','READ_ACK','REVIEW_CLOSE'].some(op=>message.type===PREFIX+op))return await reviewAction(message,sender);
        if(message.type===PREFIX+'BIND')return await bind(message,sender);
        if(message.type===PREFIX+'OPEN')return await open(message,sender);
        return failure('UNKNOWN_REQUEST');
      } catch {return failure('UNAVAILABLE');}
    }
    // Conservative: ANY config change or permission removal cancels this owner.
    // Parent invokes these directly, before its legacy serialized handlers.
    return {handle,authorize,invalidate,
      onTabUpdated(id,change) {
        const active=owner?.tabId===id ? owner : binding?.tabId===id ? binding : null;
        if(active && (change?.status==='loading' || (typeof change?.url==='string' && change.url!==active.url)))invalidate('TARGET_CHANGED');
      },
      onTabRemoved(id) {
        if(owner?.tabId===id || binding?.tabId===id)invalidate('TAB_CLOSED');
        else if(artifact && (artifact.reviewTabId===id || artifact.actor?.tabId===id))clearArtifact('REVIEW_CLOSED');
      },
      onPermissionRemoved() {invalidate('PERMISSION_REMOVED');},
      onConfigChanged() {invalidate('CONFIG_CHANGED');}
    };
  }
  const api={create};
  if(typeof module==='object' && module.exports)module.exports=api;
  else root.JiraTrimDiagnosticsSession=api;
})(globalThis);
