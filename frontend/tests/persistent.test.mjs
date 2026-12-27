import test from "node:test";
import assert from "node:assert/strict";
import {createPersistentRun, defaultPlan, repeatedOutput, requestCeiling} from "../src/lib/persistent.js";

const ok = (amount="0.0713") => ({status:"succeeded", reply:"done", billing:{status:"settled",charged_credits:amount}});
const fail = {code:'PERSISTENT_STOPPED', rejected:true};

test("automatic reviews can pass the old round limit while work is advancing", async () => {
  assert.equal(createPersistentRun(null), null);
  assert.deepEqual(defaultPlan,{budget:5});
  const plan = {...defaultPlan}, r = createPersistentRun(plan);
  plan.budget = 1;
  for (let i=1; i<=8; i++) {
    assert.equal(r.round,i);
    await r.request(async()=>ok('0.2'),{},i,{});
    assert.equal(r.next(),true);
  }
  for (const value of [{budget:0},{budget:'1.00001'},{budget:'101'}]) {
    assert.throws(()=>createPersistentRun({...defaultPlan,...value}));
  }
});

test("loop detection recognizes non-adjacent versions and is isolated per task", () => {
  const seen = repeatedOutput();
  assert.equal(seen("A"),false);
  assert.equal(seen("B"),false);
  assert.equal(seen("\nA "),true);
  assert.equal(repeatedOutput()("A"),false);
});

test("one allowance across search, continuation, review, and same-id recovery", async () => {
  const r = createPersistentRun(defaultPlan);
  const caps = [];
  const send = async (_, id, body) => {
    if (body) { caps.push(body.persistent_budget); assert.equal(body.allow_stop,true); }
    if(id === 'segment' && body) throw new Error('disconnect');
    return ok(id==='review' ? '4.8574' : '0.0713');
  };
  const body = {messages:[]};
  await r.request(send,{},'search',body);
  await assert.rejects(r.request(send,{},'segment',body),/disconnect/);
  assert.equal(r.next(),false);
  await r.request(send,{},'segment',null);
  await r.request(send,{},'segment',null);
  assert.equal(r.next(),true);
  assert.equal((await r.request(send,{},'review',body)).reply,'done');
  assert.deepEqual(body,{messages:[]});
  assert.deepEqual(caps,['5','4.9287','4.8574']);
  assert.equal(r.spent,5);
  assert.equal(r.next(),false);
  await assert.rejects(r.request(send,{},'extra',body),fail);
});

test("a pending, mismatched, held or missing receipt never authorizes further billing", async () => {
  for(const result of [null,{status:'processing'},{status:'succeeded'},{...ok(),request_id:'other'},
    {...ok(),billing:{status:'held',charged_credits:0}},ok('-1'),ok('bad')]) {
    const run=createPersistentRun(defaultPlan);
    let count=0;
    const send=async()=>{ count++; return result; };
    await run.request(send,{},'a',{}).catch(()=>{});
    assert.equal(run.next(),false);
    await assert.rejects(run.request(send,{},'b',{}),fail);
    assert.equal(count,1);
  }
});

test("a late receipt updates the tally but cannot restart a stopped run",async()=>{
  const run=createPersistentRun(defaultPlan);
  await run.request(async()=>({status:'processing'}),{},'a',{});
  run.stop();
  await run.request(async()=>ok(),{},'a',null);
  assert.equal(run.spent,0.0713);
  assert.equal(run.next(),false);
  await assert.rejects(run.request(()=>assert.fail(),{},'b',{}),fail);
});

test("only confirmed studio checkpoints can continue after interrupted requests",async()=>{
  for(const studio of [true,false]) {
    const run=createPersistentRun(defaultPlan);
    await run.request(async()=>({status:'processing'}),{},'a',{studio});
    await run.request(async()=>({...ok(),status:'failed',error_code:'AI_CHAT_TIMEOUT',checkpoint_source:'draft'}),{},'a',null);
    assert.equal(run.next(),studio);
  }
});

test("custom runs are isolated from platform billing and never switch service",async()=>{
  const r=createPersistentRun(defaultPlan,{custom:true});
  await r.request(async(_,id,body)=>{assert.deepEqual(body,{});return {status:'succeeded'};},{},'a',{},null,{});
  assert.equal(r.spent,0);
  assert.equal(r.next(),true);
  await assert.rejects(r.request(()=>assert.fail(),{},'b',{}),fail);
  await assert.rejects(createPersistentRun(defaultPlan).request(()=>assert.fail(),{},'c',{},null,{}),fail);
});

test("POST replay and runaway segments are blocked even when the invoice is zero",async()=>{
  for (const custom of [true,false]) {
    const r=createPersistentRun({budget:1},{custom});
    const connection=custom ? {} : undefined;
    for(let i=1;i<=requestCeiling(custom);i++) await r.request(async()=>ok('0'),{},i,{},null,connection);
    assert.equal(r.next(),false);
    await assert.rejects(r.request(()=>assert.fail(),{},'extra',{},null,connection),fail);
  }
  const duplicate=createPersistentRun(defaultPlan);
  await duplicate.request(async()=>ok(),{},'a',{});
  await assert.rejects(duplicate.request(()=>assert.fail(),{},'a',{}),fail);
});
