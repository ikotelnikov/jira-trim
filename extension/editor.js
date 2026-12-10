/* Shadow-DOM editor. Saved rules are immutable until the explicit Done action. */
(function(root){
  'use strict';
  const DOM=root.JiraTrimDOM;
  const clone=value=>JSON.parse(JSON.stringify(value));
  function create(options) {
    let rules=clone(options.rules), selected=null, hovered=null, busy=false;
    const history=[];
    function snapshot() {history.push(clone(rules));if(history.length>100)history.shift();}
    function undo() {if(busy||!history.length)return;rules=history.pop();options.apply(rules);renderRules();draw(selected);}
    const host=document.createElement('div'); host.id='jira-trim-root';
    host.style.cssText='all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important;';
    const shadow=host.attachShadow({mode:'open'});
    shadow.innerHTML=`<style>
      :host{font:13px/1.45 system-ui,-apple-system,sans-serif;color:#172b4d;color-scheme:light}*{box-sizing:border-box}
      .panel{font:13px/1.45 system-ui,-apple-system,sans-serif;color:#172b4d;color-scheme:light;pointer-events:auto;position:fixed;bottom:18px;left:50%;transform:translateX(-50%);width:min(760px,calc(100vw - 24px));background:#fff;border:1px solid #dfe1e6;border-radius:16px;box-shadow:0 12px 48px #091e4240;padding:14px 16px}
      .row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.top{justify-content:space-between;margin-bottom:8px}.brand{font-weight:750}.muted{color:#626f86;font-size:12px}.selected{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin:8px 0}input{font:inherit;width:100%;border:1px solid #dfe1e6;border-radius:8px;padding:7px 10px}.search-results{max-height:120px;overflow:auto;display:grid;gap:4px;margin-top:4px}.search-results button{text-align:left;overflow-wrap:anywhere;font-size:12px}
      button{font:inherit;cursor:pointer;background:#f1f2f4;border:1px solid #dfe1e6;border-radius:8px;color:#172b4d;min-height:34px;padding:6px 11px}button:hover{background:#dce7ff}button:focus-visible,input:focus-visible,a:focus-visible{outline:2px solid #0c66e4;outline-offset:2px}button:disabled{opacity:.45;cursor:default}.primary{background:#0c66e4;color:white;border-color:#0c66e4}.primary:hover{background:#0055cc}.spacer{flex:1}.footer{border-top:1px solid #f1f2f4;padding-top:9px;margin-top:10px;font-size:11px;color:#626f86}a{color:#0c66e4}.error{color:#ae2a19;margin:5px 0}.outline{position:fixed;pointer-events:none;border:2px solid #0c66e4;background:#0c66e411;border-radius:4px;display:none}.rules{max-height:120px;overflow:auto;display:grid;gap:5px;margin-top:8px}.rule{display:flex;align-items:center;gap:8px}.rule span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.rule button{min-height:28px;padding:3px 8px}
    </style><div class="outline"></div><section class="panel" data-testid="trim-toolbar" role="region" aria-label="Редактор Jira Trim"><div class="row top"><span class="brand">Jira Trim</span><span class="muted">Выберите поле на странице · изменения только для вас</span></div><div class="row"><input data-testid="trim-search" type="search" aria-label="Найти поле по названию" placeholder="Найти поле по названию" autocomplete="off"></div><div class="search-results" aria-live="polite"></div><div class="selected" data-testid="trim-selected">Выберите блок на странице</div><div class="row"><button data-testid="trim-hide-block" disabled>Скрыть блок</button><button data-testid="trim-hide-heading" disabled>Только заголовок</button><button data-testid="trim-narrow" disabled title="Меньшая граница">− Уже</button><button data-testid="trim-widen" disabled title="Родительский контейнер">+ Шире</button><span class="spacer"></span><button data-testid="trim-undo" disabled aria-label="Отменить шаг" title="Отменить шаг · Ctrl+Z / Cmd+Z">↶</button><button data-testid="trim-save" class="primary">Готово</button><button data-testid="trim-cancel">Отмена</button></div><div class="error" role="status" aria-live="polite"></div><div class="rules" aria-label="Скрытые блоки"></div><div class="footer row"><span class="scope"></span><span class="spacer"></span><a target="_blank" rel="noopener" href="${chrome.runtime.getURL('options.html')}">Настройки</a></div></section>`;
    const find=id=>shadow.querySelector('[data-testid="'+id+'"]');
    const error=shadow.querySelector('.error'), outline=shadow.querySelector('.outline');
    shadow.querySelector('.scope').textContent=(options.site.scope==='issues'?'Все страницы задач':'Все страницы')+' · '+options.site.baseUrl;
    function draw(candidate) {
      const target=candidate?.element;
      if(!target?.isConnected || !target.getClientRects().length) {outline.style.display='none';return;}
      const rect=target.getBoundingClientRect();
      Object.assign(outline.style,{display:'block',left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px'});
    }
    function select(candidate) {
      selected=candidate;hovered=null;draw(candidate);
      find('trim-selected').textContent=candidate?DOM.labelFor(candidate.anchor)+' · '+(candidate.anchor.getAttribute('data-testid')||candidate.anchor.id||candidate.anchor.tagName):'Выберите блок на странице';
      find('trim-hide-block').disabled=!candidate;
      find('trim-hide-heading').disabled=!candidate;
      find('trim-widen').disabled=!DOM.wider(candidate);
      find('trim-narrow').disabled=!DOM.narrower(candidate);
    }
    function renderRules() {
      find('trim-undo').disabled=history.length===0;
      const list=shadow.querySelector('.rules');list.replaceChildren();
      for(const rule of rules) {
        const row=document.createElement('div');row.className='rule';
        const label=document.createElement('span');label.textContent=(rule.enabled?'Скрыт: ':'Выключено: ')+rule.label+(rule.mode==='heading'?' · заголовок':' · блок');
        label.title=rule.locator.value;
        const restore=document.createElement('button');restore.textContent='Восстановить';restore.setAttribute('aria-label','Восстановить '+rule.label);
        restore.onclick=()=>{if(busy)return;snapshot();rules=rules.filter(item=>item.id!==rule.id);options.apply(rules);renderRules();};
        row.append(label,restore);list.append(row);
      }
    }
    function hide(mode) {
      if(!selected || busy) return;
      try {
        const rule=DOM.makeRule(selected,mode);
        if(!DOM.resolveRule(rule).length) throw new Error('Безопасный заголовок не найден. Выберите его точнее или скройте блок.');
        const same=item=>item.mode===rule.mode&&item.ancestors===rule.ancestors&&JSON.stringify(item.locator)===JSON.stringify(rule.locator);
        if(!rules.some(same)) {snapshot();rules.push(rule);}
        options.apply(rules);renderRules();error.textContent='';draw(selected);
      } catch(problem) {error.textContent=problem.message;}
    }
    function own(event) {return event.composedPath().includes(host);}
    function move(event) {if(own(event))return;hovered=DOM.candidateFrom(event.target);if(!selected)draw(hovered);}
    function intercept(event) {if(own(event))return;event.preventDefault();event.stopImmediatePropagation();}
    function pick(event) {
      if(own(event))return;
      intercept(event);
      const candidate=DOM.candidateFrom(event.target);
      if(!candidate) {error.textContent='Выберите отдельное поле, а не навигацию или всю страницу.';return;}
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
      if(find('trim-search').value.trim()&&!list.children.length)list.textContent='Поле не найдено на этой странице. Выберите его мышью.';
    };
    function keydown(event) {
      const editable=event.composedPath().some(node=>node instanceof Element && node.matches('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]'));
      if(editable || busy)return;
      if((event.ctrlKey||event.metaKey)&&!event.altKey&&!event.shiftKey&&event.key.toLowerCase()==='z') {if(history.length){event.preventDefault();event.stopImmediatePropagation();undo();}}
      if(event.key==='Escape') {event.preventDefault();event.stopImmediatePropagation();if(selected)select(null);else options.onCancel();}
    }
    document.addEventListener('keydown',keydown,true);
    find('trim-cancel').onclick=()=>{if(!busy)options.onCancel();};
    find('trim-save').onclick=async()=>{
      if(busy)return;busy=true;find('trim-save').disabled=true;
      try {await options.onSave(clone(rules));} catch(problem) {error.textContent='Не удалось сохранить: '+problem.message;}
      finally {busy=false;find('trim-save').disabled=false;}
    };
    document.addEventListener('pointermove',move,true);document.addEventListener('click',pick,true);
    document.addEventListener('pointerdown',intercept,true);document.addEventListener('mousedown',intercept,true);document.addEventListener('mouseup',intercept,true);
    function redraw(){draw(selected||hovered);}
    window.addEventListener('scroll',redraw,true);window.addEventListener('resize',redraw);
    function ensureMounted(){if(!host.isConnected)document.documentElement.append(host);}
    function destroy(){
      document.removeEventListener('keydown',keydown,true);
      document.removeEventListener('pointermove',move,true);document.removeEventListener('click',pick,true);
      document.removeEventListener('pointerdown',intercept,true);document.removeEventListener('mousedown',intercept,true);document.removeEventListener('mouseup',intercept,true);
      window.removeEventListener('scroll',redraw,true);window.removeEventListener('resize',redraw);host.remove();
    }
    renderRules();ensureMounted();
    return {get rules(){return rules;},destroy,ensureMounted};
  }
  root.JiraTrimEditor={create};
})(window);
