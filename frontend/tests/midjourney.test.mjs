import test from "node:test";
import assert from "node:assert/strict";
import { IMAGE_MODEL_OPTIONS, DEFAULT_PLATFORM_MODEL, MIDJOURNEY_V9, imageSubmitPrice, imageRatioKeys, imageCreditCost, imageResolutionSpec, imageSelectedPricingLabel } from "../src/lib/provider.js";
import { midjourneyFields, midjourneyActions, midjourneyFollowUpFields } from "../src/lib/midjourney.js";
import { negativePromptFields } from "../src/lib/negativePrompt.js";
import { imageComparePlan } from "../src/lib/imageComparePlan.js";
import { comparisonRequest } from "../src/lib/imageCompareJobs.js";
import { restoreCommunityImage } from "../src/lib/communityImage.js";

import { imageJobMetadata } from "../src/lib/apimartImages.js";
import { createImageTaskStore } from "../src/lib/imageTasks.js";
import { imageWorkDraft } from "../src/lib/workRecreation.js";
import { canvasPortableParams } from "../src/lib/canvasWorkflow.js";

const models = ["midjourney-v8.2", "midjourney-niji-8"];
const [mj] = models;

test("Midjourney is last in the picker with four independently priced outputs", () => {
  assert.deepEqual(IMAGE_MODEL_OPTIONS.slice(-3).map(m => m.value), [MIDJOURNEY_V9, ...models]);
  for (const id of models) {
    assert.equal(imageResolutionSpec(id).fixedCount, 4);
    assert.equal(imageSelectedPricingLabel(id), "Relax · 固定生成 4 张 · 共 6 积分");
    assert.equal(imageSelectedPricingLabel(id, 1, "", "png", "fast"), "Fast · 固定生成 4 张 · 共 8 积分");
    assert.equal(imageCreditCost(id), 1.5);
    assert.equal(imageCreditCost(id, 1, "", "png", "fast"), 2);
    assert.deepEqual(negativePromptFields(id, "platform", "雨"), {negative_prompt:"雨"});
    assert.deepEqual(midjourneyFields(id), {count:4,mj_action:"imagine",mj_speed:"relax"});
  }
  assert.deepEqual(midjourneyFields(DEFAULT_PLATFORM_MODEL, {mj_speed:"fast"}), {});
});

test("V9 always uses Fast with four images and independent HD and Thinking prices", () => {
  const id = MIDJOURNEY_V9;
  assert.equal(id, "midjourney-v9");
  assert.deepEqual(midjourneyFields(id), {count:4,mj_speed:"fast",mj_action:"imagine"});
  for (const [mj_hd, mj_thinking, unit] of [[false,false,2], [true,false,3], [false,true,4], [true,true,5]]) {
    const mjSettings = {mj_hd, mj_thinking, mj_speed:"relax", mj_action:"edits", mj_iw:1.5};
    const draft = {prompt:"夜景", billingMode:"platform", mjSettings, referenceFiles:[{size:50}]};
    const {body} = comparisonRequest(draft, id, "request");
    assert.deepEqual([body.mj_action, body.mj_speed, body.count, body.mj_iw], ["imagine", "fast", 4, 1.5]);
    assert.deepEqual([!!body.mj_hd, !!body.mj_thinking], [mj_hd,mj_thinking]);
    assert.equal(imageCreditCost(id, 1, "", "png", mjSettings), unit);
    assert.equal(imageSubmitPrice(id, 1, "", "png", 1, mjSettings), unit * 4 + " 积分");
    const plan = imageComparePlan(draft, [id,...models]);
    assert.equal(plan.total, unit * 4 + 12);
    assert.match(plan.items[0].config, /^Fast/);
    assert.ok(imageSelectedPricingLabel(id, 1, "", "png", mjSettings).endsWith("共 " + unit * 4 + " 积分"));
    for (const old of models) assert.equal(comparisonRequest(draft, old, "req").body.mj_thinking, undefined);
    const task = {id:"parent",model:id,status:"completed",images:[{}],parameters:body};
    const [variation, reroll] = midjourneyActions(task);
    assert.deepEqual(midjourneyActions(task).map(a=>[a.id, a.credits]), [["variation", unit*4], ["reroll", unit*4]]);
    assert.deepEqual(midjourneyFollowUpFields(task,variation,2), {mj_parent_request_id:"parent", mj_index:2,
      mj_action:"variation", mj_speed:"fast", mj_hd, mj_thinking});
    assert.equal(midjourneyFollowUpFields(task,reroll,2).mj_index, undefined);
    assert.deepEqual(midjourneyActions({...task,parameters:{...body,mj_action:"variation"}}).map(a=>a.id), ["variation"]);
  }
});

