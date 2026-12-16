'use strict';
// Actual Chrome UI / Blob downloads; authorization and lifecycle APIs are MOCKED.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {chromium,expect}=require('@playwright/test');
const root=path.resolve(__dirname,'../..');
const token='a'.repeat(32);
const capture={documentToken:'b'.repeat(32),navigationEpoch:4,recordingToken:'c'.repeat(32),markRevision:2,consentRevision:1,artifactGeneration:3};
const comment='Скрыть пустое поле\n  Сохранить пробелы </textarea><script>globalThis.privateExecuted=true</script>';
const code='// SYNTHETIC source only\nconst example = "</textarea><script>globalThis.privateExecuted=true</script>";\n';
const packet={schemaVersion:2,kind:'jira-trim-session',privacy:'local-opt-in-comments-and-script-sources',build:{manifestVersion:'0.0.0-test',diagnosticVersion:2},measurement:{elapsedMs:1200,durationLimitMs:30000,reason:'user',trim:{},pagePerformance:{}},annotations:{consent:true,markRevision:2,consentRevision:1,marks:[{id:1,intent:'behavior',comment,phase:'post-recording',tMs:1200,structure:{}},{id:2,intent:'gap',comment:'Второй синтетический комментарий\n  Отступ после скрытия',phase:'recording',tMs:900,structure:{}}]},instrumentation:{legacySampling:{},targetSnapshots:{}},sourceCapture:{phase:'post-recording',state:'complete',items:[{id:1,code,bytes:Buffer.byteLength(code),links:[{markId:1,kind:'direct',depth:0,event:'click',line:1,column:0}]}],omissions:[]}};
const serialized=' \n'+JSON.stringify(packet,null,2)+'\n  ';
let context,dir,base,launchOptions,clockSequence=0;
const ownedContexts=new Set();
const setupBudgetMs=15000,clockBootstrapMs=60000;
function trackContext(owned){
  ownedContexts.add(owned);
  owned.on('close',()=>ownedContexts.delete(owned));
  return owned;
}
async function closeContext(owned){await owned.close();ownedContexts.delete(owned);}
async function cleanupFixture(){
  // A failed close must not prevent any other owned context's close attempt.
  const results=await Promise.allSettled([...ownedContexts].map(async owned=>closeContext(owned)));
  const errors=results.filter(result=>result.status==='rejected').map(result=>result.reason);
  try {if(dir)await fs.rm(dir,{recursive:true,force:true});}catch(error){errors.push(error);}
  if(errors.length)throw new AggregateError(errors,'Review fixture cleanup failed');
}
before(async()=>{
  dir=await fs.mkdtemp(path.join(process.env.TMPDIR||os.tmpdir(),'trim-review-'));
  try {
    for(const name of ['diagnostics-review.html','diagnostics-review.js','diagnostics-review.css','pages.css']) {
      try {await fs.copyFile(path.join(root,'extension',name),path.join(dir,name));} catch(error) {if(error.code!=='ENOENT')throw error;}
    }
    await fs.writeFile(path.join(dir,'manifest.json'),JSON.stringify({manifest_version:3,name:'SYNTHETIC review fixture — mocked authority',version:'1.0',background:{service_worker:'fixture-worker.js'}}));
    await fs.writeFile(path.join(dir,'fixture-worker.js'),'chrome.runtime.onInstalled.addListener(()=>{});');
    const executablePath=process.env.CHROMIUM_PATH||process.env.CHROME_PATH;
    launchOptions={headless:true,channel:'chromium',...(executablePath?{executablePath}:{}),args:[`--disable-extensions-except=${dir}`,`--load-extension=${dir}`],acceptDownloads:true};
    context=trackContext(await chromium.launchPersistentContext(path.join(dir,'profile'),launchOptions));
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker',{timeout:15000});
    base=`chrome-extension://${new URL(worker.url()).host}/diagnostics-review.html`;
  } catch(error) {
    try {await cleanupFixture();}catch(cleanupError){throw new AggregateError([error,cleanupError],'Review fixture setup and cleanup failed');}
    throw error;
  }
});
after(cleanupFixture);
async function open(options={}) {
  // Playwright's clock is context-wide: never install it on the shared context.
  const isolated=options.clock?trackContext(await chromium.launchPersistentContext(path.join(dir,'clock-profile-'+(++clockSequence)),launchOptions)):null;
  let page,timer;
  try {
    return await Promise.race([
      (async()=>{
        page=await (isolated||context).newPage();
        if(isolated){const close=page.close.bind(page);page.close=async()=>{try{await close();}finally{await closeContext(isolated);}};}
        return initializeReviewPage(page,options);
      })(),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(`Review page setup exceeded ${setupBudgetMs} ms`)),setupBudgetMs);})
    ]);
  } catch(error) {
    // Callers cannot clean up a page that open() never returned. Keep failed
    // closes registered so file teardown is a secondary safety net.
    try {if(isolated)await closeContext(isolated);else await page?.close();}
    catch(cleanupError){throw new AggregateError([error,cleanupError],'Review page setup and cleanup failed');}
    throw error;
  } finally {clearTimeout(timer);}
}
async function initializeReviewPage(page,options){
  page.on('pageerror',error=>console.error('Fixture page error:',error.message));
  await page.addInitScript(({token,capture,serialized,options})=>{
    const native=globalThis.chrome;
    const id=native.runtime.id;
    const getURL=native.runtime.getURL.bind(native.runtime);
    const events={};
    const event=name=>events[name]={listeners:[],addListener(fn){this.listeners.push(fn);},removeListener(fn){this.listeners=this.listeners.filter(item=>item!==fn);}};
    const calls=[];const pending={};
    let cache=serialized;
    const reply={ok:true,protocolVersion:2,configVersion:2};
    const read={...reply,artifactToken:token,capture,ownerTabId:17,serialized,...options.read};
    if(options.omitConfig)delete read.configVersion;
    if(options.oversize){const huge=JSON.parse(serialized);huge.annotations.marks[0].comment='я'.repeat(6000001);read.serialized=JSON.stringify(huge);}
    globalThis.fixture={calls,events,reply,read,pending,created:[],revoked:[],emit(name,...args){events[name].listeners.slice().forEach(fn=>fn(...args));},resolve(op,value){pending[op]?.(value||reply);},cache:()=>cache};
    const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);
    URL.createObjectURL=value=>{const url=create(value);fixture.created.push(url);return url;};
    URL.revokeObjectURL=url=>{fixture.revoked.push(url);revoke(url);};
    Object.assign(globalThis.chrome,{runtime:{id,getURL,onMessage:event('message'),sendMessage(message){
      calls.push(message);const op=message.type.replace('JIRA_TRIM_SESSION_','');
      if(options.hold===op)return new Promise(resolve=>{pending[op]=resolve;});
      if(options.fail===op)return Promise.resolve({...reply,ok:false,code:options.failCode||'RESTART_REQUIRED',error:'PRIVATE_ERROR_CANARY'});
      if(op==='READ_REVIEW'){
        if(options.weakRead){const transient={...read};fixture.readRef=new WeakRef(transient);return Promise.resolve(transient);}
        return Promise.resolve(read);
      }
      if(op==='READ_ACK')cache=null;
      return Promise.resolve(reply);
    }},tabs:{onUpdated:event('updated'),onRemoved:event('removed'),async getCurrent(){return {id:99};},async remove(id){fixture.removed=id;}},permissions:{onRemoved:event('permission')},storage:{onChanged:event('storage')}});
    document.addEventListener('DOMContentLoaded',()=>{
      const label=document.createElement('p');label.textContent='SYNTHETIC FIXTURE · MOCKED AUTHORIZATION · NOT JIRA';
      label.style.cssText='background:#fff0b3;color:#172b4d;padding:8px;text-align:center;margin:0;font:13px system-ui';
      document.body.prepend(label);
    });
  },{token,capture,serialized:options.serialized??serialized,options});
  if(options.clock){
    // install() starts a running clock. Pause safely in the future BEFORE any
    // review navigation creates the production 20 s / five-minute timers.
    // A real-wall deadline smaller than the gap bounds bootstrap, not behavior.
    await page.clock.install({time:0});await page.clock.pauseAt(clockBootstrapMs);
  }
  await page.goto(base+(options.query??'?id='+token));
  return page;
}
async function ready(page){await expect(page.locator('#download')).toBeEnabled();}
async function clear(page){await expect(page.locator('#download')).toBeDisabled();assert.deepEqual(await page.locator('textarea').evaluateAll(nodes=>nodes.map(node=>node.value).filter(Boolean)),[]);}

