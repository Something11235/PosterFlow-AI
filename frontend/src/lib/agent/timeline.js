import {
  addFilmSound,appendFilmSources,duplicateFilmClip,editFilmCues,editFilmSound,filmSounds,
  filmSrt,filmTimeline,parseFilmSrt,setFilmClip,setFilmTrack,setFilmTransition,splitFilmClip,updateFilmSettings,
} from "../canvasFilm.js";
import {filmCaptionRows,prepareFilmFile} from "../canvasFilmMedia.js";
import {renderCanvasFilm} from "../canvasFilmRender.js";
import {importCanvasProject} from "../creationCanvasProject.js";
import {jsonFile} from "./content.js";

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
    row=editFilmSound(row,track.id,{offsetMs:ms(params["offset"+i]),gain:Number(params["gain"+i]??track.gain)});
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

export async function editTimeline(ctx){
  const {owner,step,signal,task}=ctx;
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
  const title=task.title.slice(0,48)+"-原片剪辑";
  const items=[...clips,...sounds,...subs];
  const assemble=(base,ids)=>{
    const tagged=items.map((t,i)=>({...t.source,assetId:ids[i]}));
    return arrangeClips(base,tagged.slice(0,clips.length),tagged.slice(clips.length,clips.length+sounds.length),
      subs[0]?{source:tagged.at(-1),cues:subs[0].cues}:null,params);
  };
  signal.throwIfAborted();
  const saved=await importCanvasProject(owner,items.map(t=>t.blob),
    ids=>assemble({name:title,canvasView:"film",nodes:[],edges:[]},ids));
  return filmDelivery(ctx,saved,title);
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
