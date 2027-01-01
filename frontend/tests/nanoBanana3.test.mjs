import assert from 'node:assert/strict';
import test from 'node:test';
import { APIMART_IMAGE_MODELS, IMAGE_MODEL_OPTIONS, IMAGE_RATIOS, NANO_BANANA_3, imageSelectedPricingLabel, imagePricingLabel, imageRatioKeys, imageResolutionSpec } from '../src/lib/provider.js';
import { canvasEditCapability } from '../src/lib/canvasImageEditing.js';
import { canvasGenerationSettings, canvasModelCapabilities, canvasModelOptions, validateCanvasInputs } from '../src/lib/creationCanvasGeneration.js';
import { communityImageParameters, restoreCommunityImage } from '../src/lib/communityImage.js';
import { imageReferenceLimits } from '../src/lib/referenceImage.js';
import { appendReferenceFiles } from '../src/lib/referenceSelection.js';
import { uploadReferenceBlobs } from '../src/lib/referenceUpload.js';
import { imageGenerationFetch } from '../src/lib/apimartImages.js';

const model = NANO_BANANA_3;
test('SVG quotes disclose the range, reservation and settlement with or without references', () => {
  for (const refs of [0, 14]) {
    assert.match(imageSelectedPricingLabel(model, refs, '1K', 'svg'), /SVG · 1K · 2–2.5 积分.*预留 2.5 积分.*按实结算.*退回差额/);
    assert.match(imageSelectedPricingLabel(model, refs, '2K', 'svg'), /SVG · 2K · 2–6 积分.*预留 6 积分.*按实结算.*退回差额/);
    assert.equal(imageSelectedPricingLabel(model, refs, '2K', 'png'), '2K · 1.5 积分 / 张');
  }
});
const previous = 'gemini-nano-banana-2.1';
const spec = imageResolutionSpec(model);
const ratios = ['1:1','2:3','3:2','3:4','4:3','4:5','5:4','9:16','16:9','21:9','1:4','4:1','1:8','8:1'];
const MiB = 1024 * 1024;

test('Nano Banana 3 is offered directly before 2.1 in platform and APIMart menus, including configurable canvas badges', () => {
  for (const options of [IMAGE_MODEL_OPTIONS, APIMART_IMAGE_MODELS, canvasModelOptions('image'), canvasModelOptions('image', {
    billingMode:'own_key', providerHeaders:{'X-Provider-Endpoint':'https://api.apimart.ai/v1/images/generations'},
  })]) {
    const ids = options.map(item => item.value);
    assert.equal(ids[ids.indexOf(previous) - 1], model);
  }
  assert.deepEqual(canvasModelOptions('image').find(item => item.value === model), {value:model,label:'Nano Banana 3',badge:'new'});
  assert.deepEqual(canvasModelOptions('image', {modelBadges:{[model]:''}}).find(item => item.value === model), {value:model,label:'Nano Banana 3'});
  assert.deepEqual(spec.resolutions, ['1K','2K','4K']);
  assert.equal(spec.maxCount, 4);
  assert.equal(imagePricingLabel(model), imagePricingLabel(previous));
  assert.deepEqual(canvasEditCapability(model), {referenceLimit:14, mask:false, kind:'reference'});
  assert.equal(imageResolutionSpec(previous).maxCount, 1);
  assert.equal(canvasEditCapability(previous).referenceLimit, 8);
});

