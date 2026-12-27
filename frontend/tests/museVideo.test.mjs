import test from 'node:test';
import assert from 'node:assert/strict';
import { MUSE_VIDEO as model, MUSE_RATIOS, MUSE_IMAGE_BYTES } from '../src/lib/museVideo.js';
import {
  defaultVideoForModel, buildVideoParameters, restoreVideoHistory, restoreCommunityVideo,
  videoReferenceInput, videoQuote, videoFile,
} from '../src/lib/video.js';
import {
  canvasModelOptions, canvasGenerationSettings, canvasEffectiveControls,
  canvasGenerationQuoteDetails, validateCanvasInputs,
} from '../src/lib/creationCanvasGeneration.js';
import { videoWorkDraft } from '../src/lib/workRecreation.js';

const values = {...defaultVideoForModel(model), prompt:'海浪拍向岸边'};
const item = (receipt, size=1024) => ({state:'ready', role:'last_frame', reference:{kind:'image', receipt, size}});
const references = (items, generation_type='auto') => videoReferenceInput(items, 'unified', model, {generation_type});

test('Muse retains NEW in the video list, and auto omits role and generation_type', () => {
  assert.deepEqual(canvasModelOptions('video').find(item=>item.value===model), {value:model, label:'Muse Video 2.0 Ext', badge:'new'});
  assert.deepEqual(buildVideoParameters({...values, size:'adaptive', seed:123, nsfw_check:true, audio:false}),
    {model, prompt:values.prompt, aspect_ratio:'auto', duration:10, resolution:'720p'});
  assert.deepEqual(references([]), []);
  assert.deepEqual(references([item('a'),item('b')]), [{receipt:'a'},{receipt:'b'}]);
  for (const patch of [{duration:3},{duration:31},{duration:4.2},{resolution:'1080p'}, {aspect_ratio:'adaptive'},
    {generation_type:'extend'},{prompt:' '},{prompt:'图'.repeat(32001)}]) {
    assert.throws(() => buildVideoParameters({...values,...patch}));
  }
});

test('Muse supports flexible ratios and restores mode through history, community and local works', () => {
  for (const aspect_ratio of MUSE_RATIOS) {
    for (const generation_type of ['auto','frame','reference']) {
      const form = {...values, aspect_ratio, generation_type, duration:30};
      const parameters = buildVideoParameters(form);
      assert.equal(parameters.generation_type, generation_type === 'auto' ? undefined : generation_type);
      for (const restore of [restoreCommunityVideo, restoreVideoHistory]) assert.deepEqual(restore({parameters}),form);
      const draft = videoWorkDraft({localWork:true, model, prompt:values.prompt, parameters}, {mode:'platform'});
      assert.deepEqual(draft.values, form);
      if (generation_type !== 'auto') assert.match(draft.notice, /参考素材/);
    }
  }
});

test('Muse accepts only images, limits frame to one and rejects more than 10 images or 11 MiB total', () => {
  for (const ext of ['JPG','jpeg','png','webp']) assert.equal(videoFile({name:'img.'+ext, size:MUSE_IMAGE_BYTES}, model), 'image');
  for (const ext of ['gif','bmp','heic','mp4','mp3']) assert.throws(() => videoFile({name:'img.'+ext, size:512}, model));
  assert.throws(() => videoFile({name:'img.jpg', size:MUSE_IMAGE_BYTES+1}, model));
  assert.deepEqual(references([item('first')], 'frame'), [{receipt:'first'}]);
  assert.throws(() => references([], 'frame'));
  assert.throws(() => references([item('a'),item('b')], 'frame'));
  assert.throws(() => references([], 'reference'));
  assert.throws(() => references([{state:'ready',reference:{kind:'image',asset_url:'asset://id'}}]));
  assert.throws(() => references([{state:'ready',reference:{kind:'video',receipt:'video',size:512}}]));
  const ten = Array.from({length:10}, (_,i)=>item('img-'+i));
  assert.equal(references(ten,'reference').length,10);
  assert.throws(() => references([...ten,item('11')]), /10/);
  assert.equal(references([item('first',MUSE_IMAGE_BYTES-1024),item('last')]).length,2);
  assert.throws(() => references([item('first',MUSE_IMAGE_BYTES),item('last')]), /11 MB/);
});

test('Muse workspace and canvas agree on input constraints, duration and current output rate', () => {
  const options = {kind:'video',model};
  const frame = canvasGenerationSettings({...options,params:{generation_type:'frame',aspect_ratio:'2:3'}});
  const image = {kind:'image'};
  const controls = canvasEffectiveControls(frame,[image]);
  assert.deepEqual(controls.map(c=>c.key), ['resolution','duration','aspect_ratio','generation_type']);
  assert.equal(controls.find(c=>c.key==='duration').options.length,27);
  assert.equal(controls.find(c=>c.key==='aspect_ratio').effectiveValue,'2:3');
  validateCanvasInputs(frame,[],{partial:true});
  validateCanvasInputs(frame,[image]);
  assert.throws(() => validateCanvasInputs(frame,[]));
  assert.throws(() => validateCanvasInputs(frame,[image,image]));
  assert.throws(() => validateCanvasInputs(frame,[{kind:'video'}]));
  assert.throws(() => validateCanvasInputs(frame,[{...image,blob:{size:MUSE_IMAGE_BYTES+1}}]));
  assert.deepEqual(canvasGenerationQuoteDetails(options),{credits:3,reservedCredits:4.5});
  const rates = {[model]:{'720P':.1}};
  const context = {videoPricing:{config:{video_rates:rates}}};
  const quote = videoQuote(values,[image],undefined,{rates});
  assert.deepEqual([quote.text,quote.reservedText],['22.5','35.5']);
  assert.deepEqual(canvasGenerationQuoteDetails({...options,context}), {credits:22.5,reservedCredits:35.5});
});
