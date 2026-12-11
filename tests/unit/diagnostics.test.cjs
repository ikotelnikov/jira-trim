'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Core=require('../../extension/core.js');
test('diagnostic schema preserves all 39 synthetic fields without field truncation',()=>{
  const fields=Array.from({length:39},()=>({type:'text'})),events=fields.map((field,index)=>({kind:'field',field:index+1,t:0,classification:'unknown',focus:'none'}));
  const result=Core.censorDiagnosticReport({fields,events},{manifestVersion:'0.3.2'});
  assert.equal(result.fields.length,39);assert.equal(result.truncated.fields,false);assert.equal(result.events.at(-1).field,39);
  assert.ok(Buffer.byteLength(JSON.stringify(result))<=131072);
});
test('diagnostic report is a closed censored schema with bounded fields, events, numbers and bytes',()=>{
  const canary='PRIVATE_CANARY https://secret.invalid/browse/SECRET-9 account label configuration';
  const raw={secret:canary,elapsedMs:Infinity,reason:canary,generations:{core:canary,dom:canary,controller:canary},state:{allowed:true,mode:canary,navigationEpoch:3,editorOpen:false,secret:canary},stats:{requests:3,resets:2,secret:canary},fields:Array.from({length:100},()=>({type:canary,id:canary})),events:Array.from({length:1000},()=>({kind:'field',field:100,t:10,type:canary,classification:canary,focus:canary,secret:canary})),mutations:[{type:'attributes',attribute:canary,inField:true,count:1}],truncated:{}};
  const result=Core.censorDiagnosticReport(raw,{manifestVersion:'0.3.2'}),json=JSON.stringify(result);
  assert.equal(json.includes('PRIVATE'),false);assert.equal(json.includes('secret'),false);
  assert.equal(result.schemaVersion,1);assert.equal(result.build.manifestVersion,'0.3.2');
  assert.equal(result.state.mode,'unknown');assert.equal(result.fields.length,64);assert.equal(result.events.length,400);
  assert.equal(result.truncated.fields,true);assert.equal(result.truncated.events,true);assert.ok(Buffer.byteLength(json)<=131072);
  assert.equal(result.fields[0].id,1);assert.equal(result.fields[0].type,'other');
  assert.equal(result.events[0].field,64);assert.equal(result.events[0].classification,'unknown');assert.equal(result.events[0].focus,'other');
  assert.equal(result.mutations[0].attribute,'other');assert.equal(Number.isFinite(result.elapsedMs),true);
});
