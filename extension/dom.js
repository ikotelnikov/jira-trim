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
  // Recognize one closed, observed Jira read-view contract, never generic None/forms.
  function emptyRichTextChrome(anchor) {
    const none=new Set(),id=anchor.getAttribute('data-testid')||'';
    if(!/^work-item-field\.rich-text\..+\.(?:unpinned|pinned|admin-pinned)-field$/.test(id) || anchor.getAttribute('role')!=='button' || anchor.getAttribute('aria-expanded')!=='false')return none;
    const base=id.replace(/\.(?:unpinned|pinned|admin-pinned)-field$/,''),one=selector=>{
      const nodes=anchor.querySelectorAll(selector);return nodes.length===1?nodes[0]:null;
    };
    const label=one(Core.locatorSelector({kind:'testid',value:base+'.label'}));
    const tags=one(Core.locatorSelector({kind:'testid',value:base+'.tag-group'}));
    const compact=one('[data-component-selector="jira.issue-view.common.inline-edit.compact-wrapper-control"]');
    if(!label || !tags || !compact || !tags.contains(compact))return none;
    const plain=(node,tag,count)=>node?.tagName===tag && node.children.length===count && !Array.from(node.childNodes).some(child=>child.nodeType===3&&child.textContent.trim());
    let chain=tags,depth=0;
    while(chain!==compact && depth++<4 && plain(chain,'DIV',1))chain=chain.firstElementChild;
    if(chain!==compact || !plain(compact,'DIV',1))return none;
    const shell=compact.firstElementChild;
    const nested=shell.children.length===1;
    if(!plain(shell,'DIV',nested?1:2))return none;
    const form=shell.firstElementChild;
    if(!plain(form,'FORM',1) || form.getAttribute('role')!=='presentation' || !plain(form.firstElementChild,'DIV',1) || !plain(form.firstElementChild.firstElementChild,'DIV',nested?2:1))return none;
    const inner=form.firstElementChild.firstElementChild,button=inner.firstElementChild;
    const view=nested?inner.children[1]:shell.children[1];
    if(!plain(button,'BUTTON',0) || button.getAttribute('aria-label')!==label.textContent.trim()+', edit')return none;
    if(!plain(view,'DIV',1) || view.getAttribute('role')!=='presentation' || view.getAttribute('data-read-view-fit-container-width')!=='true' || !plain(view.firstElementChild,'DIV',1))return none;
    const content='[data-testid="issue-internal-fields.text-area.text-content-area"]';
    if(view.matches(content) || view.querySelector(content))return none;
    const placeholder=view.firstElementChild.firstElementChild;
    if(placeholder.tagName!=='SPAN' || placeholder.children.length || placeholder.textContent.trim()!=='None' || placeholder.hasAttribute('data-testid'))return none;
    none.add(form);none.add(view);return none;
  }
  // Closed supplied Add-placeholder read views, separate from legacy FORM/None.
  // Match ordered wrappers and identities before suppressing any text.
  function emptyAddChrome(anchor) {
    const ignored=new Set(),id=anchor.getAttribute('data-testid')||'';
    const rich=/^work-item-field\.rich-text\..+\.(?:unpinned|pinned|admin-pinned)-field$/.test(id);
    const date=/^work-item-field\.date\.duedate\.(?:unpinned|pinned|admin-pinned)-field$/.test(id);
    const number=/^work-item-field\.number\..+\.(?:unpinned|pinned|admin-pinned)-field$/.test(id);
    if(!rich && !date && !number)return ignored;
    const base=id.replace(/\.(?:unpinned|pinned|admin-pinned)-field$/,''),fieldKey=base.slice('work-item-field.rich-text.'.length);
    const labels=anchor.querySelectorAll(Core.locatorSelector({kind:'testid',value:base+'.label'}));
    if(labels.length!==1)return ignored;
    const label=labels[0].textContent.trim();
    if(!label)return ignored;
    const part=(tag,attrs={},children=[],text=null)=>({tag,attrs,children,text});
    const div=(children,attrs={})=>part('DIV',attrs,children);
    const icon=part('SVG',{role:'presentation'});icon.icon=true;
    const labelShape=part('LABEL',{'data-testid':base+'.label'},[part('SPAN',{'aria-hidden':'true'},[icon]),div([part('DIV',{},[],label)])]);
    const view=div([div([part('SPAN',{},[],'Add text')],{'data-component-selector':'jira-issue-view-rich-text-inline-edit-view-container'})],{role:'presentation','data-read-view-fit-container-width':'true'});
    const form=part('FORM',{role:'presentation'},[div([div([part('BUTTON',{type:'button','aria-label':'Add '+label+', edit'}),view])])]);
    const compact=div([div([form])],{'data-component-selector':'jira.issue-view.common.inline-edit.compact-wrapper-control'});
    const richTags=div([part('DIV',{'aria-hidden':'true'}),div([div([div([compact])],{role:'presentation','data-testid':'issue.views.field.rich-text.'+fieldKey})])],{'data-testid':base+'.tag-group'});
    const numberText=part('SPAN',{'data-testid':'issue-field-number-readview-full.ui.number.span'},[part('SPAN',{},[],'Add number')]);
    const inline=div([part('BUTTON',{type:'button','aria-label':'Edit '+label,'aria-hidden':'false'}),number?numberText:part('SPAN',{},[],'Add due date')],{'data-testid':'issue-field-inline-edit-read-view-container.ui.container',role:'presentation'});
    const tags=rich?richTags:div([number?div([inline],{'data-testid':'fields.field-number.work-item-number-container'}):inline],{'data-testid':base+'.tag-group'});
    const value=div([tags],{'data-testid':base+'.value-container'});
    const handle=part('BUTTON',{'aria-live':'polite',type:'button','data-testid':id+'.pinned-reorder-drag-handle'},[part('SPAN',{},[part('SPAN',{'aria-hidden':'true'},[icon]),part('SPAN',{},[],'Drag to reorder')])]);
    const trailing=div([div([handle])],{'data-testid':base+'.trailing-actions'});
    const row=div(number?[div([labelShape,value]),trailing]:[div([labelShape,value])]);
    const shape=div([row],{role:'button','aria-expanded':'false','data-testid':id});
    // Stable proof and native-affordance semantics only; incidental VC, drop,
    // interactive and tabindex metadata do not establish an empty field.
    const markers=['id','data-testid','role','aria-label','aria-hidden','aria-live','type','aria-expanded','data-component-selector','data-read-view-fit-container-width'];
    function matches(node,spec) {
      if(!node || node.tagName.toUpperCase()!==spec.tag || markers.some(name=>node.getAttribute(name)!==(spec.attrs[name]??null)))return false;
      if(spec.tag==='BUTTON' && /[^\s\u200b-\u200d\u2060\ufeff]/.test(node.value))return false;
      if(spec.attrs['data-testid']) {
        const testid=spec.attrs['data-testid'],scope=testid.startsWith(base+'.') || testid.startsWith('issue.views.field.rich-text.')?document:anchor;
        if(scope.querySelectorAll(Core.locatorSelector({kind:'testid',value:testid})).length!==1)return false;
      }
      if(spec.icon)return Array.from(node.querySelectorAll('*')).every(child=>/^(svg|g|path|rect|circle|ellipse|line|polyline|polygon|use|defs|clippath|mask)$/i.test(child.tagName) && !markers.some(name=>child.hasAttribute(name))) && !node.textContent.trim();
      if(node.children.length!==spec.children.length)return false;
      if(spec.text!==null)return node.textContent.trim()===spec.text;
      if(Array.from(node.childNodes).some(child=>child.nodeType===3&&child.textContent.trim()))return false;
      return spec.children.every((child,index)=>matches(node.children[index],child));
    }
    if(matches(anchor,shape)) {
      ignored.add(anchor.querySelector(Core.locatorSelector({kind:'testid',value:base+'.tag-group'})));
      if(number)ignored.add(anchor.querySelector(Core.locatorSelector({kind:'testid',value:base+'.trailing-actions'})));
    }
    return ignored;
  }
  let diagnosticClassification=null;
  function fieldIsEmpty(anchor) {
    const result=fieldIsEmptyValue(anchor);
    if(diagnosticClassification)diagnosticClassification(anchor,result);
    return result;
  }
  function fieldIsEmptyValue(anchor) {
    if(!isField(anchor))return false;
    const nonblank=value=>String(value).replace(/[\s\u200b-\u200d\u2060\ufeff]/g,'').length>0;
    const nativeValue=node=>!node.matches('input[type="hidden"]') && (node.matches('select[multiple]') ? Array.from(node.selectedOptions).some(option=>nonblank(option.value)) : nonblank(node.value));
    // Never use computed visibility: our own display:none must not mask new values.
    if(anchor.contains(document.activeElement) && document.activeElement.matches('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]'))return false;
    const chrome=emptyRichTextChrome(anchor);
    for(const node of emptyAddChrome(anchor))chrome.add(node);
    // Plain DIV/SPAN tags do not prove a semantic widget empty. Inspect even
    // label/edit/icon descendants before suppressing their presentation chrome.
    function semanticValue(node) {
      if(node.getAttribute('aria-selected')==='true')return true;
      if(['aria-valuenow','aria-valuetext'].some(name=>node.hasAttribute(name) && nonblank(node.getAttribute(name))))return true;
      return (node.getAttribute('role')||'').trim().split(/\s+/).filter(Boolean).some(role=>{
        if(['none','presentation','heading'].includes(role))return false;
        if(role==='img' && node.matches('svg,[data-testid$=".icon"]'))return false;
        if(role==='button' && (node===anchor || node.matches('[data-testid$="edit-button"],[data-testid$=".edit"]')))return false;
        return true;
      });
    }
    if([anchor,...anchor.querySelectorAll('[role],[aria-valuenow],[aria-valuetext],[aria-selected="true"]')].some(semanticValue))return false;
    // Values/editors/media remain significant even inside labels or edit chrome.
    if(Array.from(anchor.querySelectorAll('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],img,picture,video,audio,canvas,iframe,object,embed,a[href],[data-testid*="attachment"]')).some(node=>node.matches('input,textarea,select')?nativeValue(node):true))return false;
    // Only explicit label chrome suppresses text; still inspect its descendant values.
    function hasValue(node,labelChrome=false) {
      if(chrome.has(node))return false;
      if(node.nodeType===3)return !labelChrome && nonblank(node.textContent);
      if(node.nodeType!==1)return false;
      if(node.matches('input,textarea,select'))return nativeValue(node);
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
  function emptyFieldTargets() {
    return Array.from(document.querySelectorAll('[data-testid]')).filter(anchor=>isField(anchor) && safe(anchor) && document.querySelectorAll(Core.locatorSelector({kind:'testid',value:anchor.getAttribute('data-testid')})).length===1 && fieldIsEmpty(anchor)).map(wrapper).filter(safe);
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
  root.JiraTrimDOM={diagnosticGeneration:'diag-dom-1',setDiagnosticClassification:listener=>{diagnosticClassification=typeof listener==='function'?listener:null;},emptyFieldTargets,safe,field,isField,fieldIsEmpty,supportsEmpty,wrapper,candidateFrom,locatorFor,labelFor,makeRule,resolveRule,candidates,wider,narrower};
})(window);