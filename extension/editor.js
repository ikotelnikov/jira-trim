/* Shadow-DOM editor. Saved rules are immutable until the explicit Done action. */
(function(root){
  'use strict';
  const DOM=root.JiraTrimDOM;
  const clone=value=>JSON.parse(JSON.stringify(value));
  function create(options) {
    let profiles=clone(options.profiles), activeMode=options.mode, rules=profiles[activeMode]?.rules || [], selected=null, hovered=null, busy=false;
    const history=[];
    function snapshot() {history.push(clone(profiles));if(history.length>100)history.shift();}
    function undo() {if(busy||activeMode==='showAll'||!history.length)return;profiles=history.pop();rules=profiles[activeMode].rules;options.onDraftChange();renderRules();draw(selected);}
    const host=document.createElement('div'); host.id='jira-trim-root';host.lang='en';
    host.style.cssText='all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important;';
    const shadow=host.attachShadow({mode:'open'});
    shadow.innerHTML=`<style>
      :host{font:13px/1.45 system-ui,-apple-system,sans-serif;color:#172b4d;color-scheme:light}*{box-sizing:border-box}
      .panel{font:13px/1.45 system-ui,-apple-system,sans-serif;color:#172b4d;color-scheme:light;pointer-events:auto;position:fixed;bottom:18px;left:50%;transform:translateX(-50%);width:min(760px,calc(100vw - 24px));background:#fff;border:1px solid #dfe1e6;border-radius:16px;box-shadow:0 12px 48px #091e4240;padding:14px 16px}
      .row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.top{justify-content:space-between;margin-bottom:8px}.brand{font-weight:750}.muted{color:#626f86;font-size:12px}.selected{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin:8px 0}input{font:inherit;width:100%;border:1px solid #dfe1e6;border-radius:8px;padding:7px 10px}.search-results{max-height:120px;overflow:auto;display:grid;gap:4px;margin-top:4px}.search-results button{text-align:left;overflow-wrap:anywhere;font-size:12px}
      button{font:inherit;cursor:pointer;background:#f1f2f4;border:1px solid #dfe1e6;border-radius:8px;color:#172b4d;min-height:34px;padding:6px 11px}button:hover{background:#dce7ff}button:focus-visible,input:focus-visible,a:focus-visible{outline:2px solid #0c66e4;outline-offset:2px}button:disabled{opacity:.45;cursor:default}.primary{background:#0c66e4;color:white;border-color:#0c66e4}.primary:hover{background:#0055cc}.spacer{flex:1}.footer{border-top:1px solid #f1f2f4;padding-top:9px;margin-top:10px;font-size:11px;color:#626f86}a{color:#0c66e4}.error{color:#ae2a19;margin:5px 0}.outline{position:fixed;pointer-events:none;border:2px solid #0c66e4;background:#0c66e411;border-radius:4px;display:none}.rules{max-height:120px;overflow:auto;display:grid;gap:5px;margin-top:8px}.rule{display:flex;align-items:center;gap:8px}.rule span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.rule button{min-height:28px;padding:3px 8px}
      .check{display:inline-flex;align-items:center;gap:5px;font-size:12px;white-space:nowrap}.check input{width:14px;height:14px;margin:0;padding:0;accent-color:#0c66e4}.condition{margin-bottom:8px}.condition-hint{font-size:11px}.modes{display:flex;background:#f1f2f4;border-radius:8px;padding:3px;margin:8px 0}.modes button{flex:1;background:transparent;border-color:transparent}.modes button[aria-selected="true"]{background:white;border-color:#dfe1e6;color:#0c66e4;box-shadow:0 1px 3px #091e4220}.modes small{display:block;color:#626f86;font-size:10px;font-weight:400}.mode-hint{margin-bottom:8px}[data-testid="trim-current-mode"]{display:block;margin-bottom:5px}
    </style><div class="outline"></div><section class="panel" data-testid="trim-toolbar" role="region" aria-label="Jira Trim editor"><div class="row top"><span class="brand">Jira Trim</span><span class="muted">Drafts stay separate · Done saves both lists</span></div><div class="modes" role="tablist" aria-label="Display mode"><button role="tab" data-testid="trim-mode-compact">1 · Compact<small>Manual list + empty fields</small></button><button role="tab" data-testid="trim-mode-custom">2 · Custom<small>Manual list only</small></button><button role="tab" data-testid="trim-mode-show-all">3 · Show all<small>Nothing hidden</small></button></div><div class="muted mode-hint" data-testid="trim-mode-hint"></div><span class="muted" data-testid="trim-current-mode"></span><div class="row"><input data-testid="trim-search" type="search" aria-label="Find a field by name" placeholder="Find a field by name" autocomplete="off"></div><div class="search-results" aria-live="polite"></div><div class="selected" data-testid="trim-selected">Select a block on the page</div><div class="row condition"><label class="check"><input type="checkbox" data-testid="trim-only-empty" disabled title="Available for Jira fields only, not generic panels."> Hide when empty</label><span class="muted condition-hint">Available for Jira fields only, not generic panels.</span></div><div class="row"><button data-testid="trim-hide-block" disabled>Hide block</button><button data-testid="trim-hide-heading" disabled>Heading only</button><button data-testid="trim-narrow" disabled title="Smaller boundary">− Narrower</button><button data-testid="trim-widen" disabled title="Parent container">+ Wider</button><span class="spacer"></span><button data-testid="trim-undo" disabled aria-label="Undo step" title="Undo step · Ctrl+Z / Cmd+Z">↶</button><button data-testid="trim-save" class="primary">Done</button><button data-testid="trim-cancel">Cancel</button></div><div class="error" role="status" aria-live="polite"></div><div class="rules" aria-label="Rules"></div><div class="footer row"><span class="scope"></span><span class="spacer"></span><button data-testid="trim-mode-cycle" title="Cycle Compact → Custom → Show all">Change mode</button><a target="_blank" rel="noopener" href="${chrome.runtime.getURL('options.html')}">Settings</a></div></section>`;
    const find=id=>shadow.querySelector('[data-testid="'+id+'"]');
    const error=shadow.querySelector('.error'), outline=shadow.querySelector('.outline');
    shadow.querySelector('.scope').textContent=(options.site.scope==='issues'?'All issue pages':'All pages')+' · '+options.site.baseUrl;
    function draw(candidate) {
      const target=candidate?.element;
      if(!target?.isConnected || !target.getClientRects().length) {outline.style.display='none';return;}
      const rect=target.getBoundingClientRect();
      Object.assign(outline.style,{display:'block',left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px'});
    }
    function select(candidate) {
      selected=candidate;hovered=null;draw(candidate);
      find('trim-selected').textContent=candidate?DOM.labelFor(candidate.anchor)+' · '+(candidate.anchor.getAttribute('data-testid')||candidate.anchor.id||candidate.anchor.tagName):'Select a block on the page';
      find('trim-hide-block').disabled=!candidate || busy || activeMode==='showAll';
      find('trim-hide-heading').disabled=!candidate || busy || activeMode==='showAll';
      find('trim-widen').disabled=!DOM.wider(candidate);
      find('trim-narrow').disabled=!DOM.narrower(candidate);
      const supports=DOM.isField(candidate?.anchor);
      find('trim-only-empty').disabled=!supports || busy || activeMode==='showAll';
      find('trim-only-empty').checked=false;
      const hint=supports?'Hide this field only when its value is empty.':'Available for Jira fields only, not generic panels.';
      find('trim-only-empty').title=hint;shadow.querySelector('.condition-hint').textContent=hint;
    }
    function renderRules() {
      find('trim-undo').disabled=history.length===0 || busy || activeMode==='showAll';
      const list=shadow.querySelector('.rules');list.replaceChildren();
      for(const rule of rules) {
        const row=document.createElement('div');row.className='rule';row.dataset.profile=activeMode;row.dataset.ruleId=rule.id;
        const label=document.createElement('span');label.textContent=(!rule.enabled?'Disabled: ':rule.condition==='empty'?'When empty: ':'Hidden: ')+rule.label+(rule.mode==='heading'?' · heading':' · block');
        label.title=rule.locator.value;
        const conditionLabel=document.createElement('label');conditionLabel.className='check';
        const condition=document.createElement('input');condition.type='checkbox';condition.dataset.testid='trim-rule-only-empty';condition.checked=rule.condition==='empty';condition.disabled=busy || !DOM.supportsEmpty(rule);
        condition.title=condition.disabled?'Available for Jira fields only, not generic panels.':'Hide this field only when its value is empty.';
        condition.setAttribute('aria-label','Hide when empty: '+rule.label);
        condition.onchange=()=>{if(busy){condition.checked=rule.condition==='empty';return;}snapshot();rule.condition=condition.checked?'empty':'always';options.onDraftChange();renderRules();draw(selected);};
        conditionLabel.append(condition,document.createTextNode('Hide when empty'));
        const restore=document.createElement('button');restore.textContent='Restore';restore.setAttribute('aria-label','Restore '+rule.label);
        restore.onclick=()=>{if(busy)return;snapshot();rules=profiles[activeMode].rules=rules.filter(item=>item.id!==rule.id);options.onDraftChange();renderRules();};
        row.append(label,conditionLabel,restore);list.append(row);
      }
    }
    function hide(mode) {
      if(!selected || busy || activeMode==='showAll') return;
      try {
        const rule=DOM.makeRule(selected,mode,find('trim-only-empty').checked?'empty':undefined);
        if(!DOM.resolveRule({...rule,condition:'always'}).length) throw new Error('No safe heading found. Select it more precisely or hide the block.');
        const same=item=>item.mode===rule.mode&&item.ancestors===rule.ancestors&&JSON.stringify(item.locator)===JSON.stringify(rule.locator);
        const existing=rules.findIndex(same);
        if(existing<0) {snapshot();rules.push(rule);}
        else if(rules[existing].condition!==rule.condition || !rules[existing].enabled){snapshot();rules[existing]={...rule,id:rules[existing].id};}
        options.onDraftChange();renderRules();error.textContent='';draw(selected);
      } catch(problem) {error.textContent=problem.message;}
    }
    function own(event) {return event.composedPath().includes(host);}
    function move(event) {if(own(event))return;hovered=DOM.candidateFrom(event.target);if(!selected)draw(hovered);}
    function intercept(event) {if(own(event))return;event.preventDefault();event.stopImmediatePropagation();}
    function pick(event) {
      if(own(event))return;
      intercept(event);
      const candidate=DOM.candidateFrom(event.target);
      if(!candidate) {error.textContent='Select an individual field, not navigation or the whole page.';return;}
      select(candidate);error.textContent='';
    }
    find('trim-hide-block').onclick=()=>hide('block');find('trim-hide-heading').onclick=()=>hide('heading');
    find('trim-undo').onclick=undo;
    find('trim-widen').onclick=()=>{const candidate=DOM.wider(selected);if(candidate)select(candidate);};
    find('trim-narrow').onclick=()=>{const candidate=DOM.narrower(selected);if(candidate)select(candidate);};
    find('trim-search').oninput=()=>{
      const list=shadow.querySelector('.search-results');list.replaceChildren();
      for(const candidate of DOM.candidates(find('trim-search').value)) {
        const button=document.createElement('button');button.dataset.testid='trim-candidate';
        button.textContent=DOM.labelFor(candidate.anchor)+' · '+candidate.anchor.getAttribute('data-testid');
        button.onclick=()=>{select(candidate);list.replaceChildren();find('trim-search').value='';candidate.element.scrollIntoView({block:'center',behavior:'instant'});draw(candidate);};
        list.append(button);
      }
      if(find('trim-search').value.trim()&&!list.children.length)list.textContent='No matching field on this page. Select it with the pointer.';
    };
    function keydown(event) {
      const editable=event.composedPath().some(node=>node instanceof Element && node.matches('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]'));
      if(editable || busy)return;
      if((event.ctrlKey||event.metaKey)&&!event.altKey&&!event.shiftKey&&event.key.toLowerCase()==='z') {if(history.length && activeMode!=='showAll'){event.preventDefault();event.stopImmediatePropagation();undo();}}
      if(event.key==='Escape') {event.preventDefault();event.stopImmediatePropagation();if(selected)select(null);else options.onCancel();}
    }
    document.addEventListener('keydown',keydown,true);
    find('trim-cancel').onclick=()=>{if(!busy)options.onCancel();};
    find('trim-save').onclick=async()=>{
      if(busy)return;const payload=clone(profiles);busy=true;find('trim-save').disabled=true;renderRules();select(selected);
      try {await options.onSave(payload);} catch(problem) {error.textContent='Could not save: '+problem.message;}
      finally {busy=false;find('trim-save').disabled=false;renderRules();select(selected);}
    };
    document.addEventListener('pointermove',move,true);document.addEventListener('click',pick,true);
    document.addEventListener('pointerdown',intercept,true);document.addEventListener('pointerup',intercept,true);document.addEventListener('mousedown',intercept,true);document.addEventListener('mouseup',intercept,true);
    function redraw(){draw(selected||hovered);}
    window.addEventListener('scroll',redraw,true);window.addEventListener('resize',redraw);
    function ensureMounted(){if(!host.isConnected)document.documentElement.append(host);}
    function destroy(){
      document.removeEventListener('keydown',keydown,true);
      document.removeEventListener('pointermove',move,true);document.removeEventListener('click',pick,true);
      document.removeEventListener('pointerdown',intercept,true);document.removeEventListener('pointerup',intercept,true);document.removeEventListener('mousedown',intercept,true);document.removeEventListener('mouseup',intercept,true);
      window.removeEventListener('scroll',redraw,true);window.removeEventListener('resize',redraw);host.remove();
    }
    function setMode(mode) {
      activeMode=mode;rules=profiles[mode]?.rules || [];
      for(const [key,id] of [['compact','compact'],['custom','custom'],['showAll','show-all']])find('trim-mode-'+id).setAttribute('aria-selected',String(key===mode));
      find('trim-current-mode').textContent=mode==='compact'?'Compact':mode==='custom'?'Custom':'Show all · read-only preview';
      find('trim-mode-hint').textContent=mode==='compact'?'Empty fields hide automatically. Removing a manual rule does not override this. To pick a hidden field, choose Show all, select it, then choose Compact or Custom.':mode==='custom'?'Only your Custom list applies. Both drafts are kept when switching modes.':'Select a block, then choose Compact or Custom to edit its list. Both drafts are kept.';
      const valid=selected?.anchor.isConnected && selected?.element.isConnected && DOM.safe(selected.anchor) && DOM.safe(selected.element);
      select(valid?selected:null);renderRules();
    }
    for(const [mode,id] of [['compact','compact'],['custom','custom'],['showAll','show-all']])find('trim-mode-'+id).onclick=()=>options.onModeChange(mode);
    find('trim-mode-cycle').onclick=()=>options.onCycle();
    setMode(activeMode);ensureMounted();
    return {get profiles(){return profiles;},setMode,destroy,ensureMounted};
  }
  root.JiraTrimEditor={create};
})(window);