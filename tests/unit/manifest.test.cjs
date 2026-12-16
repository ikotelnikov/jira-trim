'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const ext=path.join(__dirname,'../../extension');
test('unpacked MV3 manifest grants no default host access and references real entry points',()=>{
  const file=path.join(ext,'manifest.json');
  assert.equal(fs.existsSync(file),true,'loadable manifest is required');
  const manifest=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.equal(manifest.manifest_version,3);assert.equal(manifest.name,'Jira Trim');
  assert.deepEqual(manifest.permissions.slice().sort(),['activeTab','debugger','scripting','storage']);
  assert.ok(!manifest.optional_permissions?.includes('debugger'),'Chrome debugger is a disclosed required API permission, not an optional one');
  assert.deepEqual(manifest.optional_host_permissions,['http://*/*','https://*/*']);
  assert.equal(manifest.host_permissions,undefined);assert.equal(manifest.content_scripts,undefined);
  for(const entry of [manifest.background.service_worker,manifest.options_page,manifest.action.default_popup])assert.ok(fs.existsSync(path.join(ext,entry)));
  const background=fs.readFileSync(path.join(ext,manifest.background.service_worker),'utf8');
  const list=background.match(/const CONTENT_FILES=Object\.freeze\(\[([^\]]+)\]\)/);
  assert.ok(list,'one shared runtime dependency list');
  const files=Array.from(list[1].matchAll(/'([^']+\.js)'/g),entry=>entry[1]);
  assert.equal(files[0],'core.js');assert.equal(files.at(-1),'content.js');
  assert.ok(files.includes('diagnostics-controller.js'));assert.ok(files.includes('diagnostics-panel.js'));
  for(const entry of files)assert.ok(fs.existsSync(path.join(ext,entry)),'missing runtime dependency: '+entry);
  assert.match(background,/js:CONTENT_FILES/);assert.match(background,/files:CONTENT_FILES/);
  assert.equal(manifest.web_accessible_resources,undefined,'private report review is not exposed to host pages');
});
test('new diagnostic capability has a fresh consistent distributable version',()=>{
 const manifest=JSON.parse(fs.readFileSync(path.join(ext,'manifest.json'),'utf8'));
 assert.notEqual(manifest.version,'0.4.0','the debugger-capable release must not reuse the published 0.4.0 identity');
 const pkg=JSON.parse(fs.readFileSync(path.join(ext,'../package.json'),'utf8'));
 const lock=JSON.parse(fs.readFileSync(path.join(ext,'../package-lock.json'),'utf8'));
 assert.equal(manifest.version_name,manifest.version);assert.equal(pkg.version,manifest.version);
 assert.equal(lock.version,pkg.version);assert.equal(lock.packages[''].version,pkg.version);
});
test('native cycle-mode suggests Alt+Q without global scope',()=>{
 const manifest=JSON.parse(fs.readFileSync(path.join(ext,'manifest.json'),'utf8'));
 assert.deepEqual(manifest.commands?.['cycle-mode']?.suggested_key,{default:'Alt+Q'});
 assert.equal(manifest.commands['cycle-mode'].global,undefined);
});