test('real Chrome harness: portable browser selection reaches an extension review',async()=>{
  const expected=process.env.CHROMIUM_PATH||process.env.CHROME_PATH;
  assert.equal(launchOptions.executablePath,expected,'CHROMIUM_PATH wins over the legacy alias; no override delegates to Playwright');
  assert.equal(Object.hasOwn(launchOptions,'executablePath'),!!expected,'the default must not pin a host-specific executable');
  assert.equal(launchOptions.channel,'chromium','MV3 requires full Chromium, not headless shell');
  const page=await open();
  try {await ready(page);assert.equal(new URL(page.url()).protocol,'chrome-extension:');}
  finally {await page.close();}
});

test('real Chrome computed status colors: loading, Ready and closed are neutral; errors remain readable',async()=>{
  const page=await open({hold:'READ_REVIEW'});
  const color=()=>page.locator('#status').evaluate(node=>getComputedStyle(node).color);
  try {
    await page.waitForFunction(()=>!!fixture.pending.READ_REVIEW);
    await expect(page.locator('#status')).toHaveText('Loading private review…');
    const neutral=await page.locator('main').evaluate(node=>getComputedStyle(node).color);
    assert.equal(await color(),neutral,'loading must not inherit the shared error color');
    await page.evaluate(()=>fixture.resolve('READ_REVIEW',fixture.read));await ready(page);
    await expect(page.locator('#status')).toContainText('Ready for private review');
    assert.equal(await color(),neutral,'Ready is not an error');
    await page.locator('#close').click();await clear(page);
    await expect(page.locator('#status')).toContainText('Review closed');
    assert.equal(await color(),neutral,'closed is not an error');
  }finally{await page.close();}
  const failed=await open({fail:'READ_REVIEW'});
  try {
    await expect(failed.locator('#status')).toContainText('background service restarted');await clear(failed);
    assert.equal(await failed.locator('#status').evaluate(node=>getComputedStyle(node).color),'rgb(174, 42, 25)','explicit errors retain the readable Settings error color');
    await failed.locator('#close').click();
    await expect(failed.locator('#status')).toContainText('Review closed');
    assert.equal(await failed.locator('#status').evaluate(node=>getComputedStyle(node).color),'rgb(23, 43, 77)','closing a failed review clears error styling');
  }finally{await failed.close();}
});

