'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const ext=path.join(__dirname,'../../extension');
test('unpacked MV3 manifest grants no default host access and references real entry points',()=>{
  const file=path.join(ext,'manifest.json');
  assert.equal(fs.existsSync(file),true,'loadable manifest is required');
  const manifest=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.equal(manifest.manifest_version,3);assert.equal(manifest.name,'Jira Trim');
  assert.deepEqual(manifest.permissions.slice().sort(),['activeTab','scripting','storage']);
  assert.deepEqual(manifest.optional_host_permissions,['http://*/*','https://*/*']);
  assert.equal(manifest.host_permissions,undefined);assert.equal(manifest.content_scripts,undefined);
  for(const entry of [manifest.background.service_worker,manifest.options_page,manifest.action.default_popup])assert.ok(fs.existsSync(path.join(ext,entry)));
  const background=fs.readFileSync(path.join(ext,manifest.background.service_worker),'utf8');
  assert.match(background,/'core.js','dom.js','editor.js','content.js'/);
});
test('native cycle-mode suggests Alt+Q without global scope',()=>{
 const manifest=JSON.parse(fs.readFileSync(path.join(ext,'manifest.json'),'utf8'));
 assert.deepEqual(manifest.commands?.['cycle-mode']?.suggested_key,{default:'Alt+Q'});
 assert.equal(manifest.commands['cycle-mode'].global,undefined);
});
