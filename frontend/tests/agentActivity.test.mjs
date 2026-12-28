import {test} from "node:test";
import assert from "node:assert/strict";
import {activeAgentRows,withAgentLock} from "../src/lib/agent/activity.js";

const row={id:"a",status:"running",tasks:[
  {id:"a",status:"running",title:"工作中的任务"},
  {id:"b",status:"running",title:"受理中的服务"},
  {id:"c",status:"completed",title:"已确认"},
]};
test("the task center distinguishes live work from stale running markers after a browser tab closes",async()=>{
  const list=[row];
  let queries=0;
  const prior={query:async()=>{queries++;return {held:[{name:"posterflow.agent.demo.a"}]};}};
  assert.deepEqual(await activeAgentRows("demo",list,prior),row.tasks);
  const other=await activeAgentRows("someone-else",list,prior);
  assert.deepEqual(other.map(s=>s.status),["unknown","unknown","completed"]);
  assert.match(other[0].hint,/本机处理已暂停/);
  assert.match(other[1].hint,/原单/);
  assert.equal(row.tasks[0].status,"running");
  assert.equal(queries,2);
  assert.deepEqual(await activeAgentRows("demo",[{id:"b",tasks:[],status:"completed"}],prior),[]);
  assert.equal(queries,2);
});

test("the fallback lock covers in-tab execution and releases after failure without opening another tab",async()=>{
  await assert.rejects(withAgentLock("demo","a",async acquired=>{
    assert(acquired);
    assert.deepEqual(await activeAgentRows("demo",[row],null),row.tasks);
    assert.equal(await withAgentLock("demo","a",lock=>!!lock,null),false);
    throw new Error("closed");
  },null),/closed/);
  const stale=await activeAgentRows("demo",[row],{query:async()=>{throw Error("denied");}});
  assert.equal(stale[0].status,"unknown");
  assert.equal(await withAgentLock("demo","a",lock=>!!lock,null),true);
});
