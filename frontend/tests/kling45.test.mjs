import test from 'node:test';
import assert from 'node:assert/strict';
import {KLING45,KLING_RATIOS,klingFrames} from '../src/lib/kling45.js';
import {defaultVideoForModel,buildVideoParameters,restoreVideoHistory,restoreCommunityVideo,videoReferenceInput,videoQuote,videoFile} from '../src/lib/video.js';
import {canvasModelOptions,canvasGenerationSettings,canvasEffectiveControls,canvasGenerationQuoteDetails,validateCanvasInputs} from '../src/lib/creationCanvasGeneration.js';

const values = {...defaultVideoForModel(KLING45), prompt:'镜头向前推移'};
test('Kling retains NEW and restores valid parameters without stale toggles',()=>{
  assert.deepEqual(canvasModelOptions('video').find(item=>item.value===KLING45),{value:KLING45,label:'（可灵）Kling 4.5 Preview',badge:'new'});
  for (const size of KLING_RATIOS) {
    const parameters=buildVideoParameters({...values,size,duration:45,seed:1,watermark:true,audio:false,nsfw_check:true});
    assert.deepEqual(parameters,{model:KLING45,prompt:values.prompt,aspect_ratio:size,duration:45,resolution:'1080p',nsfw_check:true});
    for (const restore of [restoreCommunityVideo,restoreVideoHistory]) assert.equal(restore({parameters}).size,size);
  }
  for (const patch of [{prompt:' '},{size:'adaptive'},{duration:2},{duration:46},{duration:3.1},{resolution:'720p'}]) {
    assert.throws(()=>buildVideoParameters({...values,...patch}));
  }
});
test('Kling frame order, file limits and compatible role swaps',()=>{
  const image = id=>({kind:'image',state:'ready',reference:{receipt:id,kind:'image'}});
  const pair=[image('a'),image('b')];
  const input=items=>videoReferenceInput(klingFrames(items),'unified',KLING45);
  assert.deepEqual(input(pair),[{receipt:'a',role:'first_frame'},{receipt:'b',role:'last_frame'}]);
  pair[0].role='last_frame';
  assert.throws(()=>input(pair.slice(0,1)));
  assert.equal(input(pair)[1].role,'first_frame');
  assert.throws(()=>input([...pair,image('c')]));
  assert.throws(()=>videoFile({name:'movie.mp4',size:1000},KLING45));
  assert.equal(videoFile({name:'first.png',size:1000},KLING45),'image');
});
test('Kling platform reserve and canvas support for zero, one or two frames',()=>{
  const opts = {model:KLING45,kind:'video',params:{duration:5,resolution:'1080p'}};
  const settings=canvasGenerationSettings(opts);
  assert.deepEqual(canvasGenerationQuoteDetails(opts),{credits:22,reservedCredits:35.5});
  assert.deepEqual(canvasGenerationQuoteDetails({...opts,params:{resolution:'480p',duration:5}}),{credits:6,reservedCredits:9.5});
  assert.equal(videoQuote(values).text,'22');
  const frames=[{kind:'image'},{kind:'image'}];
  validateCanvasInputs(settings,[]);
  validateCanvasInputs(settings,frames);
  assert.throws(()=>validateCanvasInputs(settings,[{kind:'audio'}]));
  assert.throws(()=>validateCanvasInputs(settings,[...frames,frames[0]]));
  const controls=canvasEffectiveControls(settings,frames);
  assert.deepEqual(controls.map(c=>c.key),['resolution','duration','size','nsfw_check']);
  assert.equal(controls.find(c=>c.key==='duration').options.length,43);
  assert.equal(controls.find(c=>c.key==='size').options[0].label,'跟随首帧');
});
