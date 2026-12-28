import TutorialButton from "../tutorials/TutorialButton.jsx";
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, CodeXml, Download, FileDown, FolderOpen, Play, Undo2, X } from 'lucide-react';
import { titleOf, autoSettings } from '../../lib/codeVideo/project.js';
import Direction from './Direction.jsx';
import Player from './Player.jsx';
import { useFilm } from './useFilm.js';
import './code-video.css';

const MotionStudio=lazy(()=>import("../motion/MotionStudio.jsx"));
function requestedMotion(){
  const params=new URLSearchParams(location.search),id=params.get("motion");
  return params.get("area")==="video"&&id?{mode:"open",id}:null;
}

const filmUrl='/assets/zaohai-full-b75df04e.mp4';
const cover='/assets/zaohai-d841fdee.webp';

function Showcase() {
  const player=useRef(null);
  const [started,setStarted]=useState(false),[failed,setFailed]=useState(false);
  useEffect(()=>{
    const video=player.current;
    return ()=>{if(video.hasAttribute('src')){video.pause();video.removeAttribute('src');video.load();}};
  },[]);
  function play(){
    setStarted(true);setFailed(false);
    const video=player.current;
    video.src=filmUrl;
    video.play().catch(err=>{if(err.name==='NotSupportedError')setFailed(true);});
  }
  return <div className="cv-showcase">
    <video ref={player} controls={started} playsInline preload="none" poster={cover}
      onError={()=>{if(player.current?.hasAttribute('src'))setFailed(true);}} aria-label="宣传片《造海》完整版"/>
    {(!started||failed)&&<button type="button" onClick={play} aria-label={failed?'重新播放':'播放《造海》120 秒完整版'}>
      <span><Play size={24} fill="currentColor"/></span>
      <strong>{failed?'加载失败，点击重试':'造海'}</strong>
      <small>PosterFlow AI 官方宣传片 · 02:00</small>
    </button>}
  </div>;
}

