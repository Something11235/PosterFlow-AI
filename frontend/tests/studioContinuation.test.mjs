import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateSegments,maxSegments} from '../src/lib/spatial/continuation.js';
import {advanceCheckpoint, checkpointOf, prepareStudioRequest, studioInputBytes, studioOptions} from '../src/lib/spatial/generation.js';
import {chargeNotice,projectTasks,settledGeneration} from '../src/lib/spatial/records.js';
import {blankProject,studioAttachment,studioContent} from '../src/lib/spatial/projects.js';
import {countTokens} from '../src/lib/contextTokens.js';
import {sourceProject} from '../src/lib/spatial/source.js';
import {continuationId} from '../src/lib/autoContinuation.js';
import {effortLabels,effortOptions} from '../src/lib/reasoningEffort.js';

const base=sourceProject('game','<html><body><script src="main.js"></script></body></html>');
const game={...base,files:[{name:'main.js',content:'play()'}]};
const source='<<<FILE main.js>>>\nconst levels = ';
const receipt={status:'settled',charged_credits:'0.0223'};
const finished={status:'succeeded',reply:'project',billing:receipt};
const failed=(checkpoint_source=source,error_code='AI_CHAT_TIMEOUT')=>
  ({status:'failed',error_code,checkpoint_source,billing:receipt});
const initial={...blankProject('game',true),project:game,modify:true,prompt:'增加关卡',targetFile:'main.js'};
const model='gpt-6.3-astra';
const rates={token_budget:true,input_limit:250000,input_overhead:276,repair_overhead:224,continuation_overhead:318,
  patch_continuation_overhead:332,image_bound:8192,search_bound:8192,
  multifile:{input_overhead:311,continuation_overhead:405,repair_overhead:304,patch_continuation_overhead:433,target_overhead:56}};

function fixture(t,answers={}) {
  const calls=[],saved=[];
  const book={
    draft:initial,
    async prepareGeneration(pending,checkpointAttachments){
      return this.draft={...this.draft,pending,checkpointAttachments,segments:{number:1}};
    },
    async recordCheckpoint(draft,rid,prefix){
      return this.draft=advanceCheckpoint(draft,rid,prefix);
    },
    async continueGeneration(draft,pending,segments){
      saved.push(pending);
      return this.draft={...draft,pending,segments};
    },
  };
  t.mock.method(globalThis,'fetch',async (url,{method,body})=>{
    const data=JSON.parse(body);
    const rid=data?.request_id || url.split('/').at(-1);
    calls.push({url,method,rid,data,registered:book.draft.pending===rid});
    const reply=answers[calls.length-1];
    if (reply instanceof Error) throw reply;
    return reply instanceof Response?reply:Response.json(reply ?? {status:'processing'});
  });
  const options={book,model:'astra',kind:'game',content:initial.prompt,images:[],
    active:()=>true,stopped:()=>false,receiving:()=>{},delay:async()=>{}};
  return {options,book,calls,saved};
}

test('each running project has its own task and only a detached one offers a lookup',()=>{
  const rows=['a','b','c'].map(id=>({...initial,id,pending:id+'-request'}));
  const tasks=projectTasks(rows,new Set(['a-request','b-request']));
  assert.deepEqual(tasks.map(t=>[t.projectId,t.status,t.canQuery]),[
    ['a','running',false],['b','running',false],['c','unknown',true]
  ]);
});

test('a continued studio stream resets preview to the saved prefix, without double-counting checkpoints',async t=>{
  const stream=(...events)=>new Response(events.map(e=>JSON.stringify(e)+'\n').join(''),
    {headers:{'content-type':'application/x-ndjson'}});
  const {book,options,calls}=fixture(t,[
    stream({type:'studio_delta',text:source},{type:'checkpoint',source},{type:'done',...failed()}),
    stream({type:'studio_delta',text:'[1,2]'},{type:'done',...finished})
  ]);
  book.draft={...book.draft,effort:'max'};
  const starts=[];
  let visible='';
  const run=await generateSegments({...options,onSegmentStart:prefix=>{starts.push(prefix);visible=prefix;},
    onStudioDelta:text=>{visible+=text;}});
  assert.equal(run.result.status,'succeeded');
  assert.deepEqual(starts,['',source]);
  assert.equal(visible,source+'[1,2]');
  assert.equal(run.draft.checkpoint,source);
  assert.deepEqual(calls.map(c=>c.data.reasoning_effort),['max','max']);
});

