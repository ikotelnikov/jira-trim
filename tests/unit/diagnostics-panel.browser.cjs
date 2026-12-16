'use strict';
// Actual Chrome DOM-only module tests. Synthetic controller, not MV3/permission proof.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {chromium}=require('@playwright/test');
const modulePath=path.resolve(__dirname,'../../extension/diagnostics-panel.js');
const artifacts=process.env.DIAGNOSTICS_PANEL_ARTIFACTS||path.resolve(__dirname,'../../test-results/diagnostics-panel');
async function fixture(run,{width=1280,height=1000,hasTouch=false}={}) {
  const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Synthetic diagnostics UI evidence</title><style>*{box-sizing:border-box}body{margin:0;background:#f7f8fa;color:#172b4d;font:14px/1.5 system-ui}header{padding:10px 24px;background:#172b4d;color:white}main{margin:24px auto;max-width:1100px;padding:0 20px}article{padding:20px;background:white;border:1px solid #dfe1e6;border-radius:12px}button{padding:14px}textarea{width:220px}#gap{min-height:110px;border:1px dashed #b3b9c4;padding:16px;margin:12px 0}</style><header><b>SYNTHETIC EVIDENCE · implemented diagnostics dock</b><br>DOM-only UI / synthetic controller — no Jira, permissions, recording or source collection</header><main><h1>Synthetic issue workspace</h1><article id="container"><h2>Example workflow</h2><section id="section"><div id="gap">Illustrative excess space</div><div id="example:auto:r42"><button id="expand" aria-expanded="false">Expand synthetic section</button></div></section><label>Native host input<br><textarea id="native"></textarea></label><div id="beneath" style="position:fixed;bottom:40px;left:45%;width:60px;height:40px">Behind dock</div></article></main><script>window.clicks=0;document.querySelector('#expand').onclick=e=>{clicks++;e.currentTarget.setAttribute('aria-expanded','true')};window.hostKeys=0;document.addEventListener('keydown',()=>hostKeys++);window.capturedRoot=null;const attach=Element.prototype.attachShadow;Element.prototype.attachShadow=function(o){const s=attach.call(this,o);window.capturedRoot=s;return s};</script></html>`);});
  let browser;
  try {
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    const executablePath=process.env.CHROMIUM_PATH||process.env.CHROME_PATH;
    browser=await chromium.launch({channel:'chromium',headless:true,...(executablePath?{executablePath}:{}),args:['--no-sandbox']});
    const page=await browser.newPage({viewport:{width,height},hasTouch});
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    // Missing module is an intentional first RED. Import must not create UI.
    await page.evaluate(fs.readFileSync(modulePath,'utf8'));
    assert.equal(await page.locator('#jira-trim-diagnostics-root').count(),0);
    await page.evaluate(()=>{
      window.calls=[];window.next=0;window.state={phase:'ready',elapsedMs:0,consent:false,marks:[]};
      window.render=()=>panel.render(state);
      window.callbacks={
        start:async()=>{calls.push('start');state.phase='recording';render()},
        stop:async()=>{calls.push('stop');state.phase='stopped';render()},
        consent:async value=>{calls.push(['consent',value]);state.consent=value;if(!value)state.marks=[];render()},
        add:async(node,meta)=>{calls.push(['add',node===document.querySelector('#expand'),meta]);state.marks.push({id:'m'+(++next),...meta});render()},
        remove:async id=>{calls.push(['remove',id]);state.marks=state.marks.filter(m=>m.id!==id);render()},
        updateComment:async(id,comment)=>{calls.push(['updateComment',id,comment]);state.marks.find(m=>m.id===id).comment=comment;render()},
        review:async()=>{calls.push('review');state.phase='review';state.status='Review opened';render()},
        close:async()=>{calls.push('close')}
      };
      window.panel=JiraTrimDiagnosticsPanel.create(window,callbacks);render();
    });
    await run(page);
  } finally {if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
}
async function control(page,text,action='click',value) {
  const handle=await page.evaluateHandle(t=>[...capturedRoot.querySelectorAll('button,label,select,textarea')].find(n=>n.checkVisibility()&&(n.getAttribute('aria-label')===t||n.textContent===t)),text);
  try {const el=handle.asElement();assert.ok(el,`Missing control: ${text}`);return await el[action](...(value===undefined?[]:[value]));}finally{await handle.dispose();}
}
const text=page=>page.evaluate(()=>capturedRoot.textContent);
async function pick(page,id='expand') {
  await control(page,'Mark a target');
  const bounds=await page.locator('#'+id).boundingBox();
  await page.mouse.click(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
}
async function recording(page){await control(page,'Start 30 s recording');await control(page,'Send diagnostics','check');}

test('native Stop stays visible during Recording to Mark and immediately seals and releases picking',async()=>{
  await fixture(async page=>{
    await recording(page);await trackPickerCleanup(page);await control(page,'Mark a target');
    const stop=await page.evaluateHandle(()=>[...capturedRoot.querySelectorAll('button')].find(n=>n.textContent==='Stop'&&n.checkVisibility()));
    try {
      assert.ok(stop.asElement(),'Recording picker must expose a visible Stop control');
      await stop.asElement().click();
    }finally{await stop.dispose();}
    assert.equal(await page.evaluate(()=>state.phase),'stopped');
    assert.equal(await page.evaluate(()=>calls.filter(c=>c==='stop').length),1);
    await assertCancelledPicker(page);
    assert.equal(await page.evaluate(()=>clicks),0);
    await page.locator('#native').click();await page.keyboard.type('after Stop');await page.keyboard.press('Control+z');
    assert.equal(await page.locator('#native').inputValue(),'');
    assert.deepEqual(await page.evaluate(()=>[...pickerListeners.values()].flatMap(v=>[...v])),[]);
  });
});

test('native Cancel picking restores host input without activating the original Expand',async()=>{
  await fixture(async page=>{
    await recording(page);await trackPickerCleanup(page);await control(page,'Mark a target');
    await page.mouse.move(60,190);
    await control(page,'Cancel picking');
    await assertCancelledPicker(page);
    assert.equal(await page.evaluate(()=>state.phase),'recording');
    assert.equal(await page.evaluate(()=>clicks),0);
    assert.equal(await page.locator('#expand').getAttribute('aria-expanded'),'false');
    await page.locator('#native').click();await page.keyboard.type('after cancel');await page.keyboard.press('Control+z');
    assert.equal(await page.locator('#native').inputValue(),'');
    assert.deepEqual(await page.evaluate(()=>({listeners:[...pickerListeners.values()].flatMap(v=>[...v]),timers:pickerTimers.size})),{listeners:[],timers:0});
  });
});

test('native touch Close during picking removes UI before callback settles and releases host undo',async()=>{
  await fixture(async page=>{
    await recording(page);await trackPickerCleanup(page);await control(page,'Mark a target');
    await page.evaluate(()=>{callbacks.close=()=>{calls.push('close');return new Promise(resolve=>window.finishClose=resolve)}});
    await control(page,'Close','tap');
    assert.equal(await page.locator('#jira-trim-diagnostics-root').count(),0);
    assert.equal(await page.evaluate(()=>calls.filter(c=>c==='close').length),1);
    assert.equal(await page.evaluate(()=>clicks),0);
    assert.deepEqual(await page.evaluate(()=>({listeners:[...pickerListeners.values()].flatMap(v=>[...v]),timers:pickerTimers.size})),{listeners:[],timers:0});
    await page.locator('#native').tap();await page.keyboard.type('after touch Close');await page.keyboard.press('Control+z');
    assert.equal(await page.locator('#native').inputValue(),'');
    const before=await page.evaluate(()=>frames);
    await page.setViewportSize({width:350,height:700});
    await page.evaluate(()=>new Promise(resolve=>originalRaf(()=>originalRaf(resolve))));
    assert.equal(await page.evaluate(()=>frames),before);
    await page.evaluate(()=>finishClose());
    assert.equal(await page.locator('#jira-trim-diagnostics-root').count(),0);
  },{width:320,height:700,hasTouch:true});
});

test('Stop bypasses pending annotation work and Close remains immediate while Stop is pending',async()=>{
  await fixture(async page=>{
    await recording(page);await pick(page);await control(page,'Comment','fill','  keep pending literal draft  ');
    await page.evaluate(()=>{callbacks.add=()=>new Promise(resolve=>window.finishAdd=resolve);callbacks.stop=()=>{calls.push('stop');state.phase='stopped';render();return new Promise(resolve=>window.finishStop=resolve)}});
    await control(page,'Add target');
    assert.equal(await page.evaluate(()=>capturedRoot.querySelector('[data-action=stop]').disabled),false,'Recording Stop must not wait for annotation work');
    await control(page,'Stop');
    assert.equal(await page.evaluate(()=>state.phase),'stopped');
    assert.equal(await page.evaluate(()=>capturedRoot.querySelector('textarea').value),'  keep pending literal draft  ');
    await page.evaluate(()=>finishAdd());
    await page.waitForFunction(()=>capturedRoot.querySelector('.pending').hidden);
    assert.equal(await page.evaluate(()=>capturedRoot.querySelector('[data-action=review]').disabled),true,'Unsettled Stop must retain the busy lock');
    await control(page,'Close');
    assert.equal(await page.locator('#jira-trim-diagnostics-root').count(),0);
    await page.evaluate(()=>finishStop());
    assert.equal(await page.locator('#jira-trim-diagnostics-root').count(),0);
    await page.locator('#expand').click();assert.equal(await page.evaluate(()=>clicks),1);
  });
});

test('picking toolbar is compact and pointer/touch accessible at desktop and 320px without covering bottom targets',async()=>{
  for(const width of [1280,320])await fixture(async page=>{
    const method=width===320?'tap':'click';
    await recording(page);await trackPickerCleanup(page);await control(page,'Mark a target',method);
    const geometry=await page.evaluate(()=>{
      const toolbar=capturedRoot.querySelector('.pick-tools'),r=toolbar.getBoundingClientRect();
      return {x:r.x,y:r.y,right:r.right,width:r.width,height:r.height,overflow:toolbar.scrollWidth>toolbar.clientWidth,panel:capturedRoot.querySelector('.panel').hidden,closed:document.querySelector('#jira-trim-diagnostics-root').shadowRoot===null,controls:[...toolbar.querySelectorAll('button')].map(n=>({name:n.textContent,visible:n.checkVisibility(),disabled:n.disabled,width:n.getBoundingClientRect().width,height:n.getBoundingClientRect().height,owned:panel.owns(n)}))};
    });
    assert.equal(geometry.panel,true);assert.equal(geometry.closed,true);assert.equal(geometry.overflow,false);
    assert.ok(geometry.x>=0&&geometry.right<=width);assert.ok(geometry.width<=296);assert.ok(geometry.height<=100);
    assert.deepEqual(geometry.controls.map(n=>n.name),['Stop','Cancel','Close']);
    for(const n of geometry.controls){assert.equal(n.visible,true);assert.equal(n.disabled,false);assert.equal(n.owned,true);assert.ok(n.width>=44&&n.height>=44);}
    fs.mkdirSync(artifacts,{recursive:true});
    fs.writeFileSync(path.join(artifacts,`picking-${width}.json`),JSON.stringify(geometry,null,2));
    await page.screenshot({path:path.join(artifacts,`picking-${width}.png`)});
    const beneath=await page.locator('#beneath').boundingBox();
    if(method==='tap')await page.touchscreen.tap(beneath.x+10,beneath.y+10);else await page.mouse.click(beneath.x+10,beneath.y+10);
    assert.match(await text(page),/Selected: DIV/);
    assert.equal(await page.evaluate(()=>clicks),0);
    await control(page,'Mark a target',method);
    const expand=await page.locator('#expand').boundingBox();
    if(method==='tap')await page.touchscreen.tap(expand.x+10,expand.y+10);else await page.mouse.click(expand.x+10,expand.y+10);
    assert.match(await text(page),/Selected: BUTTON/);
    assert.equal(await page.evaluate(()=>clicks),0);
    assert.equal(await page.locator('#expand').getAttribute('aria-expanded'),'false');
    await control(page,'Mark a target',method);await control(page,'Cancel picking',method);
    await assertCancelledPicker(page);
    await control(page,'Mark a target',method);await control(page,'Stop',method);
    assert.equal(await page.evaluate(()=>state.phase),'stopped');await assertCancelledPicker(page);
    await control(page,'Mark a target',method);await control(page,'Close',method);
    assert.equal(await page.locator('#jira-trim-diagnostics-root').count(),0);
    assert.equal(await page.evaluate(()=>clicks),0);
    assert.deepEqual(await page.evaluate(()=>({listeners:[...pickerListeners.values()].flatMap(v=>[...v]),timers:pickerTimers.size})),{listeners:[],timers:0});
  },{width,height:1000,hasTouch:width===320});
});

test('picker Cancel and Close during held native pointer release never activate Expand and restore input',async()=>{
  for(const name of ['Cancel picking','Close'])await fixture(async page=>{
    await recording(page);await trackPickerCleanup(page);await control(page,'Mark a target');
    await page.mouse.move(60,190);await page.mouse.down();
    await control(page,name,'focus');await page.keyboard.press('Enter');
    if(name==='Close')assert.equal(await page.locator('#jira-trim-diagnostics-root').count(),0);
    else await assertCancelledPicker(page);
    await page.mouse.up();assert.equal(await page.evaluate(()=>clicks),0);
    assert.equal(await page.locator('#expand').getAttribute('aria-expanded'),'false');
    await page.locator('#native').click();await page.keyboard.type('fresh native gesture');await page.keyboard.press('Control+z');
    assert.equal(await page.locator('#native').inputValue(),'');
    assert.deepEqual(await page.evaluate(()=>({listeners:[...pickerListeners.values()].flatMap(v=>[...v]),timers:pickerTimers.size})),{listeners:[],timers:0});
  });
});

test('approved dock vertical journey consumes unsafe Expand gesture, bounds, per-target comments and closes',async()=>{
  await fixture(async page=>{
    assert.equal(await page.evaluate(()=>document.querySelector('#jira-trim-diagnostics-root').shadowRoot),null);
    assert.equal(await page.evaluate(()=>capturedRoot.querySelectorAll('input[type=checkbox]').length),1);
    assert.equal(await page.evaluate(()=>capturedRoot.querySelector('input').checked),false);
    assert.match(await text(page),/Ready/);
    await recording(page);
    await pick(page);
    assert.equal(await page.evaluate(()=>clicks),0);
    assert.equal(await page.locator('#expand').getAttribute('aria-expanded'),'false');
    assert.match(await text(page),/BUTTON/);
    await control(page,'+ Wider');assert.match(await text(page),/DIV/);
    await control(page,'− Narrower');assert.match(await text(page),/BUTTON/);
    const comment='  Открывать всегда\n<script>window.executed=1</script>  ';
    await control(page,'Comment','fill',comment);
    await control(page,'Add target');
    await page.waitForFunction(()=>state.marks.length===1);
    assert.equal(await page.evaluate(()=>state.marks[0].comment),comment);
    await pick(page,'gap');await control(page,'Comment','fill','Второй комментарий');await control(page,'Add target');
    await page.waitForFunction(()=>state.marks.length===2);
    assert.notEqual(await page.evaluate(()=>state.marks[0].comment),await page.evaluate(()=>state.marks[1].comment));
    assert.equal(await page.evaluate(()=>window.executed),undefined);
    await control(page,'Stop');assert.match(await text(page),/Stopped/);
    await control(page,'Review & export');assert.match(await text(page),/Review opened/);
    assert.equal(await page.evaluate(()=>panel.owns(capturedRoot.querySelector('textarea'))),true);
    await page.evaluate(()=>{window.ownedHost=document.querySelector('#jira-trim-diagnostics-root');window.ownedChild=capturedRoot.querySelector('.outline');ownedChild.remove()});
    assert.equal(await page.evaluate(()=>panel.owns(ownedChild)),true);
    await control(page,'Close');
    assert.equal(await page.locator('#jira-trim-diagnostics-root').count(),0);
    assert.deepEqual(await page.evaluate(()=>[panel.owns(ownedHost),panel.owns(ownedChild),panel.owns(document.querySelector('#expand'))]),[true,true,false]);
    await page.locator('#expand').click();assert.equal(await page.evaluate(()=>clicks),1);
    assert.deepEqual(await page.evaluate(()=>calls.filter(c=>typeof c==='string')),['start','stop','review','close']);
  });
});

test('native host and comment undo, frozen focused textarea, inert per-mark editing and post-stop annotation',async()=>{
  await fixture(async page=>{
    await page.locator('#native').click();await page.keyboard.type('native text');await page.keyboard.press('Control+z');
    assert.equal(await page.locator('#native').inputValue(),'');
    await recording(page);await control(page,'Stop');await pick(page);
    await control(page,'Comment','focus');await page.keyboard.type('first');await page.keyboard.press('Control+z');
    assert.equal(await page.evaluate(()=>capturedRoot.querySelector('textarea').value),'');
    await page.keyboard.insertText('  Русский\n<script>window.executed=1</script>  ');
    const before=await page.evaluate(()=>{window.focusedComment=capturedRoot.activeElement;focusedComment.setSelectionRange(3,8);return {value:focusedComment.value,keys:hostKeys};});
    await page.evaluate(()=>{state.elapsedMs=12345;render();state.elapsedMs=14000;render()});
    assert.deepEqual(await page.evaluate(()=>({same:focusedComment===capturedRoot.activeElement,start:focusedComment.selectionStart,end:focusedComment.selectionEnd,value:focusedComment.value,keys:hostKeys})),{same:true,start:3,end:8,value:before.value,keys:before.keys});
    await control(page,'Add target');await page.waitForFunction(()=>state.marks.length===1);
    await control(page,'Edit');await control(page,'Comment for target','fill','<img src=x onerror="window.executed=2">\nновое');await control(page,'Save comment');
    await page.waitForFunction(()=>state.marks[0].comment.includes('новое'));
    assert.equal(await page.evaluate(()=>capturedRoot.querySelectorAll('img,script').length),0);
    assert.equal(await page.evaluate(()=>window.executed),undefined);
    await control(page,'Remove');await page.waitForFunction(()=>state.marks.length===0);
    assert.deepEqual(await page.evaluate(()=>calls.filter(c=>c==='start'||c==='stop')),['start','stop']);
  });
});

test('controller deadline keeps valid selection and unsaved comment available after Stop',async()=>{
  await fixture(async page=>{
    await recording(page);await pick(page);await control(page,'Comment','fill','  Не терять\nкомментарий  ');
    await control(page,'Comment','focus');
    await page.evaluate(()=>{window.commentBefore=capturedRoot.activeElement;commentBefore.setSelectionRange(2,7);state.elapsedMs=30000;state.phase='stopped';render()});
    assert.deepEqual(await page.evaluate(()=>({same:commentBefore===capturedRoot.activeElement,value:commentBefore.value,start:commentBefore.selectionStart,end:commentBefore.selectionEnd,hidden:capturedRoot.querySelector('.pending').hidden})),{same:true,value:'  Не терять\nкомментарий  ',start:2,end:7,hidden:false});
    await control(page,'Add target');await page.waitForFunction(()=>state.marks.length===1);
    assert.equal(await page.evaluate(()=>state.marks[0].comment),'  Не терять\nкомментарий  ');
  });
});

test('comment policy rejects excess without truncation and callback failure preserves literal correction draft',async()=>{
  await fixture(async page=>{
    await recording(page);await pick(page);
    await control(page,'Comment','fill','я'.repeat(2001));
    assert.equal(await page.evaluate(()=>capturedRoot.querySelector('[data-action=add]').disabled),true);
    assert.match(await text(page),/2001 \/ 2000 characters/);
    await control(page,'Comment','fill','🧪'.repeat(1600));
    assert.match(await text(page),/6400 \/ 6000 UTF-8 bytes/);
    assert.equal(await page.evaluate(()=>capturedRoot.querySelector('[data-action=add]').disabled),true);
    const value='  исправить\nстроку  ';
    await control(page,'Comment','fill',value);
    await page.evaluate(()=>{callbacks.add=async()=>{throw new Error('PRIVATE_URL_CANARY <img src=x>')}});
    await control(page,'Add target');
    await page.waitForFunction(()=>capturedRoot.querySelector('.error').textContent.length>0);
    assert.equal(await page.evaluate(()=>capturedRoot.querySelector('textarea').value),value);
    assert.equal((await text(page)).includes('PRIVATE_URL_CANARY'),false);
    await page.evaluate(()=>{window.policyCalls=0;window.JiraTrimDiagnosticsPolicy={comment(v){policyCalls++;throw new Error('fixed')}};render()});
    assert.equal(await page.evaluate(()=>capturedRoot.querySelector('[data-action=add]').disabled),true);
    assert.ok(await page.evaluate(()=>policyCalls)>0);
  });
});

test('selection cancellation and consent withdrawal release gestures; hide dock exposes covered targets',async()=>{
  await fixture(async page=>{
    await recording(page);await control(page,'Mark a target');
    assert.equal(await page.evaluate(()=>capturedRoot.querySelector('.panel').hidden),true);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(()=>capturedRoot.querySelector('.panel').hidden),false);
    await control(page,'Mark a target');
    const bounds=await page.locator('#beneath').boundingBox();await page.mouse.click(bounds.x+10,bounds.y+10);
    assert.match(await text(page),/Selected: DIV/);
    await control(page,'Comment','fill','pending private draft');
    await control(page,'Send diagnostics','uncheck');
    assert.equal(await page.evaluate(()=>capturedRoot.querySelector('textarea').value),'');
    assert.equal(await page.evaluate(()=>capturedRoot.querySelector('.pending').hidden),true);
    await page.evaluate(()=>{state.phase='recording';state.consent=true;render()});
    await control(page,'Mark a target');await page.evaluate(()=>{state.phase='error';render()});
    await page.locator('#expand').click();assert.equal(await page.evaluate(()=>clicks),1);
    await page.evaluate(()=>panel.destroy());
  });
});

test('collecting is read-only and Close removes UI before pending action settles',async()=>{
  await fixture(async page=>{
    await recording(page);await control(page,'Stop');
    await page.evaluate(()=>{callbacks.review=()=>new Promise(resolve=>{window.finish=resolve;state.phase='collecting';render()})});
    await control(page,'Review & export');
    assert.deepEqual(await page.evaluate(()=>[...capturedRoot.querySelectorAll('button,input,select,textarea')].filter(n=>!n.disabled&&!n.closest('[hidden]')).map(n=>n.textContent)),['Close']);
    await control(page,'Close');
    assert.equal(await page.locator('#jira-trim-diagnostics-root').count(),0);
    await page.evaluate(()=>{finish();state.phase='review';render()});
    assert.equal(await page.locator('#jira-trim-diagnostics-root').count(),0);
    await page.locator('#expand').click();assert.equal(await page.evaluate(()=>clicks),1);
  });
});

test('picker consumes iframe gestures without selecting frame content',async()=>{
  await fixture(async page=>{
    await recording(page);
    await page.evaluate(()=>{window.frameClicks=0;const frame=document.createElement('iframe');frame.id='synthetic-frame';frame.style.cssText='position:fixed;top:200px;left:30px;width:180px;height:80px';frame.srcdoc='<button style="width:140px;height:50px" onclick="parent.frameClicks++">Synthetic frame control</button>';document.body.append(frame)});
    await page.frameLocator('#synthetic-frame').getByRole('button').waitFor();
    await control(page,'Mark a target');
    const bounds=await page.locator('#synthetic-frame').boundingBox();await page.mouse.click(bounds.x+40,bounds.y+30);
    assert.equal(await page.evaluate(()=>frameClicks),0);
    assert.equal(await page.evaluate(()=>capturedRoot.querySelector('.pending').hidden),true);
  });
});

test('mark cap, bounded ancestors, native input after picking and ignored source fields remain safe',async()=>{
  await fixture(async page=>{
    await recording(page);await pick(page);
    for(let i=0;i<8;i++)await page.evaluate(()=>capturedRoot.querySelector('[data-action=wide]').click());
    assert.equal(await page.evaluate(()=>capturedRoot.querySelector('[data-action=wide]').disabled),true);
    assert.doesNotMatch(await text(page),/Selected: (BODY|HTML)/);
    await page.locator('#native').evaluate(node=>{node.style.cssText='position:fixed;left:20px;top:170px'});
    await page.locator('#native').click();await page.keyboard.type('outside picker');await page.keyboard.press('Control+z');
    assert.equal(await page.locator('#native').inputValue(),'');
    await page.evaluate(()=>{state.marks=Array.from({length:8},(_,i)=>({id:'m'+i,intent:'behavior',comment:'literal <script>not executable</script>',get source(){throw new Error('source must not be read')}}));state.source='<img src=x onerror=alert(1)>';state.report={sources:[{code:'SOURCE_BYTES_CANARY'}]};state.status='Safe authored status';render()});
    assert.match(await text(page),/Marked targets 8 \/ 8/);
    assert.equal(await page.evaluate(()=>capturedRoot.querySelector('[data-action=mark]').disabled),true);
    assert.equal((await text(page)).includes('SOURCE_BYTES_CANARY'),false);
    assert.equal(await page.evaluate(()=>capturedRoot.querySelectorAll('script,img,a').length),0);
    assert.equal(await page.evaluate(()=>capturedRoot.querySelectorAll('select option').length),4);
  });
});

async function trackPickerCleanup(page){
  await page.evaluate(()=>{
    window.pickerListeners=new Map();window.frames=0;window.originalRaf=requestAnimationFrame;
    window.requestAnimationFrame=fn=>{frames++;return originalRaf(fn)};
    window.pickerTimers=new Set();const schedule=window.setTimeout.bind(window),clear=window.clearTimeout.bind(window);
    window.setTimeout=(fn,delay)=>{const id=schedule(()=>{pickerTimers.delete(id);fn()},delay);pickerTimers.add(id);return id};
    window.clearTimeout=id=>{pickerTimers.delete(id);clear(id)};
    const add=window.addEventListener,remove=window.removeEventListener;
    window.addEventListener=function(type,fn,options){const key=type+':'+Boolean(typeof options==='object'?options.capture:options);if(!pickerListeners.has(fn))pickerListeners.set(fn,new Set());pickerListeners.get(fn).add(key);return add.call(this,type,fn,options)};
    window.removeEventListener=function(type,fn,options){pickerListeners.get(fn)?.delete(type+':'+Boolean(typeof options==='object'?options.capture:options));return remove.call(this,type,fn,options)};
    document.querySelector('#expand').style.cssText='position:fixed;left:30px;top:170px';
    document.querySelector('#native').style.cssText='position:fixed;left:30px;top:240px';
  });
}
async function assertCancelledPicker(page){
  assert.deepEqual(await page.evaluate(()=>({glass:capturedRoot.querySelector('.glass').hidden,panel:capturedRoot.querySelector('.panel').hidden,outline:capturedRoot.querySelector('.outline').hidden})),{glass:true,panel:false,outline:true});
  assert.deepEqual(await page.evaluate(()=>[...pickerListeners.values()].flatMap(v=>[...v]).filter(v=>/^(scroll|resize|pointermove|keydown):/.test(v))),[]);
  const before=await page.evaluate(()=>frames);
  const viewport=page.viewportSize();
  await page.setViewportSize({width:viewport.width-1,height:viewport.height-1});
  await page.setViewportSize(viewport);
  await page.evaluate(()=>new Promise(resolve=>originalRaf(()=>originalRaf(resolve))));
  assert.equal(await page.evaluate(()=>frames),before);
}
test('Escape during native pointerdown restores dock immediately and drains only the cancelled gesture',async()=>{
  await fixture(async page=>{
    await recording(page);await trackPickerCleanup(page);await control(page,'Mark a target');
    await page.mouse.move(60,190);await page.mouse.down();await page.keyboard.press('Escape');
    await assertCancelledPicker(page);
    await page.mouse.up();
    assert.equal(await page.evaluate(()=>clicks),0);
    await page.locator('#native').click();await page.keyboard.type('native after cancel');await page.keyboard.press('Control+z');
    assert.equal(await page.locator('#native').inputValue(),'');
    await page.locator('#expand').click();assert.equal(await page.evaluate(()=>clicks),1);
    assert.deepEqual(await page.evaluate(()=>[...pickerListeners.values()].flatMap(v=>[...v])),[]);
  });
});

for(const type of ['pointercancel','touchcancel'])test(type+' restores picker immediately and does not activate the trailing cancelled gesture',async()=>{
  await fixture(async page=>{
    await recording(page);await trackPickerCleanup(page);await control(page,'Mark a target');
    if(type==='pointercancel'){
      await page.mouse.move(60,190);await page.mouse.down();
      // Explicit cancellation stimulus in actual Chrome; not OS/device cancellation proof.
      await page.evaluate(()=>capturedRoot.querySelector('.glass').dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,composed:true,cancelable:true,pointerId:1})));
    }else await page.evaluate(()=>{
      const target=capturedRoot.querySelector('.glass'),touch=new Touch({identifier:7,target,clientX:60,clientY:190});
      target.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,composed:true,cancelable:true,touches:[touch],changedTouches:[touch]}));
      target.dispatchEvent(new TouchEvent('touchcancel',{bubbles:true,composed:true,cancelable:true,touches:[],changedTouches:[touch]}));
    });
    await assertCancelledPicker(page);
    if(type==='pointercancel')await page.mouse.up();
    else {
      await page.locator('#expand').dispatchEvent('mouseup',{bubbles:true,cancelable:true,clientX:60,clientY:190});
      await page.locator('#expand').dispatchEvent('click',{bubbles:true,cancelable:true,detail:1,clientX:60,clientY:190});
    }
    assert.equal(await page.evaluate(()=>clicks),0);
    assert.equal(await page.locator('#expand').getAttribute('aria-expanded'),'false');
    await page.locator('#expand').click();assert.equal(await page.evaluate(()=>clicks),1);
    assert.deepEqual(await page.evaluate(()=>[...pickerListeners.values()].flatMap(v=>[...v])),[]);
  });
});

