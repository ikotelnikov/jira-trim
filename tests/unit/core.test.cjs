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
  assert.deepEqual(core.validateLegacyConfig(config), config);
  assert.deepEqual(core.emptyConfig(), {version:2, sites:[]});
  for (const mutate of [c=>c.version=2, c=>c.sites[0].scope='wild', c=>c.sites[0].rules[0].locator={kind:'css',value:'body'}, c=>c.sites[0].rules[0].ancestors=8, c=>c.sites[0].baseUrl='https://jira.example/?q=secret']) {
    const bad=structuredClone(config); mutate(bad); assert.throws(()=>core.validateLegacyConfig(bad));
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
test('button group locators have a closed canonical bounded schema without changing v1 rules',()=>{
  const locator={kind:'button-group',value:'buttons',members:[{kind:'testid',value:'synthetic-action-one'},{kind:'id',value:'synthetic-action-two'}],proof:'["DIV","", "",[]]'};
  const base={id:'actions',enabled:true,label:'Synthetic actions',mode:'block',locator,ancestors:0};
  assert.deepEqual(core.validateRules([base])[0],base);
  assert.deepEqual(core.validateRules([{...base,condition:'always'}])[0],{...base,condition:'always'});
  for(const bad of [
    {...locator,extra:true},{...locator,value:'body'}, {...locator,proof:undefined},{...locator,proof:''},{...locator,proof:'x'.repeat(24001)},
    {...locator,members:[]},{...locator,members:locator.members.slice(0,1)},
    {...locator,members:Array.from({length:7},(_,i)=>({kind:'id',value:'action-'+i}))},
    {...locator,members:[locator.members[0],locator.members[0]]},
    {...locator,members:[locator.members[0],{kind:'css',value:'body'}]},
    {...locator,members:[locator.members[0],{kind:'id',value:'two',extra:true}]},
    {...locator,members:[locator.members[0],{kind:'button-group',value:'buttons',members:locator.members,proof:locator.proof}]},
    {...locator,members:[locator.members[0],null]}
  ])assert.throws(()=>core.validateRules([{...base,locator:bad}]));
  for(const change of [{ancestors:1},{mode:'heading'},{condition:'empty'},{boundary:'proof'}])assert.throws(()=>core.validateRules([{...base,...change}]));
  assert.throws(()=>core.locatorSelector({kind:'path',value:Array(9).fill('div:nth-of-type(1)').join('>')}));
  assert.throws(()=>core.validateRules([{...base,locator:{kind:'id',value:'synthetic'},ancestors:4}]));
});
test('empty credentials, empty query delimiters and wildcard origins are not approvals', () => {
  for(const base of ['https://@jira.example/', 'https://jira.example/?','https://jira.example/#','https://*.example/'])assert.throws(()=>core.normalizeBase(base));
});
test('approved bases are normalized and match exact origins and path boundaries', () => {
  assert.equal(typeof core.normalizeBase, 'function');
  assert.equal(core.normalizeBase('https://jira.example:8443/jira/'), 'https://jira.example:8443/jira');
  for (const value of ['javascript:alert(1)', 'https://u:***@jira.example/', 'https://jira.example/?x=1', 'https://jira.example/#a', 'not a URL']) {
    assert.throws(() => core.normalizeBase(value));
  }
  const site = { baseUrl: 'https://jira.example:8443/jira', enabled: true, scope: 'issues' };
  assert.equal(core.matchesSite(site, 'https://jira.example:8443/jira/browse/ABC-1'), true);
  assert.equal(core.matchesSite(site, 'https://jira.example:8443/jira/issues/ABC-1?x=y'), true);
  for (const url of ['https://jira.example/jira/browse/ABC-1', 'https://jira.example:8443/jirax/browse/ABC-1', 'https://evil.example/jira/browse/ABC-1', 'https://jira.example:8443/jira/projects/X']) assert.equal(core.matchesSite(site, url), false);
  assert.equal(core.matchesSite({...site, scope:'all'}, 'https://jira.example:8443/jira/projects/X'), true);
  assert.equal(core.matchesSite({...site, enabled:false}, 'https://jira.example:8443/jira/browse/ABC-1'), false);
});
test('v2 migration preserves every validated rule byte shape and initializes independent Custom',()=>{
  const rules=[
    {id:'legacy',enabled:true,label:'Original',mode:'block',locator:{kind:'testid',value:'field'},ancestors:1,boundary:'proof'},
    {id:'relative',enabled:false,label:'Relative',mode:'heading',locator:{kind:'relative',anchor:{kind:'id',value:'parent'},value:'div:nth-of-type(1)',proof:'shape'},ancestors:0,condition:'empty'},
    {id:'group',enabled:true,label:'Actions',mode:'block',locator:{kind:'button-group',value:'buttons',members:[{kind:'id',value:'a'},{kind:'testid',value:'b'}],proof:'full shape'},ancestors:0}
  ];
  const legacy={version:1,sites:[{id:'one',baseUrl:'https://jira.example',enabled:true,scope:'issues',rules}]};
  const expected={version:2,sites:[{id:'one',baseUrl:'https://jira.example',enabled:true,scope:'issues',profiles:{compact:{rules},custom:{rules:[]}}}]};
  assert.deepEqual(core.migrateConfig(legacy),expected);
  assert.deepEqual(core.migrateConfig(expected),expected);
  assert.deepEqual(core.validateConfig(expected),expected);
  assert.deepEqual(core.emptyConfig(),{version:2,sites:[]});
  assert.equal(Object.hasOwn(expected.sites[0].profiles.compact.rules[0],'condition'),false);
  for(const bad of [{...expected,version:3},{...expected,sites:[{...expected.sites[0],rules:[]}]},{...expected,sites:[{...expected.sites[0],profiles:{compact:{rules}}}]}])assert.throws(()=>core.validateConfig(bad));
  assert.throws(()=>core.validateConfig(legacy));
  assert.throws(()=>core.migrateConfig({...legacy,sites:[{...legacy.sites[0],profiles:expected.sites[0].profiles}]}));
});
