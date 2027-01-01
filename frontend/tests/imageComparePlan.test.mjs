import test from "node:test";
import assert from "node:assert/strict";
import { comparisonReferenceLimits, imageComparePlan } from "../src/lib/imageComparePlan.js";
import { IMAGE_MODEL_OPTIONS, NANO_BANANA_3, imageCreditCost } from "../src/lib/provider.js";

const gpt = "gpt-image-2.6-flare", legacy = "gpt-image-2.5-flare";
const nano = NANO_BANANA_3, nano21 = "gemini-nano-banana-2.1";
const seed = "seedream-5-5", pro = "seedream-5-0-pro", flash = "seedream-5-0-flash";
const grok = "grok-imagine-image-2.0", ext = "grok-imagine-2.0-ext";
const base = Object.freeze({prompt:"冬日海边", billingMode:"platform", size:"landscape_16_9", resolution:"1K", outputFormat:"png"});
const plan = (ids, options) => imageComparePlan({...base, ...options}, ids);
const item = (model, options) => plan([model], options).items[0];
const refs = (n, mb = 1) => Array.from({length:n}, () => ({size:mb * 1024 * 1024}));

test("comparison requires 2–4 distinct models and a valid prompt, but also quotes one row for selection and retry", () => {
  for (const ids of [[],[gpt],[gpt,gpt],[gpt,nano,legacy,grok,pro]]) assert.ok(plan(ids).reason);
  assert.equal(item(gpt).config,"1K · 16:9 · PNG");
  assert.equal(item(gpt).reason,"");
  assert.match(plan([gpt,nano], {prompt:"  "}).reason,/提示词/);
  assert.match(plan([gpt,nano], {prompt:"好".repeat(6001)}).reason,/6000/);
  assert.equal(plan([gpt,nano], {prompt:"🌊".repeat(6000)}).reason,"");
  const all = plan([nano,pro,flash,legacy],{resolution:"2K"});
  assert.equal(all.reason,"");
  assert.deepEqual(all.items.map(row => row.model),[nano,pro,flash,legacy]);
  assert.equal(all.total,6);
});

test("single-image totals reuse the creation quote for every platform model and reference tier", () => {
  for (const spec of IMAGE_MODEL_OPTIONS) {
    for (const resolution of spec.resolutions) {
      for (const count of spec.maxReferences ? [0,1] : [0]) {
        const row = item(spec.value,{resolution,referenceFiles:refs(count)});
        assert.equal(row.reason,"",spec.label);
        assert.equal(row.price,imageCreditCost(spec.value,count,resolution));
      }
    }
  }
  const result = plan([gpt,grok,nano],{resolution:"2K",referenceFiles:refs(1),count:4});
  assert.deepEqual(result.items.map(row => row.price),[2,2.5,1.5]);
  assert.equal(result.total,6);
  assert.match(item(ext).config,/自动清晰度/);
});

test("the comparison picker uses the strictest count, file and total limits of selected models", () => {
  const MB = 1024 * 1024;
  const mj = "midjourney-v8.2";
  assert.deepEqual(comparisonReferenceLimits([]), {limit:8,maxBytes:16*MB,maxTotalBytes:Infinity});
  assert.deepEqual(comparisonReferenceLimits([nano,nano21,mj,grok]), {limit:3,maxBytes:12*MB,maxTotalBytes:50*MB});
  assert.equal(comparisonReferenceLimits([gpt,ext]).limit,0);
  assert.equal(comparisonReferenceLimits([gpt,"my-custom-model"]).limit,8);
  assert.equal(plan([gpt,mj],{referenceFiles:refs(4,12)}).reason,"");
  assert.match(plan([gpt,mj],{referenceFiles:refs(4,13)}).reason,/12 MB/);
});

test("unsupported references never get silently dropped or charged", () => {
  const result = plan([ext,grok,gpt,nano],{referenceFiles:refs(4)});
  assert.match(result.reason,/Grok.*文生图/);
  assert.match(result.items[1].reason,/最多支持 3 张/);
  assert.equal(result.items[0].price,null);
  assert.equal(result.total,2.5);
  assert.match(item(gpt,{referenceFiles:refs(9)}).reason,/8 张/);
  assert.match(item(gpt,{referenceFiles:refs(1,17)}).reason,/16 MB/);
  assert.match(item(nano21,{referenceFiles:refs(4,14)}).reason,/50 MB/);
  assert.match(item(nano,{referenceFiles:refs(4,17)}).reason,/64 MB/);
  assert.match(item(nano,{referenceFiles:refs(1,21)}).reason,/20 MB/);
  assert.equal(item(nano,{referenceFiles:refs(14)}).reason,"");
});