test('synthetic implemented UI screenshots: Settings styles and 320 px containment',async()=>{
  const page=await open();
  try {
    await ready(page);
    const output=path.join(root,'test-results','diagnostics-review');await fs.mkdir(output,{recursive:true});
    for(const [name,width] of [['desktop',1100],['mobile',320]]){
      await page.setViewportSize({width,height:900});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      assert.equal(await page.locator('textarea').evaluateAll(nodes=>nodes.every(node=>node.getBoundingClientRect().right<=innerWidth && node.getBoundingClientRect().left>=0)),true);
      const styles=await page.locator('h2').first().evaluate(node=>({font:getComputedStyle(node).fontSize,color:getComputedStyle(node).color}));
      assert.deepEqual(styles,{font:'19px',color:'rgb(23, 43, 77)'});
      await page.screenshot({path:path.join(output,name+'.png'),fullPage:true});
    }
  }finally{await page.close();}
});

test('mocked authority: nonliteral artifact URLs fail closed without any data calls',async t=>{
  const queries=['','?id='+token.toUpperCase(),'?id='+token.slice(1),'?id='+token+'0','?id=%61'+token.slice(1),'?id='+token+'&extra=1','?id='+token+'&id='+token,'?id='+token+'#','?id='+token+'#fragment','?%69d='+token,'?id='+token+'%00'];
  for(const query of queries)await t.test(query||'missing query',async()=>{
    const page=await open({query});
    try {await clear(page);await expect(page.locator('#status')).toContainText('unavailable');assert.deepEqual(await page.evaluate(()=>fixture.calls),[]);}finally{await page.close();}
  });
});

