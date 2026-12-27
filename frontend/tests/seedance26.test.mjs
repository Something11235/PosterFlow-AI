import assert from 'node:assert/strict';
import test from 'node:test';
import { usageBillingLabel } from '../src/lib/adminUsage.js';
import {
  canvasModelOptions, canvasEffectiveControls, canvasGenerationSettings,
  canvasGenerationQuoteDetails, validateCanvasInputs,
} from '../src/lib/creationCanvasGeneration.js';
import { SEEDANCE26 as model, SEEDANCE26_FLASH as flash, seedance25EffectiveValues } from '../src/lib/seedance25.js';
import {
  buildVideoParameters, defaultVideoForModel, initialVideoValues, restoreCommunityVideo,
  restoreVideoHistory, videoApi, videoFile, videoQuote, videoReferenceInput,
} from '../src/lib/video.js';
import { videoWorkDraft } from '../src/lib/workRecreation.js';

const values = { ...defaultVideoForModel(model), prompt:'月光下的海面' };

test('Seedance 2.6 leads the catalog and opens on fresh and previously configured platform profiles', () => {
  assert.deepEqual(canvasModelOptions('video')[0], {value:'seedance-2-6',label:'Seedance 2.6',badge:'new'});
  for (const profile of [undefined, {mode:'platform',model:'seedance-2.5'}, {mode:'own_key',model:'removed'}]) {
    const initial = initialVideoValues(profile);
    assert.deepEqual([initial.model,initial.resolution,initial.duration,initial.size], [model,'720p',5,'adaptive']);
    assert.equal(initial.generate_audio,true);
  }
  const previous = 'seedance-2.5';
  assert.equal(initialVideoValues({mode:'own_key',model:previous}).model,previous);
  assert.equal(restoreVideoHistory({parameters:{model:previous,prompt:'日出'}}).model,previous);
  assert.equal(videoWorkDraft({prompt:'日出'},{mode:'platform'}).values.model,model);
  assert.equal(usageBillingLabel({kind:'video',model,billing_mode:'platform'}),'实际用量结算');
});

test('direct generation, optional flags and 4K survive history and community remix without secrets', () => {
  const body = buildVideoParameters({...values,resolution:'4k',duration:30,output_format:'mov',
    seed:0,generate_audio:false,watermark:true,return_last_frame:true,nsfw_check:true,web_search:true,key:'private'});
  assert.deepEqual(body,{model,prompt:values.prompt,resolution:'4k',duration:30,output_format:'mov',
    size:'adaptive',omni_reference_task_type:'auto',seed:0,generate_audio:false,watermark:true,
    return_last_frame:true,nsfw_check:true,tools:[{type:'web_search'}]});
  for (const restore of [restoreVideoHistory,restoreCommunityVideo]) {
    assert.deepEqual(buildVideoParameters(restore({parameters:body})),body);
  }
  for (const patch of [{workflow:'draft'},{workflow:'final'},{draft:true},{draft_request_id:'old'},
    {duration:3},{duration:31},{duration:8.5},{resolution:'480p'},{resolution:'2k'},{size:'2:1'},
    {omni_reference_task_type:'edit'},{omni_reference_task_type:'extend',size:'9:16'}]) {
    assert.throws(()=>buildVideoParameters({...values,...patch}));
  }
});

test('Seedance 2.6 estimates all six rates and reserves independently from the rounded charge', () => {
  const refs = [{kind:'video', duration_ms:5000}];
  for (const [resolution, expected] of [
    ['720p',['28','45','33.5','53.5']], ['1080p',['69','110.5','83','132.5']], ['4k',['112','179','138','220.5']],
  ]) {
    const params = {...values,resolution,omni_reference_task_type:'reference'};
    const output = videoQuote(params);
    const input = videoQuote(params,refs);
    assert.deepEqual([output.text,output.reservedText,input.text,input.reservedText], expected);
  }
  const automatic = seedance25EffectiveValues({...values,size:'9:16'},true);
  assert.deepEqual([automatic.size,automatic.duration,videoQuote(automatic,refs).generatedSeconds],['adaptive',-1,30]);
  assert.equal(videoQuote(values,[],undefined,{rates:{[model]:{'720P':.1}}}).text,'11.5');
});

