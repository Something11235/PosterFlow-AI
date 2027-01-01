import assert from 'node:assert/strict';
import test from 'node:test';
import { VIDEO_MODELS } from '../src/lib/studioCatalog.js';
import { defaultVideoForModel, videoQuote } from '../src/lib/video.js';
import { canvasGenerationQuoteDetails, submitCanvasGeneration } from '../src/lib/creationCanvasGeneration.js';

function quote(model, card, refs = [], params = {}, source) {
  const values = {...defaultVideoForModel(model), prompt:'日出', ...params};
  const {text, reservedText} = videoQuote(values, refs, source, {verified:false, rates:{[model]:card}});
  return [text, reservedText];
}

test('all available video models use the current price card and ignore form-supplied rates', () => {
  for (const {id} of VIDEO_MODELS.filter(model => model.available)) {
    const params = defaultVideoForModel(id);
    const tier = params.resolution.toUpperCase();
    const rates = {[tier]: .1};
    const expected = ['gemini-omni-1.1-flash','muse-video-2-ext'].includes(id) ? ['22.5','27']
      : ['seedance-2.0-mini','seedance-2-6-flash','flux-3-video'].includes(id) ? ['11.5','18']
      : ['seedance-2.0','seedance-2.5','kling-v4.5-preview','wan3.0-video'].includes(id) ? ['11.5','13']
      : ['11.5','14'];
    assert.deepEqual(quote(id, rates, [], {video_rates:{[id]:{[tier]:.001}}}), expected, id);
    for (const invalid of [undefined, 0, NaN, -1, true]) {
      assert.deepEqual(quote(id,{[tier]:invalid}), quote(id,{}));
    }
  }
});

test('Seedance video input rates apply to both reference and output, preserving fractional seconds and draft input', () => {
  const refs = [{kind:'video', duration_ms:3000}];
  for (const {id} of VIDEO_MODELS.filter(model => model.id.startsWith('seedance-'))) {
    const tier = defaultVideoForModel(id).resolution.toUpperCase();
    assert.deepEqual(quote(id, {[tier]:.5,[tier+'-input']:.1}, refs), ['18',['seedance-2.0-mini','seedance-2-6-flash'].includes(id) ? '28.5' : '22'], id);
  }
  const source = {model:'seedance-2.5', is_draft:true, status:'completed', billing_status:'settled',
    created_at:new Date().toISOString(), provider_task_id:'provider_draft', requested_duration:5, reference_duration_ms:3000};
  assert.deepEqual(quote(source.model, {'1080P':.5,'1080P-input':.1}, [], {workflow:'final'}, source), ['18','22']);
  // At $0.19 per second for 5 seconds the value is exactly 21. A change of
  // 1e-8 USD/second must move only the estimate to the next half-credit step.
  assert.deepEqual(quote('seedance-2.0-mini', {'480P':.19}), ['21','34']);
  assert.deepEqual(quote('seedance-2.0-mini', {'480P':.19000001}), ['21.5','34']);
});

test('provider-specific reference, continuation and extra-image rates preserve distinct reserve rules', () => {
  const refs = [{kind:'video', duration_ms:3000}];
  const card = {'1080P':.2, '1080P-input':.1};
  assert.deepEqual(quote('happywan-prime', card, refs), ['29','35']);
  assert.deepEqual(quote('happywan', card, refs), ['35.5','43']);
  assert.deepEqual(quote('wan3.0-video', card, refs), ['35.5','43']);
  assert.deepEqual(quote('flux-3-video', {HD:.2,'V2V-HD':.1}, refs), ['11.5','18']);
  assert.deepEqual(quote('flux-3-video', {DRAFT:.2,'V2V-DRAFT':.1}, refs, {workflow:'draft'}), ['11.5','18']);
  for (const [id,free] of [['MiniMax-H3',5],['MiniMax-H3-Max',2]]) {
    const rates = {'768P':.2, '768P-input':.1, image:.1};
    const withImages = refs.concat(Array(free+1).fill({kind:'image'}));
    assert.deepEqual(quote(id,rates,withImages,{resolution:'768p'}),['31','37.5']);
  }
});

test('canvas rechecks changed Mini pricing before dispatch and does not charge a custom key', async t => {
  const model = 'seedance-2.0-mini';
  const pricing = {config:{video_rates:{[model]:{'480P':.1}}}, currentRates:async()=>({[model]:{'480P':.2}})};
  const context = {authenticated:true, videoPricing:pricing};
  const run = {kind:'video', model, context, prompt:'海面', params:{resolution:'480p',duration:5}, requestId:'bad413b2-480b-479c-8859-f541d73af135'};
  const fee = canvasGenerationQuoteDetails(run);
  assert.deepEqual(fee,{credits:11.5,reservedCredits:18});
  const post = t.mock.method(globalThis,'fetch',async()=>Response.json({job:{status:'processing'}}));
  const attempt = await submitCanvasGeneration({...run, expectedCredits:fee.credits, expectedReservedCredits:fee.reservedCredits});
  assert.equal(attempt.status,'failed');
  assert.match(attempt.message,/报价/);
  assert.equal(post.mock.callCount(),0);
  const own = {...context, videoConnection:{mode:'own_key',key:'fixture',model}};
  assert.deepEqual(canvasGenerationQuoteDetails({...run,context:own}), {credits:0,reservedCredits:0});
  assert.equal((await submitCanvasGeneration({...run,context:own,expectedCredits:0,expectedReservedCredits:0})).status,'pending');
  assert.equal(post.mock.callCount(),1);
});
