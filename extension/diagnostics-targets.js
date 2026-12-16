/* Consented structural evidence. No observers, timers, DOM writes or source text reads.
 * Load policy first in the ISOLATED world. Call create ONLY on explicit Start.
 * Snapshot schema:
 * {consent,markRevision,consentRevision,marks:[{id (positive integer),intent,
 *   comment,phase,tMs,structure:{version:1,nodes:[{index,parent (index|null),
 *   relation,depth,tag,role,rect:{x,y,width,height},layout:{display,position,
 *   visibility,boxSizing},spacing:{marginTop,marginRight,marginBottom,marginLeft,
 *   paddingTop,paddingRight,paddingBottom,paddingLeft,gap,rowGap,columnGap,
 *   minHeight,maxHeight},flags:{hidden,disabled,trimHidden,ariaExpanded,
 *   directTextPresent},childCount,fieldType,locator,tokens:{id,testId,classes},
 *   idShape:{generated,unsafe},fieldKey,fieldMarker,fieldPrefix,fieldSuffix}],truncated,
 *   reasons,sourceStatus}}]}.
 * Every string is a reviewed enum except explicitly authored comment and the
 * literal numeric customfield key. Tokens share one 512-entry session namespace.
 * fieldMarker is canonical | short-synthetic | none. Canonical marker grammar is
 * work-item-field.TYPE.KEY.SUFFIX-field. Only allowlisted renderer categories
 * survive in fieldType; native INPUT/SELECT/TEXTAREA categories take precedence.
 * System keys are opaque tokens only. The short synthetic form has no renderer
 * segment and is explicitly distinguished rather than normalized into canonical.
 * childCount counts element children. directTextPresent includes whitespace; it
 * reads CharacterData.length, never text. Only rect/spacing carry numeric metrics.
 * Ancestor/sibling depth is distance/context; descendant depth is target-relative.
 * A null parent means outside the captured boundary, not a document-root claim.
 * Locator is eligible | unsafe | duplicate | missing | unknown. Only an exact
 * selected boundary with a direct unique identity is probed, once per mark.
 * Duplicate means the real editor rejected a boundary with duplicate identities;
 * it does not claim that generic blocks lack structural fallback locators.
 * Context, promoted boundaries and unprobed structural locators remain unknown.
 * Editor preflight is bounded to walk nodes / locatorDepth document depth and
 * string-sized native metadata/text checks. No labelFor/makeRule is invoked.
 * prepareSources -> {recordingToken,nonce,markRevision,consentRevision,markIds} or
 * null. It supersedes any previous prepare. finishSources(exactNonce) invalidates
 * that collection. Repeated bridge reads within that collection are intentional.
 * Sources use a private executable script-src inventory (possibly query-bearing,
 * same-origin or CDN); URLs NEVER enter snapshots. External code may embed secrets.
 * The parent owns session/epoch authorization and TTL cleanup; bridge access also
 * enforces a five-minute maximum from Start. No implicit user action is performed.
 */
