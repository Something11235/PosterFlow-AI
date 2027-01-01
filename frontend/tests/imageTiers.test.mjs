import test from 'node:test';
import assert from 'node:assert/strict';
import {IMAGE_MODEL_OPTIONS, imageResolutionSpec, imageCreditCost, imageSelectedPricingLabel, imageSubmissionPricing, imageSubmitPrice} from '../src/lib/provider.js';
import {MODEL_CATALOG} from '../src/lib/studioCatalog.js';
import {canvasEditCapability, canvasGenerationSize, canvasReferenceCount} from '../src/lib/canvasImageEditing.js';
import {canvasGenerationQuoteDetails} from '../src/lib/creationCanvasGeneration.js';
import {mediaOptions} from '../src/lib/agent/mediaService.js';
import {describeModel} from '../src/lib/imageComparePlan.js';
import {imageGenerationFetch, imageJobMetadata} from '../src/lib/apimartImages.js';
import {createImageTaskStore, imageReceiptLabel} from '../src/lib/imageTasks.js';

test('Seedream 5.5 uses the actual input count across selection, compare, canvas, Agent and request', () => {
  const model='seedream-5-5';
  for (const [resolution,threshold,base] of [['1K',5,1],['1.5K',5,1],['2K',7,1.5]]) {
    for (let count=0; count<=8; count++) {
      const expected=base+(count>=threshold?0.5:0);
      const referenceInfo=Array(count).fill({kind:'image',size:1024});
      const params={resolution};
      const item={model,tool:'generate',source:'platform',params:{settings:params}};
      assert.equal(imageCreditCost(model,count,resolution),expected);
      assert.equal(imageSubmitPrice(model,count,resolution),expected+' 积分');
      assert.deepEqual(canvasGenerationQuoteDetails({kind:'image',model,params,referenceInfo}),{credits:expected,reservedCredits:expected});
      assert.equal(mediaOptions(item,{},referenceInfo).quote.credits,expected);
      assert.equal(describeModel({billingMode:'platform',outputFormat:'png',resolution,referenceFiles:referenceInfo},model).price,expected);
      assert.deepEqual(imageSubmissionPricing(model,{resolution,reference_storage_paths:Array(count).fill('file'),mask_storage_path:'mask'},true),
        {pricing_version:4,unit_credits:expected});
    }
    const selection={imageCount:threshold-1,annotationCount:4};
    assert.equal(canvasReferenceCount(model,'frame',selection),0);
    assert.equal(canvasReferenceCount(model,'redraw',selection),threshold);
    assert.equal(canvasReferenceCount(model,'redraw',{...selection,annotationCount:0}),threshold-1);
    assert.equal(canvasReferenceCount('grok-imagine-2.0-ext','redraw',{imageCount:1,annotationCount:2}),1);
  }
});
test('custom pixels, a previous image and batch totals do not silently change the unit price', () => {
  const custom={size:'custom',custom_width:1613,reference_storage_paths:Array(7).fill('ref')};
  assert.equal(imageSubmissionPricing('seedream-5-5',{...custom,custom_height:1612,resolution:'2K'},true).unit_credits,1.5);
  assert.equal(imageSubmissionPricing('seedream-5-5',{...custom,custom_height:1613,resolution:'1K'},true).unit_credits,2);
  assert.equal(imageSubmissionPricing('grok-imagine-image-2.0',{previous_image:'a.png',resolution:'2K'},true).unit_credits,2.5);
  assert.equal(imageSubmitPrice('grok-imagine-image-2.0',3,'2K','png',4),'10 积分');
  assert.equal(imageSubmitPrice('gemini-nano-banana-3',0,'4K','png',4),'10 积分');
  assert.equal(imageSubmitPrice('gemini-nano-banana-3',14,'2K','svg',1),'预留 6 积分');
  assert.deepEqual(imageSubmissionPricing('seedream-5-0-pro',custom,true),{pricing_version:3});
  assert.deepEqual(imageSubmissionPricing('grok-imagine-2.0-ext',custom,true),{});
});
test('the APIMart POST carries the v4 unit quote once, including both SVG caps', async t => {
  const prior=globalThis.window;
  globalThis.window=new EventTarget();
  t.after(()=>{globalThis.window=prior;});
  const calls=[];
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    calls.push([url,init.method,JSON.parse(init.body)]);
    return Response.json({job:{status:'completed'},images:[{filename:'result.png'}]});
  });
  for(const [platform_model,resolution,output_format,refs,unit_credits] of [
    ['seedream-5-5','1K','png',5,1.5],['seedream-5-5','2K','png',7,2],
    ['grok-imagine-image-2.0','2K','png',0,2],['grok-imagine-image-2.0','1K','png',1,2],
    ['gemini-nano-banana-2.1','4K','png',1,2.5],
    ['gemini-nano-banana-3','1K','svg',0,2.5],['gemini-nano-banana-3','2K','svg',14,6],
  ]) {
    const body={platform_model,resolution,output_format,request_id:crypto.randomUUID(),reference_storage_paths:Array(refs).fill('file')};
    const before=calls.length;
    await imageGenerationFetch('/api/generate',{method:'POST',headers:{'X-Billing-Mode':'platform'},body:JSON.stringify(body)});
    assert.deepEqual(calls.slice(before),[['/api/apimart-images/generations','POST',{...body,pricing_version:4,unit_credits}]]);
  }
});
test('actual SVG charges and refunds survive recovery, reload and history without inferring old prices',()=>{
  let saved;
  const storage={setItem:(_,value)=>{saved=value;},getItem:()=>saved};
  const store=createImageTaskStore(3,'test',{storage});
  const id='receipt',model='gemini-nano-banana-3',images=[{filename:'image_svg.png'}];
  const task={request_id:id,model,billing_mode:'platform',created_at:new Date().toISOString(),status:'processing',reserved_credits:'6',charged_credits:null};
  store.start(id,{model,billingMode:'platform',route:'apimart'});
  store.finish(id,{job:task,error:{code:'IMAGE_TASK_PENDING'},pending:true});
  assert.equal(imageReceiptLabel(store.getSnapshot()[0]),'已预留 6 积分，等待结算');
  const final={...task,status:'completed',charged_credits:'2.5',image_keys:images.map(image=>image.filename)};
  store.finish(id,{images,job:final});
  const expected='实扣 2.5 积分 · 已退回 3.5 积分';
  assert.equal(imageReceiptLabel(store.getSnapshot()[0]),expected);
  assert.equal(imageReceiptLabel(createImageTaskStore(3,'test',{storage}).getSnapshot()[0]),expected);
  assert.equal(imageReceiptLabel(imageJobMetadata(final,'apimart')),expected);
  assert.equal(imageReceiptLabel(imageJobMetadata({...final,charged_credits:6},'apimart')),'实扣 6 积分');
  assert.equal(imageReceiptLabel(imageJobMetadata({...final,billing_mode:'own_key'},'apimart')),'');
  assert.equal(imageReceiptLabel(imageJobMetadata({...final,charged_credits:null,reserved_credits:null},'apimart')),'');
  assert.equal(imageReceiptLabel(imageJobMetadata({...task,status:'failed'},'apimart')),'');
});

