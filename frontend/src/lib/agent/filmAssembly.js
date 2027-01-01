import {FILM_FORMATS,FILM_MAX_CLIPS,FILM_MAX_MS,filmSrt} from "../canvasFilm.js";
import {prepareFilmFile,prepareFilmSource} from "../canvasFilmMedia.js";
import {omissions} from "../productionInstructions.js";
import {filmLine} from "./filmPrompts.js";

const spokenTools=["speech","voice","personalVoice"];

// Match the authorized producers by shot number. Completion order, filenames and
// the presence of an additional last frame must never change a shot assignment.
export function filmMaterials(task,step,inputs,board){
  const {filmCount,filmVoice,filmCaptions}=step.params;
  const deps=task.steps.filter(s=>step.deps.includes(s.id));
  const scripts=deps.filter(s=>s.tool==="split");
  if(!Number.isSafeInteger(filmCount)||filmCount<1||filmCount>FILM_MAX_CLIPS||
    !Array.isArray(board?.shots)||board.shots.length!==filmCount||
    scripts.length!==1||deps.flatMap(s=>s.outputs).filter(f=>f.kind==="shots").length!==1)
    throw new Error("分镜脚本与成片镜头数不一致，请检查分镜步骤。");
  const output=(s,kind,label)=>{
    const files=s.outputs.filter(f=>f.kind===kind),[file]=files;
    if(files.length!==1||file.taskId!==task.id||file.stepId!==s.id)
      throw new Error(label+"需要一份本任务生成的"+(kind==="video"?"视频":kind==="audio"?"音频":"分镜脚本")+"，请检查对应步骤。");
    return file;
  };
  output(scripts[0],"shots","合成短片");
  const videos=new Map(),voices=new Map();
  const beds=inputs.map(({file,meta})=>{
    if(meta.kind!=="audio"||!step.refs.includes(meta.id))throw new Error("分镜合成只支持添加选定的背景音乐。");
    return {type:"score",file};
  });
  for(const s of deps){
    const video=s.tool==="animate";
    if(video||spokenTools.includes(s.tool)){
      const n=s.params.filmShot,group=video?videos:voices;
      if(!Number.isSafeInteger(n)||n<1||n>filmCount||group.has(n))
        throw new Error((video?"视频":"配音")+"的镜号重复或超出范围，请核对分镜。");
      if(s.params.filmCount!==filmCount||!s.deps.includes(scripts[0].id))
        throw new Error("第 "+n+" 镜与当前分镜脚本不一致，请检查前置步骤。");
      group.set(n,s);
    }else if(["score","foley"].includes(s.tool)){
      beds.push({type:s.tool,meta:output(s,"audio",s.tool==="score"?"背景音乐":"音效")});
    }
  }
  if(new Set(beds.map(b=>b.type)).size!==beds.length)throw new Error("请只选一份背景音乐和一份音效。");
  if(filmVoice&&task.policy.noVoice||!filmVoice&&voices.size||task.policy.noScore&&beds.length)
    throw new Error("音轨与本次配音或配乐要求不符，请检查成片方案。");
  const captions=filmCaptions&&!omissions(task.goal).noCaptions;
  const shots=board.shots.map((shot,i)=>{
    const n=i+1,label="第 "+n+" 镜",video=videos.get(n),voice=voices.get(n);
    if(!video||filmVoice&&!voice)throw new Error(label+"缺少"+(!video?"视频":"配音")+"，请检查该镜的生成步骤。");
    const text=captions?filmLine(voice,shot.narration?.trim()):"";
    if(captions&&!text)throw new Error(label+"缺少字幕原文，请补充旁白。");
    return {title:(label+" · "+shot.title).slice(0,200),text,video:output(video,"video",label),
      voice:voice&&output(voice,"audio",label)};
  });
  return {shots,beds};
}

function sum(values){
  return values.reduce((a,b)=>a+b,0);
}

// Prefer one cut per shot. Redistribute spare time before replaying any footage.
// Borrow only from silent tails. Never cut a line or let it leak into the next shot.
export function filmSpans(shots,seconds){
  const total=Math.round(seconds*1000),count=shots.length;
  if(!count||count>FILM_MAX_CLIPS||!Number.isSafeInteger(total)||total<count*100||total>FILM_MAX_MS)
    throw new Error("请核对分镜数量和成片时长。");
  const target=shots.map((_,i)=>Math.round((i+1)*total/count)-Math.round(i*total/count));
  const max=shots.map(s=>s.video.source.durationMs);
  if(shots.some((s,i)=>!Number.isSafeInteger(max[i])||max[i]<=0||
      s.voice&&(!Number.isSafeInteger(s.voice.source.durationMs)||s.voice.source.durationMs<=0)))
    throw new Error("无法确认原片或配音时长，请检查素材。");
  const min=shots.map((s,i)=>s.voice?.source.durationMs??Math.min(500,max[i],target[i]));
  if(sum(min)>total){
    const over=min.flatMap((n,i)=>n>target[i]?[i+1]:[]);
    throw new Error("配音超过成片可用时长，请缩短第 "+over.join("、")+" 镜的台词并重做配音，或延长成片。");
  }
  const spans=target.map((n,i)=>Math.max(min[i],Math.min(n,max[i])));
  function adjust(bounds,sign){
    let left=(total-sum(spans))*sign;
    while(left>0){
      const available=spans.flatMap((n,i)=>(bounds[i]-n)*sign>0?[i]:[]);
      if(!available.length)return;
      for(const [j,i] of available.entries()){
        const delta=Math.min(Math.ceil(left/(available.length-j)),(bounds[i]-spans[i])*sign);
        spans[i]+=delta*sign;
        left-=delta;
      }
    }
  }
  adjust(min,-1);
  adjust(max,1);
  adjust(target,1);
  return spans;
}

