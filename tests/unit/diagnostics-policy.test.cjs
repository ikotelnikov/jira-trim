'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const file=path.resolve(__dirname,'../../extension/diagnostics-policy.js');
const Policy=fs.existsSync(file)?require(file):{};
require('../../extension/core.js');
require('../../extension/diagnostics-performance.js');
require('../../extension/diagnostics-targets.js');

test('enhanced diagnostics preserves an explicitly authored multiline comment literally',()=>{
  assert.equal(typeof Policy.comment,'function','Enhanced diagnostic comment policy is missing.');
  const value='  хочу чтобы поле всегда открывалось сразу развернутым\nDo not execute <script>anything()</script>  ';
  assert.equal(Policy.comment(value),value);
});

test('enhanced diagnostics refuses non-text comments instead of coercing or copying objects',()=>{
  for(const value of [null,undefined,123,true,{},['text']])assert.throws(()=>Policy.comment(value),{name:'TypeError'});
  assert.equal(Policy.comment(''),'');
});

test('enhanced diagnostics rejects over-budget comments without silently truncating them',()=>{
  assert.equal(Policy.comment('я'.repeat(2000)),'я'.repeat(2000));
  assert.throws(()=>Policy.comment('a'.repeat(2001)),{name:'RangeError'});
  assert.equal(Policy.comment('界'.repeat(2000)),'界'.repeat(2000));
  assert.throws(()=>Policy.comment('😀'.repeat(1501)),{name:'RangeError'});
  assert.equal(Policy.comment('😀'.repeat(1500)),'😀'.repeat(1500));
});

test('enhanced diagnostics rejects malformed Unicode and binary controls rather than altering the comment',()=>{
  for(const value of ['\u0000','x\u0007y','x\u007fy','\uD800','\uDC00','x\uD800y'])assert.throws(()=>Policy.comment(value),{name:'TypeError'});
  assert.equal(Policy.comment('a\tb\r\nc\n😀'),'a\tb\r\nc\n😀');
});

test('enhanced base report reconstructs numeric telemetry without accepting caller-supplied scripts or unconsented marks',()=>{
  assert.equal(typeof Policy.base,'function','Enhanced base-report policy is missing.');
  const raw={elapsedMs:50,reason:'manual',private:'PRIVATE_PAGE_CANARY',url:'https://PRIVATE.example/PRIVATE_KEY',
    trim:{elapsedMs:50,reason:'manual',state:{allowed:true,mode:'compact'},stats:{applies:2},secret:'PRIVATE_PAGE_CANARY'},
    pagePerformance:{state:'stopped',support:{longtask:true},longTasks:{count:1,totalMs:60,maxMs:60},name:'PRIVATE_PAGE_CANARY'},
    annotations:{consent:false,markRevision:3,consentRevision:2,marks:[{id:1,comment:'PRIVATE_PAGE_CANARY'}]},
    scripts:[{code:'CALLER_SCRIPT_MUST_NOT_ENTER_REPORT'}],sourceCapture:{items:[{code:'CALLER_SCRIPT_MUST_NOT_ENTER_REPORT'}]}};
  const report=Policy.base(raw,{manifestVersion:'0.5.0'});
  assert.equal(report.schemaVersion,2);
  assert.equal(report.privacy,'local-opt-in-comments-and-script-sources');
  assert.equal(report.build.manifestVersion,'0.5.0');
  assert.equal(report.measurement.elapsedMs,50);
  assert.equal(report.measurement.trim.schemaVersion,1);
  assert.equal(report.measurement.trim.stats.applies,2);
  assert.equal(report.measurement.pagePerformance.longTasks.count,1);
  assert.equal(report.measurement.pagePerformance.resources,null);
  assert.equal(report.annotations.consent,false);
  assert.deepEqual(report.annotations.marks,[]);
  assert.equal(report.sourceCapture.state,'not-requested');
  assert.equal(JSON.stringify(report).includes('PRIVATE'),false);
  assert.equal(JSON.stringify(report).includes('CALLER_SCRIPT'),false);
  assert.equal(raw.annotations.marks.length,1,'policy does not mutate the producer');
});