test('mocked authority: malformed envelopes, capture tuples and oversized UTF-8 artifacts are rejected',async t=>{
  const missing={...capture};delete missing.markRevision;
  const variants=[{read:{protocolVersion:1}},{omitConfig:true},{read:{ok:false,error:'PRIVATE_ERROR_CANARY'}},{read:{artifactToken:'d'.repeat(32)}},{read:{ownerTabId:'17'}},{read:{capture:missing}},{read:{capture:{...capture,legacyTarget:{id:1}}}},{read:{capture:{...capture,navigationEpoch:-1}}},{read:{capture:{...capture,documentToken:'B'.repeat(32)}}},{read:{serialized:'not json'}},{read:{serialized:'{}'}},{oversize:true}];
  for(const [index,options] of variants.entries())await t.test('invalid READ '+index,async()=>{
    const page=await open(options);
    try {
      await expect(page.locator('#status')).toContainText('unavailable');await clear(page);
      assert.equal((await page.locator('body').textContent()).includes('PRIVATE_ERROR_CANARY'),false);
      const calls=await page.evaluate(()=>fixture.calls.map(call=>call.type));
      assert.equal(calls.filter(type=>type==='JIRA_TRIM_SESSION_READ_REVIEW').length,1);
      assert.equal(calls.includes('JIRA_TRIM_SESSION_READ_ACK'),false);
    } finally {await page.close();}
  });
});

test('mocked native lifecycle: owner navigation, tab removal, revocation and configuration changes beat held download fences',async t=>{
  for(const event of ['loading','url','removed','permission','config'])await t.test(event,async()=>{
    const page=await open({hold:'DOWNLOAD_FENCE'});const downloads=[];page.on('download',value=>downloads.push(value));
    try {
      await ready(page);await page.locator('#download').click();await page.waitForFunction(()=>!!fixture.pending.DOWNLOAD_FENCE);
      await page.evaluate(event=>{
        if(event==='loading')fixture.emit('updated',17,{status:'loading'});
        if(event==='url')fixture.emit('updated',17,{url:'https://synthetic.invalid/next'});
        if(event==='removed')fixture.emit('removed',17);
        if(event==='permission')fixture.emit('permission',{});
        if(event==='config')fixture.emit('storage',{jiraTrimConfig:{newValue:{}}},'local');
      },event);
      await clear(page);await page.evaluate(()=>fixture.resolve('DOWNLOAD_FENCE'));
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
      await clear(page);assert.equal(downloads.length,0);assert.deepEqual(await page.evaluate(()=>fixture.created),[]);
      assert.equal(await page.evaluate(()=>Object.values(fixture.events).reduce((sum,event)=>sum+event.listeners.length,0)),0);
    }finally{await page.close();}
  });
});

test('mocked authority: READ, ACK and download failures clear the review and never recover old handles',async t=>{
  for(const fail of ['READ_REVIEW','READ_ACK','DOWNLOAD_FENCE'])await t.test(fail,async()=>{
    const page=await open({fail});const downloads=[];page.on('download',value=>downloads.push(value));
    try {
      if(fail==='DOWNLOAD_FENCE'){await ready(page);await page.locator('#download').click();}
      await expect(page.locator('#status')).toContainText('background service restarted');await clear(page);
      assert.equal((await page.locator('body').textContent()).includes('PRIVATE_ERROR_CANARY'),false);
      assert.equal(downloads.length,0);assert.deepEqual(await page.evaluate(()=>fixture.created),[]);
      assert.equal(await page.evaluate(()=>fixture.calls.filter(call=>call.type==='JIRA_TRIM_SESSION_READ_REVIEW').length),1);
    }finally{await page.close();}
  });
});