test('reasoning presets follow the model, old projects default to high and auto stays explicit',async()=>{
  const astra=effortOptions(['low','medium','high','xhigh','max']);
  assert.deepEqual(astra.map(id=>effortLabels[id]),['模型默认','轻度','中','高','极高','Max']);
  assert.deepEqual(effortOptions(['none','low','high','max']),['auto','none','low','high','max']);
  for(const kind of ['3d','game'])for(const effort of [...astra,undefined,'ultra','none']){
    const draft={...blankProject(kind,true),effort};
    const request=await prepareStudioRequest({kind,model,content:'test',images:[]},draft);
    assert.equal(request.body.reasoning_effort,astra.includes(effort)?effort:'high');
  }
});

test('long Chinese documents use actual token counts, preserving the full attachment and legacy byte budgets',async()=>{
  const markdown='在海边建一座红白相间的灯塔。\n'.repeat(8000);
  const item=await studioAttachment(new File([markdown],'参考.md'));
  const content=studioContent('创建场景',[item]);
  assert.ok(Buffer.byteLength(content)>250000);
  assert.equal(item.text,markdown.trim());
  const scene=blankProject('3d',true);
  const options={model,kind:'3d',content,images:[],rates};
  const request=await prepareStudioRequest(options,scene);
  const [tokens]=await countTokens(model,[content]);
  assert.ok(tokens<rates.input_limit-rates.input_overhead);
  assert.equal(request.size,rates.input_overhead+tokens);
  assert.equal(request.body.messages[0].content,content);
  assert.equal((await prepareStudioRequest({...options,rates:{...rates,token_budget:false}},scene)).pause,'capacity');
});

test('token preflight includes the exact modified files, repair prefix, target, image and search reserves',async()=>{
  const options={model,kind:'game',content:'修复关卡',images:['a','b'],rates};
  const [text,name,base]=await countTokens(model,[options.content,initial.targetFile,'\n当前作品数据：\n'+JSON.stringify(game)]);
  const total=text+base+name+rates.multifile.target_overhead+2*rates.image_bound;
  for(const search of ['auto','answer']){
    const prepared=await prepareStudioRequest({...options,search},initial);
    assert.equal(prepared.size,total+rates.multifile.input_overhead+rates.search_bound);
  }
  const repair={...initial,repair:true,repairPrompt:options.content};
  assert.equal((await prepareStudioRequest(options,repair)).size,total+rates.multifile.repair_overhead);
  const checkpoint='{"edits":[{"before":"play()","after":"play(';
  const [prefix]=await countTokens(model,['\n续写前缀：\n'+checkpoint]);
  const resumed=await prepareStudioRequest(options,{...repair,checkpoint});
  assert.equal(resumed.size,total+rates.multifile.patch_continuation_overhead+prefix);
  const scene={...repair,checkpoint,project:sourceProject('3d','scene.add(ring)')};
  const [sceneBase]=await countTokens(model,['\n当前作品数据：\n'+JSON.stringify(scene.project)]);
  const sceneRequest=await prepareStudioRequest({...options,kind:'3d',images:[]},scene);
  assert.equal(sceneRequest.size,text+sceneBase+rates.patch_continuation_overhead+prefix);
});

test('submission and automatic continuations recheck the current capacity before persisting or posting',async t=>{
  const {options,book,calls,saved}=fixture(t,[failed(),finished]);
  const request={...options,model,rates};
  const {size}=await prepareStudioRequest(request,initial);
  const first=await generateSegments({...request,rates:{...rates,input_limit:size-1}});
  assert.equal(first.pause,'capacity');
  assert.equal(book.draft,initial);
  assert.equal(calls.length,0);
  const next=await generateSegments({...request,rates:{...rates,input_limit:size}});
  assert.equal(next.pause,'capacity');
  assert.equal(next.draft.checkpoint,source);
  assert.equal(calls.length,1);
  assert.deepEqual(saved,[]);
  assert.equal((await generateSegments({...request,rates:{...rates,input_limit:1}})).result.status,'succeeded');
  assert.deepEqual(calls.map(c=>c.method),['POST','GET']);
});

