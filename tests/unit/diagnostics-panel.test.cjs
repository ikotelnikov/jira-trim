'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const file=path.resolve(__dirname,'../../extension/diagnostics-panel.js');
test('CommonJS import exports only create without DOM, events, timers or browser APIs',()=>{
  const trap=()=>{throw new Error('Forbidden import effect')};
  const sandbox={module:{exports:{}},document:new Proxy({},{get:trap}),window:new Proxy({},{get:trap}),chrome:new Proxy({},{get:trap}),fetch:trap,setTimeout:trap,setInterval:trap,requestAnimationFrame:trap,addEventListener:trap};
  vm.runInNewContext(fs.readFileSync(file,'utf8'),sandbox,{filename:file});
  assert.deepEqual(Object.keys(sandbox.module.exports),['create']);
  assert.equal(typeof sandbox.module.exports.create,'function');assert.equal(Object.isFrozen(sandbox.module.exports),true);
});
test('explicit invalid CHROMIUM_PATH cannot silently fall back in the panel browser harness',()=>{
  const {spawnSync}=require('node:child_process');
  const invalid=path.join(__dirname,'missing-panel-chromium');
  const env={...process.env,CHROMIUM_PATH:invalid,CHROME_PATH:''};delete env.NODE_TEST_CONTEXT;
  const result=spawnSync(process.execPath,['--test','--test-name-pattern=^native Stop stays visible',path.join(__dirname,'diagnostics-panel.browser.cjs')],{env,encoding:'utf8',timeout:30000});
  assert.ifError(result.error);
  assert.match(result.stdout+result.stderr,/native Stop stays visible/);
  assert.notEqual(result.status,0,'Invalid explicit browser path must fail, not run a cached browser');
  assert.match(result.stdout+result.stderr,/executable.*doesn.t exist|Failed to launch/i);
  assert.ok((result.stdout+result.stderr).includes(invalid));
});

test('browser script only publishes its explicit create factory at import time',()=>{
  const sandbox={};vm.runInNewContext(fs.readFileSync(file,'utf8'),sandbox,{filename:file});
  assert.deepEqual(Object.keys(sandbox),['JiraTrimDiagnosticsPanel']);
  assert.equal(typeof sandbox.JiraTrimDiagnosticsPanel.create,'function');
});
