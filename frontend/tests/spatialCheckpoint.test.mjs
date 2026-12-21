import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chatRequest} from '../src/lib/aiChat.js';
import {advanceCheckpoint, checkpointOf, clearCheckpoint, studioInputBytes, studioOptions} from '../src/lib/spatial/generation.js';
import {chargeNotice, projectTasks, projectWorks, settledGeneration} from '../src/lib/spatial/records.js';
import {blankProject, exportFile, fetchProjects, saveCheckpoint, saveProject, updatePending} from '../src/lib/spatial/projects.js';
import {checkpointLimit, sourceProject} from '../src/lib/spatial/source.js';

const html='<!doctype html><html><body><script>const title = "飞船";  \n';
const code='// 标题：飞船\nconst ship = new THREE.Group();\nscene.add( ';
const pending=kind=>({...blankProject(kind,true),prompt:'做一艘飞船',pending:'r1',pendingSince:123});
const packet=source=>({type:'checkpoint',source});
function stream(events) {
  const bytes=new TextEncoder().encode(events.map(e=>JSON.stringify(e)+'\n').join(''));
  const split=bytes.indexOf(0xe9)+1;
  return new Response(new ReadableStream({start(c) {
    c.enqueue(bytes.slice(0,split));c.enqueue(bytes.slice(split));c.close();
  }}),{headers:{'content-type':'application/x-ndjson'}});
}

test('studio checkpoints survive split UTF-8, are persisted in order and never appear in delta text',async t=>{
  const done={type:'done',status:'failed',error_code:'AI_CHAT_TIMEOUT',billing:{charged_credits:'0.1234'}};
  const events=[{type:'delta',text:'.'},packet(html),packet(null),packet(html+'const x='),{type:'delta',text:'.'},done];
  t.mock.method(globalThis,'fetch',async()=>stream(events));
  const deltas=[],saved=[];
  const body={studio:{kind:'game',format:'html'}};
  const result=await chatRequest({},'r1',body,text=>deltas.push(text),undefined,async source=>{
    await new Promise(resolve=>setImmediate(resolve));
    saved.push(source);
  });
  assert.deepEqual(result,done);
  assert.deepEqual(deltas,['.','..']);
  assert.deepEqual(saved,[html,html+'const x=']);
  assert.deepEqual(await chatRequest({},'r1',body),done);
});

test('an interrupted response retains the prefix and pending ID, recovery looks up only that ID',async t=>{
  const calls=[];
  let draft=pending('3d');
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls.push([url,options.method,options.body]);
    return options.method==='POST'?stream([packet(code)]):
      Response.json({status:'failed',error_code:'AI_CHAT_BALANCE_EXHAUSTED',checkpoint_source:code+'ship'});
  });
  await assert.rejects(chatRequest({},'r1',{studio:studioOptions('3d',draft,[])},null,null,source=>{
    draft=advanceCheckpoint(draft,'r1',source);
  }),/连接中断/);
  assert.equal(checkpointOf(draft),code);
  assert.equal(draft.pending,'r1');
  const result=await chatRequest({},draft.pending,null);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[1],['/api/chat/requests/r1','GET',null]);
  draft=advanceCheckpoint(draft,draft.pending,result.checkpoint_source);
  assert.equal(checkpointOf(draft),code+'ship');
});

test('platform stream errors preserve budget codes and receipts without marking an unknown POST as rejected',async t=>{
  const code='AI_CHAT_BALANCE_EXHAUSTED';
  const billing={status:'settled',charged_credits:'0.1234'};
  t.mock.method(globalThis,'fetch',async()=>stream([{type:'error',message:'余额不足',code,billing}]));
  await assert.rejects(chatRequest({},'r1',{messages:[]}),{message:'余额不足',code,billing,rejected:false});
});

test('only cumulative source prefixes of the current request are eligible for resume',()=>{
  for(const [kind,source] of [['game',html],['3d',code]]) {
    const draft=pending(kind);
    assert.equal(advanceCheckpoint(draft,'another',source),draft);
    const next=advanceCheckpoint(draft,'r1',source);
    assert.equal(next.project,draft.project);
    assert.equal(advanceCheckpoint(next,'r1',source.slice(0,-1)),next);
    assert.equal(advanceCheckpoint(next,'r1',' '+source),next);
    assert.equal(advanceCheckpoint(next,'r1',undefined),next);
    for(const bad of ['{"edits":[{"before":','```json\n{"edits":',source+'\x00',source+'汉'.repeat(checkpointLimit/3),
      source+(kind==='game'?'</script></body></html>':'\n// END_SCENE\n')]) {
      assert.equal(advanceCheckpoint(draft,'r1',bad),draft);
    }
    for (const blocked of [{...draft,repair:true},{...draft,project:blankProject(kind).project}]) {
      assert.equal(checkpointOf(blocked,source),'');
      assert.equal(studioOptions(kind,{...blocked,checkpoint:source},[]).continuation,undefined);
    }
  }
});

test('structured demo checkpoints resume incomplete data only, never repair patches',()=>{
  for (const kind of ['game','3d']) {
    const draft={...pending(kind),project:blankProject(kind).project};
    const source='{"title":"灯塔","version":';
    const next=advanceCheckpoint(draft,'r1',source);
    assert.equal(studioOptions(kind,next,[]).continuation,source);
    assert.equal(checkpointOf(draft,source+'1}'),'');
    assert.equal(checkpointOf(draft,'{"edits":['),'');
  }
});

