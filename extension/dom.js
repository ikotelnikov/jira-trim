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
    if (!(element instanceof Element) || element.closest('nav,[role="navigation"],#jira-trim-root') || element.matches(forbidden)) return null;
    const anchor=field(element);
    if (anchor && safe(anchor)) return {anchor,element:wrapper(anchor)};
    // An interactive tabs header is its own block, not the region below it.
    const header=element.closest('[role="heading"]');
    if(header && safe(header))return {anchor:header,element:header};
    const panel=element.closest('section,aside,li,dl,[role="region"]');
    if(panel && safe(panel) && identityFor(panel) && panel.querySelector('h1,h2,h3,h4,h5,h6,[role="heading"]'))return {anchor:panel,element:panel};
    for (let node=element;node && node!==document.body;node=node.parentElement) {
      if(node.matches(forbidden))return null;
      if (!safe(node)) continue;
      if (['DIV','SECTION','ARTICLE','ASIDE','LI','DL','P','H1','H2','H3','H4','LABEL','SPAN'].includes(node.tagName) && (node.id || node.getAttribute('data-testid') || node===element)) return {anchor:node,element:node};
    }
    return null;
  }
  function identityFor(element) {
    const testid=element.getAttribute('data-testid');
    const identities=[];
    if(testid)identities.push({kind:'testid',value:testid});
    if(element.id && !/(?:[a-f0-9]{12,}|\d{6,}|:r\w+:)/i.test(element.id))identities.push({kind:'id',value:element.id});
    return identities.find(locator=>document.querySelectorAll(Core.locatorSelector(locator)).length===1) || null;
  }
  function relativeTarget(locator) {
    const roots=document.querySelectorAll(Core.locatorSelector(locator.anchor));
    if(roots.length!==1 || !safe(roots[0]))return null;
    let target=roots[0];
    for(const part of locator.value.split('>')) {
      const tag=part.split(':')[0].toUpperCase();
      const children=Array.from(target.children).filter(node=>node.tagName===tag);
      // A positional match cannot distinguish interchangeable sibling blocks.
      // Fail open instead of retargeting the next app after insertion/reordering.
      if(children.length!==1 || !children[0].matches(part))return null;
      target=children[0];
    }
    return boundaryFor(roots[0],null)===locator.proof ? target:null;
  }
  function pathProofFor(element) {
    const proof=[];
    for(let node=element;node && node!==document.body;node=node.parentElement) {
      const siblings=Array.from(node.parentElement?.children||[]).filter(sibling=>sibling.tagName===node.tagName);
      const shapes=siblings.map(sibling=>boundaryFor(sibling,null));
      if(shapes.filter(shape=>shape===boundaryFor(node,null)).length!==1)return null;
      proof.push(shapes);
    }
    return JSON.stringify(proof);
  }
  function locatorFor(element) {
    const identity=identityFor(element);
    if(identity)return identity;
    const relative=[];
    for(let node=element;node?.parentElement && relative.length<8;node=node.parentElement) {
      const parent=node.parentElement,tag=node.tagName.toLowerCase();
      if(Array.from(parent.children).filter(child=>child.tagName===node.tagName).length!==1)break;
      relative.unshift(tag+':nth-of-type(1)');
      const anchor=identityFor(parent);
      if(anchor && safe(parent)) {
        // Locator proofs include the selected subtree; only wrapper proofs omit their field anchor.
        const locator={kind:'relative',anchor,value:relative.join('>'),proof:boundaryFor(parent,null)};
        Core.locatorSelector(locator);return locator;
      }
    }
    const parts=[];
    for(let node=element;node&&node!==document.body;node=node.parentElement) {
      const tag=node.tagName.toLowerCase();
      const siblings=Array.from(node.parentElement?.children||[]).filter(sibling=>sibling.tagName===node.tagName);
      parts.unshift(tag+':nth-of-type('+(siblings.indexOf(node)+1)+')');
    }
    const value=parts.join('>');
    Core.locatorSelector({kind:'path',value});
    const locator={kind:'path',value,proof:pathProofFor(element)};
    if(!locator.proof)throw new Error('Ambiguous block: select a more precise boundary.');
    Core.locatorSelector(locator);
    return locator;
  }
  function labelFor(anchor) {
    const headings='[data-testid$=".label"],[data-testid$=".title"],label,h1,h2,h3,h4,h5,h6';
    const label=anchor.matches(headings)?anchor:anchor.querySelector(headings);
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
  function makeRule(candidate,mode,condition) {
    if (!candidate || !safe(candidate.element) || !safe(candidate.anchor)) throw new Error('This element is too broad or unsafe. Select an individual field.');
    let ancestors=0,node=candidate.anchor;
    while(node!==candidate.element && ancestors<4) {node=node.parentElement;ancestors++;}
    if(node!==candidate.element || ancestors>3) throw new Error('Block is too broad.');
    const locator=locatorFor(candidate.anchor);
    // Duplicate exact identities are ambiguous; never silently merge different fields.
    if(document.querySelectorAll(Core.locatorSelector(locator)).length!==1) throw new Error('Ambiguous block: select a more precise boundary.');
    const rule={id:Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join(''),enabled:true,label:labelFor(candidate.anchor),mode,locator,ancestors:mode==='heading'?0:ancestors};
    if(condition==='empty' && !isField(candidate.anchor))throw new Error('Hide when empty is available for Jira fields only, not generic panels.');
    if(condition!==undefined)rule.condition=condition;
    if(rule.ancestors)rule.boundary=boundaryFor(candidate.element,candidate.anchor);
    return Core.validateRules([rule])[0];
  }
  function headingFor(anchor) {
    if(anchor.matches('[data-testid$=".label"],[data-testid$=".title"],label,h1,h2,h3,h4,h5,h6,[role="heading"]')) return safeLabel(anchor);
    const testid=anchor.getAttribute('data-testid');
    const exact=testid ? anchor.querySelector(Core.locatorSelector({kind:'testid',value:testid+'.label'})) : null;
    const heading=exact || anchor.querySelector('[data-testid$=".label"],label,h1,h2,h3,h4,h5,h6,[data-testid="work-item-layout.automation-section-collapsible-section"]');
    return safeLabel(heading);
  }
  function safeLabel(heading) {
    if(!heading || !safe(heading)) return null;
    const controls='button,a,input,select,textarea,[role="button"],[role="tab"],[role="tablist"],[role="checkbox"],[role="switch"]';
    if(!heading.querySelector(controls) && !heading.matches(controls)) return heading;
    return Array.from(heading.querySelectorAll('span,[data-testid$=".label"],[data-testid$=".title"]')).find(node=>!node.closest(controls)&&!node.querySelector(controls)&&node.textContent.trim()) || null;
  }
  function isField(element) {return !!element && FIELD.test(element.getAttribute('data-testid')||'');}
  function fieldIsEmpty(anchor) {
    if(!isField(anchor))return false;
    const nonblank=value=>String(value).replace(/[\s\u200b-\u200d\u2060\ufeff]/g,'').length>0;
    // Never use computed visibility: our own display:none must not mask new values.
    if(anchor.contains(document.activeElement) && document.activeElement.matches('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]'))return false;
    // Only explicit label chrome suppresses text; still inspect its descendant values.
    function hasValue(node,labelChrome=false) {
      if(node.nodeType===3)return !labelChrome && nonblank(node.textContent);
      if(node.nodeType!==1)return false;
      if(node.matches('input,textarea,select'))return node.matches('input[type="hidden"]')?false:nonblank(node.value);
      if(node.matches('svg,[data-testid$=".icon"],[data-testid$="edit-button"],[data-testid$=".edit"],script,style'))return false;
      labelChrome=labelChrome || node.matches('[data-testid$=".label"]');
      if(node.matches('[contenteditable]:not([contenteditable="false"]),[role="textbox"]'))return true;
      if(node.matches('img,picture,video,audio,canvas,iframe,object,embed,a[href],[data-testid*="attachment"]'))return true;
      if(node.matches('[data-testid*="placeholder"],.ProseMirror-trailingBreak,br,wbr'))return false;
      if(!/^(DIV|SPAN|P|H[1-6]|LABEL|BUTTON|SECTION|ARTICLE|UL|OL|LI|DL|DT|DD|TABLE|THEAD|TBODY|TR|TD|TH|STRONG|EM|B|I|U|S|SMALL|TIME|CODE|PRE|BLOCKQUOTE|HR)$/.test(node.tagName))return true;
      return Array.from(node.childNodes).some(child=>hasValue(child,labelChrome));
    }
    return !Array.from(anchor.childNodes).some(node=>hasValue(node));
  }
  function anchorsFor(rule) {
    const selector=Core.locatorSelector(rule.locator);
    const anchors=Array.from(document.querySelectorAll(selector));
    if(rule.locator.kind==='path' && rule.locator.proof!==undefined && (anchors.length!==1 || pathProofFor(anchors[0])!==rule.locator.proof))return [];
    return rule.locator.kind==='relative' ? [relativeTarget(rule.locator)].filter(Boolean):anchors;
  }
  function supportsEmpty(rule) {
    const anchors=anchorsFor(rule);return anchors.length===1 && isField(anchors[0]);
  }
  function resolveRule(rule,scope=document) {
    const anchors=anchorsFor(rule);
    if(anchors.length!==1 || rule.condition==='empty' && !fieldIsEmpty(anchors[0])) return [];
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
  root.JiraTrimDOM={safe,field,isField,fieldIsEmpty,supportsEmpty,wrapper,candidateFrom,locatorFor,labelFor,makeRule,resolveRule,candidates,wider,narrower};
})(window);