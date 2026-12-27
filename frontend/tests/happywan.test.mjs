import test from 'node:test';
import assert from 'node:assert/strict';
import {HAPPYWAN, HAPPYWAN_PRIME, HAPPYWAN_RATIOS} from '../src/lib/happywan.js';
import {VIDEO_MODELS, buildStudioDraft} from '../src/lib/studioCatalog.js';
import {buildVideoParameters, defaultVideoForModel, restoreCommunityVideo, restoreVideoHistory,
  videoFile, videoQuote, videoReferenceInput, validateVideoReferenceDuration} from '../src/lib/video.js';

const image = (id, role) => ({id, kind:'image', role, width:240, height:1920, size:30*1024*1024});
const video = (id, duration_ms=2501, extra={}) => ({id, kind:'video', size:1024, width:4096, height:1024, fps:24,
  codec:'hvc1', container:'mp4', audio_codecs:['mp4a'], duration_ms, ...extra});
const audio = (id, duration_ms=45000) => ({id, kind:'audio', size:1024, duration_ms});
const prepare = (refs, patch={}) => videoReferenceInput(refs.map(r => ({
  state:'ready', role:r.role, reference:{...r, receipt:'receipt-'+r.id},
})), 'unified', HAPPYWAN, {...defaultVideoForModel(HAPPYWAN), ...patch});

test('HappyWan model order and settings survive drafts, history and community remixes', () => {
  assert.deepEqual(VIDEO_MODELS.filter(m=>m.id.startsWith('happywan')).map(m=>[m.name,m.id]), [['HappyWan Prime', HAPPYWAN_PRIME],['HappyWan Standard', HAPPYWAN]]);
  assert.equal(defaultVideoForModel().model, 'seedance-2.0-mini');
  for (const model of [HAPPYWAN_PRIME, HAPPYWAN]) {
    assert.deepEqual(buildVideoParameters({model}), {model, prompt:'', resolution:'1080p', aspect_ratio:'adaptive', duration:5,
      omni_reference_task_type:'auto', audio:true, return_last_frame:false, watermark:false, nsfw_check:false});
    for (const size of HAPPYWAN_RATIOS) {
      const form={...defaultVideoForModel(model), prompt:'摄影机推进', size, audio:false, return_last_frame:true, watermark:true, nsfw_check:true};
      const body=buildVideoParameters(form);
      assert.equal(body.aspect_ratio,size);
      assert.equal(body.audio,false);
      assert.deepEqual(buildStudioDraft('video',form).body,body);
      assert.deepEqual(buildVideoParameters(restoreVideoHistory({parameters:body})),body);
      assert.deepEqual(buildVideoParameters(restoreCommunityVideo({parameters:body})),body);
      const edit=restoreVideoHistory({parameters:body}); edit.size='3:4';
      assert.equal(buildVideoParameters(edit).aspect_ratio,'3:4');
    }
  }
});

test('HappyWan allows single first or last frames, mixed references and explicit edit and extension', () => {
  assert.deepEqual(prepare([image('i','last_frame')]), [{receipt:'receipt-i',role:'last_frame'}]);
  assert.deepEqual(prepare([image('i')],{omni_reference_task_type:'reference'}), [{receipt:'receipt-i',role:'reference_image'}]);
  assert.equal(prepare([image('i','first_frame'),image('j','last_frame')]).length,2);
  assert.equal(prepare([image('i'),video('v'),audio('a')],{omni_reference_task_type:'reference'}).length,3);
  assert.equal(prepare([audio('a')],{omni_reference_task_type:'reference'}).length,1);
  assert.equal(prepare([video('v')],{duration:-1,omni_reference_task_type:'edit'}).length,1);
  assert.equal(prepare([video('v'),image('i')],{duration:45,omni_reference_task_type:'extend'}).length,2);
  for(const [refs,patch] of [
    [[],{}], [[],{prompt:'文字',omni_reference_task_type:'reference'}],
    [[image('i','first_frame'),audio('a')],{}], [[image('i','last_frame'),image('j','last_frame')],{}],
    [[image('i','first_frame')],{omni_reference_task_type:'reference'}],
    [[video('v')],{duration:4,omni_reference_task_type:'edit'}], [[image('i')],{omni_reference_task_type:'extend'}],
    [[video('v'),audio('a')],{omni_reference_task_type:'extend'}], [[video('v')],{size:'16:9',omni_reference_task_type:'extend'}],
  ]) assert.throws(()=>prepare(refs,patch));
});

