import test from "node:test";
import assert from "node:assert/strict";
import { promptMeasure, promptExcerpt, reviewFields, imagePromptFields } from "../src/lib/promptDelivery.js";
import { addStoryboardShots, canvasPromptMeter, canvasNodePrompt, getStoryboard, setShotModel, setShotPrompt, storyboardPlan } from "../src/lib/creationCanvasStoryboard.js";
import { canvasGenerationSettings, submitCanvasGeneration } from "../src/lib/creationCanvasGeneration.js";
import { prepareMediaAssist, assembledTextReply, canvasTextPayload } from "../src/lib/creationCanvasText.js";
import { applyCanvasEdit, previewCanvasEdit, undoCanvasEdit } from "../src/lib/canvasAssistant.js";
import { VIDEO_MODELS } from "../src/lib/studioCatalog.js";
import { VIDEO_MODEL, videoPromptLimit, buildVideoParameters, defaultVideoForModel } from "../src/lib/video.js";

const empty = { id:"long-text", nodes:[], edges:[] };
const context = {authenticated:true, authHeaders:{Authorization:"Bearer example"}};

test("Unicode, whitespace and all excerpt modes agree with the provider budget", () => {
  const original = "  🎥海岸线\n落日快要出现的最后一秒🎬  ";
  assert.equal(promptMeasure("  " + "🎬".repeat(6000) + "\n").extra, 0);
  assert.equal(promptExcerpt(original, 4), "🎥海岸线");
  assert.equal(promptExcerpt(original, 3,"end"), "一秒🎬");
  assert.equal(promptExcerpt(original, 9,"both"), "🎥海岸\n…\n一秒🎬");
  for (const limit of [1, 2, 3, 4, 5, 8, 10, 30]) {
    for (const mode of ["start", "end", "both"]) {
      const selected = promptExcerpt(original,limit,mode);
      assert.ok(selected && selected.isWellFormed() && Array.from(selected).length <= limit);
    }
  }
  const negative = "避".repeat(6001);
  assert.deepEqual(reviewFields(imagePromptFields(original, negative)).map(({key,extra})=>[key,extra]), [["negativePrompt",1]]);
});

test("every live video option accepts its exact limit on the canvas without truncation and rejects unreviewed overflow", async t => {
  const sent=[];
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    assert.equal(url,"/api/video/generations");
    sent.push(JSON.parse(init.body).parameters);
    return Response.json({job:{status:"processing"}});
  });
  const limits = new Set();
  for (const {id:model} of VIDEO_MODELS.filter(m=>m.available)) {
    const limit=videoPromptLimit(model);
    limits.add(limit);
    const prompt="镜".repeat(limit - 1)+"🎥";
    const count=sent.length;
    const settings=canvasGenerationSettings({kind:"video",model,context});
    const run = await submitCanvasGeneration({...settings,context,requestId:crypto.randomUUID(),prompt});
    assert.equal(run.status,"pending", model+" "+run.message);
    assert.equal(sent.length,count+1);
    assert.equal(sent.at(-1).prompt,prompt,model);
    assert.throws(()=>buildVideoParameters({...defaultVideoForModel(model),prompt:prompt+"末"}),model);
  }
  assert.deepEqual([...limits].sort((a,b)=>a-b),[4000,7000,20000,32000]);
});

test("a shared prompt has separate delivery budgets and remains intact after switching models", () => {
  const prompt = "场景".repeat(15000);
  assert.equal(canvasPromptMeter("image","",prompt).extra,24000);
  assert.equal(canvasPromptMeter("video",VIDEO_MODEL,prompt).extra,0);
  assert.equal(canvasPromptMeter("video","seedance-2.0",prompt).extra,26000);
  assert.equal(canvasPromptMeter("video","MiniMax-H3",prompt).extra,23000);
  assert.equal(canvasPromptMeter("video","wan3.0-video",prompt).extra,10000);
  const original = { ...empty,nodes:[{id:"text",type:"prompt",text:prompt,title:"素材"}] };
  const edit = previewCanvasEdit(original,{target:"text",field:"text",instruction:"追加夜晚"});
  assert.equal(undoCanvasEdit(applyCanvasEdit(original, edit)).nodes[0].text,prompt);
});

test("count the final storyboard message including every input, description and camera, and invalidate stale approvals", () => {
  let project=addStoryboardShots(empty, [
    {title:"一",description:"窗前",camera:"推近",videoPrompt:"片".repeat(32000),imagePrompt:"图".repeat(6000)},
    {title:"二",videoPrompt:"景".repeat(7001),imagePrompt:"白色"},
  ]);
  const [a,b]=getStoryboard(project).shots;
  project=setShotModel(project,a.id,"video",VIDEO_MODEL,context);
  project=setShotModel(project,b.id,"video","MiniMax-H3",context);
  project={...project,nodes:project.nodes.concat({id:"also",type:"prompt",text:"第二段"}),edges:project.edges.concat({from:"also",to:a.videoNodeId})};
  const text=canvasNodePrompt(project,a.videoNodeId);
  assert.ok(text.includes("第二段") && text.endsWith("画面：窗前\n运镜：推近"));
  const ids=[a.id,b.id], plan=storyboardPlan(project,ids,"video",context);
  assert.deepEqual(plan.items.map(item=>item.error),["",""]);
  assert.deepEqual(plan.items.map(item=>item.promptInfo.extra),[Array.from(text).length-32000,1]);
  assert.equal(storyboardPlan(project,ids,"image",context).items[0].promptInfo.extra,6);
  const changed=setShotPrompt(project,b.id,"video","镜".repeat(7001));
  assert.notEqual(plan.signature,storyboardPlan(changed,ids,"video",context).signature);
  assert.equal(canvasNodePrompt(project,a.videoNodeId),text);
});

test("long completions keep the full source across polling without resending an existing task or affecting bounded fields", () => {
  const raw={kind:"video",action:"complete",text:"场".repeat(31999)+"尾"};
  const input=prepareMediaAssist(raw);
  const payload=canvasTextPayload(input,"request");
  assert.equal(payload.continuation_only,true);
  assert.equal(payload.text,raw.text);
  const result={status:"succeeded",prompt:"渐黑。"};
  assert.equal(assembledTextReply(input,result).prompt,raw.text+"\n渐黑。");
  assert.equal(assembledTextReply(raw,result),result);
  assert.equal(prepareMediaAssist({...raw,maxLength:500}).appendOnly,undefined);
  assert.equal(prepareMediaAssist({...raw,kind:"music"}).appendOnly,undefined);
  assert.equal(assembledTextReply(input,{status:"processing"}).prompt,undefined);
});