test('mocked authority: source states are explicit, unknown source fields stay out of structured previews',async t=>{
  const states={'not-requested':'Not requested',complete:'Complete',partial:'Partial',unavailable:'Unavailable','none-found':'None found',future:'Unavailable'};
  for(const [state,label] of Object.entries(states))await t.test(state,async()=>{
    const sample=JSON.parse(serialized);sample.sourceCapture.state=state;
    if(state!=='complete' && state!=='partial' && state!=='future')sample.sourceCapture.items=[];
    if(state==='partial')sample.sourceCapture.omissions=[{code:'SOURCE_TOO_LARGE'}];
    if(state==='future'){sample.sourceCapture.phase='future-phase';sample.sourceCapture.omissions=[{code:'FUTURE_OMISSION'}];}
    if(state==='not-requested'){sample.annotations.marks=[];sample.annotations.consent=false;}
    sample.sourceCapture.futurePrivateField='SYNTHETIC_UNKNOWN_FIELD';
    const exact=JSON.stringify(sample);const page=await open({serialized:exact});
    try {
      await ready(page);await expect(page.locator('#source-summary')).toContainText(label);
      assert.equal(await page.locator('#exact-json').inputValue(),exact);
      assert.equal((await page.locator('#sources').textContent()).includes('SYNTHETIC_UNKNOWN_FIELD'),false);
      assert.equal(await page.locator('[data-source]').count(),state==='complete'||state==='partial'?1:0);
      if(state==='future'){
        await expect(page.locator('#source-summary')).toContainText('Files: unavailable');
        await expect(page.locator('#source-summary')).toContainText('Reported omissions: unavailable');
        await expect(page.locator('#source-summary')).toContainText('Collection phase: unavailable');
      }
      if(state==='partial')await expect(page.locator('#source-summary')).toContainText('Reported omissions: 1');
      if(state==='not-requested'){await expect(page.locator('#comments-summary')).toContainText('No marked targets');await expect(page.locator('#capture-summary')).toContainText('Target count: 0');}
    }finally{await page.close();}
  });
});

test('mocked authority: held ACK cannot retain the private READ response object after cleanup',async()=>{
  const page=await open({hold:'READ_ACK',weakRead:true});
  const cdp=await context.newCDPSession(page);
  try {
    await page.waitForFunction(()=>!!fixture.pending.READ_ACK);
    await page.locator('#close').click();await clear(page);
    await cdp.send('HeapProfiler.collectGarbage');await cdp.send('HeapProfiler.collectGarbage');
    assert.equal(await page.evaluate(()=>fixture.readRef.deref()===undefined),true);
  } finally {await cdp.detach();await page.close();}
});

test('mocked authority: locally failed anchor creation still revokes its Blob and clears private bytes',async()=>{
  const page=await open();const downloads=[];page.on('download',value=>downloads.push(value));
  try {
    await ready(page);
    await page.evaluate(()=>{
      const create=document.createElement.bind(document);
      document.createElement=(name,...args)=>{if(name==='a')throw new Error('PRIVATE_LOCAL_ERROR');return create(name,...args);};
    });
    await page.locator('#download').click();await clear(page);
    const urls=await page.evaluate(()=>({created:fixture.created,revoked:fixture.revoked}));
    assert.equal(urls.created.length,1);assert.deepEqual(urls.revoked,urls.created);
    assert.equal(downloads.length,0);
    assert.equal((await page.locator('body').textContent()).includes('PRIVATE_LOCAL_ERROR'),false);
  } finally {await page.close();}
});