test('HappyWan validates verified media limits, each timing budget, and video container and sound codecs', () => {
  assert.equal(prepare(Array.from({length:50},(_,n)=>image('i'+n))).length,50);
  assert.throws(()=>prepare(Array.from({length:51},(_,n)=>image('i'+n))));
  assert.equal(prepare([video('v',45000),audio('a',45000)]).length,2);
  assert.throws(()=>prepare([audio('a',43001),audio('b',2000)]));
  assert.throws(()=>prepare([video('v',43001),video('w',2000)]));
  assert.throws(()=>prepare([video('v',2000,{fps:23.976})]));
  for (const codec of ['sowt','twos','lpcm','in24','in32','fl32','fl64','raw ','ipcm','fpcm']) {
    assert.throws(()=>prepare([video('v',2000,{container:'mp4',audio_codecs:[codec]})]), /PCM/);
    assert.equal(prepare([video('v',2000,{container:'mov',audio_codecs:[codec]})]).length,1);
  }
  assert.throws(()=>prepare([video('v',2000,{container:'mov',audio_codecs:['opus']})]), /PCM/);
  assert.throws(()=>prepare([{...image('i'),height:1921}]));
  assert.throws(()=>prepare([{...image('i'),asset_url:'asset://other-model'}]));
  for (const model of [HAPPYWAN,HAPPYWAN_PRIME]) {
    for (const ext of ['tiff','heif','gif','bmp']) assert.equal(videoFile({name:'f.'+ext,size:30*1024*1024},model),'image');
    assert.throws(()=>videoFile({name:'f.heic',size:30*1024*1024+1},model));
    assert.equal(videoFile({name:'f.mov',size:200*1024*1024},model),'video');
    validateVideoReferenceDuration(45,model);
    assert.throws(()=>validateVideoReferenceDuration(45.001,model));
    assert.throws(()=>buildVideoParameters({model, prompt:'🌄'.repeat(20001)}));
    for(const patch of [{size:'2:1'},{resolution:'4k'},{duration:1},{duration:46},{duration:2.1},{audio:'false'}]) {
      assert.throws(()=>buildVideoParameters({model,...patch}));
    }
  }
});

test('HappyWan estimates actual fractional seconds and reserves whole equivalent output seconds before rounding once', () => {
  const expected=[
    [HAPPYWAN,'480p','7.5','12.5'],[HAPPYWAN,'720p','14.5','24.5'],[HAPPYWAN,'1080p','28.5','49'],
    [HAPPYWAN_PRIME,'480p','9.5','16'],[HAPPYWAN_PRIME,'720p','18.5','32'],[HAPPYWAN_PRIME,'1080p','37','64'],
  ];
  for(const [model,resolution,estimate,reserve] of expected){
    for(const verified of [false,true]){
      const quote=videoQuote({model,resolution,duration:5},[video('v'),audio('a'),image('i')],undefined,{verified});
      assert.deepEqual([quote.text,quote.reservedText,quote.referenceSeconds,quote.generatedSeconds],[estimate,reserve,2.501,5]);
    }
  }
  const quote=videoQuote({model:HAPPYWAN_PRIME,resolution:'1080p',omni_reference_task_type:'edit',duration:-1},[video('v',45000)]);
  assert.deepEqual([quote.text,quote.reservedText,quote.generatedSeconds],['409.5','664',45]);
});