test('cancelled legacy mousedown with no release expires its guard and keyboard Close clears it immediately',async()=>{
  await fixture(async page=>{
    await recording(page);await trackPickerCleanup(page);await control(page,'Mark a target');
    const down=()=>page.evaluate(()=>capturedRoot.querySelector('.glass').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,composed:true,cancelable:true,clientX:60,clientY:190})));
    await down();await page.keyboard.press('Escape');await assertCancelledPicker(page);
    assert.equal(await page.evaluate(()=>pickerTimers.size),1);
    await page.waitForTimeout(950);
    assert.deepEqual(await page.evaluate(()=>({listeners:[...pickerListeners.values()].flatMap(v=>[...v]),timers:pickerTimers.size})),{listeners:[],timers:0});
    await page.locator('#native').click();await page.keyboard.type('native after missing release');await page.keyboard.press('Control+z');
    assert.equal(await page.locator('#native').inputValue(),'');
    await control(page,'Mark a target');await down();await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(()=>pickerTimers.size),1);
    await control(page,'Close','focus');await page.keyboard.press('Enter');
    assert.equal(await page.locator('#jira-trim-diagnostics-root').count(),0);
    assert.deepEqual(await page.evaluate(()=>({listeners:[...pickerListeners.values()].flatMap(v=>[...v]),timers:pickerTimers.size})),{listeners:[],timers:0});
    assert.equal(await page.evaluate(()=>calls.filter(c=>c==='close').length),1);
  });
});

