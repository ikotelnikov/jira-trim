'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Targets = require('../../extension/diagnostics-targets.js');

test('closed structural sanitizer drops arbitrary nested page data and preserves only typed evidence', () => {
  const clean = Targets.sanitize({version:1, raw:'PRIVATE', nodes:[{
    index:0, parent:null, relation:'target', depth:0, tag:'button', role:'button',
    rect:{x:1,y:2,width:30,height:40, text:'PRIVATE'},
    layout:{display:'inline-block',position:'static',visibility:'visible',boxSizing:'border-box',cssText:'PRIVATE'},
    spacing:{marginTop:5,minHeight:null,unknown:'PRIVATE'}, flags:{hidden:false,disabled:false,trimHidden:true,ariaExpanded:'false',directTextPresent:true,label:'PRIVATE'},
    childCount:2, fieldType:'rich-text',locator:'unsafe',tokens:{id:1,testId:2,classes:[3,3],raw:'PRIVATE'},
    idShape:{generated:true,unsafe:false,raw:'PRIVATE'},fieldKey:'customfield_000123',fieldMarker:'canonical',fieldPrefix:'work-item-field',fieldSuffix:'user-pinned',outerHTML:'PRIVATE'
  }],truncated:false,reasons:[],sourceStatus:'available',url:'PRIVATE'});
  assert.equal(clean.version,1);
  assert.equal(clean.nodes[0].fieldKey,'customfield_000123');
  assert.equal(clean.nodes[0].fieldType,'rich-text');
  assert.equal(clean.nodes[0].fieldMarker,'canonical');
  assert.equal(clean.nodes[0].fieldSuffix,'user-pinned');
  assert.deepEqual(clean.nodes[0].rect,{x:1,y:2,width:30,height:40});
  assert.equal(clean.nodes[0].locator,'unsafe');
  assert.deepEqual(clean.nodes[0].tokens.classes,[3,3]);
  assert.equal(JSON.stringify(clean).includes('PRIVATE'),false);
  assert.ok(Object.isFrozen(Targets));
  assert.deepEqual(Targets.sanitize(clean),clean);
});
test('locator evidence preserves closed duplicate rejection but drops arbitrary locator details',()=>{
  const nodes=['eligible','unsafe','duplicate','missing','unknown','RAW_CATEGORY'].map(locator=>({locator,label:'RAW_LABEL',selector:'RAW_SELECTOR',candidate:{locator:{value:'RAW_ID'}}}));
  const clean=Targets.sanitize({nodes});
  assert.deepEqual(clean.nodes.map(node=>node.locator),['eligible','unsafe','duplicate','missing','unknown','unknown']);
  assert.equal(JSON.stringify(clean).includes('RAW_'),false);
  assert.deepEqual(Targets.sanitize(clean),clean);
});
test('recording token validation never coerces caller values',()=>{
  let calls=0;assert.throws(()=>Targets.create({}, {isAuthorized:()=>true,canCollectSources:()=>true,isOwnNode:()=>false,recordingToken:{toString(){calls++;return 'a'.repeat(32);}}}),TypeError);
  assert.equal(calls,0);
});
test('sanitizer visibly bounds node count/depth and encoded bytes, rejects malformed literal field keys',()=>{
  const node={tag:'x-private',role:'RAW_ROLE',depth:999,fieldKey:'customfield_12_suffix',tokens:{classes:Array(100).fill(512)},spacing:Object.fromEntries(['marginTop','marginRight','marginBottom','marginLeft','paddingTop','paddingRight','paddingBottom','paddingLeft','gap','rowGap','columnGap','minHeight','maxHeight'].map(k=>[k,999999999])),rect:{x:Infinity,y:999999999,width:999999999,height:999999999}};
  const result=Targets.sanitize({nodes:Array(200).fill(node)});
  assert.ok(result.nodes.length<=160);assert.ok(Buffer.byteLength(JSON.stringify(result))<=120000);
  assert.equal(result.truncated,true);assert.ok(result.reasons.includes('nodes'));assert.ok(result.reasons.includes('bytes'));
  assert.equal(result.nodes[0].tag,'other');assert.equal(result.nodes[0].fieldKey,null);assert.equal(result.nodes[0].rect.x,null);
  assert.equal(result.nodes[0].tokens.classes.length,24);assert.equal(JSON.stringify(result).includes('RAW_'),false);
});
