import {test} from "node:test";
import assert from "node:assert/strict";
import { createTaskCenter } from "../src/lib/taskCenter.js";

function storage() {
  const data = new Map();
  return { getItem:key => data.get(key) ?? null, setItem:(key, value) => data.set(key, String(value)) };
}
const environment = () => ({localStorage:storage(), sessionStorage:storage()});
const job = (status, options) => ({id:"request-1", createdAt:Date.now(), status, canQuery:true, canRetry:true, ...options});

test("when the standalone media page and canvas report the same run, count and notify once", () => {
  const hub = createTaskCenter("one", environment());
  hub.sync("image", [job("running")]);
  hub.sync("canvas", [job("running", {type:"image", projectId:"p", nodeId:"n"})]);
  assert.equal(hub.getSnapshot().rows.length, 1);
  assert.equal(hub.getSnapshot().rows[0].source, "canvas");
  assert.equal(hub.active("canvas"), true);
  hub.sync("image",[job("completed")]);
  const first = hub.getSnapshot().notice;
  assert.equal(first.count,1);
  hub.sync("canvas",[job("completed",{type:"image", projectId:"p",nodeId:"n"})]);
  assert.strictEqual(hub.getSnapshot().notice, first);
  assert.equal(hub.active("canvas"), false);
  assert.equal(hub.getSnapshot().rows[0].fromCanvas, true);
  hub.dismiss();
  hub.sync("image",[job("completed")]);
  assert.equal(hub.getSnapshot().notice, null);
});

test("unread results remain on the launcher after the toast expires, until opened or disabled",()=>{
  const hub=createTaskCenter("one",environment());
  hub.sync("3d",[job("running")]);
  hub.sync("3d",[job("completed")]);
  hub.dismiss();
  assert.deepEqual(hub.getSnapshot().unread,["3d:request-1"]);
  hub.sync("game",[job("running")]);
  hub.sync("game",[job("failed")]);
  assert.equal(hub.getSnapshot().unread.length,2);
  hub.open();
  assert.deepEqual(hub.getSnapshot().unread,[]);
  hub.close();
  hub.toggle();
  hub.sync("audio",[job("running")]);
  hub.sync("audio",[job("failed")]);
  assert.deepEqual(hub.getSnapshot().unread,[]);
});

test("unknown jobs never offer retries and only dispatch once to the ready workspace", () => {
  const hub = createTaskCenter("one", environment());
  hub.sync("audio", [job("unknown")]);
  const row = hub.getSnapshot().rows[0];
  assert.equal(row.canRetry, false);
  assert.equal(hub.request("retry", row), false);
  assert.ok(hub.request("query", row));
  const command = hub.getSnapshot().command;
  assert.equal(hub.take(command), undefined);
  const calls = [];
  const release = hub.attach("audio", (action,item) => calls.push([action,item.id]));
  hub.take(command)();
  assert.equal(hub.take(command), undefined);
  assert.deepEqual(calls,[["query","request-1"]]);
  hub.sync("audio",[job("failed")]);
  assert.equal(hub.request("query", row), false);
  assert.equal(hub.getSnapshot().rows[0].refund, undefined);
  release();
  assert.equal(hub.getSnapshot().rows[0].canRetry, false);
});

test("refresh keeps only routing details, distinguishes stale work from active work and isolates users", () => {
  const env = environment();
  const hub = createTaskCenter("one", env);
  hub.sync("music", [job("running",{billing:"custom", title:"secret words", error:"secret reason", model:"secret model", key:"secret key"})]);
  hub.sync("ppt", [job("failed",{projectId:"deck",refund:"refunded"})]);
  hub.toggle();
  const cache = env.sessionStorage.getItem("posterflow.task-center.v1:one");
  assert.doesNotMatch(cache, /secret/);
  const restored = createTaskCenter("one",env);
  assert.equal(restored.getSnapshot().enabled,false);
  const [music, ppt] = restored.getSnapshot().rows;
  assert.equal(music.billing,"custom");
  assert.equal(music.status, "unknown");
  assert.equal(music.canQuery,true);
  assert.equal(ppt.projectId,"deck");
  assert.equal(ppt.refund,"refunded");
  assert.equal(ppt.canRetry,true);
  restored.sync("music",[job("completed")]);
  assert.equal(restored.getSnapshot().notice,null);
  const second = createTaskCenter("two", env).getSnapshot();
  assert.equal(second.enabled,true);
  assert.deepEqual(second.rows,[]);
});

test("storage failure, missing rows and corrupt metadata cannot block the live task list", () => {
  const env = environment();
  env.sessionStorage.setItem("posterflow.task-center.v1:a",JSON.stringify([job("running",{source:"video",id:"https://not.an.id/"})]));
  assert.deepEqual(createTaskCenter("a", env).getSnapshot().rows,[]);
  const hub = createTaskCenter("a", {});
  hub.sync("image", [null, job("completed",{id:"bad/url"}),job("failed",{refund:"refunded"})]);
  assert.equal(hub.getSnapshot().rows.length,1);
  assert.equal(hub.getSnapshot().notice,null);
  hub.sync("image", []);
  assert.deepEqual(hub.getSnapshot().rows,[]);
});

test("discovery badge clears on open for this owner without affecting task notifications", () => {
  const env = environment();
  const hub = createTaskCenter("one", env);
  hub.sync("image", [job("running")]);
  assert.equal(hub.getSnapshot().unseen, true);
  hub.open();
  hub.close();
  assert.equal(hub.getSnapshot().unseen, false);
  assert.equal(hub.getSnapshot().enabled, true);
  assert.equal(createTaskCenter("one", env).getSnapshot().unseen, false);
  assert.equal(createTaskCenter("two", env).getSnapshot().unseen, true);
  const temporary = createTaskCenter("one", {});
  temporary.open();
  assert.equal(temporary.getSnapshot().unseen, false);
});

test("removing one canvas project forgets its navigation and notification, not another project or the media receipt", () => {
  const env=environment();
  const hub=createTaskCenter("owner",env);
  const deleted={projectId:"a",type:"image",nodeId:"n"};
  const other=job("completed",{id:"other",projectId:"b",type:"video"});
  hub.sync("canvas",[job("running",deleted),other]);
  hub.sync("canvas",[job("completed",deleted),other]);
  assert.equal(hub.getSnapshot().notice.row.projectId,"a");
  hub.sync("image",[job("completed")]);
  hub.openProject("canvas","a");
  hub.forgetCanvasProject("a");
  assert.equal(hub.getSnapshot().command,null);
  assert.equal(hub.getSnapshot().notice,null);
  assert.ok(hub.getSnapshot().rows.some(r=>r.source==="image"&&r.id==="request-1"));
  assert.ok(hub.getSnapshot().rows.some(r=>r.projectId==="b"));
  assert.ok(!createTaskCenter("owner",env).getSnapshot().rows.some(r=>r.projectId==="a"));
});
