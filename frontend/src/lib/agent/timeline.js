import {
  addFilmSound,appendFilmSources,duplicateFilmClip,editFilmCues,editFilmSound,filmSounds,
  filmSrt,filmTimeline,parseFilmSrt,setFilmClip,setFilmTrack,setFilmTransition,splitFilmClip,updateFilmSettings,
} from "../canvasFilm.js";
import {filmCaptionRows,prepareFilmFile} from "../canvasFilmMedia.js";
import {renderCanvasFilm} from "../canvasFilmRender.js";
import {importCanvasProject} from "../creationCanvasProject.js";
import {jsonFile} from "./content.js";
import {prepareFilmAssembly} from "./filmAssembly.js";
import {canvasCommand} from "./creativeSkills.js";

function ms(value,defaultMs=0){
  if(value==null||value==="")return defaultMs;
  const n=Number(value);
  if(!Number.isFinite(n)||n<0)throw new Error("时间不能为负数，请填写秒数。");
  return Math.round(n*1000);
}
export function arrangeClips(base,clips,sounds,subtitle,params){
  const gain=Number(params.originalGain??100);
  if(!Number.isFinite(gain)||gain<0||gain>100)throw new Error("原声音量须在 0–100% 之间。");
  let row=updateFilmSettings(base,{ratio:params.ratio,originalGain:gain});
  for(const [i,source] of clips.entries()){
    const startMs=ms(params["in"+i]),endMs=ms(params["out"+i],source.durationMs);
    if(endMs>source.durationMs||endMs<=startMs)throw new Error("第 "+(i+1)+" 段的裁剪超出原片时长。");
    // Append the trimmed interval so a short selection from a long clip still fits.
    row=appendFilmSources(row,[{...source,durationMs:endMs-startMs}]);
    const clip=row.film.clips.at(-1);
    clip.source=source;
    row=setFilmClip(row,clip.id,{startMs,endMs,muted:!!params["mute"+i]});
    if(params["copy"+i])row=duplicateFilmClip(row,clip.id);
    const split=ms(params["split"+i]);
    if(split){
      const clock=filmTimeline(row.film).clips.find(c=>c.id===clip.id);
      row=splitFilmClip(row,clip.id,clock.atMs+split);
    }
  }
  if(params.transition&&params.transition!=="cut"){
    for(const clip of row.film.clips.slice(0,-1)){
      row=setFilmTransition(row,clip.id,params.transition,ms(params.overlap,250));
    }
  }
  for(const [i,source] of sounds.entries()){
    const role=params["role"+i]||"music";
    row=addFilmSound(row,role,source);
    const track=filmSounds(row.film,role).at(-1);
    const offsetMs=ms(params["offset"+i]);
    const trim=params.filmCount&&role==="music"?{endMs:Math.min(source.durationMs,filmTimeline(row.film).durationMs-offsetMs)}:{};
    row=editFilmSound(row,track.id,{offsetMs,gain:Number(params["gain"+i]??track.gain),...trim});
  }
  if(subtitle){
    row=setFilmTrack(row,"captions",{source:subtitle.source,offsetMs:ms(params.cueOffset)});
    const cues=subtitle.cues;
    const index=(params.cueIndex??1)-1;
    if(params.cueText?.trim()&&!cues[index])throw new Error("请核对要修改的字幕序号。");
    row=editFilmCues(row,subtitle.source.id,cues.map((c,i)=>i===index&&params.cueText?.trim()?{...c,text:params.cueText}:c));
  }
  return {...row,filmUndo:[]};
}

