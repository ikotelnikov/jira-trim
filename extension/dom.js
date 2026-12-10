/* DOM policy: stable identities, bounded targets, no randomized class selectors. */
(function (root) {
  'use strict';
  const Core=root.JiraTrimCore;
  const FIELD=/^work-item-field\..+\.(?:unpinned|pinned|admin-pinned)-field$/;
  const AUTOMATION='work-item-layout.automation-section-wrapper';
  const forbidden='html,body,main,nav,header,footer,[role="main"],[role="navigation"],[role="banner"],#jira-trim-root,#root,#app,#content,#jira-frontend';
  function safe(element) {
    if (!(element instanceof Element) || element.matches(forbidden) || element.closest('nav,[role="navigation"],#jira-trim-root')) return false;
    if (element.contains(document.querySelector('main,[role="main"]')) || element.querySelector('nav,[role="navigation"],#jira-trim-root')) return false;
    if(Array.from(element.querySelectorAll('[data-testid]')).filter(node=>FIELD.test(node.getAttribute('data-testid'))||node.getAttribute('data-testid')===AUTOMATION).length>1)return false;
    if(element.parentElement===document.body && !FIELD.test(element.getAttribute('data-testid')||'') && element.getAttribute('data-testid')!==AUTOMATION)return false;
    return !/^(?:script|style|link|meta|input|textarea|button|a|form)$/i.test(element.tagName);
  }
  function field(element) {
    for (let node=element;node && node!==document.body;node=node.parentElement) {
      const id=node.getAttribute('data-testid')||'';
      if (FIELD.test(id)||id===AUTOMATION) return node;
    }
    return null;
  }
  function wrapper(anchor) {
    const parent=anchor.parentElement;
    if (!safe(parent) || !/^(DIV|SECTION|LI)$/.test(parent.tagName) || parent.children.length!==1 || Array.from(parent.childNodes).some(node=>node.nodeType===3&&node.textContent.trim())) return anchor;
    if (parent.getAttribute('data-testid') || parent.id) return anchor;
    const style=getComputedStyle(parent);
    return ['paddingTop','paddingBottom','marginTop','marginBottom'].some(name=>parseFloat(style[name])>0) ? parent : anchor;
  }
  function candidateFrom(element) {
    if (!(element instanceof Element) || element.closest('#jira-trim-root') || !safe(element) && !field(element)) return null;
    const anchor=field(element);
    if (anchor && safe(anchor)) return {anchor,element:wrapper(anchor)};
    for (let node=element;node && node!==document.body;node=node.parentElement) {
      if (!safe(node)) return null;
      if (['DIV','SECTION','ARTICLE','ASIDE','LI','DL','P','H1','H2','H3','H4','LABEL','SPAN'].includes(node.tagName) && (node.id || node.getAttribute('data-testid') || node===element)) return {anchor:node,element:node};
    }
    return null;
  }
  function locatorFor(element) {
    const testid=element.getAttribute('data-testid');
    if (testid) return {kind:'testid',value:testid};
    if (element.id && !/(?:[a-f0-9]{12,}|\d{6,}|:r\w+:)/i.test(element.id)) return {kind:'id',value:element.id};
    const parts=[];
    for(let node=element;node&&node!==document.body;node=node.parentElement) {
      const tag=node.tagName.toLowerCase();
      const siblings=Array.from(node.parentElement?.children||[]).filter(sibling=>sibling.tagName===node.tagName);
      parts.unshift(tag+':nth-of-type('+(siblings.indexOf(node)+1)+')');
    }
    const locator={kind:'path',value:parts.join('>')};
    Core.locatorSelector(locator);
    return locator;
  }
  function labelFor(anchor) {
    const label=anchor.querySelector('[data-testid$=".label"],label,h1,h2,h3,h4,h5,h6');
    return (label?.textContent || anchor.getAttribute('aria-label') || anchor.getAttribute('data-testid') || anchor.id || anchor.tagName).trim().replace(/\s+/g,' ').slice(0,180);
  }
  // Persist the selected boundary's shape/identities, not a blind parent count.
  // Field values and randomized classes are deliberately not part of this proof.
  function boundaryFor(target,anchor) {
    function shape(node) {
      if(node===anchor)return ['anchor'];
      return [node.tagName,node.id,node.getAttribute('data-testid')||'',Array.from(node.children,shape),Array.from(node.childNodes).some(child=>child.nodeType===3&&child.textContent.trim())];
    }
    return JSON.stringify(shape(target));
  }
  function makeRule(candidate,mode) {
    if (!candidate || !safe(candidate.element) || !safe(candidate.anchor)) throw new Error('Этот элемент слишком крупный или небезопасный. Выберите отдельное поле.');
    let ancestors=0,node=candidate.anchor;
    while(node!==candidate.element && ancestors<4) {node=node.parentElement;ancestors++;}
    if(node!==candidate.element || ancestors>3) throw new Error('Слишком широкий блок.');
    const locator=locatorFor(candidate.anchor);
    // Duplicate exact identities are ambiguous; never silently merge different fields.
    if(document.querySelectorAll(Core.locatorSelector(locator)).length!==1) throw new Error('Неоднозначный блок: выберите более точную границу.');
    const rule={id:Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join(''),enabled:true,label:labelFor(candidate.anchor),mode,locator,ancestors:mode==='heading'?0:ancestors};
    if(rule.ancestors)rule.boundary=boundaryFor(candidate.element,candidate.anchor);
    return Core.validateRules([rule])[0];
  }
  function headingFor(anchor) {
    if(anchor.matches('[data-testid$=".label"],label,h1,h2,h3,h4,h5,h6')) return safeLabel(anchor);
    const testid=anchor.getAttribute('data-testid');
    const exact=testid ? anchor.querySelector(Core.locatorSelector({kind:'testid',value:testid+'.label'})) : null;
    const heading=exact || anchor.querySelector('[data-testid$=".label"],label,h1,h2,h3,h4,h5,h6,[data-testid="work-item-layout.automation-section-collapsible-section"]');
    return safeLabel(heading);
  }
  function safeLabel(heading) {
    if(!heading || !safe(heading)) return null;
    if(!heading.querySelector('button,a,input,select,textarea,[role="button"]')) return heading;
    return Array.from(heading.querySelectorAll('span,[data-testid$=".label"]')).find(node=>!node.closest('button,a,[role="button"]')&&!node.querySelector('button,a,[role="button"]')&&node.textContent.trim()) || null;
  }
  function resolveRule(rule,scope=document) {
    const selector=Core.locatorSelector(rule.locator);
    let anchors=Array.from(document.querySelectorAll(selector));
    if(anchors.length!==1) return [];
    return anchors.map(anchor=>{
      let target=anchor;
      for(let index=0;index<rule.ancestors;index++) target=target?.parentElement;
      // Older rules have no boundary proof. Shape drift or missing proof may
      // safely narrow to the exact anchor, but must never promote a container.
      if(rule.ancestors && (!target || !rule.boundary || boundaryFor(target,anchor)!==rule.boundary))target=anchor;
      if(rule.mode==='heading') target=headingFor(target);
      if(!safe(target)) return null;
      if(scope!==document && !scope.contains(target) && !target.contains(scope)) return null;
      return target;
    }).filter(Boolean);
  }
  function candidates(query) {
    const term=query.trim().toLocaleLowerCase();
    if(!term)return [];
    return Array.from(document.querySelectorAll('[data-testid]')).filter(node=>FIELD.test(node.getAttribute('data-testid'))||node.getAttribute('data-testid')===AUTOMATION).filter(safe).map(anchor=>({anchor,element:wrapper(anchor)})).filter(candidate=>(labelFor(candidate.anchor)+' '+candidate.anchor.getAttribute('data-testid')).toLocaleLowerCase().includes(term)).slice(0,40);
  }
  function wider(candidate) {
    if(!candidate)return null;
    const parent=candidate.element.parentElement;
    if(!safe(parent))return null;
    let node=candidate.anchor,steps=0;
    while(node&&node!==parent&&steps<4){node=node.parentElement;steps++;}
    return node===parent&&steps<=3 ? {anchor:candidate.anchor,element:parent}:null;
  }
  function narrower(candidate) {
    if(!candidate||candidate.element===candidate.anchor)return null;
    let node=candidate.anchor;
    while(node?.parentElement&&node.parentElement!==candidate.element)node=node.parentElement;
    return node&&safe(node)?{anchor:candidate.anchor,element:node}:null;
  }
  root.JiraTrimDOM={safe,field,wrapper,candidateFrom,locatorFor,labelFor,makeRule,resolveRule,candidates,wider,narrower};
})(window);
