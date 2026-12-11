import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Clapperboard, Download, Film, Music2, Play, Plus, Upload, X } from "lucide-react";
import {
  FILM_FORMATS, FILM_SOUND_ROLES, appendFilmSources, canvasFilmSources, filmTimeline, getCanvasFilm,
  moveFilmClip, removeFilmClip, setFilmClip, setFilmTrack, updateFilmSettings,
} from "../lib/canvasFilm.js";
import { prepareFilmFile, prepareFilmSource, savePreparedFilmMedia } from "../lib/canvasFilmMedia.js";
import { safeCanvasName } from "../lib/creationCanvasDownloads.js";
import { saveBrowserFile } from "../lib/browserSave.js";
import useCanvasAssetUrl from "./useCanvasAssetUrl.js";
import "./creationCanvasFinish.css";

const accept={video:".mp4,.mov,.webm",audio:".mp3,.wav,.m4a,.aac,.ogg,.flac,.opus",subtitle:".srt"};
const seconds=ms=>Number((ms/1000).toFixed(3));

function AddMedia({label,kind,items,disabled,onSelect,onFile}) {
  return <div className="cf-media-pick">
    <select aria-label={label} value="" disabled={disabled||!items.length} onChange={event=>{
      const item=items.find(row=>row.id===event.target.value);
      if(item)onSelect(item);
    }}>
      <option value="">{items.length?label:"画布暂无对应素材"}</option>
      {items.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}
    </select>
    <label className="cf-upload"><Upload size={15}/>上传
      <input aria-label={label+"（上传文件）"} type="file" disabled={disabled} accept={accept[kind]} onChange={event=>{
        const [file]=event.target.files;event.target.value="";if(file)onFile(file);
      }}/></label>
  </div>;
}

function ClipTrim({clip,onSave,disabled}) {
  const [from,setFrom]=useState(String(seconds(clip.startMs))),[to,setTo]=useState(String(seconds(clip.endMs)));
  return <form className="cf-trim" onSubmit={event=>{
    event.preventDefault();
    const a=Math.round(Number(from)*1000),b=Math.round(Number(to)*1000);
    onSave({startMs:a,endMs:b});
  }}>
    <label>开始（秒）<input required type="number" min={0} step="0.001" value={from} disabled={disabled} onChange={e=>setFrom(e.target.value)}/></label>
    <label>结束（秒）<input required type="number" min="0.001" max={seconds(clip.source.durationMs)} step="0.001" value={to} disabled={disabled} onChange={e=>setTo(e.target.value)}/></label>
    <button type="submit" disabled={disabled}>应用裁剪</button>
  </form>;
}