test('mocked authority with fake clock: production 20 s heartbeat, five-minute expiry and restart fail closed',async t=>{
  await t.test('bounded heartbeat and expiry',async()=>{
    const page=await open({clock:true});
    const pings=()=>page.evaluate(()=>fixture.calls.filter(call=>call.type==='JIRA_TRIM_SESSION_REVIEW_PING'));
    try {
      await ready(page);await page.clock.runFor(19999);assert.equal((await pings()).length,0);
      await page.clock.runFor(1);assert.deepEqual(await pings(),[{type:'JIRA_TRIM_SESSION_REVIEW_PING',protocolVersion:2,artifactToken:token,capture}]);
      await page.clock.runFor(279999);await ready(page);
      await page.clock.runFor(1);await clear(page);
      assert.equal((await pings()).length,Math.floor((300000-1)/20000));
      const count=await page.evaluate(()=>fixture.calls.length);
      await page.clock.runFor(600000);assert.equal(await page.evaluate(()=>fixture.calls.length),count);
    } finally {try {await page.clock.resume();}finally{await page.close();}}
  });
  await t.test('no idle pings or overlapping held pings; close cancels all future authority work',async()=>{
    const idle=await open({clock:true,hold:'READ_REVIEW'});
    try {
      await idle.waitForFunction(()=>!!fixture.pending.READ_REVIEW);
      await idle.clock.runFor(60000);
      assert.equal(await idle.evaluate(()=>fixture.calls.filter(call=>call.type==='JIRA_TRIM_SESSION_REVIEW_PING').length),0);
      await idle.locator('#close').click();
      await idle.evaluate(()=>fixture.resolve('READ_REVIEW',fixture.read));await clear(idle);
      await idle.clock.runFor(300000);
      assert.equal(await idle.evaluate(()=>fixture.calls.filter(call=>call.type==='JIRA_TRIM_SESSION_REVIEW_PING').length),0);
    } finally {await idle.close();}
    const held=await open({clock:true,hold:'REVIEW_PING'});
    try {
      await ready(held);await held.clock.runFor(60000);
      assert.equal(await held.evaluate(()=>fixture.calls.filter(call=>call.type==='JIRA_TRIM_SESSION_REVIEW_PING').length),1);
      await held.locator('#close').click();await clear(held);
      await held.evaluate(()=>fixture.resolve('REVIEW_PING'));
      const count=await held.evaluate(()=>fixture.calls.length);
      await held.clock.runFor(600000);await clear(held);
      assert.equal(await held.evaluate(()=>fixture.calls.length),count);
    }finally{await held.close();}
  });
  await t.test('worker restart never recovers from held review handle',async()=>{
    const page=await open({clock:true,fail:'REVIEW_PING'});
    try {
      await ready(page);await page.clock.runFor(20000);await clear(page);
      await expect(page.locator('#status')).toContainText('background service restarted');
      assert.equal((await page.locator('body').textContent()).includes('PRIVATE_ERROR_CANARY'),false);
      await page.clock.runFor(600000);
      assert.equal(await page.evaluate(()=>fixture.calls.filter(call=>call.type==='JIRA_TRIM_SESSION_READ_REVIEW').length),1);
      assert.equal(await page.evaluate(()=>fixture.calls.filter(call=>call.type==='JIRA_TRIM_SESSION_REVIEW_PING').length),1);
    } finally {try {await page.clock.resume();}finally{await page.close();}}
  });
});

test('mocked authority: held READ, ACK and download fence cannot revive a closed review',async t=>{
  for(const hold of ['READ_REVIEW','READ_ACK','DOWNLOAD_FENCE'])for(const action of ['close','pagehide'])await t.test(hold+' / '+action,async()=>{
    const page=await open({hold});const downloads=[];page.on('download',value=>downloads.push(value));
    try {
      if(hold==='DOWNLOAD_FENCE') {await ready(page);await page.locator('#download').click();}
      await page.waitForFunction(op=>!!fixture.pending[op],hold);
      if(action==='close')await page.locator('#close').click();
      else await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
      await clear(page);
      await page.evaluate(op=>fixture.resolve(op,op==='READ_REVIEW'?fixture.read:fixture.reply),hold);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      await clear(page);
      assert.equal(downloads.length,0);
      assert.deepEqual(await page.evaluate(()=>fixture.created),[]);
      assert.equal(await page.evaluate(()=>Object.values(fixture.events).reduce((sum,event)=>sum+event.listeners.length,0)),0);
      if(action==='close')assert.equal(await page.evaluate(()=>fixture.removed),99);
      const calls=await page.evaluate(()=>fixture.calls.map(call=>call.type));
      assert.equal(calls.filter(type=>type==='JIRA_TRIM_SESSION_READ_REVIEW').length,1);
      if(hold==='READ_REVIEW')assert.equal(calls.includes('JIRA_TRIM_SESSION_READ_ACK'),false);
    } finally {await page.close();}
  });
});

