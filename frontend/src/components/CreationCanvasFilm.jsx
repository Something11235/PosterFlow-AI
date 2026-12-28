import FeatureGuide from "./FeatureGuide.jsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { SlidersHorizontal, Clapperboard, Download, Film, Music2, Play, Plus, Upload, X } from "lucide-react";
import {
  FILM_FORMATS, FILM_SOUND_ROLES, appendFilmSources, canvasFilmSources, filmTimeline, getCanvasFilm,
  setFilmClip, setFilmTrack, updateFilmSettings,
} from "../lib/canvasFilm.js";
import { prepareFilmFile, prepareFilmSource, savePreparedFilmMedia } from "../lib/canvasFilmMedia.js";
import { safeCanvasName } from "../lib/creationCanvasDownloads.js";
import { saveBrowserFile } from "../lib/browserSave.js";
import useCanvasAssetUrl from "./useCanvasAssetUrl.js";
import {ClipActions,TrackMute,AudioSegments,CaptionEditor} from "./FilmControls.jsx";
import {undoFilm,editFilmSound,addFilmSound} from "../lib/canvasFilm.js";
import CanvasFilmTimeline from "./CanvasFilmTimeline.jsx";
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
  const operation=useRef(null),player=useRef(null),pendingSeek=useRef(null);
  const [cursor,setCursor]=useState(null);
  const picked=clips.find(clip=>clip.id===chosen)||clips[0];
  const signature=JSON.stringify(film);
  const previewsReady=preview?.signature===signature;
  const clipUrl=useCanvasAssetUrl(scope.owner,scope.projectId,previewsReady?null:picked?.source.assetId);
  const disabled=Boolean(work||externalBusy);
  const playerKey=previewsReady?preview.url:[picked?.id,clipUrl,picked?.startMs,picked?.endMs].join("-");
  const position=cursor?.key===playerKey
    ? (previewsReady?cursor.elapsed:picked.atMs+cursor.elapsed)
    : previewsReady?0:picked?.atMs||0;

  function seek(ms) {
    const target=clips.findLast(row=>row.atMs<=ms)||clips[0];
    setChosen(target.id);
    const time=previewsReady?ms:target.startMs+ms-target.atMs;
    setCursor({key:playerKey,elapsed:previewsReady?ms:ms-target.atMs});
    if (player.current?.readyState && (previewsReady||target.id===picked.id)) {
      pendingSeek.current=null;
      player.current.currentTime=time/1000;
    } else {
      pendingSeek.current={id:target.id,time};
    }
  }
  function loadPosition(event) {
    const pending=pendingSeek.current;
    pendingSeek.current=null;
    const start=pending?.id===picked.id?pending.time:previewsReady?picked.atMs:picked.startMs;
    event.currentTarget.currentTime=start/1000;
  }
  function followPlayer(event) {
    const video=event.currentTarget;
    const ms=Math.round(video.currentTime*1000);
    if (!previewsReady && !video.seeking) {
      if (ms<picked.startMs-1) video.currentTime=picked.startMs/1000;
      if (ms>=picked.endMs) {
        video.pause();
        if (ms>picked.endMs+1) video.currentTime=picked.endMs/1000;
      }
    }
    if (previewsReady) {
      const current=clips.findLast(row=>row.atMs<=ms)||clips[0];
      if(current.id!==picked.id) setChosen(current.id);
    }
    const elapsed=previewsReady?Math.min(ms,durationMs):Math.max(0,Math.min(ms,picked.endMs)-picked.startMs);
    setCursor({key:playerKey,elapsed});
  }
  const [videos,sounds,captions]=useMemo(()=>["video","audio","subtitle"].map(kind=>canvasFilmSources(project,kind)),[project]);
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
  const edit=(mutate,done)=>void perform("saving",async()=>{await onEdit(mutate);done?.();});
  useEffect(()=>{
    if(player.current&&!previewsReady)player.current.volume=film.mutes?.original||picked?.muted?0:film.originalGain/100;
  },[playerKey,previewsReady,picked?.muted,film.mutes?.original,film.originalGain]);
  function add(item,file,role,replace) {
    void perform("reading",async signal=>{
      const kind=role==="captions"?"subtitle":role?"audio":"video";
      const prepared=file?await prepareFilmFile(file,kind,signal):await prepareFilmSource(item,scope,signal);
      await savePreparedFilmMedia(onEdit,[prepared],(latest,[source])=>role==="captions"?setFilmTrack(latest,role,{source}):
        role?replace?editFilmSound(latest,replace,{source}):addFilmSound(latest,role,source):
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
    <header className="cf-top"><div><h2><Clapperboard size={21}/>成片工作台<FeatureGuide name="film" title="成片工作台" compact/></h2><span>{clips.length} 段 · {seconds(durationMs)} 秒</span></div>
      <div>{project.filmUndo?.length>0&&<button type="button" disabled={disabled} onClick={()=>edit(undoFilm)}>撤销剪辑</button>}<label>画幅 <select aria-label="成片画幅" value={film.ratio} disabled={disabled}
        onChange={e=>{const ratio=e.target.value;edit(p=>updateFilmSettings(p,{ratio}));}}>
        {Object.keys(FILM_FORMATS).map(ratio=><option key={ratio} value={ratio}>{ratio}</option>)}</select></label>
        <button type="button" disabled={disabled||!clips.length} onClick={()=>render(false)}><Play size={15}/>预览成片</button>
        <button className="cf-primary" type="button" disabled={disabled||!clips.length} onClick={()=>render(true)}><Download size={15}/>导出 MP4</button></div></header>
    <div className="cf-stage">
      <div className="cf-viewer">
        {previewsReady||clipUrl?<video key={playerKey} ref={player} src={previewsReady?preview.url:clipUrl}
          controls playsInline preload="metadata" aria-label={previewsReady?"成片连续预览":"当前片段预览"}
          onLoadedMetadata={loadPosition} onTimeUpdate={followPlayer}
          onPlay={event=>{
            if(!previewsReady && event.currentTarget.currentTime*1000>=picked.endMs-1)
              event.currentTarget.currentTime=picked.startMs/1000;
          }}/>:
          picked?<div className="cf-empty"><Film size={28}/>正在读取片段，若无法显示请替换素材</div>:
          <div className="cf-empty"><Film size={28}/><strong>还没有视频片段</strong><button type="button" onClick={onStoryboard}>从分镜选择镜头</button></div>}
      </div>
      <aside className="cf-inspector">
        <h3><SlidersHorizontal size={16}/>片段设置</h3>
        <AddMedia label="加入画布视频" kind="video" items={videos} disabled={disabled} onSelect={row=>add(row)} onFile={file=>add(null,file)}/>
        {picked && <><h3 className="cf-selected-name" title={picked.source.title}>{picked.source.title}</h3>
          <ClipActions key={[picked.id,picked.transition?.kind,picked.outMs].join("-")} picked={picked} position={position} last={clips.at(-1).id===picked.id} edit={edit} disabled={disabled} choose={setChosen}/>
          <ClipTrim key={[picked.id,picked.startMs,picked.endMs,picked.source.assetId].join("-")} clip={picked} disabled={disabled}
            onSave={patch=>edit(p=>setFilmClip(p,picked.id,patch))}/>
          <AddMedia label="替换当前片段" kind="video" items={videos} disabled={disabled} onSelect={row=>add(row,null,null,picked.id)}
            onFile={file=>add(null,file,null,picked.id)}/></>}
        <label className="cf-level">镜头原声 <input aria-label="镜头原声音量" type="range" min={0} max={100} value={film.originalGain} disabled={disabled}
          onChange={event=>{const originalGain=Number(event.target.value);void onEdit(p=>updateFilmSettings(p,{originalGain})).catch(err=>setMessage(err.message));}}/>
          <span>{film.originalGain}%</span></label>
        {picked&&<TrackMute role="original" film={film} edit={edit} disabled={disabled}/>}
      </aside>
    </div>
    <CanvasFilmTimeline film={film} scope={scope} clips={clips} durationMs={durationMs} picked={picked}
      position={position} seek={seek} edit={edit} disabled={disabled} continuous={previewsReady}/>
    <div className="cf-tracks">{Object.entries({...FILM_SOUND_ROLES,captions:"字幕 SRT"}).map(([role,label])=>{
      const track=film[role], subtitle=role==="captions";
      return <section key={role} aria-label={label}><h3>{subtitle?<Plus size={15}/>:<Music2 size={15}/>} {label}</h3>
        {track&&subtitle&&<div className="cf-track-file"><span>{track.source.title}</span><button type="button" disabled={disabled} aria-label={"移除"+label} onClick={()=>edit(p=>setFilmTrack(p,role,null))}><X size={15}/></button></div>}
        <AddMedia label={"选择"+label} kind={subtitle?"subtitle":"audio"} items={subtitle?captions:sounds} disabled={disabled}
          onSelect={row=>add(row,null,role)} onFile={file=>add(null,file,role)}/>
        {!subtitle&&<AudioSegments film={film} role={role} edit={edit} disabled={disabled} durationMs={durationMs}
          addPicker={id=><AddMedia label={"替换"+label} kind="audio" items={sounds} disabled={disabled}
            onSelect={row=>add(row,null,role,id)} onFile={file=>add(null,file,role,id)}/>}/>}
        {track&&subtitle&&<div className="cf-track-settings">
          <label>开始（秒）<input aria-label={label+"开始（秒）"} key={track.offsetMs} type="number" min={0} max={179} step="0.1" defaultValue={seconds(track.offsetMs)} disabled={disabled}
            onBlur={e=>{const offsetMs=Math.round(Number(e.target.value)*1000);if(offsetMs!==track.offsetMs)edit(p=>setFilmTrack(p,role,{offsetMs}));}}/></label>
        </div>}
        {subtitle&&track&&<CaptionEditor key={track.source.id} track={track} scope={scope} edit={edit} disabled={disabled}/>}
      </section>;
    })}</div>
    {work&&<div className="cf-feedback" role="status">{progress?`${progress.title} · ${Math.floor(100*progress.at/progress.total)}%`:
      ({reading:"正在读取素材…",saving:"正在保存…",preview:"正在准备预览…",export:"正在导出 MP4…"})[work]}
      {(work==="preview"||work==="export")&&<button type="button" onClick={()=>operation.current?.abort()}>取消</button>}</div>}
    {message&&<p className="cf-feedback" role="status">{message}</p>}
  </section>;
}