test('enhanced report distinguishes measured legacy and snapshot callback costs from performance observer cost',()=>{
  const report=Policy.base({instrumentation:{
    legacySampling:{count:2,totalMs:8,maxMs:5,label:'PRIVATE_COST_CANARY'},
    targetSnapshots:{count:1,totalMs:0.4,maxMs:0.4,secret:'PRIVATE_COST_CANARY'}},
    pagePerformance:{collectionWorkMs:1.2}});
  assert.deepEqual(report.instrumentation.legacySampling,{count:2,totalMs:8,maxMs:5});
  assert.deepEqual(report.instrumentation.targetSnapshots,{count:1,totalMs:0.4,maxMs:0.4});
  assert.equal(report.measurement.pagePerformance.collectionWorkMs,1.2);
  assert.equal(JSON.stringify(report).includes('PRIVATE_COST'),false);
  assert.equal(Policy.base({}).instrumentation.legacySampling,null,'absent cost is unavailable, not observed zero');
});

test('enhanced report preserves each consented comment and closed native structure without copying page values',()=>{
  const first='  хочу чтобы поле всегда открывалось сразу развернутым\n<script>COMMENT_LITERAL()</script>  ';
  const raw={annotations:{consent:true,markRevision:7,consentRevision:1,marks:[
    {id:1,intent:'behavior',comment:first,phase:'post-recording',tMs:45000,private:'PRIVATE_PAGE_CANARY',structure:{sourceStatus:'available',nodes:[{tag:'button',relation:'target',fieldKey:'customfield_000123',flags:{ariaExpanded:'false'},text:'PRIVATE_PAGE_CANARY',attributes:{value:'PRIVATE_PAGE_CANARY'}}]}},
    {id:2,intent:'empty',comment:'Different comment',phase:'recording',tMs:200,structure:{sourceStatus:'stale',nodes:[{tag:'input',relation:'target',fieldType:'text',value:'PRIVATE_PAGE_CANARY'}]}},
    {id:1,intent:'gap',comment:'PRIVATE_DUPLICATE'},
    {id:3,intent:'gap',comment:{private:'PRIVATE_COMMENT_OBJECT'}},
    {id:4,intent:'PRIVATE_INTENT',comment:'PRIVATE_UNSUPPORTED'}
  ]}};
  const report=Policy.base(raw);
  assert.deepEqual(report.annotations.marks.map(mark=>mark.id),[1,2]);
  assert.equal(report.annotations.marks[0].comment,first);
  assert.equal(report.annotations.marks[1].comment,'Different comment');
  assert.equal(report.annotations.marks[0].phase,'post-recording');
  assert.equal(report.annotations.marks[0].tMs,45000);
  assert.equal(report.annotations.marks[0].structure.nodes[0].fieldKey,'customfield_000123');
  assert.equal(report.annotations.marks[1].structure.sourceStatus,'stale');
  assert.equal(report.annotations.markRevision,7);
  assert.equal(report.annotations.consentRevision,1);
  assert.equal(JSON.stringify(report).includes('PRIVATE_PAGE'),false);
  assert.ok(JSON.stringify(report).includes('COMMENT_LITERAL'));
});

test('closed enhanced base can be censored again without losing measured data or trusting packet sources',()=>{
  const metadata={manifestVersion:'0.5.0'};
  const once=Policy.base({elapsedMs:50,reason:'manual',trim:{elapsedMs:50,reason:'manual',stats:{applies:2}},
    pagePerformance:{elapsedMs:50,state:'stopped',support:{longtask:true},longTasks:{count:1,totalMs:60,maxMs:60}},
    annotations:{consent:true,markRevision:1,consentRevision:1,marks:[{id:1,intent:'gap',comment:'Literal note',phase:'recording',tMs:20,structure:{nodes:[{tag:'div',relation:'target'}]}},{id:2,intent:'BAD',comment:''}]}
  },metadata);
  const injected={...once,sourceCapture:{items:[{code:'CALLER_SCRIPT_MUST_NOT_ENTER_REPORT'}]}};
  const twice=Policy.base(injected,metadata);
  assert.deepEqual(twice,once);
});

