import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPersistentRun} from '../src/lib/persistent.js';
import {analyzeFrames,canReviewFrames,refineFilm,sampleTimes} from '../src/lib/codeVideo/review.js';

const model='gpt-6.2-sol';
const deep='deepseek-v4.1-flash';
const custom={mode:'own_key',endpoint:'https://example.org/v1',model:'example',apiKey:'sample-key'};
const project={prompt:'让海水流动',duration:10,fps:30,bpm:90,ratio:'9:16',music:'score',images:[],effort:'medium',source:'// 原片'};
const good='// 《大海》\n// @duration 12\nctx.fillRect(0,t,w,h);';
const bad='if (t>5) broken();';
const approval='PF_VIDEO_PASS';
const sheet='data:image/jpeg;base64,YWJj';
const ok=(reply,charge='0.1234')=>({status:'succeeded',reply,billing:{status:'settled',charged_credits:charge}});
const packed=source=>JSON.stringify({text:source,sources:[]});
const valid={usable:true,feedback:'样本均有运动'};

function setup(t,...responses){
  const calls=[],revisions=[],records=[];
  const controller=new AbortController();
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    calls.push({url,method:init.method,headers:init.headers,body:init.body&&JSON.parse(init.body)});
    const result=responses.shift();
    if(typeof result==='function')return result();
    return Response.json(result);
  });
  const run=createPersistentRun({budget:1});
  const refine=options=>refineFilm({
    run,model,project,signal:controller.signal,status:()=>{},stream:()=>{},
    checkpoint:value=>records.push(value),
    save:p=>revisions.push(p),
    inspect:async(p,signal,include)=>p.source===bad?{usable:false,feedback:'第 6 秒发生错误'}:{...valid,sheet:include?sheet:undefined},
    ...options,
  });
  return {calls,revisions,records,controller,run,refine};
}

test('frame sampling covers both ends, distinguishes fades from blank films, and leaves room for user images',()=>{
  const times=sampleTimes(project);
  assert.equal(times.length,6);
  assert.equal(times[0],0);
  assert.equal(times.at(-1),299/30);
  const black=Uint8ClampedArray.of(0,0,0,255,0,0,0,255);
  const colored=Uint8ClampedArray.of(222,11,25,255,0,0,0,255);
  assert.equal(analyzeFrames(times.map(()=>black),times).usable,false);
  const still=analyzeFrames(times.map(()=>colored),times);
  assert(still.usable&&still.feedback.includes('0/5'));
  const moving=analyzeFrames(times.map((_,i)=>i%2?colored:black),times);
  assert(moving.usable&&moving.feedback.includes('5/5'));
  assert(!canReviewFrames(model,false,[1,2,3,4]));
  assert(!canReviewFrames(model,true,[]));
  assert(!canReviewFrames(deep,false,[]));
  assert(canReviewFrames(model,false,[1,2,3]));
});

test('a failed candidate prompts repair, followed by a visual review without mutating stored projects or models',async t=>{
  const {refine,run,calls,records,revisions}=setup(t,ok(packed(bad)),ok(good),ok(approval));
  const result=await refine({modify:true});
  assert(result.passed);
  assert.equal(run.spent,.3702);
  assert.deepEqual(calls.map(c=>c.body.persistent_budget),['1','0.8766','0.7532']);
  for(const {body} of calls){
    assert.equal(body.model,model);
    assert.equal(body.reasoning_effort,'medium');
    assert(body.messages[0].content.includes(project.prompt));
  }
  assert(calls[0].body.messages[0].content.includes(project.source));
  assert(calls[1].body.messages[0].content.includes(bad));
  assert(calls[1].body.messages[0].content.includes('第 6 秒发生错误'));
  assert.equal(calls[1].body.web_search,undefined);
  assert(calls[2].body.messages[0].content.includes(good));
  assert.deepEqual(calls[2].body.images,[sheet]);
  assert.deepEqual(revisions,[{...project,duration:12,source:good,prompt:''}]);
  assert(!JSON.stringify(records).includes(sheet));
  assert(records.at(-2).approval&&records.at(-2).continuous);
});

test('review can finish early and recovery only reads its original receipt, even after switching to a custom profile',async t=>{
  const {refine,run,calls,records,revisions}=setup(t,ok(packed(good)),ok(approval),ok(approval));
  assert((await refine()).passed);
  assert.equal(run.round,2);
  const recovery=records.at(-2);
  assert((await refine({run:null,recovery,profile:custom})).passed);
  assert.equal(calls.length,3);
  assert.equal(calls[2].method,'GET');
  assert.equal(calls[2].url,'/api/chat/requests/'+recovery.rid);
  assert.equal(calls[2].headers.get('X-Chat-Api-Key'),null);
  assert.equal(revisions.length,1);
});

test('automatic review continues past three calls while revisions advance, ending on model approval',async t=>{
  const v2=good+'\nctx.fillText("海",5,20);', v3=v2+'\nctx.fillText("浪",30,20);';
  const {refine,calls,revisions}=setup(t,ok(packed(good)),ok(v2),ok(v3),ok(approval));
  assert((await refine()).passed);
  assert.equal(calls.length,4);
  assert.deepEqual(revisions.map(p=>p.source),[good,v2,v3]);
  assert.deepEqual(calls.at(-1).body.images,[sheet]);
  assert.deepEqual(calls.map(c=>c.body.persistent_budget),['1','0.8766','0.7532','0.6298']);
});