export default function CodeVideo(props){
  const film=useFilm(props);
  const [motion,setMotion]=useState(requestedMotion);
  useEffect(()=>{
    const load=()=>{if(new URLSearchParams(location.search).get("area")==="video")setMotion(requestedMotion());};
    window.addEventListener("popstate",load);
    return ()=>window.removeEventListener("popstate",load);
  },[]);
  function openMotion(mode,source){
    setMotion(mode?{mode,source}:null);
    if(!mode){
      const url=new URL(location.href);url.searchParams.delete("motion");
      history.replaceState(history.state,"",url);
    }
  }
  const {project,ready,busy,operation,problem,music,previous,partial,pending}=film;
  const [resolution,setResolution]=useState(1080);
  const [reading,setReading]=useState(false);
  const [editor,setEditor]=useState(null);
  const [showFilm,setShowFilm]=useState(false);
  const file=useRef(null),preview=useRef(null);
  const locked=busy||!!pending||reading;
  const source=project.source;
  const showcasing=!source||showFilm;
  const editing=editor!==null;
  const rendering=operation==='export';
  const generating=operation==='generate';
  const dirty=editing&&editor!==source;
  useEffect(()=>{setShowFilm(false);setEditor(null);},[source]);
  useEffect(()=>{
    if(!dirty)return;
    function warn(e){e.preventDefault();e.returnValue='';}
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[dirty]);
  function edit(value){
    setEditor(value);
    preview.current?.scrollIntoView({block:'nearest'});
  }
  if(!ready)return <p role="status">正在读取本机工程…</p>;
  if(motion)return <Suspense fallback={<p role="status">正在读取分镜工程…</p>}>
    <MotionStudio key={motion.id||motion.mode} entry={motion} classic={project} onBack={()=>openMotion(null)} {...props} service={film.service}/>
  </Suspense>;
  return <div className="cv-layout">
    <section className="cv-left" ref={preview} aria-label="代码视频预览">
      <header className="cv-flex">
        <strong>{editing?'绘制源码':showcasing?'成片示例':titleOf(source)}</strong>
        {!editing&&<div className="cv-actions">
          {props.active&&<TutorialButton lesson={source?"source":"motion"} title="分镜剪辑"/>}
          {source&&<button type="button" className="cv-link" disabled={rendering} onClick={()=>setShowFilm(!showFilm)}>
            {showFilm?<><ArrowLeft size={14}/>返回作品</>:'查看示例'}</button>}
          <button type="button" className="cv-btn" disabled={locked} onClick={()=>edit(source)}>
            <CodeXml size={16}/>{source?'编辑源码':'粘贴源码'}</button>
        </div>}
        {editing&&<button type="button" className="cv-btn" onClick={()=>setEditor(null)}><X size={15}/>取消</button>}
      </header>
      {editing?<div className="cv-code">
        <small>输入逐帧绘制的 JavaScript 函数体。可用 ctx、w、h、t（秒）、duration、fps、bpm、beat、progress、images 和 accents（重音秒数）。仅支持离线 Canvas 2D。</small>
        <textarea spellCheck={false} value={editor} aria-label="视频源码" placeholder={'// 《我的短片》\nctx.fillStyle = "#21345d";\nctx.fillRect(0,0,w,h);'}
          onChange={e=>setEditor(e.target.value)}/>
        <div className="cv-flex"><small>只运行你信任的源码。</small>
          <button type="button" className="cv-primary" disabled={!editor.trim()||locked} onClick={()=>{
            film.replace(autoSettings(project,editor));setEditor(null);setShowFilm(false);
          }}><Check size={16}/>应用并预览</button>
        </div>
      </div>:showcasing?<>
        {props.active&&<Showcase/>}
        <p className="cv-description">写下创意，或上传图片、脚本和音乐。AI 会编写逐帧动画，让镜头跟着你的音乐切换。</p>
      </>:<>
        <Player key={film.revision} active={props.active} project={project} audio={music.audio} waiting={music.waiting}
          onError={film.setProblem} problem={problem} locked={rendering||generating}/>
        {music.error&&<p role="alert">{music.error}</p>}
        <div className="cv-export">
          {rendering?<><progress value={film.progress} max="100" aria-label="导出进度"/><span>{film.progress}%</span>
            <button type="button" className="cv-btn" onClick={film.stop}>取消导出</button></>:<>
            <select aria-label="导出分辨率" disabled={locked} value={resolution} onChange={e=>setResolution(+e.target.value)}>
              <option value="720">720p</option><option value="1080">1080p</option>
            </select>
            <select aria-label="视频帧率" disabled={locked} value={project.fps} onChange={e=>film.patch({fps:+e.target.value})}>
              <option value="30">30 fps</option><option value="60">60 fps</option>
            </select>
            <button className="cv-primary" type="button" disabled={locked||!!problem||music.waiting||!!music.error}
              onClick={()=>film.render(resolution)}><Download size={16}/>导出视频</button>
          </>}
        </div>
      </>}
      <footer className="cv-files">
        <input ref={file} type="file" hidden accept=".json,.zip,application/json,application/zip" onChange={e=>{
          const item=e.target.files[0];e.target.value='';
          if(item?.name.toLowerCase().endsWith(".zip"))openMotion("file",item);
          else void film.open(item);
        }}/>
        <button type="button" disabled={locked||editing} onClick={()=>file.current.click()}><FolderOpen size={16}/>打开工程</button>
        <button type="button" disabled={editing||reading||(!source&&!project.prompt&&!project.images.length&&!project.track&&!project.scripts?.length)} onClick={film.save}>
          <FileDown size={16}/>下载工程</button>
        <button type="button" disabled={locked||editing} onClick={()=>openMotion("library")}>分镜工程</button>
        {source&&<button type="button" disabled={locked||editing} onClick={()=>openMotion("upgrade")}>另存为独立镜头</button>}
        {previous&&<button type="button" disabled={locked||editing} onClick={()=>film.replace(previous)}><Undo2 size={16}/>切换上一版</button>}
        <small>{film.saved}</small>
      </footer>
      {(film.notice||partial||pending)&&<div className="cv-status">
        <div className="cv-flex"><span role="status">{film.notice||(pending?'有一条尚未确认的生成记录。':'已保留生成片段。')}</span>
          {!!partial&&!locked&&!editing&&<button type="button" className="cv-link" onClick={()=>edit(partial)}>查看片段</button>}
        </div>
        {generating&&partial&&<pre>{partial.slice(-320)}</pre>}
      </div>}
    </section>
    <Direction {...film} openMotion={openMotion} reading={reading} setReading={setReading} disabled={editing} session={props.session} generating={generating}
      identity={props.identity} onLogin={props.onLogin} active={props.active}/>
  </div>;
}
