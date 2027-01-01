import {canvasAudioResult} from "../creationCanvasAudio.js";
import {cacheMedia} from "../creationCanvasGeneration.js";
import {defaultSeedAudio,seedAudioApi,uploadSeedAudioReference,buildSeedAudioRequest,seedAudioUrl} from "../seedAudio.js";
import {musicApi,defaultSuno,defaultFlow,musicFromProfile,buildMusicParameters} from "../music.js";
import {uploadMusicReference,buildAudioOperationParameters} from "../musicReferences.js";
import {boundedFiles,creativePrompt,dispatchHeaders,pauseForQuery,withinLimit} from "./serviceCommon.js";
import {chosenVoice} from "./voices.js";
import {toolFor} from "./catalog.js";
import {filmNarration} from "./filmPrompts.js";

async function readMedia(entries,signal){
  const files=[];
  for(const {url,name,kind} of entries){
    signal.throwIfAborted();
    if(!seedAudioUrl(url))throw new Error("未获得可读取的媒体地址，请核对原单。");
    const blob=await cacheMedia(url,kind,signal);
    if(!blob?.size)throw new Error("服务已返回媒体，但浏览器无法读取，未保存为成品。请核对原单。");
    files.push({name,kind:kind==="subtitle"?"srt":kind,blob});
  }
  if(!files.some(f=>f.kind==="audio"||f.kind==="video"))throw new Error("等待可用音轨。");
  return files;
}
async function submitMusic(ctx,options,connection){
  const {step,signal}=ctx;
  const config=await musicApi("/config",{signal});
  if(!connection){
    if(!config.platform_configured)throw new Error("平台音乐尚未开通。");
    withinLimit(step,config.credits_per_request);
  }
  const operation=step.tool==="adapt"?(step.model==="flowmusic"?"flow_cover":"upload_cover"):
    step.tool==="inspo"?"inspo":"generate";
  const initial=connection?musicFromProfile(connection):step.model==="flowmusic"?defaultFlow():defaultSuno();
  const values={...initial,version:step.params.version||initial.version,prompt:creativePrompt(ctx),
    instrumental:ctx.task.policy.noVoice||step.params.instrumental!==false};
  if(initial.model==="flowmusic"||initial.parameter_format==="flowmusic")values.sound_prompt=values.prompt;
  const params=operation==="generate"?buildMusicParameters(values,{allowCustom:!!connection}):
    buildAudioOperationParameters(values,operation);
  const refs=[];
  if(operation!=="generate"){
    if(!config.audio_operations?.includes(operation))throw new Error("此服务尚未开通参考音频生成。");
    const files=await boundedFiles(ctx,"audio");
    if(!files.length||files.length>(operation==="inspo"?4:1))throw new Error("改编需要一份音频，参考创作支持 1 至 4 份。");
    if(!step.params.rights)throw new Error("请先确认有权使用参考音频。");
    for(const f of files)refs.push((await uploadMusicReference(f,options,signal)).receipt);
  }
  const body={request_id:step.rid,parameters:params,...refs.length&&{references:refs}};
  return musicApi(operation==="generate"?"/generations":"/operations/"+operation,
    {...options,body,authHeaders:{...options.authHeaders,...dispatchHeaders(ctx)}});
}
async function submitAudio(ctx,options,connection){
  const {step,signal}=ctx;
  const script=["speech","voice","personalVoice"].includes(step.tool);
  let prompt;
  if(script&&(step.params.filmCount!=null||step.params.filmShot!=null))prompt=await filmNarration(ctx);
  else if(script)prompt=step.params.prompt?.trim()||step.note.trim()||(await ctx.readText()).trim()||"";
  else prompt=creativePrompt(ctx);
  const config=await seedAudioApi("/config",{signal});
  const mode=({speech:"tts",voice:"text",personalVoice:"reference",photoSound:"reference",soundReference:"reference",dub:"dubbing",sound:"reference",separate:"separate"})[step.tool];
  if(!connection&&!(mode==="tts"?config.tts_configured:config.platform_configured))
    throw new Error("当前音频服务未配置，请稍后再试。");
  if(mode==="tts"&&!config.tts_voices?.some(v=>v.id===step.params.voice))
    throw new Error("请选择当前可用的系统音色。");
  const input=({separate:"audio",soundReference:"audio",photoSound:"image",sound:"video",dub:"video"})[step.tool];
  const personal=step.tool==="personalVoice";
  const selected=personal?await chosenVoice(options,step.params):null;
  const refs=[];
  if(input){
    const files=await boundedFiles(ctx,input);
    const subtitles=mode==="dubbing"?await boundedFiles(ctx,"srt"):[];
    const limit=step.tool==="soundReference"?6:1;
    if(!files.length||files.length>limit||subtitles.length>1)throw new Error("请选 1 到 "+limit+" 份媒体，翻配时最多一份译文字幕。");
    if((mode==="dubbing"||step.tool==="soundReference")&&!step.params.rights)
      throw new Error("请确认拥有原素材的声音使用授权。");
    for(const f of files)refs.push(await uploadSeedAudioReference(f,{...options,config,kind:input}));
    if(subtitles[0])refs.push(await uploadSeedAudioReference(subtitles[0],{...options,config,kind:"subtitle"}));
  }
  const values={...defaultSeedAudio(mode,step.model),prompt,...personal&&{voices:[selected]},
    ...mode==="tts"&&{voice_id:step.params.voice,speed:step.params.speed||1},
    ...mode==="dubbing"&&{target_language:step.params.language||"zh",include:["video_url","subtitles.srt"]}};
  const request=buildSeedAudioRequest(values,refs);
  let expected;
  if(!connection){
    const {quote}=await seedAudioApi("/quote",{...options,body:request});
    expected=quote?.reserved_credits;
    withinLimit(step,expected);
  }
  const body={request_id:step.rid,...request,...expected&&{expected_reserved_credits:expected}};
  return seedAudioApi("/generations",{...options,body,authHeaders:{...options.authHeaders,...dispatchHeaders(ctx)}});
}
export async function soundTool(ctx,connection){
  const {step,authHeaders,signal}=ctx;
  const music=toolFor(step.tool).runner==="music";
  const options={...connection,mode:step.source,authHeaders,signal};
  const api=music?musicApi:seedAudioApi;
  let data=ctx.querying?null:await (music?submitMusic:submitAudio)(ctx,options,connection);
  for(let n=0;;n++){
    if(!data)data=await api("/tasks/"+encodeURIComponent(step.rid),options);
    const job=data.job;
    if(!job||job.request_id!==step.rid||job.model!==step.model||job.billing_mode!==step.source)
      throw new Error("无法核对原订单的编号、模型或计费来源。");
    if(job.status==="failed"||job.status==="not_submitted")throw new Error(job.failure_reason||"原请求失败。");
    if(job.billing_status==="awaiting_balance")throw new Error("原单待结算，请核对余额和授权。");
    if(job.status==="completed"&&["settled","not_applicable"].includes(job.billing_status)){
      const entries=music?(data.tracks||[]).map((track,i)=>({url:track.audio_url||track.wav_url,kind:"audio",
        name:"配乐-"+(i+1)+(track.audio_url?".mp3":".wav")})):canvasAudioResult(data).outputs;
      if(entries?.length)return readMedia(entries,signal);
      if(data.warning)throw new Error(data.warning);
    }
    await pauseForQuery(ctx,n);
    data=null;
  }
}
