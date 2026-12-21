import test from 'node:test';
import assert from 'node:assert/strict';
import { SEED_AUDIO_LANGUAGES, buildSeedAudioParameters, buildSeedAudioRequest, defaultSeedAudio, fetchSeedAudioQuote, loadSeedAudioConnection, readSeedAudioDuration, saveSeedAudioConnection, seedAudioAccess, seedAudioApi, seedAudioFile, seedAudioOutputs, seedAudioPendingIds, uploadSeedAudioReference } from '../src/lib/seedAudio.js';
const video={kind:'video',url:'https://media.example/scene.mov'};
const audio={kind:'audio',url:'https://media.example/mix.wav'};
const image={kind:'image',url:'https://media.example/scene.png'};
const subtitle={kind:'subtitle',url:'https://media.example/translated.srt'};
const model='seed-audio-1.5';
const customService={mode:'own_key',key:'fixture-only',endpoint:'https://speech.example/v1/audios/generations',
  queryTemplate:'https://speech.example/v1/status/{task_id}',authType:'x-api-key'};
test('automatic queries cover acknowledged jobs and leave unconfirmed submissions without a provider task ID to manual checks',()=>{
  const rows=['submitting','submitted','processing','submission_unknown','unknown','completed','failed'].map(status=>({request_id:status,status}));
  rows.push({status:'submission_unknown',provider_task_id:'known-task',request_id:'acknowledged'});
  assert.deepEqual(seedAudioPendingIds(rows),['submitted','processing','acknowledged']);
});
test('default video scoring and translated dubbing have different supplier tasks and outputs',()=>{
  const score={...defaultSeedAudio(),prompt:'动作的同步音效',include:['video_url','subtitles.srt'],speech_rate:12,sample_rate:'48000'};
  assert.equal(score.mode,'reference');
  assert.deepEqual(buildSeedAudioParameters(score,[video]),{model,task_type:'generate',prompt:score.prompt,video_urls:[video.url],watermark:false,output_format:'mp3',include:score.include,audio_config:{sample_rate:48000,speech_rate:12}});
  const dubbed={...score,mode:'dubbing',target_language:'es-MX',include:['subtitles_source.srt','video_url'],glossaries:[{source:'星河',target:'Galaxia'}]};
  assert.deepEqual(buildSeedAudioParameters(dubbed,[video]),{model,task_type:'dubbing',output_format:'mp3',watermark:false,video_urls:[video.url],include:dubbed.include,audio_config:{sample_rate:48000},
    dubbing_config:{target_language:'es-MX',dialogue_enhancement:'off',glossaries:dubbed.glossaries}});
  assert.equal(Object.keys(SEED_AUDIO_LANGUAGES).length,30);
  assert.throws(()=>buildSeedAudioParameters(dubbed,[video,subtitle]),/二选一|选择一项/);
  assert.equal(buildSeedAudioParameters({...dubbed,glossaries:[]},[video,subtitle]).dubbing_config.custom_subtitle,subtitle.url);
});
test('text, voices, images and multi-track separation each enforce the supplier media contract',()=>{
  const text={...defaultSeedAudio('text'),prompt:'[0s:3s] 开场',output_format:'pcm',watermark:true,voices:[{url:'file://voice-old'}],include:['subtitles.jsonl','video_url','subtitles_source.jsonl']};
  assert.deepEqual(buildSeedAudioParameters(text),{model,task_type:'generate',prompt:text.prompt,watermark:true,output_format:'pcm',include:['subtitles.jsonl']});
  assert.throws(()=>buildSeedAudioParameters(text,[video]),/只接受文字/);
  const ref={...defaultSeedAudio(),prompt:'使用 @音频1',voices:[{url:'speaker://test-1'},{url:'file://voice-demo'}],pitch_rate:-12};
  assert.deepEqual(buildSeedAudioParameters(ref,[audio,video]).audio_urls,[audio.url,'speaker://test-1','file://voice-demo']);
  assert.throws(()=>buildSeedAudioParameters(ref,[image]),/单独/);
  assert.throws(()=>buildSeedAudioParameters(ref,Array(5).fill(audio)),/6/);
  assert.equal(buildSeedAudioParameters({...ref,voices:[]},[image]).image_urls[0],image.url);
  assert.throws(()=>buildSeedAudioParameters({...ref,pitch_rate:13},[video]),/范围/);
  assert.throws(()=>buildSeedAudioParameters({...text,prompt:'字'.repeat(10001)}),/10000/);
  const sep={...defaultSeedAudio('separate'),prompt:'分离人声与音乐',include:['subtitles.srt'],loudness_rate:120};
  assert.deepEqual(buildSeedAudioParameters(sep,[audio]),{model,task_type:'separate',prompt:sep.prompt,output_format:'mp3',watermark:false,audio_urls:[audio.url]});
  assert.throws(()=>buildSeedAudioParameters(sep,[audio,audio]),/一段/);
  assert.throws(()=>buildSeedAudioParameters({...defaultSeedAudio('dubbing'),target_language:'xx'},[video]),/语言/);
});
test('output tracks, dubbed film and both subtitle families retain distinct download options',()=>{
  const result={audios:['speaker','sfx','bgm','composite'].map(type=>({url:'https://cdn.example/'+type+'.ogg',type})),
    video_url:video.url,output_format:'ogg_opus',subtitles:[{url:'https://cdn.example/target.srt',format:'srt'}],subtitles_source:[{url:'https://cdn.example/src.jsonl',format:'jsonl'},{url:'javascript:void(0)',format:'srt'}]};
  const outputs=seedAudioOutputs(result);
  assert.deepEqual(outputs.map(x=>x.kind),['audio','audio','audio','audio','video','subtitle','subtitle']);
  assert.deepEqual(outputs.map(x=>x.label),['人声','音效','背景音乐','混合轨','配声成片','目标字幕 · SRT','原语言字幕 · JSONL']);
});
test('empty forms cannot get a quote; media can be priced before the final directions are written',()=>{
  for (const mode of ['reference','text','dubbing','separate']) {
    assert.throws(()=>buildSeedAudioRequest(defaultSeedAudio(mode),[],{forQuote:true}));
  }
  for (const [mode,ref] of [['reference',video],['reference',audio],['separate',audio],['dubbing',video]]) {
    const input=defaultSeedAudio(mode);
    const request=buildSeedAudioRequest(input,[{...ref,duration_ms:8750,duration_receipt:'site-signed'}],{forQuote:true});
    assert.deepEqual(request.duration_hints,[{...ref,duration_ms:8750}]);
    assert.deepEqual(request.reference_receipts,['site-signed']);
    assert.equal('duration_hints' in request.parameters,false);
    if(mode!=='dubbing')assert.throws(()=>buildSeedAudioRequest(input,[ref]),/台词或声音说明/);
  }
  assert.throws(()=>buildSeedAudioRequest(defaultSeedAudio(),[image],{forQuote:true}),/台词或声音说明/);
  assert.throws(()=>buildSeedAudioRequest({...defaultSeedAudio(),voices:['speaker://first']},[],{forQuote:true}),/台词或声音说明/);
  const voice={...defaultSeedAudio(),prompt:'早上好',voices:['speaker://first']};
  assert.deepEqual(buildSeedAudioRequest(voice).duration_hints,[]);
  assert.deepEqual(buildSeedAudioRequest(voice).parameters.audio_urls,['speaker://first']);
  assert.deepEqual(buildSeedAudioRequest({...voice,voices:[]},[{...audio,duration_ms:0},{...audio,url:'https://media.example/b.wav',duration_ms:NaN}]).duration_hints,[]);
});
test('public quotes use the same evidence as submission, acquire server estimates without a key, and reject incomplete responses',async t=>{
  const request=buildSeedAudioRequest({...defaultSeedAudio('text'),prompt:'按三秒的节奏朗读',speech_rate:10});
  const quote={reserved_credits:0.5,estimated_duration_ms:3000,estimate_source:'text',estimated_tracks:1};
  const calls=[];let result={success:true,quote};
  t.mock.method(globalThis,'fetch',async(url,options)=>{calls.push([url,options]);return Response.json(result);});
  assert.deepEqual(await fetchSeedAudioQuote(request),quote);
  const [url,options]=calls[0];assert.equal(url,'/api/seed-audio/quote');
  assert.equal(options.headers.has('X-Music-Api-Key'),false);assert.equal(options.headers.has('Authorization'),false);
  assert.deepEqual(JSON.parse(options.body),request);
  result={quote:{reserved_credits:20}};
  await assert.rejects(fetchSeedAudioQuote(request),/有效的音频报价/);
});
test('audio and video metadata durations are measured to the millisecond and unknown durations stay unknown',async t=>{
  const previous=globalThis.document;
  t.after(()=>{globalThis.document=previous;});
  let seconds=4.321;
  globalThis.document={createElement:kind=>({
    get duration(){return seconds;},removeAttribute(){},load(){},
    set src(url){assert.equal(url,video.url);assert.ok(['audio','video'].includes(kind));queueMicrotask(()=>this.onloadedmetadata());}
  })};
  assert.equal(await readSeedAudioDuration(video.url,'video'),4321);
  seconds=Infinity;
  await assert.rejects(readSeedAudioDuration(video.url,'audio'),/无法读取素材时长/);
  assert.equal(await readSeedAudioDuration(image.url,'image'),null);
});
test('a guest with their key can generate and query; platform and blank-key access retain separate requirements',async t=>{
  assert.deepEqual(seedAudioAccess(customService,null),{ready:true,needsLogin:false,needsKey:false,needsEndpoint:false});
  assert.equal(seedAudioAccess({mode:'own_key',key:'test-fixture'},null).needsEndpoint,true);
  assert.equal(seedAudioAccess({mode:'platform'},null).needsLogin,true);
  assert.equal(seedAudioAccess({mode:'own_key',key:' '},null).needsKey,true);
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{calls.push([url,options]);return Response.json({success:true});});
  await seedAudioApi('/generations',{...customService,body:{request_id:'fixture',parameters:buildSeedAudioParameters({...defaultSeedAudio('text',model),prompt:'hello'})}});
  await seedAudioApi('/tasks/fixture',customService);
  await seedAudioApi('/tasks',{mode:'platform',key:'do-not-send',authHeaders:{Authorization:'fixture'}});
  assert.deepEqual(calls.map(([,x])=>x.method),['POST','GET','GET']);
  for (const [,options] of calls.slice(0,2)) {
    assert.equal(options.headers.get('X-Music-Api-Key'),customService.key);
    assert.equal(options.headers.get('X-Music-Endpoint'),customService.endpoint);
    assert.equal(options.headers.get('X-Music-Query-Template'),customService.queryTemplate);
    assert.equal(options.headers.get('X-Music-Auth-Type'),customService.authType);
    assert.equal(options.credentials,'include');
  }
  assert.equal(JSON.parse(calls[0][1].body).parameters.model,model);
  assert.throws(()=>buildSeedAudioParameters({...defaultSeedAudio('text','unknown'),prompt:'hello'}),/音频模型不可用/);
  assert.equal(calls[2][1].headers.has('X-Music-Api-Key'),false);
});
test('connection credentials are scoped by account and the current browser tab',t=>{
  const savedWindow=globalThis.window,savedStore=globalThis.sessionStorage,items=new Map();
  globalThis.window=new EventTarget();globalThis.sessionStorage={getItem:k=>items.get(k),setItem:(k,v)=>items.set(k,v)};
  t.after(()=>{globalThis.window=savedWindow;globalThis.sessionStorage=savedStore;});
  items.set('posterflow.seed-audio.connection.v1.guest',JSON.stringify({mode:'own_key',key:'legacy-fixture'}));
  assert.equal(loadSeedAudioConnection('guest').legacy,true);
  assert.equal(seedAudioAccess(loadSeedAudioConnection('guest'),null).ready,true);
  saveSeedAudioConnection('guest',{...customService,key:'first-fixture'});
  saveSeedAudioConnection('user-a',{...customService,key:'second-fixture'});
  assert.equal(loadSeedAudioConnection('guest').key,'first-fixture');
  assert.equal(loadSeedAudioConnection('user-a').key,'second-fixture');
  assert.equal(loadSeedAudioConnection('guest').endpoint,customService.endpoint);
  assert.equal(loadSeedAudioConnection('user-b').mode,'platform');
  assert.equal(loadSeedAudioConnection('user-b').key,'');
  saveSeedAudioConnection('user-a',{mode:'own_key'},{forgetPrevious:true});
  const cleared=loadSeedAudioConnection('user-a');
  assert.equal(cleared.key,'');
  assert.equal(cleared.mode,'own_key');
  assert.equal(seedAudioAccess(cleared,{}).ready,false);
});
test('signed uploads of local files use the site for signing and completion, and never send credentials with the file',async t=>{
  const old=globalThis.location;globalThis.location=new URL('http://127.0.0.1:4173/');
  t.after(()=>{globalThis.location=old;});
  const file=new File(['1\n00:00:00,100 --> 00:00:02,000\nHello\n'],'translated.srt');
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    calls.push([url,opts]);
    if(url.endsWith('/uploads'))return Response.json({signed_url:'/api/seed-audio/references/local/fixture',upload_ticket:'fixture',content_type:'application/x-subrip'});
    if(opts.method==='PUT')return new Response('');
    return Response.json({reference:{kind:'subtitle',url:subtitle.url}});
  });
  assert.equal((await uploadSeedAudioReference(file,{...customService,kind:'subtitle'})).url,subtitle.url);
  assert.deepEqual(calls.map(([,x])=>x.method),['POST','PUT','POST']);
  assert.equal(calls[1][1].credentials,'omit');assert.equal(new Headers(calls[1][1].headers).has('X-Music-Api-Key'),false);
  assert.equal(JSON.parse(calls[2][1].body).upload_ticket,'fixture');
  assert.throws(()=>seedAudioFile(new File(['x'],'untrusted.exe'),'video'),/格式/);
});