test("V9 HD ratio limits and stored controls survive restore without replaying paid actions", () => {
  const model = MIDJOURNEY_V9;
  const parameters = {mj_action:"variation",mj_speed:"fast",mj_hd:true,mj_thinking:true,mj_parent_request_id:"private",mj_index:3};
  for (const size of ["landscape_8_1","portrait_1_8"]) {
    assert.ok(imageRatioKeys(model).includes(size));
    assert.ok(!imageRatioKeys(model, {}, parameters).includes(size));
    assert.ok(imageRatioKeys(mj, {}, parameters).includes(size));
    assert.equal(restoreCommunityImage({model,parameters:{...parameters,size}}).size, "");
  }
  for (const size of ["landscape_4_1","portrait_1_4"]) assert.ok(imageRatioKeys(model,{},parameters).includes(size));
  const {settings} = imageWorkDraft({model,localWork:true,parameters}, model, {billingMode:"platform"});
  assert.deepEqual(settings.mjSettings, {count:4,mj_action:"imagine",mj_speed:"fast",mj_hd:true,mj_thinking:true});
  assert.deepEqual(canvasPortableParams(settings.mjSettings), {mj_action:"imagine",mj_speed:"fast",mj_hd:true,mj_thinking:true});
  const job = imageJobMetadata({model, ...parameters, request_id:"parent",status:"completed",created_at:new Date().toISOString(),
    image_keys:["one.png"],requested_count:4,billing_mode:"platform"}, "apimart");
  const stash = new Map();
  const storage = {getItem:key=>stash.get(key), setItem:(key,value)=>stash.set(key,value)};
  const store = createImageTaskStore(3,"owner",{storage});
  store.importJobs([{...job, parameters:{mj_stylize:10, mj_thinking:false}}]);
  store.importJobs([job]);
  const [restored] = createImageTaskStore(3,"owner",{storage}).getSnapshot();
  assert.equal(restored.parameters.mj_stylize,10);
  assert.equal(restored.parameters.mj_thinking,true);
  assert.deepEqual(midjourneyActions(restored).map(a=>[a.id,a.credits]),[["variation",20]]);
});

test("compare price and request agree on speed, quantity and optional references", () => {
  const draft = {prompt:"夜景",negativePrompt:"雨",billingMode:"platform",mjSettings:{mj_speed:"fast",mj_iw:3},referenceFiles:[{size:50}]};
  const plan = imageComparePlan(draft,models);
  assert.equal(plan.reason,"");
  assert.equal(plan.total,16);
  for (const model of models) {
    const {body} = comparisonRequest(draft,model,"request");
    assert.equal(body.mj_iw, model===mj ? 3 : 2);
    assert.equal(body.negative_prompt,"雨");
    assert.equal(body.count,4);
    assert.equal(body.mj_speed,"fast");
  }
  assert.equal(imageComparePlan({...draft,mjSettings:{}},models).total,12);
  assert.match(imageComparePlan({...draft,referenceFiles:Array(5).fill({size:50})},models).reason,/4 张/);
});

test("restoring a derived image never repeats a paid operation against its parent", () => {
  const parameters = {mj_action:"upscale",mj_speed:"fast",mj_hd:true,mj_parent_request_id:"private",mj_index:3};
  const restored = restoreCommunityImage({kind:"prompt",model:mj,parameters});
  assert.deepEqual(restored.mjSettings,{count:4,mj_action:"imagine",mj_speed:"fast",mj_hd:true});
  assert.equal(midjourneyFields(mj,{mj_action:"edits"}).mj_action, "imagine");
  assert.equal(midjourneyFields(mj,{mj_action:"edits",mj_iw:1},1).mj_iw,undefined);
});

test("only completed grids expose follow-up actions, with separate grid and 2× prices", () => {
  const task = {model:mj,status:"completed",images:[{}],parameters:{mj_action:"imagine",mj_speed:"fast"}};
  assert.deepEqual(midjourneyActions(task).map(a=>[a.id,a.credits]), [
    ["variation",8], ["reroll",8], ["upscale",2], ["upscale_creative",2],
  ]);
  assert.deepEqual(midjourneyActions({...task,parameters:{mj_action:"edits",mj_hd:true}}).map(a=>a.id),["variation"]);
  assert.deepEqual(midjourneyActions({...task,status:"failed"}),[]);
  assert.deepEqual(midjourneyActions({...task,parameters:{mj_action:"upscale"}}),[]);
});