function addCues(cues,text,at,ms){
  // Keep long lines readable even on the portrait canvas. Each caption uses the
  // recorded line's interval, with the last one ending exactly at the audio cut.
  const chars=Array.from(text.replace(/\r?\n+/g," "));
  const parts=Math.ceil(chars.length/28);
  if(parts*100>ms)throw new Error("字幕过长，请缩短台词或延长镜头。");
  const part=i=>Math.round(i*chars.length/parts),time=i=>at+Math.round(i*ms/parts);
  for(let i=0;i<parts;i++){
    const text=chars.slice(part(i),part(i+1)).join("").trim();
    if(text)cues.push({text,startMs:time(i),endMs:time(i+1)});
  }
}

// Compile to the same trim, mute and track controls used by the original editor.
// Replayed cuts reference the same stored asset and never repeat spoken audio.
export function layoutFilm(shots,beds,config){
  const {seconds,ratio,filmCount,filmVoice,originalGain}=config;
  if(!Object.hasOwn(FILM_FORMATS,ratio))throw new Error("分镜成片支持横版 16:9 或竖版 9:16。");
  const params={ratio,filmCount,originalGain:originalGain??0};
  const spans=filmSpans(shots,seconds);
  const clips=[],sounds=[],cues=[],replayed=[];
  function sound(item,role,at,gain){
    const i=sounds.push(item)-1;
    params["role"+i]=role;
    params["offset"+i]=at/1000;
    params["gain"+i]=gain;
  }
  let at=0;
  for(const [i,{video,voice,text}] of shots.entries()){
    const span=spans[i],duration=video.source.durationMs;
    if(duration<span)replayed.push(i+1);
    for(let used=0;used<span;used+=duration){
      if(clips.length>=FILM_MAX_CLIPS)throw new Error("原片过短，补足后会超过 32 个片段。请缩短成片或延长第 "+replayed.join("、")+" 镜的原片。");
      const n=clips.push(video)-1;
      // If the provider is only a frame or two short, replay the tail so the
      // opening frame does not flash briefly just before the next cut.
      const length=Math.min(duration,span-used);
      const start=used&&length<100?duration-length:0;
      params["in"+n]=start/1000;
      params["out"+n]=(start+length)/1000;
      params["mute"+n]=used>0;
    }
    if(voice)sound(voice,"voice",at,100);
    if(config.filmCaptions&&text)addCues(cues,text,at,voice?.source.durationMs??span);
    at+=span;
  }
  let layers=0;
  for(const {type,item} of beds){
    const effect=type==="foley";
    const duration=item.source.durationMs;
    if(!Number.isSafeInteger(duration)||duration<=0)throw new Error("无法确认背景音轨时长。");
    for(let offset=0;offset<at;offset+=duration){
      if(++layers>32)throw new Error("背景音乐过短，请选择更长的音乐或缩短成片。");
      sound(item,"music",offset,effect?35:filmVoice?20:35);
      if(effect)break;
    }
  }
  return {clips,sounds,cues,params,replayed,durationMs:at};
}

export async function prepareFilmAssembly(ctx){
  const {task,step,signal}=ctx;
  signal.throwIfAborted();
  const board=await ctx.data("shots");
  const {shots,beds}=filmMaterials(task,step,ctx.inputs,board);
  async function media(meta,title){
    signal.throwIfAborted();
    const blob=await ctx.read(meta);
    signal.throwIfAborted();
    const source={kind:meta.kind,title,id:crypto.randomUUID()};
    // Agent already measured the actual selected track in checkOutputs. The
    // container duration can be longer (e.g. a video with an AAC tail).
    if(Number.isSafeInteger(meta.duration_ms)&&meta.duration_ms>0)
      return {source:{...source,durationMs:meta.duration_ms},blob};
    return prepareFilmSource(source,{localFile:blob},signal);
  }
  const prepared=[],music=[];
  for(const {title,text,video,voice} of shots){
    ctx.report("核对素材 · "+title,prepared.length/shots.length*.1);
    prepared.push({text,video:await media(video,title),voice:voice&&await media(voice,title+" · 配音")});
  }
  for(const {type,file,meta} of beds){
    music.push({type,item:file?await prepareFilmFile(file,"audio",signal):await media(meta,type==="score"?"背景音乐":"音效")});
  }
  const plan=layoutFilm(prepared,music,step.params);
  plan.board=board;
  plan.sources=prepared.map(s=>s.video);
  if(plan.cues.length){
    const file=new File([filmSrt(plan.cues)],"分镜字幕.srt",{type:"application/x-subrip;charset=utf-8"});
    plan.subtitle={...await prepareFilmFile(file,"subtitle",signal),cues:plan.cues};
  }
  return plan;
}