test('all documented ratios round-trip through the gallery, community remix and image canvas', () => {
  const keys = imageRatioKeys(model);
  assert.deepEqual(new Set(keys.map(key => IMAGE_RATIOS[key])), new Set(ratios));
  const canvas = canvasModelCapabilities('image', model);
  assert.equal(canvas.maxImages, 14);
  assert.deepEqual(canvas.controls.find(control => control.key === 'size').options.map(o => o.value), ['', ...keys]);
  for (const size of keys) {
    const params = communityImageParameters({size:IMAGE_RATIOS[size], resolution:'4K', count:4}, spec);
    assert.deepEqual(params, {size, resolution:'4K', count:4});
    const restored = restoreCommunityImage({kind:'prompt', model, parameters:params});
    assert.deepEqual([restored.model, restored.size, restored.resolution, restored.count], [model, size,'4K',4]);
    assert.equal(canvasGenerationSettings({kind:'image', model, params}).params.size, size);
  }
  assert.equal(imageRatioKeys(previous).length, 8);
  const invalid = restoreCommunityImage({kind:'prompt', model, parameters:{resolution:'8K',count:5}});
  assert.deepEqual([invalid.resolution,invalid.count], ['1K',1]);
  const settings = canvasGenerationSettings({kind:'image',model});
  validateCanvasInputs(settings, Array(14).fill({kind:'image'}));
  assert.throws(() => validateCanvasInputs(settings, Array(15).fill({kind:'image'})), /14/);
});

test('workspace uses the APIMart job route and tiered pricing for four outputs with either billing mode', async t => {
  const oldWindow = globalThis.window;
  globalThis.window = new EventTarget();
  t.after(() => { globalThis.window = oldWindow; });
  const requests = [];
  t.mock.method(globalThis,'fetch', async (url, init) => {
    requests.push({url, headers:new Headers(init.headers), body:JSON.parse(init.body)});
    return Response.json({job:{status:'completed'}, images:[{filename:'result.png'}]});
  });
  for (const mode of ['platform','own_key']) {
    const parameters = {request_id:crypto.randomUUID(),prompt:'云雾',resolution:'4K',size:'portrait_1_8',count:4};
    const headers = {'X-Billing-Mode':mode};
    if (mode === 'platform') parameters.platform_model = model;
    else headers['X-Provider-Model'] = model;
    const response = await imageGenerationFetch('/api/generate', {method:'POST', headers, body:JSON.stringify(parameters)});
    assert.equal(response.status, 200);
    const request = requests.at(-1);
    assert.equal(request.url, '/api/apimart-images/generations');
    assert.deepEqual(request.body, {...parameters, ...mode === 'platform' ? {pricing_version:4,unit_credits:2.5} : {pricing_version:3}});
    assert.equal(request.body.platform_model ?? request.headers.get('X-Provider-Model'), model);
  }
  assert.equal(requests.length, 2);
});

test('reference selection and upload enforce per-model individual and aggregate sizes before signing', async t => {
  const limits = imageReferenceLimits(model);
  assert.deepEqual(limits, {maxBytes:20*MiB, maxTotalBytes:64*MiB});
  const file = (name, size) => ({name, size, type:'image/png'});
  const current = [file('one',20*MiB),file('two',20*MiB),file('three',20*MiB)];
  assert.equal(appendReferenceFiles(current, [file('four',4*MiB)], 14, limits).added, 1);
  assert.equal(appendReferenceFiles(current, [file('four',4*MiB+1)], 14, limits).totalOverflow, 1);
  assert.equal(appendReferenceFiles([], [file('four',20*MiB+1)], 14, limits).oversized, 1);
  const blob = new Blob([new Uint8Array(17*MiB)], {type:'image/png'});
  const calls = [];
  t.mock.method(globalThis,'fetch', async (url, init) => {
    calls.push([url,new Headers(init.headers)]);
    if (url === '/api/reference-upload-url') return Response.json({signed_url:'https://storage.example/upload',path:'owned/reference.png'});
    assert.equal(url,'https://storage.example/upload');
    return new Response('');
  });
  await assert.rejects(uploadReferenceBlobs([blob],{model:previous}), {code:'REFERENCE_IMAGE_TOO_LARGE'});
  await assert.rejects(uploadReferenceBlobs(Array(4).fill(blob),{model}), /64 MB/);
  assert.equal(calls.length,0);
  assert.deepEqual(await uploadReferenceBlobs([blob],{model}),['owned/reference.png']);
  assert.equal(calls[0][1].get('X-Image-Model'),model);
  assert.equal(calls[1][1].has('X-Image-Model'),false);
});
