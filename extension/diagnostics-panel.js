/* DOM-only diagnostics dock. Controller owns authority, measurements and report bytes. */
(function(root){
  'use strict';
  const INTENTS=Object.freeze({gap:'Extra space after hiding',empty:'Empty field stays visible',locator:'Cannot identify this block',behavior:'Other requested behavior'});
  function create(win,callbacks){
    const doc=win.document;
    const host=doc.createElement('div');host.id='jira-trim-diagnostics-root';host.lang='en';
    host.style.cssText='all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important;';
    const shadow=host.attachShadow({mode:'closed'});
    // Constant authored markup only. Page data and comments never enter HTML.
    shadow.innerHTML=`<style>
      :host{color-scheme:light}*{box-sizing:border-box}[hidden]{display:none!important}
      .panel,.pick-hint{font:13px/1.45 system-ui,-apple-system,sans-serif;color:#172b4d;color-scheme:light;background:#fff;border:1px solid #dfe1e6;border-radius:16px;box-shadow:0 12px 48px #091e4240}
      .panel{pointer-events:auto;position:fixed;bottom:18px;left:50%;transform:translateX(-50%);width:min(760px,calc(100vw - 24px));max-height:calc(100vh - 36px);max-height:calc(100dvh - 36px);overflow:auto;overscroll-behavior:contain;padding:14px 16px;overflow-wrap:anywhere}
      .row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.top{justify-content:space-between;margin-bottom:6px}.brand{font-weight:750}.muted{color:#626f86;font-size:12px}.section{border-top:1px solid #ebecf0;margin-top:10px;padding-top:10px}.status{margin:6px 0}.error{color:#ae2a19}
      button,select,textarea{font:inherit;color:#172b4d;border:1px solid #dfe1e6;border-radius:8px;max-width:100%;min-width:0}button,select{min-height:44px;padding:6px 11px}button{background:#f1f2f4;cursor:pointer}button:hover{background:#dce7ff}button:disabled{opacity:.45;cursor:default}.primary{background:#0c66e4;color:white;border-color:#0c66e4}.primary:hover{background:#0055cc}select{background:white;flex:1;min-width:150px;width:100%}textarea{display:block;width:100%;padding:7px 10px;resize:vertical;min-height:64px;background:white}textarea:disabled{background:#f7f8fa}
      :focus-visible{outline:2px solid #0c66e4;outline-offset:2px}.check{display:flex;gap:7px;align-items:center;min-height:44px;cursor:pointer}.check input{width:16px;height:16px;margin:0;accent-color:#0c66e4}.selection{margin:8px 0}.comment-label{display:block;margin:8px 0 4px}.targets{display:grid;gap:8px}.target{border-top:1px solid #ebecf0;padding-top:8px}.target p{white-space:pre-wrap;overflow-wrap:anywhere;margin:5px 0}.count{font-size:12px;font-weight:650;margin-bottom:6px}
      .glass{position:fixed;inset:0;pointer-events:auto;touch-action:none}.outline{position:fixed;pointer-events:none;border:2px solid #0c66e4;background:#0c66e411;border-radius:4px}.pick-tools{position:fixed;top:12px;right:12px;max-width:calc(100vw - 24px);padding:8px;pointer-events:auto;font:13px/1.45 system-ui,-apple-system,sans-serif;color:#172b4d;color-scheme:light;background:#fff;border:1px solid #dfe1e6;border-radius:12px;box-shadow:0 6px 24px #091e4240}.pick-hint{font:inherit;border:0;border-radius:0;box-shadow:none;padding:0 0 6px;pointer-events:none}
    </style><div class="glass" hidden></div><div class="outline" hidden></div><div class="pick-tools" role="region" aria-label="Target picking controls" hidden><div class="pick-hint">Choose a target · Esc cancels</div><div class="row"><button type="button" data-action="pick-stop">Stop</button><button type="button" data-action="pick-cancel" aria-label="Cancel picking">Cancel</button><button type="button" data-action="pick-close">Close</button></div></div><section class="panel" role="region" aria-label="Jira Trim diagnostics">
      <div class="row top"><strong class="brand">Jira Trim · Diagnostics</strong><button type="button" data-action="close">Close</button></div>
      <div class="muted">Page performance + selected targets · 30-second limit</div><div class="status" role="status" aria-live="polite"></div><div class="error" role="status" aria-live="polite"></div>
      <div class="row"><button type="button" class="primary" data-action="start">Start 30 s recording</button><button type="button" data-action="stop">Stop</button><button type="button" data-action="review">Review &amp; export</button></div>
      <div class="section"><label class="check"><input type="checkbox">Send diagnostics</label><div class="muted">Include selected structure, technical keys and available linked JavaScript. These and your comments may contain internal data. Review before sharing; nothing is uploaded automatically. Do not enter secrets.</div></div>
      <div class="section"><div class="row"><select aria-label="What should we investigate?"></select><button type="button" data-action="mark">Mark a target</button></div><div class="muted selection">Marking does not hide content or create a rule.</div>
      <div class="pending" hidden><div class="row"><button type="button" data-action="narrow">− Narrower</button><button type="button" data-action="wide">+ Wider</button><button type="button" class="primary" data-action="add">Add target</button></div><label class="comment-label" for="diagnostics-comment">Comment <span class="muted">(optional, for this target)</span></label><textarea id="diagnostics-comment" aria-label="Comment" maxlength="4000" rows="2" spellcheck="false"></textarea><div class="muted draft-counter"></div></div></div>
      <div class="section"><div class="count"></div><div class="targets"></div></div><div class="section muted">Marks may describe future behavior; recording never clicks controls or changes rules. Stop first, then take your time adding comments. Review opens a private extension tab.</div>
    </section>`;
    const $=selector=>shadow.querySelector(selector),panel=$('.panel'),glass=$('.glass'),outline=$('.outline'),hint=$('.pick-tools'),status=$('.status'),error=$('.error'),consent=$('input'),intent=$('select'),draft=$('textarea'),pending=$('.pending'),selection=$('.selection'),list=$('.targets');
    for(const [value,name] of Object.entries(INTENTS)){const option=doc.createElement('option');option.value=value;option.textContent=name;intent.append(option);}
    const button=name=>$('[data-action="'+name+'"]');
    let state={phase:'ready',elapsedMs:0,consent:false,marks:[]},destroyed=false,busy=0,generation=0,picking=false,gesture=false,raf=0,chain=[],index=0,hover=null,trailingTimer=0;
    const rows=new Map(),owned=new win.WeakSet();
    function remember(node){owned.add(node);for(const child of node.childNodes)remember(child);return node;}
    remember(host);remember(shadow);
    const nativeGet=(proto,key)=>Object.getOwnPropertyDescriptor(proto,key).get;
    const owner=nativeGet(win.Node.prototype,'ownerDocument'),connected=nativeGet(win.Node.prototype,'isConnected'),parent=nativeGet(win.Node.prototype,'parentElement'),tag=nativeGet(win.Element.prototype,'localName'),rect=win.Element.prototype.getBoundingClientRect,rootNode=win.Node.prototype.getRootNode;
    function owns(node){try{if(owned.has(node))return true;if(node===host||host.contains(node)||rootNode.call(node)===shadow||shadow.contains(node)){owned.add(node);return true;}return false;}catch{return false;}}
    function allowed(node){try{return node instanceof win.Element&&owner.call(node)===doc&&connected.call(node)&&rootNode.call(node)===doc&&!['html','body','head','script','style','iframe','frame'].includes(tag.call(node))&&!owns(node);}catch{return false;}}
    function chosen(){const node=chain[index]?.deref();return allowed(node)?node:null;}
    function mayMark(){return state.consent&&['recording','stopped'].includes(state.phase)&&state.marks.length<8;}
    function textValue(value){return typeof value==='string'?value:'';}
    // Replacing sibling text nodes breaks Chromium's native typing undo groups.
    // Keep a stable Text node, including counters updated by input events.
    function setText(node,value){if(node.firstChild?.nodeType===3){if(node.firstChild.data!==value)node.firstChild.data=value;}else node.append(remember(doc.createTextNode(value)));}
    function stats(value){return {characters:Array.from(value).length,bytes:new win.TextEncoder().encode(value).length};}
    function validComment(value){try{const s=stats(value);if(s.characters>2000||s.bytes>6000)return false;const policy=root.JiraTrimDiagnosticsPolicy||win.JiraTrimDiagnosticsPolicy;if(policy&&typeof policy.comment==='function')return policy.comment(value)===value;return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value);}catch{return false;}}
    function count(value,node){const s=stats(value);setText(node,s.characters+' / 2000 characters · '+s.bytes+' / 6000 UTF-8 bytes');}
    function draw(){raf=0;if(destroyed)return;const node=picking?hover?.deref():chosen();if(!allowed(node)){outline.hidden=true;return;}const r=rect.call(node);Object.assign(outline.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'});outline.hidden=false;}
    function schedule(){if(!raf&&!destroyed)raf=win.requestAnimationFrame(draw);}
    function geometryListeners(on){for(const [target,event] of [[win,'scroll'],[win,'resize']])target[on?'addEventListener':'removeEventListener'](event,schedule,true);}
    const gestures=['pointerdown','pointerup','mousedown','mouseup','click','dblclick','contextmenu','touchstart','touchend','pointercancel','touchcancel'];
    function interceptors(on){for(const name of gestures)win[on?'addEventListener':'removeEventListener'](name,intercept,{capture:true,passive:false});win[on?'addEventListener':'removeEventListener']('pointermove',move,true);win[on?'addEventListener':'removeEventListener']('keydown',key,true);}
    const trailingEvents=['pointerdown','touchstart','mousedown','pointerup','mouseup','touchend','click','dblclick','contextmenu','pointercancel','touchcancel'];
    function clearTrailing(){if(trailingTimer){win.clearTimeout(trailingTimer);trailingTimer=0;}for(const name of trailingEvents)win.removeEventListener(name,drainTrailing,true);}
    function drainTrailing(event){
      // A fresh native gesture belongs to the page, not to the cancelled picker.
      if(event.type==='pointerdown'||event.type==='touchstart'){clearTrailing();return;}
      if(owns(event.target)||event.type==='click'&&event.detail===0)return;
      event.preventDefault();event.stopImmediatePropagation();if(event.type==='click')clearTrailing();
    }
    function armTrailing(){for(const name of trailingEvents)win.addEventListener(name,drainTrailing,{capture:true,passive:false});trailingTimer=win.setTimeout(clearTrailing,800);}
    function endPick(){clearTrailing();picking=false;gesture=false;hover=null;interceptors(false);geometryListeners(false);glass.hidden=true;panel.hidden=false;hint.hidden=true;if(raf){win.cancelAnimationFrame(raf);raf=0;}outline.hidden=true;}
    function cancelPick(drain){endPick();if(drain)armTrailing();sync();}
    function clearPending(){endPick();geometryListeners(false);chain=[];index=0;draft.value='';sync();}
    function setSelection(node){chain=[];index=0;let current=node;for(let i=0;i<5&&allowed(current);i++,current=parent.call(current))chain.push(new win.WeakRef(current));geometryListeners(true);schedule();sync();}
    function point(event){return event.touches?.[0]||event.changedTouches?.[0]||event;}
    function pickTarget(event){const p=point(event);return win.Document.prototype.elementsFromPoint.call(doc,p.clientX,p.clientY).find(n=>!owns(n));}
    // Own glass also consumes iframe gestures without ever entering that document.
    // The hint and outline themselves stay noninteractive. No page nodes change.
    function intercept(event){
      if(!picking&&!gesture)return;
      if(event.type==='pointercancel'||event.type==='touchcancel'){event.preventDefault();event.stopImmediatePropagation();cancelPick(true);return;}
      const p=point(event);
      // Closed-root retargeting hides the actual control at the window boundary.
      // Keyboard activation has no hit-test coordinates; never select (0, 0).
      if(owns(event.target)&&(event.type==='click'&&event.detail===0||shadow.elementFromPoint(p.clientX,p.clientY)!==glass))return;
      event.preventDefault();event.stopImmediatePropagation();
      if(event.type==='pointerdown'||event.type==='mousedown'||event.type==='touchstart')gesture=true;
      // Prevented touchstart suppresses Chromium's compatibility click. Select
      // at touchend and retain only the bounded guard for any trailing events.
      if(event.type==='click'||event.type==='touchend'){const node=pickTarget(event);const keep=allowed(node);endPick();if(event.type==='touchend')armTrailing();if(keep)setSelection(node);else sync();}
    }
    function move(event){if(!picking)return;const node=pickTarget(event);if(allowed(node)){hover=new win.WeakRef(node);schedule();}else {hover=null;outline.hidden=true;}}
    function key(event){if(event.key!=='Escape')return;event.preventDefault();event.stopImmediatePropagation();cancelPick(gesture);}
    async function action(name,args=[],success,urgent=false){if(destroyed||busy&&!urgent)return;busy++;const ticket=generation;setText(error,'');sync();try{await callbacks[name](...args);if(!destroyed&&ticket===generation&&success)success();}catch{if(!destroyed&&ticket===generation)setText(error,'That action could not be completed. Please try again.');}finally{if(!destroyed&&ticket===generation){busy--;sync();}}}
    function newRow(mark){const row=doc.createElement('div');row.className='target';const title=doc.createElement('strong'),value=doc.createElement('p'),controls=doc.createElement('div');controls.className='row';const edit=doc.createElement('button');edit.type='button';edit.textContent='Edit';const remove=doc.createElement('button');remove.type='button';remove.textContent='Remove';const area=doc.createElement('textarea');area.maxLength=4000;area.rows=2;area.hidden=true;area.setAttribute('aria-label','Comment for target');const counter=doc.createElement('div');counter.className='muted';counter.hidden=true;const save=doc.createElement('button');save.type='button';save.textContent='Save comment';save.hidden=true;let editing=false;
      edit.onclick=()=>{if(busy)return;editing=true;area.value=textValue(value.textContent);area.hidden=counter.hidden=save.hidden=false;edit.hidden=true;count(area.value,counter);sync();area.focus();};
      area.oninput=()=>{count(area.value,counter);sync();};
      save.onclick=()=>{if(!validComment(area.value))return;action('updateComment',[mark.id,area.value],()=>{editing=false;area.hidden=counter.hidden=save.hidden=true;edit.hidden=false;});};remove.onclick=()=>action('remove',[mark.id]);controls.append(edit,save,remove);row.append(title,value,area,counter,controls);remember(row);list.append(row);
      return {row,update(current,number,locked){setText(title,'Target '+number+' · '+(INTENTS[current.intent]||'Other requested behavior'));setText(value,textValue(current.comment));edit.disabled=remove.disabled=locked;area.disabled=locked;save.disabled=locked||!validComment(area.value);if(editing)count(area.value,counter);}};
    }
    function sync(){if(destroyed)return;const editable=['recording','stopped'].includes(state.phase),locked=busy||!editable||!state.consent;
      const seconds=Math.max(0,Math.min(30,Math.floor((Number.isFinite(state.elapsedMs)?state.elapsedMs:0)/1000)));
      const titles={ready:'Ready — no session data recorded.',recording:'Recording · '+seconds+' / 30 s elapsed',stopped:'Stopped · '+seconds+' s recorded',collecting:'Collecting JavaScript — please wait.',review:'Review opened',error:'Diagnostics unavailable. Close and try again.'};
      setText(status,typeof state.status==='string'?state.status:(titles[state.phase]||titles.error));
      consent.checked=state.consent===true;consent.disabled=busy||!['ready','recording','stopped'].includes(state.phase);
      button('start').disabled=busy||state.phase!=='ready';button('stop').disabled=button('pick-stop').disabled=state.phase!=='recording';button('review').disabled=busy||state.phase!=='stopped';button('mark').disabled=busy||!mayMark();intent.disabled=locked;
      const node=chosen();pending.hidden=!node;setText(selection,node?'Selected: '+tag.call(node).toUpperCase()+' · selection bounds only':'Marking does not hide content or create a rule.');
      button('wide').disabled=locked||!node||index>=chain.length-1;button('narrow').disabled=locked||!node||index===0;button('add').disabled=locked||!node||!mayMark()||!validComment(draft.value);draft.disabled=locked;count(draft.value,$('.draft-counter'));
      setText($('.count'),'Marked targets '+state.marks.length+' / 8');
      const ids=new Set(state.marks.map(m=>m.id));for(const [id,row] of rows)if(!ids.has(id)){row.row.remove();rows.delete(id);}state.marks.forEach((mark,i)=>{if(!rows.has(mark.id))rows.set(mark.id,newRow(mark));rows.get(mark.id).update(mark,i+1,locked);});
    }
    // Stop is a control-plane action: never queue it behind annotation work.
    // Only an active picker is cleared; selected drafts survive the Stop edge.
    function stop(){if(destroyed||state.phase!=='recording')return;if(picking)endPick();return action('stop',[],undefined,true);}
    button('pick-cancel').onclick=()=>cancelPick(gesture);
    button('start').onclick=()=>action('start');button('stop').onclick=button('pick-stop').onclick=stop;button('review').onclick=()=>action('review');
    button('close').onclick=button('pick-close').onclick=()=>{destroy();try{Promise.resolve(callbacks.close()).catch(()=>{});}catch{/* fixed privacy-first close */}};
    consent.onchange=()=>{const value=consent.checked;if(!value)clearPending();action('consent',[value]);};
    button('mark').onclick=()=>{if(busy||!mayMark())return;clearPending();picking=true;panel.hidden=true;glass.hidden=false;hint.hidden=false;interceptors(true);geometryListeners(true);};
    button('wide').onclick=()=>{if(!busy&&index<chain.length-1){index++;sync();schedule();}};button('narrow').onclick=()=>{if(!busy&&index>0){index--;sync();schedule();}};
    draft.oninput=()=>sync();button('add').onclick=()=>{const node=chosen();if(!node||!mayMark()||!validComment(draft.value))return;action('add',[node,{intent:intent.value,comment:draft.value}],clearPending);};
    // Bubble only: do not prevent native text editing/undo or input composition.
    const isolate=event=>event.stopPropagation();for(const name of ['keydown','keyup','keypress','input','change','click','pointerdown','pointerup','mousedown','mouseup'])shadow.addEventListener(name,isolate);
    function render(next){if(destroyed)return;const previous=state;state={phase:next.phase,elapsedMs:next.elapsedMs,consent:next.consent===true,marks:Array.isArray(next.marks)?next.marks.slice(0,8):[],status:next.status};if(previous.consent!==state.consent||!mayMark())clearPending();sync();}
    function destroy(){if(destroyed)return;destroyed=true;generation++;endPick();geometryListeners(false);chain=[];rows.clear();draft.value='';host.remove();win.removeEventListener('pagehide',destroy,true);}
    win.addEventListener('pagehide',destroy,true);doc.documentElement.append(host);sync();
    return Object.freeze({render,destroy,owns});
  }
  const api=Object.freeze({create});if(typeof module==='object'&&module.exports)module.exports=api;else root.JiraTrimDiagnosticsPanel=api;
})(typeof globalThis==='object'?globalThis:this);
