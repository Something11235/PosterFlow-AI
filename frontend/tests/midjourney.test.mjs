import test from "node:test";
import assert from "node:assert/strict";
import { IMAGE_MODEL_OPTIONS, DEFAULT_PLATFORM_MODEL, imageCreditCost, imageResolutionSpec, imageSelectedPricingLabel } from "../src/lib/provider.js";
import { midjourneyFields, midjourneyActions } from "../src/lib/midjourney.js";
import { negativePromptFields } from "../src/lib/negativePrompt.js";
import { imageComparePlan } from "../src/lib/imageComparePlan.js";
import { comparisonRequest } from "../src/lib/imageCompareJobs.js";
import { restoreCommunityImage } from "../src/lib/communityImage.js";

const models = ["midjourney-v8.2", "midjourney-niji-8"];
const [mj] = models;

test("Midjourney is last in the picker with four independently priced outputs", () => {
  assert.deepEqual(IMAGE_MODEL_OPTIONS.slice(-2).map(m => m.value), models);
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