test('resume sends the exact prefix with the old base, but exports, tasks and works omit it',()=>{
  const base=sourceProject('game','<html><body><script>start()</script></body></html>');
  const partial=advanceCheckpoint({...pending('game'),project:base,modify:true},'r1',html);
  const draft={...partial,...settledGeneration(partial,'r1','failed',undefined,'AI_CHAT_TIMEOUT','0.1234')};
  assert.equal(draft.pending,null);
  assert.deepEqual(studioOptions('game',draft,[]),{kind:'game',format:'html',base,continuation:html});
  assert.deepEqual(JSON.parse(exportFile('game',draft)).project,base);
  const tasks=projectTasks([draft]);
  assert.match(tasks[0].hint,/继续生成/);
  assert.match(tasks[0].error,/超时.*0\.1 积分/);
  assert.equal(tasks[0].refund,undefined);
  assert.equal(chargeNotice(draft.tasks[0],true),'本次已结算 0.1234 积分。');
  assert.doesNotMatch(JSON.stringify([tasks,projectWorks('game',[draft]),exportFile('game',draft)]),/const title/);
  const retry={...draft,pending:'r2'};
  const saved=advanceCheckpoint(retry,'r2',html+'const x=');
  assert.equal(saved.checkpoint,html+'const x=');
  const failed={...saved,...settledGeneration(saved,'r2','failed',undefined,'AI_CHAT_BALANCE_EXHAUSTED')};
  assert.equal(failed.checkpoint,saved.checkpoint);
  assert.match(projectTasks([failed])[0].error,/积分不足/);
  assert.equal(chargeNotice(failed.tasks[0]),'');
  assert.equal(projectTasks([failed])[1].hint,undefined);
  for (const reset of [clearCheckpoint,settledGeneration(saved,'r2','completed')]) {
    const after={...saved,...reset};
    assert.equal(checkpointOf(after),'');
    assert.equal(studioOptions('game',after,[]).continuation,undefined);
    assert.equal(after.project,base);
  }
});

test('pricing counts raw UTF-8 prefix bytes and the serialized base separately, auto search fits remaining capacity',()=>{
  const rates={image_bound:100,continuation_overhead:200,input_overhead:20,input_limit:10000,search_bound:20000};
  const draft={...pending('3d'),project:sourceProject('3d','scene.add(new THREE.Group())'),modify:true,checkpoint:code};
  const size=studioInputBytes(rates,draft,draft.prompt,1);
  assert.equal(size,300+Buffer.byteLength(draft.prompt+'\n当前作品数据：\n'+JSON.stringify(draft.project)+'\n续写前缀：\n'+code));
  assert.equal(studioInputBytes(rates,draft,draft.prompt,1,'auto'),rates.input_limit);
  assert.equal(studioInputBytes(rates,draft,draft.prompt,1,'answer'),size+rates.search_bound);
  assert.ok(studioInputBytes(rates,{...draft,checkpoint:code+' '.repeat(10000)},draft.prompt,1,'auto')>rates.input_limit);
});

test('detached streams cannot overwrite another user, workspace, project or a newer request',async t=>{
  const rows=new Map();
  const db={transaction(){
    const tx={objectStore:()=>({
      get:key=>read(rows.get(JSON.stringify(key))),
      put:row=>{rows.set(JSON.stringify([row.owner,row.kind,row.id]),structuredClone(row));return read(row.id);},
      index:()=>({getAll:([owner,kind])=>read([...rows.values()].filter(row=>row.owner===owner && row.kind===kind))})
    })};
    function read(value) {
      const request={result:structuredClone(value)};
      queueMicrotask(()=>{request.onsuccess?.();queueMicrotask(()=>tx.oncomplete?.());});
      return request;
    }
    return tx;
  }};
  const original=Object.getOwnPropertyDescriptor(globalThis,'indexedDB');
  Object.defineProperty(globalThis,'indexedDB',{configurable:true,value:{open(){
    const req={result:db};
    queueMicrotask(()=>req.onsuccess());
    return req;
  }}});
  t.after(()=>{if(original)Object.defineProperty(globalThis,'indexedDB',original);else delete globalThis.indexedDB;});
  const draft=pending('game');
  const save=source=>saveCheckpoint('user','game',draft.id,'r1',source);
  await saveProject('user','game',draft);
  await saveProject('other','game',draft);
  await saveProject('user','game',{...draft,id:'another'});
  await saveProject('user','3d',{...pending('3d'),id:draft.id});
  assert.equal(await save(html),html);
  assert.equal(await save(html.slice(0,-1)),html);
  assert.equal(await save(),html);
  assert.equal([...rows.values()].filter(row=>row.checkpoint).length,1);
  const saved=(await fetchProjects('user','game')).find(row=>row.id===draft.id);
  assert.equal(saved.pending,'r1');
  assert.equal(saved.checkpoint,html);
  assert.deepEqual(saved.project,draft.project);
  await updatePending('user','game',draft.id,'r1',row=>({...row,pending:'new-request'}));
  const stale=await updatePending('user','game',draft.id,'r1',row=>({...row,pending:null}));
  assert.equal(stale,undefined);
  assert.equal((await fetchProjects('user','game')).find(row=>row.id===draft.id).pending,'new-request');
  assert.equal(await save(html+'const changed='),undefined);
  assert.equal((await fetchProjects('user','game')).find(row=>row.id===draft.id).checkpoint,html);
  await saveProject('user','game',{...saved,...settledGeneration(saved,'r1','completed')});
  assert.equal(await save(html),undefined);
  assert.equal([...rows.values()].filter(row=>row.checkpoint).length,0);
});