test('serialized text and complete body have separate transport limits even when the model has room',async()=>{
  const image='data:image/png;base64,'+'a'.repeat(500);
  const request={model,kind:'game',content:'关卡\n"'.repeat(30),images:[image],rates};
  const {body}=await prepareStudioRequest(request,initial);
  const bytes=Buffer.byteLength(JSON.stringify({...body,request_id:'0'.repeat(36)}));
  const check=(body_limit,request_limit)=>prepareStudioRequest({...request,rates:{...rates,body_limit,request_limit}},initial);
  assert.deepEqual((await check(bytes-image.length,bytes)).body,body);
  assert.equal((await check(bytes-image.length-1,bytes)).pause,'transport');
  assert.equal((await check(bytes-image.length,bytes-1)).pause,'transport');
});

test('automatic generation persists one successor at a time and carries files, attachments and exact billing',async t=>{
  const sources=[{url:'https://example.org'}];
  const {options,calls,saved}=fixture(t,[{...failed(),sources},failed(source+'[1,','AI_CHAT_OUTPUT_LIMIT'),finished]);
  const content=studioContent(initial.prompt,[{name:'参考.md',text:'第二关'}]);
  const images=['data:image/png;base64,aa','data:image/jpeg;base64,bb'];
  const {result,draft,sources:retained}=await generateSegments({...options,content,hasAttachments:true,images,search:'answer'});
  assert.deepEqual(retained,sources);
  assert.deepEqual(result,finished);
  assert.equal(calls.length,3);
  assert.deepEqual(saved,[await continuationId(calls[0].rid),await continuationId(calls[1].rid)]);
  for(const [i,call] of calls.entries()) {
    assert.equal(call.registered,true);
    assert.equal(call.data.messages[0].content,content);
    assert.equal(call.data.web_search,i?undefined:'answer');
    assert.deepEqual(call.data.studio,{kind:'game',format:'html',base:game,multifile:true,target_file:'main.js',
      references:images,...(i?{continuation:i===1?source:source+'[1,'}:{})});
  }
  assert.equal(draft.checkpointAttachments,true);
  assert.doesNotMatch(JSON.stringify(draft),/参考.md|base64/);
  const settled=settledGeneration(draft,draft.pending,'completed',undefined,undefined,receipt.charged_credits);
  assert.equal(settled.checkpoint,null);
  assert.equal(settled.segments,null);
  assert.equal(chargeNotice(settled.tasks[0],true),'3 段合计已结算 0.0669 积分。');
  const tasks=projectTasks([{...draft,...settled}]);
  assert.equal(tasks.length,1);
  assert.equal(tasks[0].error,undefined);
});

test('JSON edit continuations preserve the original base and repair instruction for game and 3D',async t=>{
  const prefix='{"edits":[{"before":"play()","after":"play(';
  const {options,calls,book}=fixture(t,[failed(prefix,'AI_CHAT_RESPONSE_INTERRUPTED'),finished]);
  const draft={...initial,prompt:'',repair:true,repairPrompt:'修复错误'};
  book.draft=draft;
  await generateSegments({...options,content:draft.repairPrompt});
  assert.deepEqual(calls[1].data.studio,{kind:'game',format:'html',multifile:true,repair:true,base:game,
    target_file:'main.js',continuation:prefix});
  const scene={...draft,project:sourceProject('3d','scene.add(ship)'),checkpoint:prefix};
  assert.deepEqual(studioOptions('3d',scene,[]),{kind:'3d',format:'three',base:scene.project,repair:true,continuation:prefix});
  assert.equal(checkpointOf({...scene,modify:false}),'');
  assert.equal(checkpointOf({...scene,repair:false,prompt:'编辑'}),prefix);
  assert.equal(checkpointOf(scene,prefix+'1)"}]}'),'');
  assert.equal(checkpointOf(scene,'const ship = '),'');
  const rates={patch_continuation_overhead:39,continuation_overhead:19,repair_overhead:15,image_bound:0};
  assert.equal(studioInputBytes(rates,scene,'修复',0),39+Buffer.byteLength('修复\n当前作品数据：\n'+JSON.stringify(scene.project)+'\n续写前缀：\n'+prefix));
});

