import test from "node:test";
import assert from "node:assert/strict";
import {initialCanvasFields} from "../src/components/creationCanvasLayout.js";
import {shareWorkflow,restoreWorkflow} from "../src/lib/canvasWorkflow.js";

test("public graph only contains creative fields, never runs, private assets or conversations",()=>{
  const project=initialCanvasFields("private");
  project.chat={message:"private"};
  Object.assign(project.nodes[0],{assetKind:"image",assetId:"private",filename:"private.png",url:"https://private.invalid"});
  Object.assign(project.nodes[1],{text:"private https://example.invalid/signed?token=test"});
  Object.assign(project.nodes[2],{model:"retired-model",params:{resolution:"1K",link_url:"private",custom:"private"},run:{url:"private"}});
  const result=shareWorkflow(project);
  assert.doesNotMatch(JSON.stringify(result),/private|signed|invalid|assetId|requestId/);
  const copy=restoreWorkflow(result);
  assert.equal(copy.nodes[2].model,"retired-model");
  assert.equal(copy.nodes[2].params.resolution,"1K");
  assert.equal(copy.edges.length,project.edges.length);
  assert.equal(copy.nodes[1].text,"");
  for(const n of copy.nodes)assert(!project.nodes.some(old=>old.id===n.id));
  copy.nodes[1].text="changed";
  assert.match(project.nodes[1].text,/private/);
  assert.doesNotMatch(JSON.stringify(shareWorkflow(project,{prompts:[project.nodes[1].id]})),/signed|invalid/);
  result.edges.push([4,2]);
  assert.throws(()=>restoreWorkflow(result),/回/);
  result.nodes[1].type="removed";
  assert.throws(()=>restoreWorkflow(result),/失效/);
});
test("using a recipe substitutes one image prompt and reserves unassigned reference slots",()=>{
  const project=initialCanvasFields();
  const recipe={title:"private",model:"test-v1",prompt:"雨天",refs:[{id:"private"},{id:"private"}],resolution:"1K"};
  const data=shareWorkflow(project,{target:project.nodes[2].id,recipe});
  assert.doesNotMatch(JSON.stringify(data),/private/);
  const draft=restoreWorkflow(data);
  assert.equal(draft.nodes.filter(n=>n.type==="reference").length,2);
  assert.equal(draft.nodes[2].model,"test-v1");
  assert.equal(draft.nodes[6].text,"雨天");
  assert.equal(project.nodes.length,6);
});
