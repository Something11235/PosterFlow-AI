import assert from 'node:assert/strict';
import {test} from 'node:test';
import {watchStudioRequest} from '../src/lib/spatial/recovery.js';
import {projectTasks} from '../src/lib/spatial/records.js';

const draft={id:'studio-a',pending:'req-a',project:{mode:'three',code:''},title:'A',prompt:'tower'};
const status='processing';
function setup(t,replies) {
  const calls=[],writes=[],states=[],events=new Map();
  const env={navigator:{onLine:true},hidden:false,
    addEventListener:(name,fn)=>events.set(name,fn),removeEventListener:name=>events.delete(name),
    setTimeout(fn,ms){assert.equal(this.timer,undefined);this.timer=fn;this.delay=ms;return 1;},
    clearTimeout(){delete this.timer;},
    tick(){const fn=this.timer;delete this.timer;return fn();}};
  env.document=env;
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    calls.push([url,init.method,init.body]);
    const result=replies.shift();
    if(result instanceof Error)throw result;
    return Response.json(await result);
  });
  const book={
    finishGeneration(...args){writes.push(args);return draft;},
    recordCheckpoint(row,rid,checkpoint){return {...row,checkpoint};},
    failGeneration(...args){writes.push(args);return true;},
  };
  const stop=watchStudioRequest(draft,{env,book,headers:()=>({}),status:s=>states.push(s),refresh:()=>states.push('refreshed')});
  t.after(()=>stop());
  return {calls,writes,states,events,env,stop};
}

test('restoring uses the original GET only, waits for visibility and saves a terminal result once',async t=>{
  const project={mode:'three',code:'// example'};
  const {calls,writes,states,events,env}=setup(t,[{status},{status:'succeeded',reply:JSON.stringify({project}),billing:{charged_credits:'0.1234'}}]);
  await env.tick();
  assert.equal(env.delay,5000);
  const [task]=projectTasks([draft],new Set(),new Map([[draft.pending,states.at(-1)]]));
  assert.equal(task.status,'running');
  assert.equal(task.canQuery,false);
  env.hidden=true;
  await env.tick();
  assert.equal(calls.length,1);
  env.hidden=false;
  events.get('visibilitychange')();
  await env.tick();
  assert.deepEqual(calls,Array(2).fill(['/api/chat/requests/req-a','GET',null]));
  assert.deepEqual(writes,[[{project},draft.pending,draft,'0.1234']]);
  assert.equal(events.size,0);
  assert.equal(env.timer,undefined);
  assert.equal(states.at(-1),'refreshed');
});

test('temporary or mismatched reads never resubmit, bogus receipts fall back to manual lookup',async t=>{
  const {calls,writes,states,events,env}=setup(t,[new Error(),{request_id:'another',status:'failed'},
    {status:'failed',billing:{status:'held'}},{status:'invalid'}]);
  for(let n=0;n<4;n++)await env.tick();
  assert.equal(states.at(-1),'manual');
  assert.ok(calls.every(c=>c[1]==='GET'));
  assert.equal(events.size,0);
  assert.equal(writes.length,0);
  assert.ok(projectTasks([draft],null,new Map([[draft.pending,'manual']]))[0].canQuery);
});

test('a chargeable timeout keeps existing partial source and never starts another segment',async t=>{
  const prefix='// 标题：灯塔\nconst tower=';
  const {env,writes,calls}=setup(t,[{status:'failed',checkpoint_source:prefix,error_code:'AI_CHAT_TIMEOUT',
    billing:{status:'settled',charged_credits:'0.0201'}}]);
  await env.tick();
  assert.equal(writes[0][1].checkpoint,prefix);
  assert.equal(writes[0][1].tasks[0].charged,'0.0201');
  assert.equal(calls.length,1);
  assert.equal(env.timer,undefined);
});

test('owner change discards a late receipt before applying a result',async t=>{
  const {env,writes,stop}=setup(t,[{status:'succeeded',reply:'{}'}]);
  const poll=env.tick();
  stop();
  await poll;
  assert.equal(writes.length,0);
});