test('Seedance 2.6 handles large uploads, pure audio, frame restrictions and grouped duration limits', () => {
  const mib = 1024*1024;
  for (const [name,limit] of [['frame.tiff',30*mib-1], ['clip.mov',200*mib], ['track.wav',15*mib]]) {
    assert.doesNotThrow(()=>videoFile({name,size:limit},model));
    assert.throws(()=>videoFile({name,size:limit+1},model));
  }
  const items = (kind,n,duration_ms=3000)=>Array.from({length:n},(_,i)=>({
    state:'ready', reference:{id:kind+i,receipt:kind+i,kind,duration_ms,width:800,height:600},
  }));
  const refs = (items,params={})=>videoReferenceInput(items,'unified',model,{...values,...params});
  assert.equal(refs(items('audio',10)).length,10);
  const all = [...items('image',30),...items('video',10),...items('audio',10)];
  assert.equal(refs(all,{omni_reference_task_type:'reference'}).length,50);
  assert.throws(()=>refs(items('image',31)),/最多/);
  assert.throws(()=>refs(items('audio',10,3001)),/30 秒/);
  assert.throws(()=>refs(items('video',1),{duration:-1}),/4–30/);
  assert.throws(()=>refs([],{omni_reference_task_type:'reference'}),/至少/);
  assert.throws(()=>refs([],{omni_reference_task_type:'extend'}),/至少/);
  const [first,last] = items('image',2);
  first.role='first_frame';
  last.role='last_frame';
  assert.deepEqual(refs([first,last]).map(r=>r.role),['first_frame','last_frame']);
  assert.throws(()=>refs([last]),/首帧/);
  assert.throws(()=>refs([first],{size:'16:9'}),/自适应/);
  assert.throws(()=>refs([first,...items('audio',1)]),/不能与/);
});

test('canvas exposes 2.6 resolutions and auto-edit without showing the 2.5 draft workflow', () => {
  const opts = {kind:'video',model,params:{size:'16:9',duration:9}};
  const settings = canvasGenerationSettings(opts);
  const controls = canvasEffectiveControls(settings,[{kind:'video',duration_ms:5000}]);
  assert.deepEqual(controls.find(c=>c.key==='resolution').options.map(o=>o.value),['720p','1080p','4k']);
  assert.ok(!controls.some(c=>c.key==='workflow'));
  assert.equal(controls.find(c=>c.key==='duration').effectiveValue,-1);
  assert.equal(controls.find(c=>c.key==='size').effectiveValue,'adaptive');
  assert.equal(settings.params.duration,9);
  assert.throws(()=>validateCanvasInputs(settings,[{kind:'image',role:'first_frame'},{kind:'audio'}]),/不能与/);
  assert.throws(()=>canvasGenerationSettings({...opts,params:{resolution:'480p'}}),/清晰度/);
  assert.deepEqual(canvasGenerationQuoteDetails({kind:'video',model,billingMode:'own_key'}),{credits:0,reservedCredits:0});
});

test('2.6 Flash is second with NEW, keeps 2.6 as default, and restores the selected variant', () => {
  assert.deepEqual(canvasModelOptions('video')[1], {value:'seedance-2-6-flash', label:'Seedance 2.6 Flash', badge:'new'});
  assert.equal(initialVideoValues({mode:'platform', model:flash}).model,model);
  const initial = initialVideoValues({mode:'own_key',model:flash});
  assert.deepEqual([initial.model,initial.resolution,initial.duration,initial.size],[flash,'720p',5,'adaptive']);
  assert.equal(usageBillingLabel({kind:'video',model:flash,billing_mode:'platform'}),'实际用量结算');
  const settings = {...initial,prompt:'夜晚的渔船',resolution:'1080p',duration:30,output_format:'mov',
    seed:0,web_search:true,generate_audio:false,watermark:true,nsfw_check:true,return_last_frame:true};
  const parameters = buildVideoParameters(settings);
  assert.deepEqual(parameters,{model:flash,prompt:settings.prompt,resolution:'1080p',duration:30,size:'adaptive',
    omni_reference_task_type:'auto',output_format:'mov',seed:0,tools:[{type:'web_search'}],
    generate_audio:false,watermark:true,nsfw_check:true,return_last_frame:true});
  for(const restore of [restoreVideoHistory,restoreCommunityVideo]){
    assert.deepEqual(buildVideoParameters(restore({parameters})),parameters);
  }
  for(const change of [{duration:3},{duration:31},{resolution:'4k'},{workflow:'draft'},{workflow:'final'}]){
    assert.throws(()=>buildVideoParameters({...settings,...change}));
  }
});

