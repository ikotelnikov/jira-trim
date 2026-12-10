'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const core=require('../../extension/core.js');
const extension=path.join(__dirname,'../../extension');
test('all shipped runtime copy is English without a locale selector',()=>{
  for(const name of fs.readdirSync(extension)) {
    const source=fs.readFileSync(path.join(extension,name),'utf8');
    assert.doesNotMatch(source,/\p{Script=Cyrillic}/u,name+' has untranslated runtime copy');
    if(name.endsWith('.html'))assert.match(source,/<html lang="en">/);
  }
  assert.match(JSON.parse(fs.readFileSync(path.join(extension,'manifest.json'))).description,/Hide/);
});
test('policy errors are actionable English while original Jira labels remain data',()=>{
  assert.throws(()=>core.normalizeBase('https://user:pass@jira.example'),/Enter an http\(s\) URL/);
  assert.throws(()=>core.locatorSelector({kind:'css',value:'body'}),/Unsafe block locator/);
  const rule={id:'saved',enabled:true,label:'Окружение',mode:'block',locator:{kind:'testid',value:'original-label'},ancestors:0};
  assert.equal(core.validateRules([rule])[0].label,'Окружение');
});