test('resolution prices match supplier price tiers and preserve existing image-input surcharge', () => {
  const matrix = {
    'gpt-image-2.5-flare': [[1,1.5,2],[1,1.5,2]],
    'gpt-image-2.5-sunburst': [[1,1.5,2],[1,1.5,2]],
    'gpt-image-2.6-flare': [[1,1.5,2],[1.5,2,2.5]],
    'gpt-image-2.6-sunburst': [[1,1.5,2],[1.5,2,2.5]],
    'gemini-nano-banana-2.1': [[1,1.5,2.5],[1,1.5,2.5]],
    'gemini-nano-banana-3': [[1,1.5,2.5],[1,1.5,2.5]],
    'grok-imagine-image-2.0': [[1.5,2],[2,2.5]],
    'seedream-5-5': [[1,1,1.5],[1,1,1.5]],
    'seedream-5-0-pro': [[2,2,2.5],[2,2,2.5]],
    'seedream-5-0-lite': [[1,1,1],[1,1,1]],
    'seedream-5-0-flash': [[.5,.5,.5],[.5,.5,.5]],
  };
  for (const [model, [text, refs]] of Object.entries(matrix)) {
    imageResolutionSpec(model).resolutions.forEach((res, index) => {
      assert.equal(imageCreditCost(model,0,res),text[index],`${model} ${res}`);
      for (const count of [1,3]) assert.equal(imageCreditCost(model,count,res),refs[index],`${model} ${res} refs=${count}`);
    });
    assert.equal(imageCreditCost(model),text[0]);
  }
});
test('creation price labels show only the selected tier and active image-input price', () => {
  assert.equal(imageSelectedPricingLabel('gpt-image-2.6-flare',0,'1K'),'1K · 1 积分 / 张');
  assert.equal(imageSelectedPricingLabel('gpt-image-2.6-flare',1,'2K'),'2K · 2 积分 / 张');
  assert.match(imageSelectedPricingLabel('seedream-5-5',8,'2K'),/2K · 2 积分 \/ 张/);
  assert.equal(imageSelectedPricingLabel('grok-imagine-2.0-ext',0,'4K'),'1 积分 / 张');
  assert.equal(imageSelectedPricingLabel('seedream-5-0-lite',0,'1K'),'2K · 1 积分 / 张');
});
test('Seedream 5.5 precedes Pro everywhere and enables reference/interactive canvas without claiming masks', () => {
  for (const ids of [IMAGE_MODEL_OPTIONS.map(m=>m.value), MODEL_CATALOG.map(m=>m.id)]) assert.equal(ids.indexOf('seedream-5-5')+1,ids.indexOf('seedream-5-0-pro'));
  const spec=imageResolutionSpec('seedream-5-5');
  assert.equal(spec.maxCount,1); assert.equal(spec.maxReferences,8);
  assert.deepEqual(spec.resolutions,['1K','1.5K','2K']);
  assert.equal(canvasEditCapability(spec.value).kind,'interactive');
  assert.equal(Boolean(spec.maskEdit),false);
  assert.deepEqual(canvasGenerationSize(spec.value,2048,2048,'square'),{size:'square_1_1'});
  assert.deepEqual(canvasGenerationSize(spec.value,2048,2048),{size:''});
});
