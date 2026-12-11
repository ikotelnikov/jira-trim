/* Shared, dependency-free policy and rule helpers. */
(function (root) {
  'use strict';
  function normalizeBase(value) {
    const raw=String(value).trim();
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || /[?#]/.test(raw) || /^https?:\/\/[^/]*@/i.test(raw) || url.hostname.includes('*')) throw new Error('Enter an http(s) URL without credentials, query parameters or #.');
    return url.origin + url.pathname.replace(/\/+$/, '');
  }
  function matchesSite(site, value) {
    if (!site || !site.enabled) return false;
    try {
      const base = new URL(site.baseUrl), url = new URL(value);
      const prefix = base.pathname.replace(/\/+$/, '');
      if (base.origin !== url.origin || !(url.pathname === prefix || url.pathname.startsWith(prefix + '/'))) return false;
      if (site.scope === 'all') return true;
      return /\/(?:browse|issues)\/[A-Z][A-Z0-9_]*-\d+(?:\/|$)/i.test(url.pathname) || /\/issues\/?$/.test(url.pathname) && /^[A-Z][A-Z0-9_]*-\d+$/i.test(url.searchParams.get('selectedIssue') || '') || /^[A-Z][A-Z0-9_]*-\d+$/i.test(url.searchParams.get('selectedIssue') || '') && /\/projects\//.test(url.pathname);
    } catch { return false; }
  }
  const emptyConfig = () => ({ version: 2, sites: [] });
  const text = (value, max = 240) => typeof value === 'string' && value.length > 0 && value.length <= max && !/[\x00-\x1f\x7f]/.test(value);
  function locatorSelector(locator) {
    if (!locator || !text(locator.value, 700)) throw new Error('Invalid block locator.');
    if(locator.kind==='button-group') {
      if(Object.keys(locator).some(key=>!['kind','value','members','proof'].includes(key)) || locator.value!=='buttons' || !text(locator.proof,24000) || !Array.isArray(locator.members) || locator.members.length<2 || locator.members.length>6)throw new Error('Invalid button group.');
      const identities=new Set();
      for(const member of locator.members) {
        if(!member || Object.keys(member).some(key=>!['kind','value'].includes(key)) || !['id','testid'].includes(member.kind))throw new Error('Invalid button group member.');
        locatorSelector(member);
        const key=JSON.stringify([member.kind,member.value]);
        if(identities.has(key))throw new Error('Duplicate button group member.');
        identities.add(key);
      }
      // DOM resolution verifies native members, the bounded common boundary and proof.
      return locatorSelector(locator.members[0]);
    }
    const escaped = locator.value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    if (locator.kind === 'testid') return '[data-testid="' + escaped + '"]';
    if (locator.kind === 'id') return '[id="' + escaped + '"]';
    const safePath=/^(?:main|div|section|article|aside|li|dl|dt|dd|p|h[1-6]|span|label):nth-of-type\([1-9]\d{0,3}\)(?:>(?:main|div|section|article|aside|li|dl|dt|dd|p|h[1-6]|span|label):nth-of-type\([1-9]\d{0,3}\)){0,7}$/;
    if (locator.kind === 'path' && safePath.test(locator.value) && (locator.proof===undefined || text(locator.proof,24000))) return locator.value;
    if (locator.kind === 'relative' && Object.keys(locator).every(key=>['kind','value','anchor','proof'].includes(key)) && locator.anchor && Object.keys(locator.anchor).every(key=>['kind','value'].includes(key)) && ['id','testid'].includes(locator.anchor.kind) && text(locator.proof,24000) && safePath.test(locator.value)) return locatorSelector(locator.anchor)+'>'+locator.value;
    throw new Error('Unsafe block locator.');
  }
  function validateRules(rules) {
    if (!Array.isArray(rules) || rules.length > 300) throw new Error('Too many rules.');
    const ids = new Set();
    return rules.map(rule => {
      if (!rule || !text(rule.id, 100) || ids.has(rule.id) || !text(rule.label) || typeof rule.enabled !== 'boolean' || !['block', 'heading'].includes(rule.mode) || !Number.isInteger(rule.ancestors) || rule.ancestors < 0 || rule.ancestors > 3) throw new Error('Invalid rule.');
      if(rule.condition!==undefined && !['always','empty'].includes(rule.condition))throw new Error('Invalid rule condition.');
      ids.add(rule.id);
      locatorSelector(rule.locator);
      if(rule.locator.kind==='button-group' && (rule.mode!=='block' || rule.ancestors!==0 || rule.condition==='empty' || rule.boundary!==undefined))throw new Error('Invalid button group rule.');
      if(rule.boundary!==undefined && !text(rule.boundary,24000))throw new Error('Invalid block boundary.');
      return {id:rule.id, enabled:rule.enabled, label:rule.label, mode:rule.mode, locator:{kind:rule.locator.kind,value:rule.locator.value,...(rule.locator.kind==='path' && rule.locator.proof!==undefined?{proof:rule.locator.proof}:{}),...(rule.locator.kind==='relative'?{anchor:{kind:rule.locator.anchor.kind,value:rule.locator.anchor.value},proof:rule.locator.proof}:{}),...(rule.locator.kind==='button-group'?{members:rule.locator.members.map(member=>({kind:member.kind,value:member.value})),proof:rule.locator.proof}:{})}, ancestors:rule.ancestors,...(rule.condition===undefined?{}:{condition:rule.condition}),...(rule.boundary===undefined?{}:{boundary:rule.boundary})};
    });
  }
  function validateSites(config,version) {
    if (!config || config.version !== version || !Array.isArray(config.sites) || config.sites.length > 100) throw new Error('Invalid settings version.');
    const ids = new Set(), bases = new Set();
    return {version, sites:config.sites.map(site => {
      if (!site || !text(site.id,100) || ids.has(site.id) || typeof site.enabled !== 'boolean' || !['issues','all'].includes(site.scope)) throw new Error('Invalid site.');
      const baseUrl = normalizeBase(site.baseUrl);
      if (baseUrl !== site.baseUrl || bases.has(baseUrl)) throw new Error('Site already exists or its URL is not normalized.');
      ids.add(site.id); bases.add(baseUrl);
      const common={id:site.id,baseUrl,enabled:site.enabled,scope:site.scope};
      if(version===1) {
        if(Object.hasOwn(site,'profiles'))throw new Error('Mixed settings versions.');
        return {...common,rules:validateRules(site.rules)};
      }
      if(Object.hasOwn(site,'rules'))throw new Error('Mixed settings versions.');
      return {...common,profiles:validateProfiles(site.profiles)};
    })};
  }
  function validateProfiles(profiles) {
    if(!profiles || Object.keys(profiles).length!==2 || !Object.hasOwn(profiles,'compact') || !Object.hasOwn(profiles,'custom'))throw new Error('Both profiles are required.');
    const result={};
    for(const key of ['compact','custom']) {
      if(!profiles[key] || Object.keys(profiles[key]).length!==1 || !Object.hasOwn(profiles[key],'rules'))throw new Error('Invalid profile.');
      result[key]={rules:validateRules(profiles[key].rules)};
    }
    return result;
  }
  const validateConfig=config=>validateSites(config,2);
  const validateLegacyConfig=config=>validateSites(config,1);
  function migrateConfig(config) {
    if(config?.version===2)return validateConfig(config);
    const legacy=validateLegacyConfig(config);
    return validateConfig({version:2,sites:legacy.sites.map(({rules,...site})=>({...site,profiles:{compact:{rules},custom:{rules:[]}}}))});
  }
  // Closed export boundary: never copy arbitrary page-derived keys or strings.
  const diagnosticAttributes=['data-testid','id','value','checked','selected','contenteditable','role','aria-expanded','data-read-view-fit-container-width','data-component-selector','aria-label','aria-valuenow','aria-valuetext','aria-selected','aria-hidden','aria-live','type'];
  function censorDiagnosticReport(raw,metadata={}) {
    raw=raw && typeof raw==='object'?raw:{};
    const number=(value,max=1e9)=>typeof value==='number' && Number.isFinite(value)?Math.min(max,Math.max(0,Math.round(value*100)/100)):0;
    const choice=(value,choices,fallback)=>choices.includes(value)?value:fallback;
    const mode=value=>choice(value,['compact','custom','showAll'],'unknown');
    const generations=raw.generations||raw.build||{},stats=raw.stats||{},state=raw.state||{};
    const result={schemaVersion:1,privacy:'censored-local-only',build:{manifestVersion:/^\d{1,5}\.\d{1,5}\.\d{1,5}(?:\.\d{1,5})?$/.test(metadata.manifestVersion)?metadata.manifestVersion:'unknown',worker:'diag-worker-1',core:generations.core==='diag-core-1'?'diag-core-1':'unknown',dom:generations.dom==='diag-dom-1'?'diag-dom-1':'unknown',controller:generations.controller==='diag-controller-1'?'diag-controller-1':'unknown'},elapsedMs:number(raw.elapsedMs,30000),reason:choice(raw.reason,['manual','duration','recording'],'unknown'),state:{allowed:state.allowed===true,mode:mode(state.mode),navigationEpoch:number(state.navigationEpoch),editorOpen:state.editorOpen===true},stats:{},mutations:[],fields:[],events:[],truncated:{fields:raw.truncated?.fields===true,events:raw.truncated?.events===true,mutations:raw.truncated?.mutations===true,scan:raw.truncated?.scan===true,bytes:raw.truncated?.bytes===true}};
    for(const key of ['requests','resets','applies','totalApplyMs','maxApplyMs','maxPendingAgeMs'])result.stats[key]=number(stats[key]);
    for(const item of (Array.isArray(raw.mutations)?raw.mutations:[]).slice(0,80))result.mutations.push({type:choice(item?.type,['childList','characterData','attributes'],'other'),attribute:choice(item?.attribute,diagnosticAttributes,'other'),inField:item?.inField===true,count:number(item?.count)});
    const fields=Array.isArray(raw.fields)?raw.fields:[],events=Array.isArray(raw.events)?raw.events:[];
    if(fields.length>64)result.truncated.fields=true;
    result.fields=fields.slice(0,64).map((field,index)=>({id:index+1,type:choice(field?.type,['rich-text','text','number','date','user','select','labels','status','priority'],'other')}));
    if(events.length>400)result.truncated.events=true;
    for(const event of events.slice(0,400)) {
      if(!event || typeof event!=='object')continue;
      const base={t:number(event.t,30000),kind:event.kind};
      if(event.kind==='field')Object.assign(base,{field:number(event.field,64),duplicates:number(event.duplicates,4000),classification:choice(event.classification,['empty','filled'],'unknown'),marked:event.marked===true,ancestorMarked:event.ancestorMarked===true,ancestorHidden:event.ancestorHidden===true,visible:event.visible===true,height:number(event.height,100000),focus:choice(event.focus,['none','input','textarea','select','contenteditable','textbox','button','other'],'other')});
      else if(event.kind==='sample')Object.assign(base,{pendingAgeMs:number(event.pendingAgeMs,30000),styleCount:number(event.styleCount,4000),styleConnected:event.styleConnected===true,expectedRule:event.expectedRule===true,allowed:event.allowed===true,mode:mode(event.mode),navigationEpoch:number(event.navigationEpoch),editorOpen:event.editorOpen===true});
      else if(event.kind==='apply')base.durationMs=number(event.durationMs,30000);
      else if(event.kind==='context')base.outcome=choice(event.outcome,['allowed','denied','unavailable','superseded','navigation'],'unavailable');
      else continue;
      result.events.push(base);
    }
    while(JSON.stringify(result).length>131072 && result.events.length){result.events.pop();result.truncated.bytes=true;}
    return result;
  }
  const api = { diagnosticGeneration:'diag-core-1',diagnosticAttributes,censorDiagnosticReport, normalizeBase, matchesSite, emptyConfig, locatorSelector, validateRules, validateProfiles, validateConfig, validateLegacyConfig, migrateConfig };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.JiraTrimCore = api;
})(typeof window !== 'undefined' ? window : globalThis);