test('2.6 Flash video and canvas quotes agree for each tier, with separate reference rates', () => {
  const refs = [{kind:'video', duration_ms:5000}];
  const options = {kind:'video',model:flash};
  const controls = canvasEffectiveControls(canvasGenerationSettings(options),refs);
  assert.deepEqual(controls.find(c=>c.key==='resolution').options.map(o=>o.value),['480p','720p','1080p']);
  assert.equal(controls.find(c=>c.key==='duration').effectiveValue,-1);
  assert.ok(!controls.some(c=>c.key==='workflow'));
  assert.throws(()=>canvasGenerationSettings({...options,params:{resolution:'4k'}}), /清晰度/);
  for (const [resolution, expected] of [
    ['480p',['4.5','7.5','5.5','9']], ['720p',['9','14.5','11','17.5']], ['1080p',['18.5','29','21.5','34.5']],
  ]) {
    const params = {resolution,omni_reference_task_type:'reference'};
    const request = buildVideoParameters({...values,...params,model:flash});
    const output = videoQuote(request);
    const input = videoQuote(request,refs);
    assert.deepEqual([output.text,output.reservedText,input.text,input.reservedText], expected);
    assert.deepEqual(canvasGenerationQuoteDetails({...options,params,referenceInfo:refs}),
      {credits:Number(input.text),reservedCredits:Number(input.reservedText)});
  }
  assert.deepEqual(canvasGenerationQuoteDetails({...options,billingMode:'own_key'}),{credits:0,reservedCredits:0});
});

test('2.6 Flash enforces 10 / 5 / 5 and rejects mixed frame roles in the workspace and canvas', () => {
  const params = {omni_reference_task_type:'reference'};
  const settings = canvasGenerationSettings({kind:'video',model:flash,params});
  const items = (kind,n)=>Array.from({length:n},(_,i)=>({
    state:'ready', reference:{id:kind+i,receipt:kind+i,kind,duration_ms:5000,width:800,height:600},
  }));
  const workspace = refs => videoReferenceInput(refs,'unified',flash,params);
  const canvas = refs => validateCanvasInputs(settings, refs.map(r=>({...r.reference,role:r.role})));
  for (const run of [workspace, canvas]) {
    const all = [...items('image',10),...items('video',5),...items('audio',5)];
    assert.doesNotThrow(()=>run(all));
    for (const [kind,n] of [['image',11],['video',6],['audio',6]]){
      assert.throws(()=>run(items(kind,n)),/最多/);
    }
    const [first,last,other] = items('image',3);
    first.role='first_frame';
    last.role='last_frame';
    assert.doesNotThrow(()=>run([first,last]));
    assert.throws(()=>run([last]),/首帧/);
    for (const ref of [other,...items('video',1),...items('audio',1)]) {
      assert.throws(()=>run([first,ref]),/混用/);
    }
  }
});

test('2.6 submissions use the exact model id and isolate own-key credentials from platform requests', async t => {
  const calls = [];
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    calls.push([url,new Headers(init.headers),JSON.parse(init.body)]);
    return Response.json({job:{status:'processing'}});
  });
  for (const id of [model,flash]) for (const mode of ['own_key','platform']) {
    const body = {parameters:buildVideoParameters({...values,model:id})};
    await videoApi('/generations',{model:id,mode,key:'fixture-only',body});
    const [url,headers,payload]=calls.at(-1);
    assert.equal(url,'/api/video/generations');
    assert.equal(headers.get('X-Video-Model'),id);
    assert.equal(payload.parameters.model,id);
    assert.equal(headers.get('X-Video-Api-Key'),mode==='own_key'?'fixture-only':null);
    assert.deepEqual(payload,body);
  }
});
