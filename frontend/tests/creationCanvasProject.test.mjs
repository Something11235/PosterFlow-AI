import assert from "node:assert/strict";
import test from "node:test";
import { connectCanvasNodes } from "../src/lib/creationCanvasProject.js";
import { canvasNodePrompt } from "../src/lib/creationCanvasStoryboard.js";
import { canvasViewProject, newCanvasNode, canvasNodeAtPoint, moveCanvasNode, canvasNodeBox, resizeCanvasNode, initialCanvasFields, placeBeside } from "../src/components/creationCanvasLayout.js";
import {
  CANVAS_LOGIN_READY, confirmGuestCanvasLogin, forgetGuestCanvasLogin,
  readGuestCanvasLogin, rememberGuestCanvasForLogin,
} from "../src/lib/creationCanvasLogin.js";

test("legacy references use the same name as new reference nodes without renaming custom assets", () => {
  const ref = initialCanvasFields().nodes.find(n=>n.type==="reference");
  assert.equal(ref.title,"参考素材");
  const legacy = {...ref,title:"参考图",assetKind:"video",filename:"主角.mp4",assetId:"keep"};
  const named = newCanvasNode("reference",100,200,"雨夜街头");
  const image = newCanvasNode("image",300,100,"参考图");
  const source = {nodes:[legacy,named,image],edges:[]};
  const view = canvasViewProject(source);
  assert.deepEqual(view.nodes[0],{...legacy,title:"参考素材"});
  assert.equal(view.nodes[1],named);
  assert.equal(view.nodes[2],image);
  assert.equal(legacy.title,"参考图");
  assert.equal(canvasViewProject(view),view);
});

test("prompt nodes work for either model and old video shortcuts have one display name", () => {
  const shared = {...newCanvasNode("prompt",0,300),text:"雨夜街道"};
  const legacy = {...newCanvasNode("prompt",0,0,"视频提示词"),text:"镜头推进"};
  const named = newCanvasNode("prompt",0,600,"我的运镜");
  const video = newCanvasNode("video",500,0), image = newCanvasNode("image",500,300);
  const clean = {nodes:[shared,named,video,image], edges:[]};
  assert.equal(canvasViewProject(clean),clean);
  let saved = {...clean,nodes:[...clean.nodes,legacy]};
  saved = connectCanvasNodes(saved,shared.id,image.id);
  saved = connectCanvasNodes(saved,shared.id,video.id);
  saved = connectCanvasNodes(saved,legacy.id,video.id);
  saved = connectCanvasNodes(saved,named.id,video.id);
  const view = canvasViewProject(saved);
  assert.equal(view.nodes.at(-1).title,"提示词");
  assert.equal(saved.nodes.at(-1).title,"视频提示词");
  assert.equal(view.nodes[1].title,"我的运镜");
  assert.equal(view.edges,saved.edges);
  assert.equal(canvasNodePrompt(view,image.id),"雨夜街道");
  assert.equal(canvasNodePrompt(view,video.id),"雨夜街道\n镜头推进");
});

test("context insertion respects canvas scale, pan and the taller video card", () => {
  const view = {x:-200,y:60,k:1.5};
  assert.deepEqual(canvasNodeAtPoint("video",{x:400,y:180},view,900,600),{x:287,y:71});
  const nearEdge = canvasNodeAtPoint("video",{x:730,y:350},view,900,600);
  assert.ok((nearEdge.x+226)*view.k+view.x<=893);
  assert.ok((nearEdge.y+218)*view.k+view.y<=593);
  const small = canvasNodeAtPoint("prompt",{x:0,y:0},{x:50,y:20,k:.5},400,300);
  assert.deepEqual(small,{x:-84,y:-24});
});

function scene() {
  return {
    nodes: [
      { id: "text", type: "prompt" }, { id: "ref", type: "reference" }, { id: "image", type: "image" },
      { id: "video", type: "video" }, { id: "tail", type: "frame" }, { id: "next", type: "video" },
    ],
    edges: [],
  };
}

test("node displacement composes with other edits and preserves connections and generation results", () => {
  const project = {
    nodes: [{ id: "image", x: 0, y: 0, run: { requestId: "kept" } }, { id: "video", x: 30, y: 40 }],
    edges: [{ from: "image", to: "video" }],
  };
  const firstViewport = { x: 17, y: 24, k: 0.8 };
  const firstDrag = moveCanvasNode(project, "image", -70, 51, firstViewport);
  const moved = moveCanvasNode(firstDrag, "image", 8, -8, { x: 0, y: 0, k: 1 });
  assert.deepEqual(moved.nodes[0], { id: "image", x: -62, y: 43, run: { requestId: "kept" } });
  assert.equal(moved.nodes[1], project.nodes[1]);
  assert.equal(moved.edges, project.edges);
  assert.equal(moved.viewport, firstViewport);
  assert.equal(project.nodes[0].x, 0);
  assert.equal(moveCanvasNode(project, "image", 0, 0), project);
});

