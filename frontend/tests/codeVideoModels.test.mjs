import {test} from 'node:test';
import assert from 'node:assert/strict';
import {astra,directVideo} from '../src/lib/codeVideo/director.js';

const sol='gpt-6.2-sol';
const deepseek='deepseek-v4.1-flash';
const project={prompt:'制作视频',images:[],effort:'high',fps:30,source:'// 已有作品\nctx.fill();'};
const profile={mode:'own_key',endpoint:'https://example.org/v1',model:'sample/vision',apiKey:'test-only-value'};
const source='// 《冬日》\nctx.fillRect(0,0,w,h);';
const packed=(text,sources=[])=>JSON.stringify({text,sources});
const receipt=(reply,extra={})=>({status:'succeeded',reply,billing:{status:'settled',charged_credits:'0.0123'},...extra});

function setup(t,...responses) {
  const calls=[],pending=[],requests=[],controller=new AbortController();
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    const req={url,method:init.method,headers:init.headers,body:init.body && JSON.parse(init.body)};
    calls.push(req);
    const result=responses.shift();
    if(typeof result==='function')return result(init);
    return Response.json(result);
  });
  const run=params=>directVideo({
    project,headers:{Authorization:'Bearer test'},signal:controller.signal,
    checkpoint:value=>pending.push(value),status:()=>{},stream:()=>{},onRequest:id=>requests.push(id),...params,
  });
  return {run,calls,pending,requests,controller};
}

for(const model of [sol,'claude-opus-5-6']) test(model+' uses selected platform model, vision and effort through revision, continuation and query-only recovery',async t=>{
  const initial=receipt(packed('// 《冬日》\n'),{continuation_reason:'length'});
  const tail=receipt('ctx.fillRect(0,0,w,h);');
  const {run,calls,pending,requests}=setup(t,initial,tail,tail);
  const options={model,modify:true,project:{...project,effort:'xhigh',images:[{jpeg:'data:image/jpeg;base64,AAA='}]}};
  const result=await run({...options,profile:{...profile,mode:'platform'}});
  assert.deepEqual(result,{source,charge:0.0246});
  assert.equal(calls.length,2);
  for(const {body,headers,url} of calls){
    assert.equal(url,'/api/chat/messages');
    assert.equal(headers.has('X-Chat-Api-Key'),false);
    assert.equal(body.model,model);
    assert.equal(body.allow_stop,true);
    assert.equal(body.reasoning_effort,'xhigh');
    assert.equal(body.images[0],options.project.images[0].jpeg);
    assert(body.messages[0].content.includes(project.source));
  }
  assert.equal(calls[0].body.web_search,'auto');
  assert.equal(calls[1].body.web_search,undefined);
  assert.deepEqual(requests,calls.map(c=>c.body.request_id));
  const recovery=pending.find(v=>v?.incomplete);
  assert.equal(recovery.model,model);
  assert.equal(recovery.effort,'xhigh');
  assert.deepEqual(await run({recovery,profile,model:deepseek}),result);
  assert.equal(calls.length,3);
  assert.equal(calls[2].method,'GET');
  assert.equal(calls[2].url,'/api/chat/requests/'+recovery.rid);
  assert.equal(calls[2].headers.has('X-Chat-Api-Key'),false);
  assert(!JSON.stringify(pending).includes(profile.apiKey));
});

test('DeepSeek only submits text, blocks images before any paid lookup and accepts the disabled effort',async t=>{
  const {run,calls}=setup(t,receipt(source));
  await assert.rejects(run({model:deepseek,project:{...project,prompt:'请搜索新闻',images:[{jpeg:'x'}]}}),/不支持图片/);
  assert.equal(calls.length,0);
  assert.equal((await run({model:deepseek,project:{...project,effort:'none'}})).source,source);
  assert.equal(calls.length,1);
  assert.equal(calls[0].body.model,deepseek);
  assert.equal(calls[0].body.reasoning_effort,'none');
  assert.equal(calls[0].body.web_search,undefined);
});

