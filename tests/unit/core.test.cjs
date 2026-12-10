'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const corePath = path.join(__dirname, '../../extension/core.js');
const core = fs.existsSync(corePath) ? require(corePath) : {};

test('schema validation limits local rules and rejects unsafe selector payloads', () => {
  assert.equal(typeof core.validateConfig, 'function');
  const config = {version:1, sites:[{id:'one', baseUrl:'https://jira.example/jira', enabled:true, scope:'issues', rules:[{id:'r1', enabled:true, label:'Environment', mode:'block', locator:{kind:'testid',value:'work-item-field.rich-text.environment.unpinned-field'}, ancestors:1}]}]};
  assert.deepEqual(core.validateConfig(config), config);
  assert.deepEqual(core.emptyConfig(), {version:1, sites:[]});
  for (const mutate of [c=>c.version=2, c=>c.sites[0].scope='wild', c=>c.sites[0].rules[0].locator={kind:'css',value:'body'}, c=>c.sites[0].rules[0].ancestors=8, c=>c.sites[0].baseUrl='https://jira.example/?q=secret']) {
    const bad=structuredClone(config); mutate(bad); assert.throws(()=>core.validateConfig(bad));
  }
  assert.equal(core.locatorSelector({kind:'testid',value:'a"b'}), '[data-testid="a\\"b"]');
  assert.equal(core.locatorSelector({kind:'path',value:'section:nth-of-type(1)>div:nth-of-type(2)'}), 'section:nth-of-type(1)>div:nth-of-type(2)');
  assert.throws(()=>core.locatorSelector({kind:'path',value:'body, *'}));
});

test('optional empty conditions preserve absent CAS metadata and reject unknown conditions',()=>{
  const base={id:'conditional',enabled:true,label:'Environment',mode:'block',locator:{kind:'testid',value:'work-item-field.rich-text.environment.unpinned-field'},ancestors:0};
  assert.deepEqual(core.validateRules([base])[0],base,'legacy absence must remain byte-for-byte canonical');
  for(const condition of ['always','empty'])for(const mode of ['heading','block']) {
    const rule={...base,condition,mode};assert.deepEqual(core.validateRules([rule])[0],rule);
  }
  for(const condition of ['nonempty',null,false,{},'EMPTY'])assert.throws(()=>core.validateRules([{...base,condition}]),/Invalid rule condition/);
});
test('new relative locators have a strict bounded schema',()=>{
  const locator={kind:'relative',anchor:{kind:'testid',value:'stable-panel'},value:'div:nth-of-type(1)>h2:nth-of-type(1)',proof:'["SECTION", "anchor"]'};
  const base={id:'relative',enabled:true,label:'Panel',mode:'block',ancestors:0,locator};
  assert.deepEqual(core.validateRules([base])[0],base);
  for(const bad of [{...locator,anchor:{kind:'css',value:'body'}},{...locator,value:'div:nth-of-type(1),body'},{...locator,proof:undefined},{...locator,extra:true},{...locator,anchor:{...locator.anchor,extra:true}},{...locator,value:Array(9).fill('div:nth-of-type(1)').join('>')}])assert.throws(()=>core.validateRules([{...base,locator:bad}]));
});
test('empty credentials, empty query delimiters and wildcard origins are not approvals', () => {
  for(const base of ['https://@jira.example/', 'https://jira.example/?','https://jira.example/#','https://*.example/'])assert.throws(()=>core.normalizeBase(base));
});
test('approved bases are normalized and match exact origins and path boundaries', () => {
  assert.equal(typeof core.normalizeBase, 'function');
  assert.equal(core.normalizeBase('https://jira.example:8443/jira/'), 'https://jira.example:8443/jira');
  for (const value of ['javascript:alert(1)', 'https://u:p@jira.example/', 'https://jira.example/?x=1', 'https://jira.example/#a', 'not a URL']) {
    assert.throws(() => core.normalizeBase(value));
  }
  const site = { baseUrl: 'https://jira.example:8443/jira', enabled: true, scope: 'issues' };
  assert.equal(core.matchesSite(site, 'https://jira.example:8443/jira/browse/ABC-1'), true);
  assert.equal(core.matchesSite(site, 'https://jira.example:8443/jira/issues/ABC-1?x=y'), true);
  for (const url of ['https://jira.example/jira/browse/ABC-1', 'https://jira.example:8443/jirax/browse/ABC-1', 'https://evil.example/jira/browse/ABC-1', 'https://jira.example:8443/jira/projects/X']) assert.equal(core.matchesSite(site, url), false);
  assert.equal(core.matchesSite({...site, scope:'all'}, 'https://jira.example:8443/jira/projects/X'), true);
  assert.equal(core.matchesSite({...site, enabled:false}, 'https://jira.example:8443/jira/browse/ABC-1'), false);
});