test("reference and prompt reach an image, its video, and a subsequent shot through the tail frame", () => {
  const empty = scene();
  const pairs = [["ref", "image"], ["text", "image"], ["image", "video"], ["video", "tail"], ["tail", "next"]];
  const result = pairs.reduce((p, [from, to]) => connectCanvasNodes(p, from, to), empty);
  assert.deepEqual(result.edges.map(edge => [edge.from, edge.to]), pairs);
  assert.equal(empty.edges.length, 0);
  assert.equal(new Set(result.edges.map(edge => edge.id)).size, pairs.length);
  assert.equal(result.nodes.some(node => node.run), false);
  assert.throws(() => connectCanvasNodes(result, "tail", "image"), /流回/);
  assert.throws(() => connectCanvasNodes(result, "ref", "image"), /已经连接/);
});

test("validates input types, one source per tail, missing nodes and self-links", () => {
  const empty = scene();
  assert.throws(() => connectCanvasNodes(empty, "text", "tail"), /类型不匹配/);
  assert.throws(() => connectCanvasNodes(empty, "image", "image"), /另一个/);
  assert.throws(() => connectCanvasNodes(empty, "gone", "image"), /节点/);
  const connected = connectCanvasNodes(empty, "video", "tail");
  assert.throws(() => connectCanvasNodes(connected, "next", "tail"), /一段视频/);
  const branch = connectCanvasNodes(connectCanvasNodes(empty, "image", "video"), "image", "next");
  assert.deepEqual(branch.edges.map(e => e.from), ["image", "image"]);
  const videoChain = connectCanvasNodes(empty, "video", "next");
  assert.throws(() => connectCanvasNodes(videoChain, "next", "video"), /流回/);
  for (const assetKind of ["video","audio","document"]) {
    const reference = {id:"other",type:"reference",assetKind};
    const media = {...empty,nodes:[...empty.nodes,reference]};
    assert.throws(() => connectCanvasNodes(media,"other","image"), /仅支持图片/);
    assert.equal(connectCanvasNodes(media,"other","video").edges[0].from,"other");
  }
});

test("a guest handoff can only bind the account explicitly confirmed in this tab", t => {
  const rows = new Map();
  const storage = {
    getItem: key => rows.get(key) ?? null,
    setItem: (key, value) => rows.set(key, value),
    removeItem: key => rows.delete(key),
  };
  for (const [name, value] of Object.entries({ sessionStorage: storage, window: new EventTarget() })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }
  let ready = 0;
  window.addEventListener(CANVAS_LOGIN_READY, () => ready++);
  confirmGuestCanvasLogin("other-tab-user");
  assert.equal(ready, 0);
  rememberGuestCanvasForLogin("draft-one");
  assert.equal(readGuestCanvasLogin().owner, null);
  confirmGuestCanvasLogin("user-one");
  confirmGuestCanvasLogin("user-two");
  assert.equal(ready, 1);
  assert.equal(readGuestCanvasLogin().owner, "user-one");
  const first = readGuestCanvasLogin().token;
  rememberGuestCanvasForLogin("draft-two");
  forgetGuestCanvasLogin(first);
  assert.equal(readGuestCanvasLogin().projectId, "draft-two");
  forgetGuestCanvasLogin();
  confirmGuestCanvasLogin("user-two");
  assert.equal(readGuestCanvasLogin(), null);
});

test("all six legacy cards resize around the opposite anchor and keep sizes when moved", () => {
  const project = initialCanvasFields();
  for (const n of project.nodes) {
    const box = canvasNodeBox(n);
    assert.equal(box.width, 226);
    for (const edge of ["n","e","s","w","nw","ne","sw","se"]) {
      const dx = edge.includes("w") ? -75 : 75;
      const dy = edge.includes("n") ? -46 : 46;
      const r = resizeCanvasNode(n, edge, dx, dy);
      assert.equal(r.x, n.x - (edge.includes("w") ? 75 : 0));
      assert.equal(r.y, n.y - (edge.includes("n") ? 46 : 0));
      assert.equal(r.width, box.width + (/[we]/.test(edge) ? 75 : 0));
      assert.equal(r.height, box.height + (/[ns]/.test(edge) ? 46 : 0));
      const moved = moveCanvasNode({nodes:[{...n, ...r}]}, n.id, 42, 20);
      assert.deepEqual(canvasNodeBox(moved.nodes[0]), {...r,x:r.x+42,y:r.y+20});
    }
    const small = resizeCanvasNode(n, "nw", 4000, 4000);
    assert.equal(small.x+small.width,n.x+226);
    assert.equal(small.y+small.height,n.y+box.height);
    assert.ok(small.height >= 144 && small.width >= 168);
  }
});

test("a follow-up node clears enlarged cards", () => {
  const n = {type:"video",x:0,y:0,width:420};
  const other = {...n,x:480,height:510};
  const next = placeBeside([n,other], n, {type:"audio",x:0,y:0});
  assert.ok(next.x > 420 && next.y > 510);
});