test('mocked native events: only own background and artifact invalidate; cleanup releases every private preview',async()=>{
  const page=await open();
  try {
    await ready(page);
    await page.evaluate(({token})=>{
      const message={type:'JIRA_TRIM_SESSION_INVALIDATED',protocolVersion:2,artifactToken:token};
      const sender={id:chrome.runtime.id,url:chrome.runtime.getURL('background.js')};
      fixture.emit('message',message,{...sender,id:'foreign'});
      fixture.emit('message',message,{...sender,url:'https://synthetic.invalid/'});
      fixture.emit('message',message,{...sender,url:sender.url+'?spoof=1'});
      fixture.emit('message',{...message,artifactToken:'d'.repeat(32)},sender);
      fixture.emit('updated',123,{status:'loading',url:'https://synthetic.invalid/other'});
      fixture.emit('removed',123);
      fixture.emit('storage',{unrelated:{newValue:1}},'local');
      fixture.emit('storage',{jiraTrimConfig:{}},'session');
    },{token});
    await ready(page);
    await page.evaluate(({token})=>fixture.emit('message',{type:'JIRA_TRIM_SESSION_INVALIDATED',protocolVersion:2,artifactToken:token},{id:chrome.runtime.id,url:chrome.runtime.getURL('background.js')}),{token});
    await clear(page);
    assert.equal(await page.locator('#comments').textContent(),'');
    assert.equal(await page.locator('#sources').textContent(),'');
    assert.equal(await page.locator('#capture-summary').textContent(),'');
    assert.equal(await page.evaluate(()=>Object.values(fixture.events).reduce((sum,event)=>sum+event.listeners.length,0)),0);
    const close=await page.evaluate(()=>fixture.calls.find(call=>call.type==='JIRA_TRIM_SESSION_REVIEW_CLOSE'));
    assert.deepEqual(close,{type:'JIRA_TRIM_SESSION_REVIEW_CLOSE',protocolVersion:2,artifactToken:token,capture});
  } finally {await page.close();}
});

test('mocked authority: private exact review, ACK cache release and explicit same-byte Blob download',async()=>{
  const page=await open();const downloads=[];page.on('download',download=>downloads.push(download));
  try {
    await ready(page);
    assert.equal(await page.locator('#exact-json').inputValue(),serialized);
    assert.equal(await page.locator('[data-comment]').first().inputValue(),comment);
    assert.equal(await page.locator('[data-comment]').nth(1).inputValue(),packet.annotations.marks[1].comment);
    await expect(page.locator('label[for="comment-0"]')).toContainText('Other requested behavior');
    await expect(page.locator('label[for="comment-1"]')).toContainText('Extra space after hiding');
    assert.equal(await page.locator('[data-source]').inputValue(),code);
    assert.equal(await page.evaluate(()=>globalThis.privateExecuted),undefined);
    assert.equal(await page.evaluate(()=>fixture.cache()),null);
    assert.equal(downloads.length,0);
    await page.evaluate(()=>document.getElementById('download').click());
    assert.equal(await page.evaluate(()=>fixture.calls.some(call=>call.type==='JIRA_TRIM_SESSION_DOWNLOAD_FENCE')),false);
    assert.equal(await page.locator('script').count(),1);
    assert.equal(await page.locator('script:not([src])').count(),0);
    assert.equal(await page.locator('textarea:not([readonly])').count(),0);
    await page.locator('#exact-json').evaluate(node=>node.value='MUTATED DOM PREVIEW');
    const download=page.waitForEvent('download');await page.locator('#download').click();
    const file=await download;assert.equal(file.suggestedFilename(),'jira-trim-session-diagnostics.json');
    const bytes=await fs.readFile(await file.path());assert.deepEqual(bytes,Buffer.from(serialized));assert.deepEqual(JSON.parse(bytes),packet);
    assert.equal(await page.evaluate(()=>globalThis.privateExecuted),undefined);
    const urls=await page.evaluate(()=>({created:fixture.created,revoked:fixture.revoked}));assert.equal(urls.created.length,1);assert.deepEqual(urls.revoked,urls.created);
    const calls=await page.evaluate(()=>fixture.calls);
    assert.deepEqual(calls.map(call=>call.type),['JIRA_TRIM_SESSION_READ_REVIEW','JIRA_TRIM_SESSION_READ_ACK','JIRA_TRIM_SESSION_DOWNLOAD_FENCE']);
    assert.deepEqual(calls[0],{type:'JIRA_TRIM_SESSION_READ_REVIEW',protocolVersion:2,artifactToken:token});
    for(const call of calls.slice(1))assert.deepEqual(call,{type:call.type,protocolVersion:2,artifactToken:token,capture});
  } finally {await page.close();}
});