test('legacy single-file HTML and structured scenes stay in their own formats through a second request',async t=>{
  const html='<html><body><script>let ';
  const json='{"title":"微景观","objects":[';
  const {options,calls,book}=fixture(t,[failed(html),finished,failed(json),finished]);
  book.draft={...initial,project:base};
  await generateSegments(options);
  assert.deepEqual(calls[1].data.studio,{kind:'game',format:'html',base,continuation:html});
  book.draft={...blankProject('3d'),prompt:'海岛'};
  await generateSegments({...options,kind:'3d',content:'海岛'});
  assert.deepEqual(calls[3].data.studio,{kind:'3d',continuation:json});
  const level={...blankProject('game'),prompt:'冲刺'};
  for (const field of ['speed','seconds','lives']) {
    const prefix='{"'+field+'":5,';
    assert.equal(checkpointOf(level,prefix),prefix);
  }
});

test('stop, no progress, storage failures, balance and uncertain receipts cannot trigger another charged request',async t=>{
  const {options,book,calls}=fixture(t,[failed(),failed(),failed(source+'  '),failed(),failed(),
    failed(source,'AI_CHAT_BALANCE_EXHAUSTED'),failed(source,'AI_CHAT_BUDGET_UNAVAILABLE'),
    failed(source,'AI_CHAT_PROVIDER_FAILED'),{...failed(),billing:{status:'held'}},
    {...failed(),request_id:'stale'},failed(),failed()]);
  let stopped=false;
  assert.equal((await generateSegments({...options,stopped:()=>stopped,delay:async()=>{stopped=true;}})).pause,'stopped');
  book.draft=initial;
  assert.equal((await generateSegments(options)).pause,'noProgress');
  book.draft=initial;
  assert.equal((await generateSegments({...options,book:{...book,continueGeneration:async()=>null}})).pause,'stale');
  book.draft=initial;
  assert.equal((await generateSegments({...options,book:{...book,continueGeneration:async()=>{throw new Error();}}})).pause,'storage');
  for(let i=0;i<5;i++){
    book.draft=initial;
    const {pause}=await generateSegments(options);
    assert.ok(!pause || pause==='unknown');
  }
  book.draft=initial;
  const rates={input_overhead:0,input_limit:10000,continuation_overhead:10001,image_bound:0};
  assert.equal((await generateSegments({...options,rates})).pause,'capacity');
  book.draft=initial;
  let active=true;
  await generateSegments({...options,active:()=>active,delay:async()=>{active=false;}});
  assert.equal(calls.length,12);
});

test('automatic requests are bounded and final incomplete code is never applied',async t=>{
  const {options,calls}=fixture(t,Array.from({length:8},(_,i)=>failed(source+'x'.repeat(i))));
  const {draft,result,pause}=await generateSegments(options);
  assert.equal(calls.length,maxSegments);
  assert.equal(pause,'limit');
  assert.equal(draft.project,game);
  const settled=settledGeneration(draft,draft.pending,'failed',undefined,result.error_code,result.billing.charged_credits);
  assert.equal(settled.checkpoint,source+'x'.repeat(maxSegments-1));
  assert.equal(settled.tasks[0].segments,maxSegments);
});

test('interrupted POST only polls its own ID and continues after confirmation, a restored tab is query-only',async t=>{
  const {options,calls,book}=fixture(t,[new Error('断流'),{status:'processing'},failed(),finished,failed()]);
  assert.deepEqual((await generateSegments(options)).result,finished);
  assert.deepEqual(calls.map(c=>c.method),['POST','GET','GET','POST']);
  assert.equal(calls[0].rid,calls[1].rid);
  assert.equal(calls[0].rid,calls[2].rid);
  assert.equal(calls[3].rid,await continuationId(calls[0].rid));
  book.draft={...initial,pending:'prior',checkpointAttachments:true};
  assert.deepEqual((await generateSegments(options)).result,failed());
  assert.equal(calls.length,5);
  assert.equal(calls[4].url,'/api/chat/requests/prior');
  assert.equal(calls[4].data,null);
});

test('lost terminal event and unavailable status retain the last streamed checkpoint and request ID',async t=>{
  const partial=new Response(JSON.stringify({type:'checkpoint',source})+'\n',{headers:{'content-type':'application/x-ndjson'}});
  const {options,calls}=fixture(t,[partial,new Error('断流'),new Response(null,{status:404})]);
  const {draft,pause}=await generateSegments(options);
  assert.equal(pause,'unknown');
  assert.equal(draft.pending,calls[0].rid);
  assert.equal(draft.checkpoint,source);
  assert.deepEqual(calls.map(c=>c.method),['POST','GET','GET','GET']);
});
