/* Closed policy for enhanced diagnostics; no browser effects on import. */
(function(root){
  'use strict';
  const LIMITS=Object.freeze({commentCharacters:2000,commentBytes:6000,sourceFiles:8,sourceFileBytes:4000000,sourceTotalBytes:8000000,packetBytes:12000000,sourceLinks:256});
  function comment(value){
    if(typeof value!=='string')throw new TypeError('Comment must be text.');
    // Bound input before iteration/UTF-8 allocation; astral code points use two units.
    if(value.length>LIMITS.commentCharacters*2)throw new RangeError('Comment is too long.');
    if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value) || /[\uD800-\uDFFF]/u.test(value))throw new TypeError('Comment contains unsupported control characters or malformed Unicode.');
    let characters=0;
    for(const unused of value){if(++characters>LIMITS.commentCharacters)throw new RangeError('Comment is too long.');}
    if(new TextEncoder().encode(value).length>LIMITS.commentBytes)throw new RangeError('Comment exceeds the UTF-8 byte limit.');
    return value;
  }
  const object=value=>value && typeof value==='object' && !Array.isArray(value)?value:{};
  const number=(value,max=1e12)=>typeof value==='number' && Number.isFinite(value)?Math.min(max,Math.max(0,value)):0;
  const revision=value=>Number.isInteger(value) && value>=0 && value<=1e9?value:0;
  function annotations(value){
    const raw=object(value),consent=raw.consent===true,marks=Array.isArray(raw.marks)?raw.marks:[];
    const result={consent,markRevision:revision(raw.markRevision),consentRevision:revision(raw.consentRevision),marks:[],omissions:{invalidMarks:revision(raw.omissions?.invalidMarks),markCap:raw.omissions?.markCap===true || consent && marks.length>8}};
    if(!consent)return result;
    if(marks.length && typeof root.JiraTrimDiagnosticsTargets?.sanitize!=='function')throw new Error('Target capture module unavailable. Reload the page.');
    const seen=new Set();
    for(const entry of marks.slice(0,8)){
      const mark=object(entry);
      if(!Number.isInteger(mark.id) || mark.id<1 || mark.id>1e9 || seen.has(mark.id) || !['gap','empty','locator','behavior'].includes(mark.intent)){result.omissions.invalidMarks++;continue;}
      let text;
      try{text=comment(mark.comment===undefined?'':mark.comment);}catch{result.omissions.invalidMarks++;continue;}
      const structure=root.JiraTrimDiagnosticsTargets.sanitize(mark.structure);
      result.marks.push({id:mark.id,intent:mark.intent,comment:text,phase:['recording','post-recording'].includes(mark.phase)?mark.phase:'unknown',tMs:number(mark.tMs,300000),structure});
      seen.add(mark.id);
    }
    return result;
  }
  function callbackCost(value){
    if(!value || typeof value!=='object' || Array.isArray(value))return null;
    return {count:Math.floor(number(value.count,1e6)),totalMs:number(value.totalMs),maxMs:number(value.maxMs)};
  }
  function base(value,metadata={}){
    const raw=object(value),Core=root.JiraTrimCore,Performance=root.JiraTrimDiagnosticsPerformance;
    if(typeof Core?.censorDiagnosticReport!=='function' || typeof Performance?.sanitize!=='function')throw new Error('Diagnostic modules unavailable. Reload the page.');
    const measurement=raw.schemaVersion===2 && raw.kind==='jira-trim-session'?object(raw.measurement):raw;
    const trim=Core.censorDiagnosticReport(measurement.trim,metadata),instrumentation=object(raw.instrumentation);
    return {schemaVersion:2,kind:'jira-trim-session',privacy:'local-opt-in-comments-and-script-sources',
      build:{manifestVersion:trim.build.manifestVersion,diagnosticVersion:2},
      measurement:{durationLimitMs:30000,elapsedMs:number(measurement.elapsedMs,30000),reason:['manual','duration'].includes(measurement.reason)?measurement.reason:'unknown',trim,pagePerformance:Performance.sanitize(measurement.pagePerformance)},
      annotations:annotations(raw.annotations),
      instrumentation:{legacySampling:callbackCost(instrumentation.legacySampling),targetSnapshots:callbackCost(instrumentation.targetSnapshots)},
      sourceCapture:{phase:'post-recording',state:'not-requested',items:[],omissions:[]}};
  }
  const EVENTS=new Set(('click dblclick auxclick contextmenu pointerdown pointerup pointermove pointerover pointerout pointerenter pointerleave pointercancel mousedown mouseup mousemove mouseover mouseout mouseenter mouseleave touchstart touchend touchmove touchcancel keydown keyup keypress input beforeinput change submit reset focus blur focusin focusout wheel scroll scrollend dragstart dragend dragenter dragleave dragover drop load error resize selectionchange compositionstart compositionupdate compositionend other').split(' '));
  const SOURCE_FAILURES=new Set(('BRIDGE_UNAVAILABLE BUSY CLEANUP_FAILED COLLECTION_FAILED COMMAND_LIMIT CONTEXT_CHANGED CONTEXT_UNPROVEN DEADLINE DETACHED INVALID_REQUEST LISTENER_UNAVAILABLE METADATA_LIMIT NOT_AUTHORIZED PAUSED STALE_NODE SUBSCRIBER_CONFLICT UNSAFE_DOM_ROOT UNSUPPORTED SOURCE_UNAVAILABLE').split(' '));
  const SOURCE_OMISSIONS=new Set(('FILE_LIMIT INVENTORY_LIMIT LINK_LIMIT LISTENER_LIMIT LISTENER_UNPROVEN SOURCE_TOO_LARGE SOURCE_UNAVAILABLE SOURCE_UNPROVEN TOTAL_SOURCE_LIMIT ENCODED_PACKET_LIMIT').split(' '));
  function assemble(value,source,metadata={}){
    const packet=base(value,metadata),raw=object(source),marks=new Set(packet.annotations.marks.map(mark=>mark.id));
    const eligible=packet.annotations.consent && marks.size>0;
    if(eligible && raw.ok!==true){
      const code=SOURCE_FAILURES.has(raw.code)?raw.code:'SOURCE_UNAVAILABLE';
      packet.sourceCapture={phase:'post-recording',state:'unavailable',durationMs:number(raw.durationMs),code,items:[],omissions:[{reason:'SOURCE_UNAVAILABLE'}],truncated:false};
    }
    if(eligible && raw.ok===true){
      const items=[],seen=new Set(),omissions=[];let totalBytes=0,linkCount=0;
      if(Array.isArray(raw.items) && raw.items.length>LIMITS.sourceFiles)omissions.push({reason:'FILE_LIMIT'});
      for(const entry of (Array.isArray(raw.omissions)?raw.omissions:[]).slice(0,LIMITS.sourceLinks)){
        const item=object(entry),reason=SOURCE_OMISSIONS.has(item.reason)?item.reason:'SOURCE_UNAVAILABLE';
        omissions.push(marks.has(item.markId)?{markId:item.markId,reason}:{reason});
      }
      for(const entry of (Array.isArray(raw.items)?raw.items:[]).slice(0,LIMITS.sourceFiles)){
        const item=object(entry);
        if(!Number.isInteger(item.id) || item.id<1 || item.id>LIMITS.sourceFiles || seen.has(item.id) || typeof item.code!=='string'){omissions.push({reason:'SOURCE_UNPROVEN'});continue;}
        const links=[];
        if(Array.isArray(item.links) && item.links.length>LIMITS.sourceLinks-linkCount)omissions.push({reason:'LINK_LIMIT'});
        for(const entry of (Array.isArray(item.links)?item.links:[]).slice(0,LIMITS.sourceLinks-linkCount)){
          const link=object(entry);
          if(!marks.has(link.markId) || !['target','ancestor','document'].includes(link.kind) || !Number.isInteger(link.depth) || (link.kind==='ancestor'?link.depth<1 || link.depth>4:link.depth!==0))continue;
          links.push({markId:link.markId,kind:link.kind,depth:link.depth,event:EVENTS.has(link.event)?link.event:'other',line:Number.isSafeInteger(link.line)&&link.line>=0&&link.line<=1e9?link.line:null,column:Number.isSafeInteger(link.column)&&link.column>=0&&link.column<=1e9?link.column:null});
        }
        if(!links.length){omissions.push({reason:'SOURCE_UNPROVEN'});continue;}
        if(item.code.length>LIMITS.sourceFileBytes){omissions.push({reason:'SOURCE_TOO_LARGE'});continue;}
        const bytes=new TextEncoder().encode(item.code).length;
        if(bytes>LIMITS.sourceFileBytes){omissions.push({reason:'SOURCE_TOO_LARGE'});continue;}
        if(totalBytes+bytes>LIMITS.sourceTotalBytes){omissions.push({reason:'TOTAL_SOURCE_LIMIT'});continue;}
        items.push({id:item.id,code:item.code,bytes,links});seen.add(item.id);totalBytes+=bytes;linkCount+=links.length;
      }
      const truncated=raw.truncated===true || omissions.length>0;
      packet.sourceCapture={phase:'post-recording',state:items.length?(truncated?'partial':'complete'):(truncated?'unavailable':'none-found'),durationMs:number(raw.durationMs),items,omissions,truncated};
    }
    let serialized=JSON.stringify(packet);
    // Fixed at most eight removals, after collection; never truncate code text.
    while(new TextEncoder().encode(serialized).length>LIMITS.packetBytes && packet.sourceCapture.items.length){
      packet.sourceCapture.items.pop();packet.sourceCapture.truncated=true;
      if(!packet.sourceCapture.omissions.some(item=>item.reason==='ENCODED_PACKET_LIMIT'))packet.sourceCapture.omissions.push({reason:'ENCODED_PACKET_LIMIT'});
      packet.sourceCapture.state=packet.sourceCapture.items.length?'partial':'unavailable';
      serialized=JSON.stringify(packet);
    }
    if(new TextEncoder().encode(serialized).length>LIMITS.packetBytes)throw new RangeError('Diagnostic package exceeds the encoded byte limit.');
    return serialized;
  }
  const api=Object.freeze({LIMITS,comment,base,assemble});
  root.JiraTrimDiagnosticsPolicy=api;
  if(typeof module!=='undefined' && module.exports)module.exports=api;
})(globalThis);
