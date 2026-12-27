import assert from 'node:assert/strict';
import test from 'node:test';
import {fetchTavernAssist} from '../src/lib/tavernPromptAssist.js';
import {CLAUDE_OPUS, DEEPSEEK_FLASH} from '../src/lib/textModels.js';

const id = '11111111-1111-4111-8111-111111111111';
const billing = {request_id:id,status:'settled',charged_credits:'0.0100',reserved_credits:'0.1000'};
const input = {kind:'tavern',action:'polish',fieldLabel:'开场白',text:'选区',context:'写一场春雨',maxLength:100};
const task = {id,input,model:CLAUDE_OPUS,label:'Claude Opus 5.6',billingMode:'platform',source:'前文选区后文'};
const settings = {billingMode:'platform',model:CLAUDE_OPUS,supportsTemperature:false,apiKey:'hidden',endpoint:'https://fixture.invalid/v1/chat/completions'};
const authHeaders={Authorization:'Bearer test','X-Chat-Api-Key':'hidden'};

test('tavern field drafts, edits and completions use the selected service and only share the selection', async t => {
  const fetch=t.mock.method(globalThis,'fetch',async()=>Response.json({success:true,content:'细雨',billing}));
  for (const [kind,action,expected] of [['tavern','complete',/玩家视角/],['image','draft',/双花括号/],['music','polish',/配乐/]]) {
    const result=await fetchTavernAssist({task:{...task,input:{...input,kind,action}},submit:true,settings,authHeaders});
    const [url,request]=fetch.mock.calls.at(-1).arguments;
    assert.equal(url,'/api/tavern/chat');
    assert.equal(request.method,'POST');
    assert.equal(request.headers.has('X-Tavern-Api-Key'),false);
    assert.equal(request.headers.has('X-Chat-Api-Key'),false);
    const body=JSON.parse(request.body);
    assert.equal(body.model,CLAUDE_OPUS);
    assert.equal(body.kind,'assist');
    assert.equal(body.max_tokens,1024);
    assert.equal(body.temperature,undefined);
    assert.match(body.messages[0].content,expected);
    assert.match(body.messages[1].content,/选区/);
    assert.doesNotMatch(request.body,/前文选区后文|hidden|fixture/);
    assert.equal(result.prompt,action==='complete'?'选区\n细雨':'细雨');
    assert.match(result.receipt,/Claude Opus 5.6.*实扣/);
  }
});

test('recover the original model and receipt with GET only, after a service change', async t => {
  const request={billing,request_id:id,kind:'assist',model:CLAUDE_OPUS,request_status:'completed',content:'找回'};
  const fetch=t.mock.method(globalThis,'fetch',async()=>Response.json({success:true,request}));
  const recover=()=>fetchTavernAssist({task,submit:false,settings:{...settings,billingMode:'own_key'},authHeaders});
  assert.equal((await recover()).prompt,'找回');
  request.request_status='reserved';
  assert.equal((await recover()).status,'processing');
  request.request_status='completed';
  request.content=null;
  assert.equal((await recover()).status,'failed');
  request.model=DEEPSEEK_FLASH;
  await assert.rejects(recover(),/不符/);
  for (const {arguments:[url,init]} of fetch.mock.calls) {
    assert.equal(url,'/api/tavern/requests/'+id);
    assert.equal(init.method,'GET');
    assert.equal(init.headers.has('X-Tavern-Api-Key'),false);
    assert.equal(init.headers.has('X-Chat-Api-Key'),false);
  }
});

test('custom tavern assistant never falls back to a platform model, sends credentials only in service headers', async t => {
  const fetch=t.mock.method(globalThis,'fetch',async()=>Response.json({success:true,content:'小船'}));
  const own={billingMode:'own_key',model:'private-model'};
  const options={task:{...task,...own,label:'private-model'},submit:true,settings:{...settings,...own},authHeaders};
  const result=await fetchTavernAssist(options);
  assert.match(result.receipt,/private-model.*自带 API/);
  const [url,init]=fetch.mock.calls[0].arguments;
  assert.equal(url,'/api/tavern/chat');
  assert.equal(init.headers.get('X-Tavern-Api-Key'),'hidden');
  assert.equal(init.headers.has('X-Request-Id'),false);
  assert.equal(JSON.parse(init.body).billing_mode,'own_key');
  assert.doesNotMatch(init.body,/hidden|fixture|claude|request_id/);
  await assert.rejects(fetchTavernAssist({...options,submit:false}),/服务商/);
  await assert.rejects(fetchTavernAssist({...options,settings}),/配置/);
  await assert.rejects(fetchTavernAssist({...options,settings:{...options.settings,apiKey:''}}),/配置/);
  assert.equal(fetch.mock.calls.length,1);
});