test("a selected ratio, format, resolution or negative prompt is not silently replaced", () => {
  assert.match(item(legacy,{size:"portrait_2_3"}).reason,/2:3/);
  assert.match(item(grok,{size:"wide_21_9"}).reason,/21:9/);
  assert.equal(item(nano,{size:"landscape_8_1"}).reason,"");
  assert.match(item(grok,{resolution:"4K"}).reason,/4K/);
  assert.match(item(seed,{outputFormat:"svg"}).reason,/SVG/);
  assert.match(item(gpt,{outputFormat:"gif"}).reason,/GIF/);
  assert.equal(item(nano,{resolution:"2K",outputFormat:"svg"}).price,6);
  assert.match(item(nano,{resolution:"4K",outputFormat:"svg"}).reason,/SVG/);
  assert.match(item(nano,{negativePrompt:"树木",negativeModel:nano}).reason,/负面提示词/);
});

test("custom pixel sizes are validated against model-specific bounds and use the actual Seedream billing tier", () => {
  const px = (width, height) => ({size:"custom",customSize:{width:String(width),height:String(height)}});
  assert.match(item(gpt,px(1024,1024)).reason,/自定义尺寸/);
  assert.match(item(seed,px(512,512)).reason,/总像素/);
  assert.match(item(seed,px(2160,2160)).reason,/总像素/);
  assert.equal(item(seed,px(1024,1024)).price,1);
  assert.equal(item(pro,px(2048,2048)).price,2.5);
  assert.equal(item(flash,px(2048,2048)).price,0.5);
  assert.match(item(seed,px(2048,2048)).config,/2K.*2048 × 2048/);
  assert.match(item(grok,px(1920,1080)).config,/16:9/);
  assert.match(item(grok,px(1000,991)).reason,/宽高比/);
  assert.match(item(nano21,px(2100,900)).reason,/宽高比/); // API reduces 21:9 to 7:3, an unsupported custom label.
  assert.equal(item(nano21,{size:"wide_21_9"}).reason,"");
});

test("manual service pauses block only platform models, and retired or private IDs cannot enter platform billing", () => {
  assert.match(item(gpt,{health:{[gpt]:"paused"}}).reason,/暂停/);
  assert.equal(item(gpt,{health:{[gpt]:"down"}}).reason,"");
  assert.match(item(legacy,{unavailable:[legacy]}).reason,/配置/);
  for (const model of ["private","seedream-5-0-lite","gpt-image-2"]) {
    const choice = item(model,{customModel:model});
    assert.equal(choice.price,null);
    assert.ok(choice.reason);
  }
});

test("own Key comparisons do not reserve platform credits, override supported models, or assume negative prompt support", () => {
  const own = {billingMode:"own_key",customModel:"private",health:{[legacy]:"paused"},unavailable:[legacy],
    imageService:{providerOrigin:"https://example.invalid",generationPath:true}};
  const result = plan(["private",legacy],own);
  assert.equal(result.reason,"");
  assert.equal(result.total,0);
  assert.deepEqual(result.items.map(row => row.price),[null,null]);
  assert.match(item("other",own).reason,/不可用/);
  assert.match(item(nano,own).reason,/不兼容/);
  const negative = {...own,negativePrompt:"行人"};
  assert.match(item("private",negative).reason,/负面提示词/);
  assert.equal(item("private",{...negative,negativeModel:"private"}).reason,"");
  const service = {providerOrigin:"https://api.apimart.ai",generationPath:true,authType:"bearer"};
  assert.equal(item(nano,{...own,imageService:service}).reason,"");
  assert.match(item(gpt,{...own,imageService:service,resolution:"4K"}).reason,/1K/);
  assert.match(item(nano,{...own,imageService:{...service,generationPath:false}}).reason,/不兼容/);
  assert.match(item(nano,{...own,imageService:{...service,authType:"x-api-key"}}).reason,/鉴权/);
  assert.equal(item(gpt,{...own,resolution:"4K",imageService:{providerOrigin:"https://api.buytoken.work"}}).reason,"");
});
