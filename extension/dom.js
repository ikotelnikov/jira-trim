/* DOM policy: stable identities, bounded targets, no randomized class selectors. */
(function (root) {
  'use strict';
  const Core=root.JiraTrimCore;
  const FIELD=/^work-item-field\..+\.(?:unpinned|pinned|admin-pinned|user-pinned)-field$/;
  const AUTOMATION='work-item-layout.automation-section-wrapper';
  const forbidden='html,body,main,nav,header,footer,[role="main"],[role="navigation"],[role="banner"],#jira-trim-root,#root,#app,#content,#jira-frontend';
  function safe(element) {
    if (!(element instanceof Element) || element.matches(forbidden) || element.closest('nav,[role="navigation"],#jira-trim-root')) return false;
    if (element.contains(document.querySelector('main,[role="main"]')) || element.querySelector('nav,[role="navigation"],#jira-trim-root')) return false;
    if(Array.from(element.querySelectorAll('[data-testid]')).filter(node=>FIELD.test(node.getAttribute('data-testid'))||node.getAttribute('data-testid')===AUTOMATION).length>1)return false;
    if(element.parentElement===document.body && !FIELD.test(element.getAttribute('data-testid')||'') && element.getAttribute('data-testid')!==AUTOMATION)return false;
    if(element.tagName==='BUTTON')return !!identityFor(element);
    return !/^(?:script|style|link|meta|input|textarea|a|form)$/i.test(element.tagName);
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
    const button=element.closest('button');
    if(button && (button.id || button.hasAttribute('data-testid')))return safe(button)?{anchor:button,element:button}:null;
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
  // Anonymous action groups are anchored by their actual unique native buttons,
  // not by page depth or an invented identity on an upstream Jira container.
  function actionContents(target) {
    const buttons=Array.from(target.querySelectorAll('button'));
    if(!buttons.length || buttons.length>6)return null;
    const nodes=[target,...target.querySelectorAll('*')];
    if(nodes.length>80)return null;
    for(const node of nodes) {
      if(node.closest('button')) {
        if(!/^(BUTTON|SPAN|SVG|G|PATH|RECT|CIRCLE|ELLIPSE|LINE|POLYLINE|POLYGON|USE|TITLE|DESC|DEFS|CLIPPATH|MASK)$/i.test(node.tagName))return null;
      } else if(!/^(DIV|SPAN)$/.test(node.tagName) || node!==target && (node.id || node.hasAttribute('data-testid')) || Array.from(node.childNodes).some(child=>child.nodeType===3&&child.textContent.trim()))return null;
    }
    if(buttons.some(button=>!safe(button)))return null;
    return buttons;
  }
  function buttonGroupFor(target) {
    if(!safe(target) || target.tagName!=='DIV')return null;
    const buttons=actionContents(target);
    if(!buttons || buttons.length<2)return null;
    let common=buttons[0].parentElement,steps=1;
    while(common && !buttons.every(button=>common.contains(button)) && steps++<6)common=common.parentElement;
    if(common!==target || buttons.some(button=>{
      let node=button,depth=0;while(node!==target && depth++<6)node=node.parentElement;
      return node!==target;
    }))return null;
    const members=buttons.map(identityFor);
    return {kind:'button-group',value:'buttons',members,proof:boundaryFor(target,null)};
  }
  function buttonGroupTarget(locator) {
    Core.locatorSelector(locator);
    const buttons=locator.members.map(member=>{
      const matches=document.querySelectorAll(Core.locatorSelector(member));
      return matches.length===1 && matches[0].tagName==='BUTTON'?matches[0]:null;
    });
    if(buttons.some(button=>!button) || new Set(buttons).size!==buttons.length)return null;
    let target=buttons[0].parentElement,steps=1;
    while(target && !buttons.every(button=>target.contains(button)) && steps++<6)target=target.parentElement;
    const current=target && buttonGroupFor(target);
    return current && JSON.stringify(current)===JSON.stringify(locator)?target:null;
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
    const group=buttonGroupFor(element);
    if(group)return group;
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
    const group=buttonGroupFor(candidate.element);
    if(candidate.anchor.tagName==='BUTTON' && candidate.element!==candidate.anchor && (!actionContents(candidate.element) || candidate.element.querySelectorAll('button').length>1 && !group))throw new Error('Ambiguous action boundary. Select one button or its exact action group.');
    let ancestors=0,node=candidate.anchor;
    while(node!==candidate.element && ancestors<4) {node=node.parentElement;ancestors++;}
    if(!group && (node!==candidate.element || ancestors>3)) throw new Error('Block is too broad.');
    if(group && !candidate.element.contains(candidate.anchor))throw new Error('Invalid button group boundary.');
    if(group && mode!=='block')throw new Error('No safe heading found. Hide the action group as a block.');
    const locator=group || locatorFor(candidate.anchor);
    // Duplicate exact identities are ambiguous; never silently merge different fields.
    if(document.querySelectorAll(Core.locatorSelector(locator)).length!==1) throw new Error('Ambiguous block: select a more precise boundary.');
    const rule={id:Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join(''),enabled:true,label:labelFor(candidate.anchor),mode,locator,ancestors:group || mode==='heading'?0:ancestors};
    if(condition==='empty' && !isField(candidate.anchor))throw new Error('Hide when empty is available for Jira fields only, not generic panels.');
    if(condition!==undefined)rule.condition=condition;
    if(rule.ancestors)rule.boundary=boundaryFor(candidate.element,candidate.anchor);
    return Core.validateRules([rule])[0];
  }
  function headingFor(anchor) {
    if(anchor.tagName==='BUTTON')return null;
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
  let diagnosticClassification=null;
  const nonblank=value=>String(value??'').replace(/[\s\u200b-\u200d\u2060\ufeff]/g,'').length>0;
  const savedContent='[data-testid="issue-internal-fields.text-area.text-content-area"]';
  const rendererComponents=new Set(['jira.issue-view.common.inline-edit.compact-wrapper-control','jira-issue-view-rich-text-inline-edit-view-container','jira-issue-view-select-inline-edit-read-view-container']);
  // One bounded, visibility-independent walk: chrome can suppress text, never
  // native/semantic/media values or unfamiliar widgets nested inside it.
  function scanValue(anchor,ignored=new Set(),forms=new Set()) {
    let count=0,present=false,unknown=false;
    function walk(node,chrome=false,depth=0,native=false) {
      if(++count>1200 || depth>40){unknown=true;return;}
      if(node.nodeType===3){if(!chrome && !native && nonblank(node.textContent))present=true;return;}
      if(node.nodeType!==1)return;
      if(node.matches('script,style'))return;
      const tag=node.tagName.toUpperCase();
      if(node.hasAttribute('data-component-selector') && !rendererComponents.has(node.getAttribute('data-component-selector')))unknown=true;
      if(tag==='BUTTON' && nonblank(node.value))present=true;
      if(node.matches('img,picture,video,audio,canvas,iframe,object,embed,a[href],[data-testid*="attachment"]'))present=true;
      if(node.matches('[contenteditable]:not([contenteditable="false"]),[role="textbox"]'))unknown=true;
      if(node.getAttribute('aria-selected')==='true' || ['aria-valuenow','aria-valuetext'].some(attr=>nonblank(node.getAttribute(attr))))present=true;
      for(const role of (node.getAttribute('role')||'').trim().split(/\s+/).filter(Boolean)) {
        if(['none','presentation','heading'].includes(role))continue;
        if(role==='img' && node.matches('svg,[data-testid$=".icon"]'))continue;
        if(role==='button' && (node===anchor || ignored.has(node) || node.matches('[data-testid$="edit-button"],[data-testid$=".edit"]')))continue;
        unknown=true;
      }
      // Native descendants carry semantics, not option labels/default text values.
      const control=node.matches('input,textarea,select');
      if(control || native && node.matches('option,optgroup')) {
        if(control && !node.matches('input[type="hidden"]') && (node.matches('select[multiple]')?Array.from(node.selectedOptions).some(option=>nonblank(option.value)):nonblank(node.value)))present=true;
        for(const child of node.childNodes)walk(child,true,depth+1,true);
        return;
      }
      if(tag==='FORM' && !forms.has(node))unknown=true;
      if(!/^(DIV|SPAN|P|H[1-6]|LABEL|BUTTON|SECTION|ARTICLE|UL|OL|LI|DL|DT|DD|TABLE|THEAD|TBODY|TR|TD|TH|STRONG|EM|B|I|U|S|SMALL|TIME|CODE|PRE|BLOCKQUOTE|HR|FORM|BR|WBR|SVG|G|PATH|RECT|CIRCLE|ELLIPSE|LINE|POLYLINE|POLYGON|USE|TITLE|DESC|DEFS|CLIPPATH|MASK|IMG|PICTURE|VIDEO|AUDIO|CANVAS|IFRAME|OBJECT|EMBED|A)$/.test(tag))unknown=true;
      chrome=chrome || ignored.has(node) || node.matches('[data-testid$=".label"],svg,[data-testid$=".icon"],[data-testid$="edit-button"],[data-testid$=".edit"],[data-testid*="placeholder"],.ProseMirror-trailingBreak');
      if(node.matches(savedContent))chrome=false;
      for(const child of node.childNodes)walk(child,chrome,depth+1,native);
    }
    walk(anchor);
    return present?{state:'present',reason:'value-evidence'}:unknown?{state:'unknown',reason:'unknown-widget'}:{state:'empty',reason:'blank-value'};
  }
  function valueLabelText(label) {
    function text(node) {
      if(node.nodeType===3)return node.textContent;
      if(node.nodeType!==1 || node.matches('svg,[aria-hidden="true"]'))return '';
      return Array.from(node.childNodes,text).join('');
    }
    return text(label).trim();
  }
  function promptLeaf(node) {
    for(let depth=0;node?.tagName==='DIV' && depth<6 && node.children.length===1 && !Array.from(node.childNodes).some(child=>child.nodeType===3 && nonblank(child.textContent)) && !node.hasAttribute('data-testid');depth++)node=node.firstElementChild;
    return node;
  }
  function classifyInline(anchor) {
    const id=anchor.getAttribute('data-testid'),base=id.replace(/\.(?:unpinned|pinned|admin-pinned|user-pinned)-field$/,''),one=value=>{
      const nodes=anchor.querySelectorAll(Core.locatorSelector({kind:'testid',value}));return nodes.length===1?nodes[0]:null;
    };
    const label=one(base+'.label'),tags=one(base+'.tag-group'),value=one(base+'.value-container');
    if(!label || !tags || !value || !value.contains(tags)) {
      const evidence=scanValue(anchor);
      return evidence.state==='present'?evidence:{state:'unknown',reason:'ambiguous-value'};
    }
    const type=id.split('.')[1],prompts={user:'Add user',labels:'Add labels',date:base.endsWith('.duedate')?'Add due date':'Add date',number:'Add number','single-select':'Add option','cascading-select':'Add option',parent:'Add parent',sprint:'Add sprint'};
    const views=tags.querySelectorAll('[data-testid="issue-field-inline-edit-read-view-container.ui.container"]');
    const view=views.length===1?views[0]:null,button=view?.firstElementChild;
    let content=view?.children.length===2?view.lastElementChild:null;
    const ignored=new Set();
    if(type==='user')content=content?.tagName==='DIV' && content.children.length===1?content.firstElementChild:null;
    if(type==='number')content=content?.getAttribute('data-testid')==='issue-field-number-readview-full.ui.number.span' && one('fields.field-number.work-item-number-container')?.contains(view) && content.children.length===1?content.firstElementChild:null;
    if(type==='sprint')content=content?.querySelector('[data-testid="issue-field-sprint-readview-full.ui.sprint.sprint-content.view-sprint-content"]')?.firstElementChild;
    const prompt=promptLeaf(content);
    if(view?.getAttribute('role')==='presentation' && button?.tagName==='BUTTON' && button.getAttribute('type')==='button' && !nonblank(button.textContent) && ['Edit '+valueLabelText(label),...(type==='user'?['None- edit '+valueLabelText(label)]:[])].includes(button.getAttribute('aria-label')) && prompt?.tagName==='SPAN' && !prompt.children.length && !prompt.hasAttribute('data-testid') && (prompt.textContent.trim()===prompts[type] || !nonblank(prompt.textContent)) && !prompt.closest(savedContent)){
      ignored.add(button);ignored.add(prompt);
    }
    for(const node of anchor.querySelectorAll('[data-testid]'))if(node.getAttribute('data-testid')===id+'.pinned-reorder-drag-handle' && node.closest(Core.locatorSelector({kind:'testid',value:base+'.trailing-actions'})) && node.textContent.trim()==='Drag to reorder')ignored.add(node);
    const result=scanValue(anchor,ignored);
    if(result.state!=='empty')return result;
    return anchor.getAttribute('role')==='button' && anchor.getAttribute('aria-expanded')==='false' && ignored.has(prompt)?{state:'empty',reason:'read-view-prompt'}:{state:'unknown',reason:'unproven-read-view'};
  }
  function classifyPresentation(anchor) {
    const id=anchor.getAttribute('data-testid'),base=id.replace(/\.(?:unpinned|pinned|admin-pinned|user-pinned)-field$/,''),one=(scope,selector)=>{
      const nodes=scope.querySelectorAll(selector);return nodes.length===1?nodes[0]:null;
    };
    const label=one(anchor,Core.locatorSelector({kind:'testid',value:base+'.label'})),tags=one(anchor,Core.locatorSelector({kind:'testid',value:base+'.tag-group'}));
    const type=id.split('.')[1];
    const compact=tags && (type==='time-tracking'?tags:one(tags,type==='rich-text'?'[data-component-selector="jira.issue-view.common.inline-edit.compact-wrapper-control"]':'[data-testid="issue.views.field.select.common.select-inline-edit.fixVersions.field-inline-edit-state-less--container"]'));
    const view=compact && one(compact,'[data-read-view-fit-container-width="true"]'),form=compact && one(compact,'form[role="presentation"]'),button=form && one(form,'button');
    const ignored=new Set(),forms=new Set();
    let proven=false;
    if(label && view?.getAttribute('role')==='presentation' && form && button?.getAttribute('type')==='button' && !nonblank(button.textContent) && (form.contains(view) && button.parentElement===view.parentElement || form.parentElement===view.parentElement)) {
      const add=one(view,type==='multi-fix-version'?'[data-component-selector="jira-issue-view-select-inline-edit-read-view-container"]':'[data-component-selector="jira-issue-view-rich-text-inline-edit-view-container"]');
      const prompt=promptLeaf(type==='time-tracking'?one(view,'small')?.firstElementChild:add?add.firstElementChild:view.firstElementChild?.firstElementChild);
      const expected=type==='time-tracking'?'No time logged':type==='multi-fix-version'?'None':add?'Add text':'None';
      const edit=type==='time-tracking'?'No time logged- edit , edit':type==='multi-fix-version'?valueLabelText(label)+', None selected, edit':(add?'Add ':'')+valueLabelText(label)+', edit';
      if((type!=='multi-fix-version' || add) && prompt?.tagName==='SPAN' && !prompt.children.length && !prompt.hasAttribute('data-testid') && prompt.textContent.trim()===expected && button.getAttribute('aria-label')===edit && !view.matches(savedContent) && !view.querySelector(savedContent)) {
        ignored.add(prompt);ignored.add(button);forms.add(form);proven=true;
      }
    }
    for(const node of anchor.querySelectorAll('[data-testid]'))if(node.getAttribute('data-testid')===id+'.pinned-reorder-drag-handle' && node.closest(Core.locatorSelector({kind:'testid',value:base+'.trailing-actions'})) && node.textContent.trim()==='Drag to reorder')ignored.add(node);
    const result=scanValue(anchor,ignored,forms);
    if(result.state!=='empty')return result;
    if(!tags && !anchor.querySelector('form,[data-read-view-fit-container-width],[data-component-selector]'))return result;
    return proven && anchor.getAttribute('role')==='button' && anchor.getAttribute('aria-expanded')==='false'?{state:'empty',reason:'read-view-prompt'}:{state:'unknown',reason:'unproven-read-view'};
  }
  function classifyField(anchor) {
    if(!(anchor instanceof Element) || !isField(anchor))return {state:'unknown',reason:'not-field'};
    const matches=document.querySelectorAll(Core.locatorSelector({kind:'testid',value:anchor.getAttribute('data-testid')}));
    if(!anchor.isConnected || matches.length!==1 || matches[0]!==anchor)return {state:'unknown',reason:'ambiguous-field'};
    let nodes=0;
    function withinLimit(node,depth=0) {
      if(++nodes>1200 || depth>40)return false;
      for(let child=node.firstChild;child;child=child.nextSibling)if(!withinLimit(child,depth+1))return false;
      return true;
    }
    if(!withinLimit(anchor))return {state:'unknown',reason:'scan-limit'};
    const base=anchor.getAttribute('data-testid').replace(/\.(?:unpinned|pinned|admin-pinned|user-pinned)-field$/,'');
    for(const suffix of ['.label','.tag-group','.value-container'])if(anchor.querySelectorAll(Core.locatorSelector({kind:'testid',value:base+suffix})).length>1)return {state:'unknown',reason:'ambiguous-value'};
    if(anchor.contains(document.activeElement) || anchor.getAttribute('aria-expanded')==='true')return {state:'unknown',reason:'active-editor'};
    if(!anchor.querySelector('[data-testid$=".tag-group"],[data-testid$=".value-container"],form,[data-component-selector],[data-read-view-fit-container-width]'))return scanValue(anchor);
    if(/^work-item-field\.(?:user|labels|date|number|single-select|cascading-select|parent|sprint)\./.test(anchor.getAttribute('data-testid')))return classifyInline(anchor);
    if(/^work-item-field\.(?:rich-text|time-tracking|multi-fix-version)\./.test(anchor.getAttribute('data-testid')))return classifyPresentation(anchor);
    if(/^work-item-field\.assignee\./.test(anchor.getAttribute('data-testid'))) {
      const tags=anchor.querySelector(Core.locatorSelector({kind:'testid',value:base+'.tag-group'}));
      const label=anchor.querySelector(Core.locatorSelector({kind:'testid',value:base+'.label'}));
      const button=tags?.querySelector('[data-testid="issue-field-inline-edit-read-view-container.ui.container"] > button');
      if(label && tags?.textContent.trim()==='Unassigned' && button?.getAttribute('aria-label')==='Unassigned- edit '+valueLabelText(label)) {
        const chrome=new Set(Array.from(tags.querySelectorAll('span')).filter(node=>!node.children.length && node.textContent.trim()==='Unassigned'));
        for(const node of anchor.querySelectorAll('[data-testid]'))if(node.getAttribute('data-testid')===anchor.getAttribute('data-testid')+'.pinned-reorder-drag-handle' && node.textContent.trim()==='Drag to reorder')chrome.add(node);
        const evidence=scanValue(anchor,chrome);
        return evidence.state==='present'?evidence:{state:'unknown',reason:'unsupported-default'};
      }
    }
    const result=scanValue(anchor);
    return result.state==='empty' && anchor.querySelector('[data-testid$=".tag-group"],[data-component-selector]')?{state:'unknown',reason:'unknown-renderer'}:result;
  }
  function fieldIsEmpty(anchor) {
    const info=classifyField(anchor),result=info.state==='empty';
    if(diagnosticClassification)diagnosticClassification(anchor,result,info);
    return result;
  }
  function anchorsFor(rule) {
    if(rule.locator.kind==='button-group')return [buttonGroupTarget(rule.locator)].filter(Boolean);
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
  // Ephemeral targets only: discovery never creates a rule or persistent identity.
  function emptyFieldTargets(anchors) {
    const source=anchors===undefined?document.querySelectorAll('[data-testid]'):anchors;
    return Array.from(new Set(source)).filter(anchor=>anchor instanceof Element && anchor.isConnected && isField(anchor) && safe(anchor) && fieldIsEmpty(anchor)).map(wrapper).filter(safe);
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
    if(candidate.anchor.tagName==='BUTTON') {
      if(buttonGroupFor(candidate.element))return null;
      if(buttonGroupFor(parent))return {anchor:candidate.anchor,element:parent};
      if(!actionContents(parent) || parent.querySelectorAll('button').length>1)return null;
    }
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
  root.JiraTrimDOM={diagnosticGeneration:'diag-dom-1',setDiagnosticClassification:listener=>{diagnosticClassification=typeof listener==='function'?listener:null;},emptyFieldTargets,safe,field,isField,classifyField,fieldIsEmpty,supportsEmpty,wrapper,candidateFrom,locatorFor,labelFor,makeRule,resolveRule,candidates,wider,narrower};
})(window);