test('explicit DeepSeek research only shares the query, then reuses the result and includes its charge once',async t=>{
  const reference=receipt(packed('资料正文',[{url:'https://example.org/'}]));
  const {run,calls,requests}=setup(t,reference,receipt('// 《冬日》\n',{continuation_reason:'timeout'}),receipt('ctx.fillRect(0,0,w,h);'));
  const prompt='请联网查阅新闻';
  const result=await run({model:deepseek,modify:true,project:{...project,prompt,scripts:[{name:'story.txt',text:'片头文字'}]}});
  assert.equal(calls.length,3);
  assert.equal(calls[0].body.model,astra);
  assert.equal(calls[0].body.web_search,'reference');
  assert.deepEqual(calls[0].body.messages,[{role:'user',content:prompt}]);
  assert.deepEqual(requests.filter(Boolean),calls.map(c=>c.body.request_id));
  for(const {body} of calls.slice(1)){
    assert.equal(body.model,deepseek);
    assert.equal(body.web_search,undefined);
    assert(body.messages[0].content.includes('资料正文'));
    assert(body.messages[0].content.includes('片头文字'));
    assert(body.messages[0].content.includes(project.source));
  }
  assert.deepEqual(result,{source,charge:0.0369});
});

test('an interrupted custom run stays custom, without platform search, billing, settings or receipt storage',async t=>{
  const {run,calls,pending,requests}=setup(t,receipt('// 《冬日》\n',{continuation_reason:'interrupted'}),receipt('ctx.fillRect(0,0,w,h);'));
  const result=await run({profile,modify:true,model:deepseek,project:{...project,prompt:'帮我搜索最新消息',images:[{jpeg:'image'}]}});
  assert.deepEqual(result,{source,charge:undefined});
  assert.equal(calls.length,2);
  for(const {url,headers,body} of calls){
    assert.equal(url,'/api/chat/custom');
    assert.equal(headers.get('X-Chat-Api-Key'),profile.apiKey);
    assert.equal(body.model,profile.model);
    assert.equal(body.endpoint,profile.endpoint+'/chat/completions');
    assert.equal(body.billing_mode,'own_key');
    assert.deepEqual(body.images,['image']);
    assert(body.messages[0].content.includes(project.source));
    assert.equal(body.web_search,undefined);
    assert.equal(body.reasoning_effort,undefined);
    assert.equal(body.allow_stop,undefined);
    assert(!JSON.stringify(body).includes(profile.apiKey));
  }
  assert.equal(calls[1].body.continuation,'// 《冬日》\n');
  assert.deepEqual(pending,[]);
  assert.deepEqual(requests,[]);
});

test('invalid, interrupted or rejected custom service never falls back, queries a receipt or echoes a provider secret',async t=>{
  const {run,calls,pending}=setup(t,
    ()=>{throw new TypeError(profile.apiKey);},
    ()=>Response.json({message:profile.apiKey},{status:401}),
    {status:'processing'});
  await assert.rejects(run({profile:{mode:'own_key',unreadable:true}}),/HTTPS/);
  assert.equal(calls.length,0);
  for(let i=0;i<3;i++)await assert.rejects(run({profile}),err=>err.message.includes('自定义 API')&&!err.message.includes(profile.apiKey));
  assert.equal(calls.length,3);
  assert(calls.every(c=>c.method==='POST'&&c.url==='/api/chat/custom'));
  assert.deepEqual(pending,[]);
});

test('stopping a custom request aborts its local reader without creating a platform stop request',async t=>{
  const {run,controller,requests,calls,pending}=setup(t,({signal})=>{
    controller.abort();
    signal.throwIfAborted();
  });
  await assert.rejects(run({profile}),{name:'AbortError'});
  assert.equal(calls.length,1);
  assert.deepEqual(requests,[]);
  assert.deepEqual(pending,[]);
});
