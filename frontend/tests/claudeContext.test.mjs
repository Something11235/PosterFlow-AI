import test from 'node:test';
import assert from 'node:assert/strict';
import {ASTRA, SOL, CLAUDE_OPUS, DEEPSEEK_FLASH} from '../src/lib/textModels.js';
import {chatTextBudget, prepareContext} from '../src/lib/aiChat.js';
import {chatBody} from '../src/lib/chatContinuation.js';
import {inputTokenLimit, clipJsonText, jsonBytes, REQUEST_BODY_LIMIT} from '../src/lib/contextTokens.js';
import {prepareStudioRequest} from '../src/lib/spatial/generation.js';
import {readScript, validateScripts} from '../src/lib/codeVideo/scripts.js';
import {newPptProject, pptChatContext} from '../src/lib/pptProject.js';
import {preparePptPayload, PPT_CONTEXT_BYTES} from '../src/lib/pptContext.js';

const extended = {model:CLAUDE_OPUS};
const content = ' red'.repeat(260000);

test('platform Claude uses its own context and respects smaller advertised limits', () => {
  assert.equal(inputTokenLimit(extended),1000000);
  assert.equal(inputTokenLimit({...extended,inputTokenLimit:950000}),950000);
  assert.equal(inputTokenLimit({...extended,inputTokenLimit:2000000}),1000000);
  for (const model of [ASTRA,SOL,DEEPSEEK_FLASH]) {
    assert.equal(inputTokenLimit({model,inputTokenLimit:1000000}),250000);
  }
  assert.equal(inputTokenLimit({...extended,custom:true}),250000);
  assert.equal(chatTextBudget(2,true,extended),1000000-512-8192*3);
});

test('chat can retain a 260k-token turn, its history and a continuation when switching to Claude',async () => {
  const turn={...extended,text:content};
  const prepared=await prepareContext([{text:'before',reply:'retained'}],turn);
  assert.ok(prepared.tokens>250000);
  assert.equal(prepared.messages.length,3);
  for (const tail of ['', 'unfinished']) {
    const body=await chatBody(turn,prepared,[],false,tail);
    assert.equal(body.messages.at(-1).content,content);
  }
  assert.equal(await prepareContext([],{model:ASTRA,text:content}),null);
  assert.equal(await prepareContext([],{...turn,custom:true}),null);
});

test('chat accounts for JSON escapes and images separately from token budget',async () => {
  const text='x😀"\n';
  assert.equal(clipJsonText(text, jsonBytes('x😀')-1), 'x');
  assert.equal(clipJsonText(text, jsonBytes('😀"\n')-1,true),'"\n');
  const files=[{name:'large.md',text:' red'.repeat(150000)}];
  const images=['a'.repeat(REQUEST_BODY_LIMIT-180000)];
  const turn={...extended,text:'brief',files,images,imageCount:1};
  const prepared=await prepareContext([],turn);
  assert.ok(prepared.files[0].text.length<files[0].text.length);
  const sent=await chatBody(turn,prepared,images,false);
  assert.ok(sent && jsonBytes(sent)<REQUEST_BODY_LIMIT);
});

test('3D and game token preflight resolve the per-model limit instead of a global cutoff',async () => {
  const rates={token_budget:true,input_limit:250000,input_limits:{[CLAUDE_OPUS]:1000000},
    input_overhead:1000,image_bound:8192};
  for (const kind of ['3d','game']) {
    const draft={project:kind==='3d'?{mode:'three',code:''}:{mode:'html',html:''},prompt:content};
    const args={kind,content,images:[],rates};
    const request=await prepareStudioRequest({...args,...extended},draft);
    assert.ok(request.size>250000 && request.body);
    assert.equal((await prepareStudioRequest({...args,model:ASTRA},draft)).pause,'capacity');
    assert.equal(rates.input_limit,250000);
  }
});

test('code video scripts and raw briefs accept extended Claude input but respect per-task limits',async () => {
  const script=await readScript(new File([content],'script.md'),extended);
  assert.equal(script.text,content);
  assert.throws(()=>validateScripts([script],{model:ASTRA}),/12 万/);
  assert.throws(()=>validateScripts([script],{...extended,custom:true}),/12 万/);
  const prepared={messages:[{role:'user',content}]};
  assert.ok(await chatBody(extended,prepared,[],false));
  assert.equal(await chatBody({...extended,inputTokenLimit:200000},prepared,[],false),null);
});

test('PPT keeps long sources and history for Claude, trims only outbound copies on model change',async () => {
  const project={...newPptProject(),...extended,references:[{name:'notes',text:content}]};
  project.chatSessions[0].turns=Array.from({length:24},(_,i)=>({message:'Question '+i,reply:'Answer '+i}));
  const context=pptChatContext(project,'topic','a'.repeat(6001));
  const packet=await preparePptPayload({...extended,...context},'chat');
  assert.equal(packet.references[0].text,content);
  assert.equal(packet.history.length,48);
  const standard={...project,model:ASTRA};
  const small=pptChatContext(standard,'topic','question');
  assert.equal(small.references[0].text.length,12000);
  assert.equal(small.history.length,40);
  assert.equal(project.references[0].text,content);
  assert.throws(()=>pptChatContext(standard,'topic',context.message),/消息过长/);
});

test('PPT limits combined references and template by escaped byte size without modifying originals',async () => {
  const source={name:'source',text:'"\n'.repeat(600000)};
  const body={...extended,references:[source],template_source:source,topic:'test'};
  const packet=await preparePptPayload(body,'page');
  assert.ok(jsonBytes(packet)<=PPT_CONTEXT_BYTES);
  assert.ok(packet.references[0].text.length>12000);
  assert.ok(packet.template_source.text.length>12000);
  assert.equal(source.text.length,1200000);
});