test('cloud uploads send signed multipart bytes and surface the storage size limit',async t=>{
  const file=new File(['sample'],'reference.mp4',{type:'application/octet-stream'});
  const signed='https://storage.example.com/storage/v1/object/upload/sign/references/sample?token=fixture';
  let reject=false, complete=0;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    if(url.endsWith('/uploads'))return Response.json({signed_url:signed,upload_ticket:'fixture',content_type:'video/mp4'});
    if(url===signed){
      assert.equal(options.method,'PUT');
      assert.equal(options.credentials,'omit');
      assert.equal(new Headers(options.headers).has('Content-Type'),false);
      assert.equal(options.body.get('cacheControl'),'3600');
      assert.equal(options.body.get('').type,'video/mp4');
      assert.equal(await options.body.get('').text(),'sample');
      return reject?Response.json({error:'EntityTooLarge',statusCode:'413'},{status:400}):new Response('');
    }
    complete++;
    return Response.json({reference:{kind:'video',url:'https://storage.example.com/finished.mp4'}});
  });
  assert.equal((await uploadSeedAudioReference(file,{...customService,kind:'video'})).name,file.name);
  reject=true;
  await assert.rejects(uploadSeedAudioReference(file,{...customService,kind:'video'}),/存储上传上限/);
  assert.equal(complete,1);
});

test('video upload stops at the storage limit before requesting a signed URL',()=>{
  const video={name:'reference.mp4',size:50*1024*1024};
  assert.equal(seedAudioFile(video,'video').size,video.size);
  assert.throws(()=>seedAudioFile({...video,size:video.size+1},'video'),/50 MB.*公网链接/);
});