async function prepareOriginals(ctx){
  const {step,signal,task}=ctx;
  const params=step.params;
  const prepare=async(kind,type)=>{
    const list=[];
    for(const f of await ctx.files(kind)){
      signal.throwIfAborted();
      list.push(await prepareFilmFile(f,type,signal));
    }
    return list;
  };
  const clips=await prepare("video","video");
  if(!clips.length)throw new Error("请先选择原始视频。");
  const sounds=await prepare("audio","audio"),subs=await prepare("srt","subtitle");
  if(subs.length>1)throw new Error("请为这一版选择一份 SRT 字幕。");
  for(const [i] of sounds.entries()){
    const voice=params["role"+i]==="voice";
    if(voice?task.policy.noVoice:task.policy.noScore)throw new Error("本次要求已禁用这条音轨。请移除或更改用途。");
  }
  if(subs[0]){
    subs[0].cues=parseFilmSrt(await subs[0].blob.text());
  }
  return {clips,sounds,subtitle:subs[0],params};
}

export async function editTimeline(ctx){
  const {owner,step,signal,task}=ctx;
  const auto=step.params.filmCount>0;
  const plan=await (auto?prepareFilmAssembly(ctx):prepareOriginals(ctx));
  const {clips,sounds,subtitle,params,replayed,durationMs}=plan;
  const title=task.title.slice(0,48)+(auto?"-分镜成片":"-原片剪辑");
  const items=[...new Set([...clips,...sounds,subtitle].filter(Boolean))];
  const assemble=(base,ids)=>{
    const tag=item=>({...item.source,assetId:ids[items.indexOf(item)]});
    const row=arrangeClips(base,clips.map(tag),sounds.map(tag),
      subtitle?{source:tag(subtitle),cues:subtitle.cues}:null,params);
    if(auto&&filmTimeline(row.film).durationMs!==durationMs)throw new Error("分镜时间线与目标时长不符。");
    return row;
  };
  let graph;
  if(auto&&canvasCommand(task.goal)){
    const {prepareFilmGraph}=await import("./filmGraph.js");
    graph=await prepareFilmGraph(ctx,plan,items);
  }
  signal.throwIfAborted();
  const saved=await importCanvasProject(owner,items.map(t=>t.blob),
    ids=>assemble({name:title,canvasView:"film",nodes:[],edges:[],...graph?.(ids)},ids));
  const fps=30;
  const files=await filmDelivery(ctx,saved,title,fps,auto?0.1:0);
  if(auto){
    signal.throwIfAborted();
    const {inspectResult}=await import("../motion/encode.js");
    const clock=filmTimeline(saved.film);
    // canvasFilmRender adds an exact keyframe at every off-grid cut.
    const frames=Math.ceil(durationMs*fps/1000)+clock.clips.filter(c=>c.atMs*fps%1000).length;
    const result=await inspectResult(files[0].blob,{frames,seconds:durationMs/1000,fps},!!sounds.length);
    files[0].note=params.ratio+" · "+result.seconds.toFixed(2)+" 秒 · "+params.filmCount+" 镜"+
      (replayed.length?" · 第 "+replayed.join("、")+" 镜原片较短，已循环画面补足":"");
  }
  return files;
}

export async function filmDelivery(ctx,saved,title,fps=30,progress=0){
  const {owner,step,signal}=ctx;
  const project={type:"canvas",id:saved.id,version:saved.revision};
  const scope={owner,projectId:saved.id};
  const film=saved.film;
  const cues=film.captions?await filmCaptionRows(film.captions,scope):[];
  if(film.captions&&!cues.length)throw new Error("请检查字幕文件及时间。");
  const blob=await renderCanvasFilm(film,scope,{short:step.params.short||1080,frameRate:fps,signal,
    onProgress:p=>ctx.report("时间线 · "+p.title,progress+(1-progress)*p.at/p.total)});
  const expectedSeconds=filmTimeline(film).durationMs/1000;
  const files=[{name:title+".mp4",kind:"video",blob,project,expectedSeconds},
    jsonFile(title+".json","canvas",{film,projectId:saved.id},{project,note:"时间线与本机素材引用 · "+film.clips.length+" 段"})];
  if(cues.length)files.push({name:title+"-字幕.srt",kind:"srt",project,
    blob:new Blob([filmSrt(cues)],{type:"application/x-subrip;charset=utf-8"}),note:"已按成片的字幕轨和偏移量导出"});
  return files;
}