test('MOCKED trusted collector: assembly includes only complete linked source and literal comments in one bounded JSON artifact',()=>{
  assert.equal(typeof Policy.assemble,'function','Enhanced source assembly is missing.');
  const metadata={manifestVersion:'0.5.0'};
  const data=Policy.base({elapsedMs:50,reason:'manual',annotations:{consent:true,markRevision:1,consentRevision:1,marks:[{id:1,intent:'behavior',comment:'  Русский комментарий\nKeep expanded  ',phase:'post-recording',tMs:100,structure:{nodes:[{tag:'button',relation:'target'}]}}]}},metadata);
  const code="function toggle(){ /* <script>INERT_SOURCE_LITERAL</script> */ }\n";
  const source={ok:true,phase:'post-recording',durationMs:12,items:[{id:1,code,bytes:999,private:'PRIVATE_SOURCE_METADATA',url:'https://PRIVATE.example/secret.js',links:[{markId:1,kind:'target',depth:0,event:'click',line:1,column:2,description:'PRIVATE_SOURCE_METADATA'}]}],omissions:[],truncated:false};
  const serialized=Policy.assemble(data,source,metadata),packet=JSON.parse(serialized);
  assert.equal(packet.sourceCapture.state,'complete');
  assert.equal(packet.sourceCapture.items[0].code,code);
  assert.equal(packet.sourceCapture.items[0].bytes,Buffer.byteLength(code));
  assert.deepEqual(packet.sourceCapture.items[0].links,[{markId:1,kind:'target',depth:0,event:'click',line:1,column:2}]);
  assert.equal(packet.annotations.marks[0].comment,'  Русский комментарий\nKeep expanded  ');
  assert.equal(packet.measurement.elapsedMs,50);
  assert.equal(serialized.includes('PRIVATE'),false);
  assert.ok(Buffer.byteLength(serialized)<=12000000);
  assert.equal(source.items[0].bytes,999,'assembly must not mutate collector data');
});

test('MOCKED trusted collector: failures and omissions are typed, with no stale source or raw errors',()=>{
  const data=Policy.base({annotations:{consent:true,marks:[{id:1,intent:'gap',comment:'note',structure:{nodes:[]}}]}});
  const failed=JSON.parse(Policy.assemble(data,{ok:false,code:'PAUSED',phase:'post-recording',durationMs:12,items:[{id:1,code:'STALE_SOURCE_MUST_NOT_EXPORT'}],error:{message:'PRIVATE_ERROR_CANARY'}}));
  assert.equal(failed.sourceCapture.state,'unavailable');
  assert.equal(failed.sourceCapture.code,'PAUSED');
  assert.deepEqual(failed.sourceCapture.items,[]);
  assert.equal(JSON.stringify(failed).includes('PRIVATE'),false);
  assert.equal(JSON.stringify(failed).includes('STALE_SOURCE'),false);
  const fallback=JSON.parse(Policy.assemble(data,{status:'unavailable',omissions:[{code:'SOURCE_UNAVAILABLE'}]}));
  assert.equal(fallback.sourceCapture.state,'unavailable');
  assert.equal(fallback.sourceCapture.code,'SOURCE_UNAVAILABLE');
  const partial=JSON.parse(Policy.assemble(data,{ok:true,phase:'post-recording',items:[{id:1,code:'complete code',links:[{markId:1,kind:'document',depth:0,event:'PRIVATE_EVENT',line:1,column:0}]}],omissions:[{markId:1,reason:'FILE_LIMIT',private:'PRIVATE_OMISSION'},{markId:'PRIVATE_MARK',reason:'PRIVATE_REASON'}],truncated:true}));
  assert.equal(partial.sourceCapture.state,'partial');
  assert.equal(partial.sourceCapture.items[0].links[0].event,'other');
  assert.ok(partial.sourceCapture.omissions.some(item=>item.reason==='FILE_LIMIT'));
  assert.equal(JSON.stringify(partial).includes('PRIVATE'),false);
});