export default function CreationCanvasFilm({project,scope,onEdit,onStoryboard,busy:externalBusy}) {
  const film=getCanvasFilm(project), {durationMs,clips}=filmTimeline(film);
  const [chosen,setChosen]=useState(""),[work,setWork]=useState(""),[message,setMessage]=useState("");
  const [progress,setProgress]=useState(null),[preview,setPreview]=useState(null);
  const operation=useRef(null),dragging=useRef("");
  const picked=clips.find(clip=>clip.id===chosen)||clips[0];
  const clipUrl=useCanvasAssetUrl(scope.owner,scope.projectId,picked?.source.assetId);
  const signature=JSON.stringify(film);
  const previewsReady=preview?.signature===signature;
  const disabled=Boolean(work||externalBusy);
  const videos=canvasFilmSources(project,"video"), sounds=canvasFilmSources(project,"audio"), captions=canvasFilmSources(project,"subtitle");
  useEffect(()=>()=>operation.current?.abort(),[]);
  useEffect(()=>()=>{if(preview?.url)URL.revokeObjectURL(preview.url);},[preview?.url]);

  async function perform(action,callback) {
    if (operation.current) return;
    const controller=new AbortController();operation.current=controller;
    setWork(action);setMessage("");
    try {await callback(controller.signal);}
    catch(error) {if(!controller.signal.aborted)setMessage(error.message || "操作未完成，请重试。");}
    finally {if(operation.current===controller){operation.current=null;setWork("");setProgress(null);}}
  }
  const edit=mutate=>void perform("saving",()=>onEdit(mutate));
  function add(item,file,role,replace) {
    void perform("reading",async signal=>{
      const kind=role==="captions"?"subtitle":role?"audio":"video";
      const prepared=file?await prepareFilmFile(file,kind,signal):await prepareFilmSource(item,scope,signal);
      await savePreparedFilmMedia(onEdit,[prepared],(latest,[source])=>role?setFilmTrack(latest,role,{source}):
        replace?setFilmClip(latest,replace,{source}):appendFilmSources(latest,[source]));
    });
  }
  function render(final) {
    void perform(final?"export":"preview",async signal=>{
      async function compile() {
        const {renderCanvasFilm}=await import("../lib/canvasFilmRender.js");
        return renderCanvasFilm(film,scope,{preview:!final,signal,onProgress:setProgress});
      }
      if (final) {
        const saved=await saveBrowserFile(safeCanvasName(project.name)+"-成片.mp4",compile);
        if(saved!=="cancelled")setMessage("已导出 MP4。");
      } else {
        const blob=await compile();
        signal.throwIfAborted();
        setPreview({url:URL.createObjectURL(blob),signature});
      }
    });
  }

  return <section className="cf-workbench" aria-label="成片工作台">
    <header className="cf-top"><div><h2><Clapperboard size={21}/>成片工作台</h2><span>{clips.length} 段 · {seconds(durationMs)} 秒</span></div>
      <div><label>画幅 <select aria-label="成片画幅" value={film.ratio} disabled={disabled}
        onChange={e=>{const ratio=e.target.value;edit(p=>updateFilmSettings(p,{ratio}));}}>
        {Object.keys(FILM_FORMATS).map(ratio=><option key={ratio} value={ratio}>{ratio}</option>)}</select></label>
        <button type="button" disabled={disabled||!clips.length} onClick={()=>render(false)}><Play size={15}/>预览成片</button>
        <button className="cf-primary" type="button" disabled={disabled||!clips.length} onClick={()=>render(true)}><Download size={15}/>导出 MP4</button></div></header>
    <div className="cf-stage">
      <div className="cf-viewer">
        {previewsReady?<video key={preview.url} src={preview.url} controls playsInline aria-label="成片连续预览"/>:
          clipUrl?<video key={clipUrl} src={clipUrl} controls playsInline preload="metadata" aria-label="当前片段预览"/>:
          <div className="cf-empty"><Film size={28}/><strong>还没有视频片段</strong><button type="button" onClick={onStoryboard}>从分镜选择镜头</button></div>}
      </div>
      <aside className="cf-inspector">
        <h3>片段素材</h3>
        <AddMedia label="加入画布视频" kind="video" items={videos} disabled={disabled} onSelect={row=>add(row)} onFile={file=>add(null,file)}/>
        {picked && <><h3>{picked.source.title}</h3>
          <ClipTrim key={[picked.id,picked.startMs,picked.endMs,picked.source.assetId].join("-")} clip={picked} disabled={disabled}
            onSave={patch=>edit(p=>setFilmClip(p,picked.id,patch))}/>
          <AddMedia label="替换当前片段" kind="video" items={videos} disabled={disabled} onSelect={row=>add(row,null,null,picked.id)}
            onFile={file=>add(null,file,null,picked.id)}/></>}
        <label className="cf-level">镜头原声 <input aria-label="镜头原声音量" type="range" min={0} max={100} value={film.originalGain} disabled={disabled}
          onChange={event=>{const originalGain=Number(event.target.value);void onEdit(p=>updateFilmSettings(p,{originalGain})).catch(err=>setMessage(err.message));}}/>
          <span>{film.originalGain}%</span></label>
      </aside>
    </div>
    <div className="cf-timeline"><header><h3>镜头顺序</h3><span>可拖动片段，或用上下移按钮调整</span></header>
      <ol>{clips.map((clip,index)=><li key={clip.id} className={clip.id===picked?.id?"cf-active":""}
        draggable={!disabled} onDragStart={event=>{dragging.current=clip.id;event.dataTransfer.effectAllowed="move";event.dataTransfer.setData("text/plain",clip.id);}}
        onDragEnd={()=>{dragging.current="";}} onDragOver={event=>{if(dragging.current&&!disabled)event.preventDefault();}}
        onDrop={event=>{event.preventDefault();const from=dragging.current;dragging.current="";if(from&&!disabled)edit(p=>moveFilmClip(p,from,clip.id));}}>
        <button className="cf-clip-title" type="button" aria-pressed={clip.id===picked?.id} onClick={()=>setChosen(clip.id)}>
          <span>{String(index+1).padStart(2,"0")}</span><strong>{clip.source.title}</strong><small>{seconds(clip.atMs)}–{seconds(clip.untilMs)} 秒</small></button>
        <div>
          <button type="button" disabled={disabled||!index} aria-label={`上移片段 ${index+1}`} onClick={()=>edit(p=>moveFilmClip(p,clip.id,clips[index-1].id))}><ArrowUp size={14}/></button>
          <button type="button" disabled={disabled||index===clips.length-1} aria-label={`下移片段 ${index+1}`} onClick={()=>edit(p=>moveFilmClip(p,clip.id,clips[index+1].id))}><ArrowDown size={14}/></button>
          <button type="button" disabled={disabled} aria-label={`移除片段 ${index+1}`} onClick={()=>edit(p=>removeFilmClip(p,clip.id))}><X size={14}/></button>
        </div>
      </li>)}</ol>
    </div>
    <div className="cf-tracks">{Object.entries({...FILM_SOUND_ROLES,captions:"字幕 SRT"}).map(([role,label])=>{
      const track=film[role], subtitle=role==="captions";
      return <section key={role} aria-label={label}><h3>{subtitle?<Plus size={15}/>:<Music2 size={15}/>} {label}</h3>
        {track&&<div className="cf-track-file"><span>{track.source.title}</span><button type="button" disabled={disabled} aria-label={"移除"+label} onClick={()=>edit(p=>setFilmTrack(p,role,null))}><X size={15}/></button></div>}
        <AddMedia label={"选择"+label} kind={subtitle?"subtitle":"audio"} items={subtitle?captions:sounds} disabled={disabled}
          onSelect={row=>add(row,null,role)} onFile={file=>add(null,file,role)}/>
        {track&&<div className="cf-track-settings">
          <label>开始（秒）<input aria-label={label+"开始（秒）"} key={track.offsetMs} type="number" min={0} max={179} step="0.1" defaultValue={seconds(track.offsetMs)} disabled={disabled}
            onBlur={e=>{const offsetMs=Math.round(Number(e.target.value)*1000);if(offsetMs!==track.offsetMs)edit(p=>setFilmTrack(p,role,{offsetMs}));}}/></label>
          {!subtitle&&<label>音量（%）<input aria-label={label+"音量（%）"} key={track.gain} type="number" min={0} max={100} defaultValue={track.gain} disabled={disabled}
            onBlur={e=>{const gain=Number(e.target.value);if(gain!==track.gain)edit(p=>setFilmTrack(p,role,{gain}));}}/></label>}
        </div>}
      </section>;
    })}</div>
    {work&&<div className="cf-feedback" role="status">{progress?`${progress.title} · ${Math.floor(100*progress.at/progress.total)}%`:
      ({reading:"正在读取素材…",saving:"正在保存…",preview:"正在准备预览…",export:"正在导出 MP4…"})[work]}
      {(work==="preview"||work==="export")&&<button type="button" onClick={()=>operation.current?.abort()}>取消</button>}</div>}
    {message&&<p className="cf-feedback" role="status">{message}</p>}
  </section>;
}