test('a revision loop stops before trial or replacement of the last usable film',async t=>{
  const v2=good+'\nctx.fillText("海",5,20);';
  const {refine,calls,revisions}=setup(t,ok(packed(good)),ok(v2),ok(good));
  let inspected=0;
  const result=await refine({inspect:async()=>{inspected++;return valid;}});
  assert.equal(result.repeated,true);
  assert.equal(inspected,2);
  assert.equal(calls.length,3);
  assert.deepEqual(revisions.map(p=>p.source),[good,v2]);
});

test('repeated render errors end repairs even when the source changes',async t=>{
  const {refine,calls,revisions}=setup(t,ok(packed(bad)),ok('// second attempt\n'+bad));
  const result=await refine({inspect:async p=>({usable:false,issue:'broken',feedback:p.source})});
  assert.match(result.message,/同一问题/);
  assert.equal(calls.length,2);
  assert.deepEqual(revisions,[]);
});

test('approval without a successful trial cannot become executable source',async t=>{
  const {refine,calls,revisions}=setup(t,ok(packed(bad)),ok(approval));
  await assert.rejects(refine(),/试绘/);
  assert.equal(calls.length,2);
  assert.deepEqual(revisions,[]);
});

test('custom revisions never search on the platform, attach review images or persist credentials',async t=>{
  const {refine,calls,records,revisions}=setup(t,ok(good),ok(bad),ok(bad));
  const run=createPersistentRun({budget:1},{custom:true});
  const result=await refine({run,profile:custom,project:{...project,prompt:'联网查海浪'}});
  assert(result.message.includes('未覆盖'));
  assert.equal(calls.length,3);
  for(const {url,body,headers} of calls){
    assert.equal(url,'/api/chat/custom');
    assert.equal(headers.get('X-Chat-Api-Key'),custom.apiKey);
    assert.equal(body.model,custom.model);
    assert.equal(body.images,undefined);
    assert.equal(body.persistent_budget,undefined);
    assert.equal(body.web_search,undefined);
  }
  assert.equal(run.spent,0);
  assert.deepEqual(records,[]);
  assert.equal(revisions.length,1);
  assert(!JSON.stringify(revisions).includes(custom.apiKey));
});

test('DeepSeek research, resumed segments and review use a single budget and one search',async t=>{
  const lookup=ok(JSON.stringify({text:'潮汐',sources:[{url:'https://example.org/'}]}));
  const [title,...tail]=good.split('\n');
  const {refine,calls,run}=setup(t,lookup,{...ok(title+'\n'),continuation_reason:'length'},ok(tail.join('\n')),ok(approval));
  assert((await refine({model:deep,project:{...project,prompt:'请联网查阅海浪'}})).passed);
  assert.equal(run.spent,.4936);
  assert.deepEqual(calls.map(c=>c.body.persistent_budget),['1','0.8766','0.7532','0.6298']);
  assert.equal(calls[0].body.web_search,'reference');
  assert(calls.slice(1).every(({body})=>body.model===deep&&!body.images&&!body.web_search));
  assert(calls.at(-1).body.messages[0].content.includes(good));
});

test('a missing charge or exhausted budget preserves usable output but stops further submissions',async t=>{
  const {refine,calls,run,revisions}=setup(t,ok(packed(good),'1'),{status:'succeeded',reply:packed(good)});
  await refine();
  assert.equal(calls.length,1);
  assert(run.reason.includes('上限'));
  const another=createPersistentRun({budget:1});
  await refine({run:another});
  assert(another.reason.includes('无法确认'));
  assert.equal(calls.length,2);
  assert.equal(revisions.length,2);
});

test('a lookup or interrupted segment can consume the budget without creating a phantom receipt',async t=>{
  const lookup=ok(JSON.stringify({text:'潮汐',sources:[{url:'https://example.org/'}]}),'1');
  const {refine,calls,records,revisions}=setup(t,lookup,{...ok(packed(good),'1'),continuation_reason:'length'});
  await assert.rejects(refine({model:deep,project:{...project,prompt:'请联网查阅海浪'}}),/上限/);
  assert.deepEqual(records,[]);
  await assert.rejects(refine({run:createPersistentRun({budget:1})}),/上限/);
  assert.equal(calls.length,2);
  assert.equal(records.length,2);
  assert.equal(records[1],null);
  assert.deepEqual(revisions,[]);
});

test('abort during sampling and save failure both stop before further paid work',async t=>{
  const {refine,calls,controller,revisions}=setup(t,ok(packed(good)),ok(packed(good)));
  await assert.rejects(refine({save:async()=>{throw new Error('存储失败');}}),/存储失败/);
  assert.equal(calls.length,1);
  await assert.rejects(refine({run:createPersistentRun({budget:1}),inspect:async()=>{
    controller.abort();
    return valid;
  }}),{name:'AbortError'});
  assert.equal(calls.length,2);
  assert.deepEqual(revisions,[]);
});