test('MOCKED trusted collector: source UTF-8 budgets omit whole files without renumbering or truncating code',()=>{
  const data=Policy.base({annotations:{consent:true,marks:[{id:1,intent:'gap',comment:'note',structure:{nodes:[]}}]}});
  const link={markId:1,kind:'target',depth:0,event:'click',line:0,column:0};
  const code='a'.repeat(3900000);
  const packet=JSON.parse(Policy.assemble(data,{ok:true,phase:'post-recording',items:[
    {id:1,code:'a'.repeat(4000001),links:[link]},
    {id:2,code:'界'.repeat(1400000),links:[link]},
    {id:3,code,links:[link]}, {id:4,code,links:[link]}, {id:5,code,links:[link]}
  ]}));
  assert.deepEqual(packet.sourceCapture.items.map(item=>item.id),[3,4]);
  assert.ok(packet.sourceCapture.items.every(item=>item.code===code),'included sources must remain complete');
  assert.ok(packet.sourceCapture.items.reduce((n,item)=>n+item.bytes,0)<=8000000);
  assert.equal(packet.sourceCapture.state,'partial');
  assert.ok(packet.sourceCapture.omissions.some(item=>item.reason==='SOURCE_TOO_LARGE'));
  assert.ok(packet.sourceCapture.omissions.some(item=>item.reason==='TOTAL_SOURCE_LIMIT'));
});

test('MOCKED trusted collector: encoded JSON ceiling omits whole escaped sources and preserves exact retained bytes',()=>{
  const data=Policy.base({annotations:{consent:true,marks:[{id:1,intent:'gap',comment:'note',structure:{nodes:[]}}]}});
  const code='"'.repeat(3900000),link={markId:1,kind:'target',depth:0,event:'click',line:0,column:0};
  const serialized=Policy.assemble(data,{ok:true,phase:'post-recording',items:[{id:1,code,links:[link]},{id:2,code,links:[link]}]});
  const packet=JSON.parse(serialized);
  assert.ok(Buffer.byteLength(serialized)<=12000000,'encoded packet must fit the declared transport ceiling');
  assert.deepEqual(packet.sourceCapture.items.map(item=>item.id),[1]);
  assert.ok(packet.sourceCapture.items[0].code===code,'never return a truncated source fragment');
  assert.equal(packet.sourceCapture.state,'partial');
  assert.ok(packet.sourceCapture.omissions.some(item=>item.reason==='ENCODED_PACKET_LIMIT'));
});

test('MOCKED trusted collector: malformed IDs and unlinked files stay omitted rather than looking complete',()=>{
  const data=Policy.base({annotations:{consent:true,marks:[{id:1,intent:'gap',comment:'note',structure:{nodes:[]}}]}});
  const valid={markId:1,kind:'target',depth:0,event:'click',line:0,column:0},foreign={...valid,markId:999};
  const packet=JSON.parse(Policy.assemble(data,{ok:true,phase:'post-recording',items:[
    {id:'1',code:'PRIVATE_MALFORMED_ID',links:[valid]},
    {id:2,code:'complete code',links:[valid,foreign]},
    {id:3,code:'PRIVATE_UNLINKED_FILE',links:[foreign]}
  ]}));
  assert.deepEqual(packet.sourceCapture.items.map(item=>item.id),[2]);
  assert.equal(packet.sourceCapture.items[0].links.length,1);
  assert.equal(packet.sourceCapture.state,'partial');
  assert.ok(packet.sourceCapture.omissions.some(item=>item.reason==='SOURCE_UNPROVEN'));
  assert.equal(JSON.stringify(packet).includes('PRIVATE'),false);
  const revoked=JSON.parse(Policy.assemble({...data,annotations:{consent:false,marks:[]}}, {ok:true,items:[{id:1,code:'REVOKED_CODE',links:[valid]}]}));
  assert.equal(revoked.sourceCapture.state,'not-requested');
  assert.deepEqual(revoked.sourceCapture.items,[]);
});

test('MOCKED trusted collector: global link and file ceilings remain visible in partial output',()=>{
  const data=Policy.base({annotations:{consent:true,marks:[{id:1,intent:'gap',comment:'note',structure:{nodes:[]}}]}});
  const links=Array.from({length:300},(_,line)=>({markId:1,kind:'target',depth:0,event:'click',line,column:0}));
  const packet=JSON.parse(Policy.assemble(data,{ok:true,phase:'post-recording',items:Array.from({length:9},(_,i)=>({id:i+1,code:'complete code',links}))}));
  assert.ok(packet.sourceCapture.items.length<=8);
  assert.ok(packet.sourceCapture.items.reduce((n,item)=>n+item.links.length,0)<=256);
  assert.equal(packet.sourceCapture.state,'partial');
  assert.ok(packet.sourceCapture.omissions.some(item=>item.reason==='LINK_LIMIT'));
  assert.ok(packet.sourceCapture.omissions.some(item=>item.reason==='FILE_LIMIT'));
});
