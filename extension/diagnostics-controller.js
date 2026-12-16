/* Explicit-action session-v2 glue. Adapters are native isolated-content functions.
 * No engine refresh/apply, source bytes, runtime listener or import-time work here.
 */
(function(root){
  'use strict';
  const PREFIX='JIRA_TRIM_SESSION_',MEASUREMENT_MS=30000,ACTIVE_MS=300000;
  const exact=(value,keys)=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
  const hex=value=>typeof value==='string'&&/^[a-f0-9]{32}(?![\s\S])/.test(value);
  const targetValid=value=>exact(value,['documentToken','navigationEpoch'])&&hex(value.documentToken)&&Number.isSafeInteger(value.navigationEpoch)&&value.navigationEpoch>=0;
  const targetCopy=value=>({documentToken:value.documentToken,navigationEpoch:value.navigationEpoch});
  const sameTarget=(a,b)=>a&&b&&a.documentToken===b.documentToken&&a.navigationEpoch===b.navigationEpoch;
  const captureValid=value=>exact(value,['documentToken','navigationEpoch','recordingToken'])&&hex(value.documentToken)&&hex(value.recordingToken)&&Number.isSafeInteger(value.navigationEpoch)&&value.navigationEpoch>=0;
  const copy=value=>JSON.parse(JSON.stringify(value));
  function freeze(value){if(value&&typeof value==='object'){for(const v of Object.values(value))freeze(v);Object.freeze(value);}return value;}
  function create(win,adapters){
    const moduleFor=(name,file)=>root[name]||(typeof require==='function'?require('./'+file+'.js'):null);
    const Panel=moduleFor('JiraTrimDiagnosticsPanel','diagnostics-panel'),Targets=moduleFor('JiraTrimDiagnosticsTargets','diagnostics-targets'),Perf=moduleFor('JiraTrimDiagnosticsPerformance','diagnostics-performance'),Policy=moduleFor('JiraTrimDiagnosticsPolicy','diagnostics-policy');
    const now=()=>win.performance.now();
    let panel=null,readyConsent=false,capture=null,generation=0,phase='ready',status;
    function context(){try{return adapters.getContext();}catch{return null;}}
    function reply(extra={}){const c=context();return {ok:true,diagnosticVersion:2,target:targetValid(c?.target)?targetCopy(c.target):null,...extra};}
    function failure(code){return {...reply(),ok:false,code,error:'Diagnostics unavailable. Close and reopen diagnostics on the approved tab.'};}
    const send=(op,fields)=>adapters.send({type:PREFIX+op,protocolVersion:2,...fields});
    function ignore(work){try{Promise.resolve(work()).catch(()=>{});}catch{/* Best-effort exact-owner cancellation. */}}
    function current(owner){const c=context();return capture===owner&&owner.generation===generation&&now()<owner.expiresAt&&c?.allowed===true&&!c.editorOpen&&c.url===owner.url&&targetValid(c.target)&&sameTarget(c.target,owner.ids);}
    const emptyAnnotations=Object.freeze({consent:false,markRevision:0,consentRevision:0,marks:Object.freeze([])});
    const annotations=owner=>owner?.annotations||emptyAnnotations;
    function snapshot(owner){
      const before=now();
      try{return owner.store.snapshot();}finally{cost(owner.targetSnapshots,Math.max(0,now()-before));}
    }
    function refreshAnnotations(owner){
      const a=snapshot(owner);
      // Cache dock/revision data only, never structures or node-source authority.
      owner.annotations={consent:a.consent,markRevision:a.markRevision,consentRevision:a.consentRevision,marks:a.marks.map(({id,intent,comment,phase,tMs})=>({id,intent,comment,phase,tMs}))};
    }
    function render(){const a=annotations(capture);panel?.render({phase,elapsedMs:capture?(capture.measurementStopped?capture.elapsedMs:Math.min(MEASUREMENT_MS,Math.max(0,now()-capture.start))):0,consent:capture?a.consent:readyConsent,marks:a.marks,status});}
    function clearMeasurement(owner){win.clearTimeout(owner.deadline);win.clearInterval(owner.countdown);owner.deadline=owner.countdown=null;}
    function release(owner){
      clearMeasurement(owner);win.clearTimeout(owner.expiry);
      if(owner.legacyStarted){owner.legacyActive=false;ignore(()=>adapters.stopLegacy(null));}
      ignore(()=>owner.perf?.destroy());ignore(()=>owner.store?.destroy());owner.perf=owner.store=null;owner.legacy=null;owner.perfSnapshot=null;owner.sourceNonce=null;owner.annotations=null;
    }
    function cleanup(notify=true,keepPanel=false){
      const previous=capture;generation++;capture=null;
      if(previous)release(previous);
      if(!keepPanel){ignore(()=>panel?.destroy());panel=null;readyConsent=false;win.removeEventListener('pagehide',dispose,true);}
      if(previous&&notify)ignore(()=>send('CANCEL',{capture:copy(previous.ids)}));
    }
    function dispose(){cleanup();}
    function failStart(owner){if(capture!==owner)return;cleanup(true,true);phase='error';status='Recording could not start. Close and reopen diagnostics.';render();}
    function cost(total,value){if(typeof value!=='number'||!Number.isFinite(value)||value<0)return;total.count++;total.totalMs+=value;total.maxMs=Math.max(total.maxMs,value);}
    function seal(owner,reason){
      if(capture!==owner||owner.measurementStopped)return;
      if(!current(owner)){dispose();return;}
      owner.measurementStopped=true;owner.legacyActive=false;owner.elapsedMs=Math.min(MEASUREMENT_MS,Math.max(0,now()-owner.start));owner.reason=reason==='duration'?'duration':'manual';
      clearMeasurement(owner);owner.perfSnapshot=freeze(copy(owner.perf.stop()));owner.legacy=freeze(copy(adapters.readLegacy()));phase='stopped';status=undefined;render();
    }
    function stop(reason='manual'){
      const owner=capture;if(!owner||phase!=='recording')return;
      adapters.stopLegacy(reason);if(!owner.measurementStopped)seal(owner,reason);
    }
    async function start(){
      if(!panel||phase!=='ready')return;
      const c=context();if(!c?.allowed||c.editorOpen||!targetValid(c.target))return;
      const bytes=new Uint8Array(16);win.crypto.getRandomValues(bytes);
      const owner={ids:{...targetCopy(c.target),recordingToken:Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')},url:c.url,generation:++generation,start:now(),measurementStopped:false,legacyActive:false,legacySampling:{count:0,totalMs:0,maxMs:0},targetSnapshots:{count:0,totalMs:0,maxMs:0}};
      capture=owner;owner.expiresAt=now()+ACTIVE_MS;owner.expiry=win.setTimeout(()=>{if(capture===owner)dispose();},ACTIVE_MS);phase='starting';status='Starting recording…';render();
      try{
        const bound=await send('BIND',{capture:copy(owner.ids)});
        if(!current(owner)){if(capture===owner)dispose();return;}
        if(bound?.ok!==true){failStart(owner);return;}
        owner.start=now();
        owner.store=Targets.create(win,{isOwnNode:adapters.isOwnNode,isAuthorized:()=>current(owner),canCollectSources:()=>current(owner)&&owner.measurementStopped,recordingToken:owner.ids.recordingToken,now});
        if(readyConsent){owner.store.setConsent(true);changed(owner);}
        owner.perf=Perf.create(win,{isOwnNode:adapters.isOwnNode});
        phase='recording';status=undefined;owner.legacyActive=true;owner.legacyStarted=true;
        const started=adapters.startLegacy({recordingToken:owner.ids.recordingToken,sampleMs:1000,onFinish:reason=>seal(owner,reason),onSampleCost:ms=>{if(capture===owner&&!owner.measurementStopped)cost(owner.legacySampling,ms);}});
        if(started?.recordingToken!==owner.ids.recordingToken)throw new Error('Invalid recorder.');
        if(!owner.measurementStopped){
          const remaining=Math.max(0,MEASUREMENT_MS-(now()-owner.start));
          if(!remaining)stop('duration');
          else{owner.deadline=win.setTimeout(()=>stop('duration'),remaining);owner.countdown=win.setInterval(()=>{if(!current(owner)){dispose();return;}render();},250);}
        }
        render();
      }catch{failStart(owner);}
    }
    function changed(owner){
      owner.sourceNonce=null;refreshAnnotations(owner);status=undefined;render();
      ignore(()=>send('CHANGED',{capture:copy(owner.ids)}));
    }
    function editable(){const owner=capture;if(!owner||!current(owner)||!['recording','stopped'].includes(phase))throw new Error('Annotations unavailable.');return owner;}
    async function review(){
      const owner=capture;
      if(!owner||!current(owner)||phase!=='stopped'||!owner.measurementStopped||owner.legacyActive)throw new Error('Stop recording before review.');
      const store=owner.store,a=annotations(owner),withSources=a.consent&&a.marks.length>0;
      const prepared=withSources?store.prepareSources():null;
      if(withSources&&!prepared){status='Selected targets are unavailable. Choose them again before review.';render();return;}
      const fields={capture:copy(owner.ids),markRevision:a.markRevision,consentRevision:a.consentRevision};
      if(prepared){fields.nonce=prepared.nonce;fields.markIds=prepared.markIds.slice();owner.sourceNonce=prepared.nonce;}
      phase='collecting';status=withSources?undefined:'Opening review…';render();
      let opened=false;
      try{
        const op=withSources?'COLLECT':'PREVIEW';
        let result=await send(op,fields);
        if(!current(owner))return;
        if(result?.ok!==true&&result?.code==='RESTART_REQUIRED'){
          // The coordinator performs a fresh document FENCE during native BIND.
          // Only this explicit Review operation is retried, at most once.
          const rebound=await send('BIND',{capture:copy(owner.ids)});
          if(!current(owner)||rebound?.ok!==true)return;
          result=await send(op,fields);
          if(!current(owner))return;
        }
        opened=result?.ok===true&&result.reviewOpened===true;
      }catch{/* Never reflect transport errors or source/report bytes into Jira. */}
      finally{
        if(prepared)store.finishSources(prepared.nonce);
        owner.sourceNonce=null;
        if(capture===owner){
          if(!current(owner)){dispose();return;}
          phase='stopped';status=opened?'Review opened in a private extension tab.':'Review could not be opened. JavaScript may be unavailable. Please try again.';render();
        }
      }
    }
    const callbacks={start,stop,review,
      consent(value){
        if(typeof value!=='boolean')throw new Error('Consent unavailable.');
        if(!capture){if(phase!=='ready')throw new Error('Consent unavailable.');readyConsent=value;render();return;}
        const owner=editable();if(owner.store.setConsent(value))changed(owner);
      },
      add(node,input){
        const owner=editable();if(!annotations(owner).consent)throw new Error('Consent is required.');
        const before=now();let id;try{id=owner.store.add(node,input);}finally{cost(owner.targetSnapshots,Math.max(0,now()-before));}
        if(!id)throw new Error('Target unavailable. Choose the target again.');changed(owner);return id;
      },
      remove(id){const owner=editable();if(!owner.store.remove(id))throw new Error('Target unavailable.');changed(owner);},
      updateComment(id,value){const owner=editable();if(!owner.store.updateComment(id,value))throw new Error('Comment unavailable.');changed(owner);},
      close:dispose};
    function matches(value){return !!capture&&captureValid(value)&&sameTarget(value,capture.ids)&&value.recordingToken===capture.ids.recordingToken;}
    function handle(payload){
      const c=context();
      if(payload?.protocolVersion!==2)return failure('UPGRADE_REQUIRED');
      if(payload.type===PREFIX+'PROBE')return reply({allowed:c?.allowed===true,editorOpen:c?.editorOpen===true});
      if(payload.type===PREFIX+'OPEN'){
        if(!c?.allowed||c.editorOpen||!targetValid(c.target)||!targetValid(payload.expectedTarget)||!sameTarget(c.target,payload.expectedTarget)||payload.expectedUrl!==c.url)return failure('TARGET_CHANGED');
        if(capture&&!current(capture))return failure('TARGET_CHANGED');
        // A removed host may still own a literal draft. Never replace that panel or
        // its capture implicitly; Close/reopen is an explicit discard decision.
        if(panel&&!win.document.getElementById('jira-trim-diagnostics-root'))return failure('PANEL_REMOVED');
        if(!panel){phase='ready';status=undefined;panel=Panel.create(win,callbacks);win.addEventListener('pagehide',dispose,true);render();}
        return reply();
      }
      if(!matches(payload.capture))return failure('TARGET_CHANGED');
      if(!current(capture)){dispose();return failure('TARGET_CHANGED');}
      if(payload.type===PREFIX+'DISCARD'){cleanup(false);return reply();}
      const owner=capture,a=annotations(owner),fields={recordingToken:owner.ids.recordingToken,markRevision:a.markRevision,consentRevision:a.consentRevision};
      if(payload.type===PREFIX+'FENCE')return reply({...fields,phase,measurementStopped:owner.measurementStopped,consent:a.consent,markIds:a.marks.map(m=>m.id),...(owner.sourceNonce?{sourceNonce:owner.sourceNonce}:{})});
      if(payload.type===PREFIX+'REPORT'){
        if(!owner.measurementStopped||owner.legacyActive)return failure('NOT_STOPPED');
        return reply({...fields,report:Policy.base({elapsedMs:owner.elapsedMs,reason:owner.reason,trim:owner.legacy,pagePerformance:owner.perfSnapshot,annotations:snapshot(owner),instrumentation:{legacySampling:owner.legacySampling,targetSnapshots:owner.targetSnapshots}},{manifestVersion:adapters.manifestVersion})});
      }
      return failure('INVALID_REQUEST');
    }
    return Object.freeze({handle,dispose,get isOpen(){return !!panel;},get hasCapture(){return !!capture;}});
  }
  const api=Object.freeze({create});if(typeof module==='object'&&module.exports)module.exports=api;else root.JiraTrimDiagnosticsController=api;
})(typeof globalThis==='object'?globalThis:this);
