import test from 'node:test';
import assert from 'node:assert/strict';
import { chatRequest, prepareContext } from '../src/lib/aiChat.js';
import { confirmChatSegment } from '../src/lib/chatContinuation.js';
import { waitingDraft, moveToFront, stopChatRequest } from '../src/lib/chatControls.js';
import { researchContext } from '../src/lib/webSearch.js';

test('queued drafts are separate, reorder stably and contain no connection or transcript', () => {
  const generation=Symbol();
  const drafts=['一','二','三'].map(text=>waitingDraft({text,images:['one']},'high',false,generation));
  const next=moveToFront(drafts,drafts[2].id);
  assert.deepEqual(next.map(t=>t.request.text),['三','一','二']);
  assert.deepEqual(drafts.map(t=>t.request.text),['一','二','三']);
  assert.equal(next[0].generation,generation);
  assert.deepEqual(Object.keys(next[0]).sort(),['custom','effort','generation','id','request']);
  assert.equal(moveToFront(drafts,'gone'), drafts);
});

test('steering includes the interrupted prompt, files and partial reply, never unrelated transport errors', async () => {
  const prior=[
    {text:'失败的旧请求',incomplete:'残留',error:'网络失败'},
    {text:'写一段文案',files:[{name:'行程.txt',text:'上海'}],incomplete:'清晨的外滩',cancelled:true},
  ];
  const {messages}=await prepareContext(prior,{text:'再短一点',steer:true,format:'chat'});
  assert.equal(messages.length,3);
  assert.match(messages[0].content,/写一段文案.*上海/s);
  assert.match(messages[1].content,/清晨的外滩.*已停止/s);
  assert.match(messages[2].content,/按下面的新要求.*再短一点/s);
  assert.equal(prior[1].reply,undefined);
  const beforeFirstToken=await prepareContext([{text:'先写剧情',cancelled:true}],{text:'换个场景'});
  assert.equal(beforeFirstToken.messages.length,3);
  assert.match(beforeFirstToken.messages[1].content,/已停止/);
});

test('a stopped stream propagates the abort and cannot recover or retry a paid request', async t => {
  const old=globalThis.fetch;
  t.after(()=>{globalThis.fetch=old;});
  const controller=new AbortController();
  const calls=[];
  globalThis.fetch=async (url,init)=>{
    calls.push([url,JSON.parse(init.body).allow_stop]);
    return new Promise((_,reject)=>{
      init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true});
      controller.abort();
    });
  };
  let checked=false;
  const state=await confirmChatSegment(
    payload=>chatRequest({},'id',payload,null,null,null,null,controller.signal),
    {messages:[]},{active:()=>!controller.signal.aborted,checking:()=>{checked=true;}},[0]);
  assert.equal(state.status,'unknown');
  assert.deepEqual(calls,[['/api/chat/messages',true]]);
  assert.equal(checked,false);
});

test('stop can race initial registration and only sends the account token to the stop endpoint', async t => {
  const old=globalThis.fetch;
  t.after(()=>{globalThis.fetch=old;});
  const calls=[];
  globalThis.fetch=async (url,init)=>{
    calls.push([url,init.headers.get('Authorization'),init.headers.has('X-Chat-Api-Key'),init.body]);
    if (calls.length===1) return new Response(null,{status:404});
    return Response.json({status:'processing',stop_requested:true});
  };
  const ack=await stopChatRequest({'Authorization':'Bearer fixture','X-Chat-Api-Key':'private'},'r/1',[0,0,0]);
  assert.equal(ack.stop_requested,true);
  assert.deepEqual(calls,Array(2).fill(['/api/chat/requests/r%2F1/stop','Bearer fixture',false,'{}']));
});

test('stopping independent web research never schedules another lookup',async()=>{
  let count=0;
  await assert.rejects(researchContext({},'例子',async()=>{
    count++; throw new DOMException('stop','AbortError');
  }),{name:'AbortError'});
  assert.equal(count,1);
});