test('Escape removes picker geometry listeners and schedules no idle frames',async()=>{
  await fixture(async page=>{
    await recording(page);
    await page.evaluate(()=>{window.frames=0;window.originalRaf=requestAnimationFrame;window.requestAnimationFrame=(fn)=>{frames++;return originalRaf(fn)}});
    await control(page,'Mark a target');await page.keyboard.press('Escape');
    const before=await page.evaluate(()=>frames);
    await page.setViewportSize({width:1100,height:950});
    await page.evaluate(()=>new Promise(resolve=>originalRaf(()=>originalRaf(resolve))));
    assert.equal(await page.evaluate(()=>frames),before);
  });
});

test('implemented bottom dock remains contained at desktop and 320px with synthetic-watermarked screenshots',async()=>{
  for(const width of [1280,320])await fixture(async page=>{
    await recording(page);await control(page,'Stop');
    await control(page,'What should we investigate?','selectOption','behavior');
    await pick(page);await control(page,'Comment','fill','Открывать эту секцию всегда развёрнутой.\nНе сворачивать после обновления.');
    if(width===1280&&process.env.DIAGNOSTICS_PANEL_PRIVATE_EVIDENCE){
      fs.mkdirSync(process.env.DIAGNOSTICS_PANEL_PRIVATE_EVIDENCE,{recursive:true});
      await control(page,'Comment','focus');
      await page.screenshot({path:path.join(process.env.DIAGNOSTICS_PANEL_PRIVATE_EVIDENCE,'synthetic-pending-target-comment-private.png')});
    }
    await control(page,'Add target');
    const measured=await page.evaluate(()=>{const p=capturedRoot.querySelector('.panel'),r=p.getBoundingClientRect();return {left:r.left,right:r.right,bottom:innerHeight-r.bottom,width:r.width,height:r.height,overflow:p.scrollWidth>p.clientWidth,font:getComputedStyle(p).fontFamily,lang:document.querySelector('#jira-trim-diagnostics-root').lang};});
    assert.ok(measured.left>=0);assert.ok(measured.right<=width);assert.equal(measured.bottom,18);assert.ok(measured.width<=760);assert.ok(measured.height<=964);assert.equal(measured.overflow,false);assert.equal(measured.lang,'en');assert.match(measured.font,/system-ui/);
    fs.mkdirSync(artifacts,{recursive:true});await page.screenshot({path:path.join(artifacts,`dock-${width}.png`)});
  },{width,height:1000});
});