(function(root) {
  'use strict';
  const LIMITS=Object.freeze({marks:8,nodes:160,depth:8,ancestors:4,siblings:24,tokens:512,string:512,classes:24,markBytes:128000,structureBytes:116000,totalBytes:1000000,recordingMs:30000,ttlMs:300000,scripts:512,url:4096,walk:4096,locatorDepth:32});
  const TAGS='html body head main nav header footer div span section article aside p button input textarea select option optgroup label form fieldset legend ul ol li dl dt dd h1 h2 h3 h4 h5 h6 table thead tbody tr th td a img svg g path rect circle details summary br hr iframe other'.split(' ');
  const ROLES='button heading region group textbox combobox listbox option checkbox radio switch tab tablist tabpanel list listitem grid row cell dialog link navigation main banner presentation none generic other'.split(' ');
  const RENDERERS='rich-text text date user select labels status priority number single-select cascading-select'.split(' ');
  const NATIVE_TYPES='text number date datetime-local time email password search tel url checkbox radio range file hidden button submit reset color month week select textarea unknown'.split(' ');
  const TYPES=[...new Set([...NATIVE_TYPES,...RENDERERS])];
  // Absolute end assertion: unlike $, this never accepts a trailing line break.
  const numericFieldKey=value=>typeof value==='string'&&/^customfield_[0-9]{1,16}(?![\s\S])/.test(value);
  const ENUMS={display:'none block inline inline-block flex inline-flex grid inline-grid contents table table-row table-cell list-item flow-root other'.split(' '),position:['static','relative','absolute','fixed','sticky','other'],visibility:['visible','hidden','collapse','other'],boxSizing:['content-box','border-box','other']};
  const SPACING=['marginTop','marginRight','marginBottom','marginLeft','paddingTop','paddingRight','paddingBottom','paddingLeft','gap','rowGap','columnGap','minHeight','maxHeight'];
  const REASONS=['nodes','depth','siblings','walk','tokens','string','classes','bytes','own','unsupported'];
  const choose=(v,list,fallback)=>list.includes(v)?v:fallback;
  const number=v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1000000000?v:null;
  const integer=(v,max)=>Number.isInteger(v)&&v>=0&&v<=max?v:null;
  const token=v=>Number.isInteger(v)&&v>0&&v<=LIMITS.tokens?v:null;
  function sanitize(raw) {
    raw=raw&&typeof raw==='object'?raw:{};
    const nodes=[];
    if(Array.isArray(raw.nodes))for(const item of raw.nodes.slice(0,LIMITS.nodes)) {
      if(!item||typeof item!=='object')continue;
      const rect={},layout={},spacing={},flags={},tokens={};
      for(const key of ['x','y','width','height'])rect[key]=number(item.rect?.[key]);
      for(const key of Object.keys(ENUMS))layout[key]=choose(item.layout?.[key],ENUMS[key],'other');
      for(const key of SPACING)spacing[key]=number(item.spacing?.[key]);
      for(const key of ['hidden','disabled','trimHidden','directTextPresent'])flags[key]=item.flags?.[key]===true;
      flags.ariaExpanded=choose(item.flags?.ariaExpanded,['true','false'],'unknown');
      tokens.id=token(item.tokens?.id);tokens.testId=token(item.tokens?.testId);
      tokens.classes=Array.isArray(item.tokens?.classes)?item.tokens.classes.slice(0,LIMITS.classes).map(token).filter(v=>v!==null):[];
      const node={index:nodes.length,parent:integer(item.parent,LIMITS.nodes-1),relation:choose(item.relation,['target','descendant','ancestor','sibling'],'descendant'),depth:integer(item.depth,LIMITS.depth)??0,tag:choose(item.tag,TAGS,'other'),role:choose(item.role,ROLES,'other'),rect,layout,spacing,flags,childCount:integer(item.childCount,1000000000)??0,fieldType:choose(item.fieldType,TYPES,'unknown'),locator:choose(item.locator,['eligible','unsafe','duplicate','missing','unknown'],'unknown'),tokens,idShape:{generated:item.idShape?.generated===true,unsafe:item.idShape?.unsafe===true},fieldKey:null,fieldMarker:choose(item.fieldMarker,['canonical','short-synthetic'],'none'),fieldPrefix:choose(item.fieldPrefix,['work-item-field'],'unknown'),fieldSuffix:choose(item.fieldSuffix,['pinned','unpinned','admin-pinned','user-pinned'],'unknown')};
      if(numericFieldKey(item.fieldKey))node.fieldKey=item.fieldKey;
      nodes.push(node);
    }
    const supplied=Array.isArray(raw.reasons)?raw.reasons.slice(0,32):[];
    const reasons=REASONS.filter(reason=>supplied.includes(reason));
    if(Array.isArray(raw.nodes)&&raw.nodes.length>LIMITS.nodes&&!reasons.includes('nodes'))reasons.push('nodes');
    if(Array.isArray(raw.nodes)&&raw.nodes.slice(0,LIMITS.nodes).some(node=>node&&typeof node.depth==='number'&&node.depth>LIMITS.depth)&&!reasons.includes('depth'))reasons.push('depth');
    const output={version:1,nodes,truncated:raw.truncated===true||reasons.length>0,reasons,sourceStatus:choose(raw.sourceStatus,['available','stale','unavailable'],'unavailable')};
    const encoder=new TextEncoder();
    while(encoder.encode(JSON.stringify(output)).length>LIMITS.structureBytes&&nodes.length){
      if(!reasons.includes('bytes'))reasons.push('bytes');output.truncated=true;nodes.pop();
    }
    // Dropping a bounded tail must not leave a parent pointing outside the evidence.
    for(const node of nodes)if(node.parent!==null&&node.parent>=nodes.length)node.parent=null;
    output.reasons=REASONS.filter(reason=>reasons.includes(reason));return output;
  }
  const bridges=new WeakMap();
  function bridgeFor(win) {
    if(bridges.has(win))return bridges.get(win);
    if(Object.hasOwn(win,'__jiraTrimDiagnosticsBridgeV2'))throw new Error('Unowned diagnostic bridge.');
    const holder={active:null};
    const bridge=Object.freeze({inspect(...args){return holder.active?holder.active.inspect(...args):{ok:false};},node(...args){return holder.active?holder.active.node(...args):null;}});
    Object.defineProperty(win,'__jiraTrimDiagnosticsBridgeV2',{value:bridge,enumerable:false,writable:false,configurable:false});
    bridges.set(win,holder);return holder;
  }
  function create(win,options) {
    if(!options||typeof options.isAuthorized!=='function'||typeof options.canCollectSources!=='function'||typeof options.isOwnNode!=='function'||typeof options.recordingToken!=='string'||!/^([a-f0-9]{32})$/.test(options.recordingToken))throw new TypeError('Invalid diagnostic authority.');
    const policy=root.JiraTrimDiagnosticsPolicy||(typeof require==='function'?require('./diagnostics-policy.js'):null);
    if(!policy||typeof policy.comment!=='function')throw new Error('Diagnostic comment policy is required.');
    // These are own-world native prototypes, not methods/properties on selected nodes.
    const getter=(proto,key)=>Object.getOwnPropertyDescriptor(proto,key).get;
    const N=win.Node.prototype,E=win.Element.prototype,D=win.Document.prototype;
    const parent=getter(N,'parentElement'),first=getter(N,'firstChild'),next=getter(N,'nextSibling'),previous=getter(N,'previousSibling'),type=getter(N,'nodeType'),owner=getter(N,'ownerDocument'),connected=getter(N,'isConnected');
    const tag=getter(E,'localName'),childCount=getter(E,'childElementCount'),attr=E.getAttribute,has=E.hasAttribute,rect=E.getBoundingClientRect,rootNode=N.getRootNode;
    const url=getter(D,'URL');let docRef=new win.WeakRef(win.document),originalURL=url.call(win.document);
    const style=win.getComputedStyle.bind(win),css=win.CSSStyleDeclaration.prototype.getPropertyValue,textLength=getter(win.CharacterData.prototype,'length');
    let now=typeof options.now==='function'?options.now:win.performance.now.bind(win.performance);const start=now();
    let own=options.isOwnNode,authorized=options.isAuthorized,post=options.canCollectSources;
    const holder=bridgeFor(win);if(holder.active)throw new Error('Destroy the active diagnostic store first.');
    let recordingToken=options.recordingToken;
    let destroyed=false,consent=false,markRevision=0,consentRevision=0,sequence=0,sourceNonce=null;
    let marks=[];const strings=new Map(),refs=new Map();
    const valid=()=>!destroyed&&authorized()===true&&docRef.deref()===win.document&&url.call(win.document)===originalURL;
    function ownTree(node){
      let steps=0;for(let current=node;current;current=parent.call(current)){
        if(++steps>LIMITS.walk||own(current))return true;
      }return false;
    }
    function allowed(node) {
      try{return valid()&&node instanceof win.Element&&owner.call(node)===docRef.deref()&&connected.call(node)&&rootNode.call(node)===docRef.deref()&&!['html','body','head','script','style'].includes(tag.call(node))&&!ownTree(node);}catch{return false;}
    }
    // Probe only the marked boundary, once. The DOM APIs are the editor's real
    // APIs (candidateFrom(element), safe(element), locatorFor(anchor)), not a
    // diagnostic locator service. Context nodes deliberately remain unknown.
    function locatorStatus(selected,reasons) {
      const dom=win.JiraTrimDOM,core=win.JiraTrimCore;
      if(!dom||!core||!['candidateFrom','safe','locatorFor'].every(key=>typeof dom[key]==='function')||typeof core.locatorSelector!=='function')return 'unknown';
      const id=attr.call(selected,'id'),testId=attr.call(selected,'data-testid');
      // Anonymous/path/button-group proofs are intentionally not collected: they
      // can recursively inspect labels/text and build native-identity strings.
      if(!id&&!testId)return tag.call(selected)==='button'?'missing':'unknown';
      let idCount=0,testCount=0,visited=0,selectedButtons=0;
      const stack=[{node:docRef.deref(),depth:0,inside:false}];
      while(stack.length){
        const {node,depth,inside}=stack.pop();
        if(++visited>LIMITS.walk||depth>LIMITS.locatorDepth){reasons.add('walk');return 'unknown';}
        const sibling=next.call(node);if(sibling)stack.push({node:sibling,depth,inside});
        const child=first.call(node);if(child)stack.push({node:child,depth:depth+1,inside:inside||node===selected});
        // Never invoke host-supplied instance methods/properties through editor
        // APIs. Even native text checks in wrapper() must have bounded inputs.
        if(['getAttribute','getBoundingClientRect','matches','closest','hasAttribute','querySelector','querySelectorAll','contains','id','tagName','parentElement','children','childNodes','textContent'].some(key=>Object.hasOwn(node,key)))return 'unknown';
        if(type.call(node)===3&&textLength.call(node)>LIMITS.string&&!['script','style'].includes(tag.call(parent.call(node)))){reasons.add('string');return 'unknown';}
        if(type.call(node)!==1)continue;
        if(inside&&tag.call(node)==='button')selectedButtons++;
        const a=attr.call(node,'id'),b=attr.call(node,'data-testid');
        if(a?.length>LIMITS.string||b?.length>LIMITS.string){reasons.add('string');return 'unknown';}
        if(id&&a===id)idCount++;if(testId&&b===testId)testCount++;
      }
      const usableId=!!id&&!/(?:[a-f0-9]{12,}|\d{6,}|:r\w+:)/i.test(id);
      const unique=testId&&testCount===1||usableId&&idCount===1;
      try {
        if(!dom.safe(selected))return !unique&&(testId&&testCount>1||usableId&&idCount>1)?'duplicate':'unsafe';
        const candidate=dom.candidateFrom(selected);
        if(!candidate||candidate.element!==selected||candidate.anchor!==selected)return 'unknown';
        // Stay on the direct identity path; do not generate structural proofs or
        // claim that missing/duplicate identities rule out all editor fallbacks.
        if(!unique||tag.call(selected)==='div'&&selectedButtons>0)return 'unknown';
        const locator=dom.locatorFor(candidate.anchor);
        return ['id','testid'].includes(locator?.kind)&&core.locatorSelector(locator)?'eligible':'unknown';
      }catch{return 'unknown';}
    }
    function capture(selected) {
      const reasons=new Set(),nodes=[];
      const selectedLocator=locatorStatus(selected,reasons);
      function opaque(value) {
        if(!value)return null;
        if(value.length>LIMITS.string){reasons.add('string');return null;}
        if(strings.has(value))return strings.get(value);
        if(strings.size>=LIMITS.tokens){reasons.add('tokens');return null;}
        const result=strings.size+1;strings.set(value,result);return result;
      }
      function describe(node,relation,depth,parentIndex) {
        if(nodes.length>=LIMITS.nodes){reasons.add('nodes');return null;}
        if(own(node)){reasons.add('own');return null;}
        const a=name=>attr.call(node,name),local=tag.call(node),computed=style(node),r=rect.call(node),layout={},spacing={};
        for(const key of Object.keys(ENUMS))layout[key]=css.call(computed,key.replace(/[A-Z]/g,c=>'-'+c.toLowerCase()));
        for(const key of SPACING){const v=css.call(computed,key.replace(/[A-Z]/g,c=>'-'+c.toLowerCase()));spacing[key]=/^-?(?:\d+(?:\.\d+)?|\.\d+)px$/.test(v)?Number(v.slice(0,-2)):null;}
        let directTextPresent=false,scan=0;
        for(let child=first.call(node);child&&scan++<LIMITS.walk;child=next.call(child))if(type.call(child)===3&&textLength.call(child)>0){directTextPresent=true;break;}
        if(scan>=LIMITS.walk)reasons.add('walk');
        const id=a('id'),testId=a('data-testid'),classText=a('class');
        const classes=[];
        if(classText){if(classText.length>LIMITS.string)reasons.add('string');else {const values=classText.split(/\s+/).filter(Boolean);if(values.length>LIMITS.classes)reasons.add('classes');for(const v of values.slice(0,LIMITS.classes)){const t=opaque(v);if(t)classes.push(t);}}}
        let fieldKey=null,fieldPrefix='unknown',fieldSuffix='unknown',fieldMarker='none',renderer='unknown';
        if(testId&&testId.length<=LIMITS.string){
          // Canonical public marker: prefix.renderer.key.suffix. Neither renderer
          // nor a system key is copied; only reviewed renderer categories survive.
          const canonical=/^work-item-field\.([^.]+)\.([^.]+)\.(unpinned|pinned|admin-pinned|user-pinned)-field(?![\s\S])/.exec(testId);
          if(canonical){
            fieldMarker='canonical';fieldPrefix='work-item-field';fieldSuffix=canonical[3];
            renderer=choose(canonical[1],RENDERERS,'unknown');
            if(numericFieldKey(canonical[2]))fieldKey=canonical[2];
          }else{
            // Compatibility for the original SHORT SYNTHETIC test marker only.
            // It is not evidence that the actual renderer segment was present.
            const short=/^work-item-field\.(customfield_[0-9]{1,16})\.(unpinned|pinned|admin-pinned|user-pinned)-field(?![\s\S])/.exec(testId);
            if(short){fieldMarker='short-synthetic';fieldPrefix='work-item-field';fieldSuffix=short[2];fieldKey=short[1];}
          }
        }
        if(fieldMarker==='none'&&numericFieldKey(id))fieldKey=id;
        const locator=relation==='target'?selectedLocator:'unknown';
        const entry={index:nodes.length,parent:parentIndex,relation,depth,tag:local,role:a('role'),rect:{x:r.x,y:r.y,width:r.width,height:r.height},layout,spacing,flags:{hidden:has.call(node,'hidden'),disabled:has.call(node,'disabled'),trimHidden:has.call(node,'data-jira-trim-hidden'),ariaExpanded:a('aria-expanded'),directTextPresent},childCount:childCount.call(node),fieldType:local==='select'||local==='textarea'?local:local==='input'?choose(a('type')||'text',NATIVE_TYPES,'unknown'):renderer,locator,tokens:{id:opaque(id),testId:opaque(testId),classes},idShape:{generated:!!id&&id.length<=LIMITS.string&&/(?:[a-f0-9]{12,}|\d{6,}|:r\w+:)/i.test(id),unsafe:!!id&&(id.length>LIMITS.string||!/^[a-zA-Z_][\w-]*$/.test(id))},fieldKey,fieldMarker,fieldPrefix,fieldSuffix};
        nodes.push(entry);return entry.index;
      }
      describe(selected,'target',0,null);
      let ancestor=parent.call(selected),childIndex=0,nearestAncestor=null;
      for(let d=1;ancestor&&d<=LIMITS.ancestors;d++,ancestor=parent.call(ancestor)){
        const index=describe(ancestor,'ancestor',d,null);
        if(index!==null){nodes[childIndex].parent=index;childIndex=index;if(d===1)nearestAncestor=index;}
      }
      let siblingCount=0,scanned=0,left=previous.call(selected),right=next.call(selected);
      while((left||right)&&siblingCount<LIMITS.siblings&&scanned<LIMITS.walk){
        for(const direction of ['left','right']){
          const node=direction==='left'?left:right;if(!node)continue;
          scanned++;if(direction==='left')left=previous.call(node);else right=next.call(node);
          if(type.call(node)===1&&siblingCount<LIMITS.siblings){describe(node,'sibling',0,nearestAncestor);siblingCount++;}
        }
      }
      if(left||right)reasons.add(scanned>=LIMITS.walk?'walk':'siblings');
      // Iterative bounded native traversal: never materialize an unbounded NodeList.
      const stack=[{node:first.call(selected),depth:1,parentIndex:0}];let visited=0;
      while(stack.length){const frame=stack.pop();if(!frame.node)continue;
        if(++visited>LIMITS.walk){reasons.add('walk');break;}
        if(nodes.length>=LIMITS.nodes){reasons.add('nodes');break;}
        const sibling=next.call(frame.node);if(sibling)stack.push({node:sibling,depth:frame.depth,parentIndex:frame.parentIndex});
        if(type.call(frame.node)!==1)continue;
        const index=describe(frame.node,'descendant',frame.depth,frame.parentIndex);
        if(index===null)continue;
        const child=first.call(frame.node);
        if(child){if(frame.depth>=LIMITS.depth)reasons.add('depth');else stack.push({node:child,depth:frame.depth+1,parentIndex:index});}
      }
      return sanitize({nodes,truncated:reasons.size>0,reasons:[...reasons],sourceStatus:'unavailable'});
    }
    function setConsent(value){if(destroyed||typeof value!=='boolean'||value===consent)return false;if(value&&!valid())return false;consent=value;consentRevision++;sourceNonce=null;if(!value){marks=[];strings.clear();refs.clear();markRevision++;}return true;}
    function add(node,input){
      if(!consent||!allowed(node)||marks.length>=LIMITS.marks||!input||!['gap','empty','locator','behavior'].includes(input.intent))return null;
      const comment=policy.comment(input.comment),id=++sequence,postRecording=post()===true;
      const elapsed=Math.max(0,Math.min(postRecording?LIMITS.ttlMs:LIMITS.recordingMs,now()-start));
      const captured=[new win.WeakRef(node)];let ancestor=parent.call(node);
      for(let d=1;ancestor&&d<=LIMITS.ancestors;d++,ancestor=parent.call(ancestor))captured[d]=new win.WeakRef(ancestor);
      captured[5]=docRef;refs.set(id,captured);
      marks.push({id,intent:input.intent,comment,phase:postRecording?'post-recording':'recording',tMs:elapsed,structure:capture(node)});markRevision++;sourceNonce=null;return id;
    }
    function resolve(id,index){
      if(!consent||!valid()||!Number.isInteger(index)||index<0||index>5)return null;
      const captured=refs.get(id),selected=captured?.[0]?.deref();if(!selected||!allowed(selected))return null;
      let ancestor=parent.call(selected);
      for(let d=1;d<=LIMITS.ancestors;d++){
        const original=captured[d]?.deref()||null;
        if(original!==ancestor)return null;
        if(original&&(!connected.call(original)||own(original)))return null;
        ancestor=original?parent.call(original):null;
      }
      return captured[index]?.deref()||null;
    }
    function sourceCheck(token,nonce,mr,cr){
      if(destroyed)return false;
      const elapsed=now()-start;
      return consent&&valid()&&post()===true&&sourceNonce!==null&&token===recordingToken&&nonce===sourceNonce.value&&mr===markRevision&&cr===consentRevision&&elapsed>=0&&elapsed<LIMITS.ttlMs&&now()-sourceNonce.at>=0&&now()-sourceNonce.at<LIMITS.ttlMs;
    }
    const scriptCollection=getter(D,'scripts'),collectionLength=getter(win.HTMLCollection.prototype,'length'),collectionItem=win.HTMLCollection.prototype.item,scriptSrc=getter(win.HTMLScriptElement.prototype,'src');
    function inventory(){
      const scripts=[],seen=new Set(),collection=scriptCollection.call(docRef.deref()),length=collectionLength.call(collection);
      let inventoryTruncated=length>LIMITS.scripts;
      for(let index=0;index<Math.min(length,LIMITS.scripts);index++){
        const script=collectionItem.call(collection,index);
        if(!script||own(script)||rootNode.call(script)!==docRef.deref())continue;
        const scriptType=attr.call(script,'type')||'';
        if(scriptType.length>64||!['','javascript','text/javascript','application/javascript','module'].includes(scriptType.trim().toLowerCase()))continue;
        const literal=attr.call(script,'src');if(!literal)continue;
        if(literal.length>LIMITS.url){inventoryTruncated=true;continue;}
        const absolute=scriptSrc.call(script);if(absolute.length>LIMITS.url){inventoryTruncated=true;continue;}
        try{const parsed=new win.URL(absolute);if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password)continue;}catch{continue;}
        if(!seen.has(absolute)){seen.add(absolute);scripts.push(absolute);}
      }
      return {scripts,inventoryTruncated};
    }
    function prepareSources(){
      if(!consent||!valid()||post()!==true||!marks.length||now()-start<0||now()-start>=LIMITS.ttlMs)return null;
      const bytes=new Uint8Array(16);win.crypto.getRandomValues(bytes);
      sourceNonce={value:Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join(''),at:now()};
      return {recordingToken,nonce:sourceNonce.value,markRevision,consentRevision,markIds:marks.map(mark=>mark.id)};
    }
    function snapshot(){return {consent,markRevision,consentRevision,marks:marks.map(mark=>{const structure=sanitize(mark.structure);structure.sourceStatus=resolve(mark.id,0)?'available':'stale';return {id:mark.id,intent:mark.intent,comment:mark.comment,phase:mark.phase,tMs:mark.tMs,structure};})};}
    const activeBridge={inspect(token,nonce,mr,cr){
      if(!sourceCheck(token,nonce,mr,cr))return {ok:false};
      const scopes=[];for(const mark of marks)for(let index=0;index<=5;index++)if(resolve(mark.id,index))scopes.push({markId:mark.id,index,kind:index===0?'target':index===5?'document':'ancestor',depth:index===5?0:index});
      const found=inventory();return {ok:true,markIds:marks.map(mark=>mark.id),scopes,scripts:found.scripts,inventoryTruncated:found.inventoryTruncated};
    },node(token,nonce,mr,cr,id,index){return sourceCheck(token,nonce,mr,cr)?resolve(id,index):null;}};
    function updateComment(id,value){
      if(!consent||!valid())return false;const mark=marks.find(mark=>mark.id===id);if(!mark)return false;
      const comment=policy.comment(value);if(mark.comment===comment)return true;
      mark.comment=comment;markRevision++;sourceNonce=null;return true;
    }
    function remove(id){
      if(destroyed)return false;const index=marks.findIndex(mark=>mark.id===id);if(index<0)return false;
      marks.splice(index,1);refs.delete(id);markRevision++;sourceNonce=null;return true;
    }
    function finishSources(nonce){if(sourceNonce&&nonce===sourceNonce.value){sourceNonce=null;return true;}return false;}
    function destroy(){
      if(destroyed)return;consent=false;consentRevision++;markRevision++;marks=[];refs.clear();strings.clear();sourceNonce=null;destroyed=true;
      docRef=null;originalURL=null;recordingToken=null;own=null;authorized=null;post=null;now=null;sequence=0;
      if(holder.active===activeBridge)holder.active=null;
    }
    holder.active=activeBridge;
    return Object.freeze({setConsent,add,remove,updateComment,snapshot,prepareSources,finishSources,destroy});
  }
  const api=Object.freeze({LIMITS,sanitize,create});
  root.JiraTrimDiagnosticsTargets=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
