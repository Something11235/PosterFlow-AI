import React, {useEffect,useMemo,useRef,useState} from 'react';
import {Box,FileCode2,Gamepad2} from 'lucide-react';
import {readSketch} from '../../lib/spatial/liveSketch';
import './liveStage.css';

function SketchCanvas({is3d,frame}) {
  const canvas=useRef(null),drawing=useRef(null),latest=useRef(frame);
  const [mode,setMode]=useState(is3d?'three':'canvas');
  useEffect(()=>{
    latest.current=frame;
    drawing.current?.update(frame);
  },[frame]);

  useEffect(()=>{
    if(mode==='unavailable')return;
    const element=canvas.current,media=window.matchMedia('(prefers-reduced-motion: reduce)');
    let renderer,observer,stopped=false,id=0,last=0;
    const fail=()=>{if(!stopped)setMode(mode==='three'?'canvas':'unavailable');};
    function draw(now) {
      id=0;
      if(stopped || document.hidden)return;
      if(now-last<32 && !media.matches){request();return;}
      last=now;
      try { if(renderer.draw(now,media.matches))request(); }
      catch { fail(); }
    }
    function request(){
      if(!id && renderer && !stopped)id=requestAnimationFrame(draw);
    }
    function resize() {
      const {clientWidth:w,clientHeight:h}=element;
      const ratio=Math.min(window.devicePixelRatio||1,2,1920/Math.max(w,h,1));
      renderer.resize(Math.max(1,Math.round(w*ratio)),Math.max(1,Math.round(h*ratio)));
      request();
    }
    function update(data) {
      try { renderer.update(data,performance.now());request(); }
      catch { fail(); }
    }
    const load=mode==='three'?import('../../lib/spatial/liveThree'):import('../../lib/spatial/liveCanvas');
    load.then(module=>{
      if(stopped)return;
      renderer=mode==='three'?module.createLiveThree(element):module.createLiveCanvas(element,is3d);
      drawing.current={update};
      element.addEventListener('webglcontextlost',fail);
      document.addEventListener('visibilitychange',request);
      media.addEventListener('change',request);
      observer=new ResizeObserver(resize);
      observer.observe(element);
      resize();
      update(latest.current);
    }).catch(fail);
    return ()=>{
      stopped=true;
      drawing.current=null;
      cancelAnimationFrame(id);
      observer?.disconnect();
      element.removeEventListener('webglcontextlost',fail);
      document.removeEventListener('visibilitychange',request);
      media.removeEventListener('change',request);
      renderer?.dispose();
    };
  },[is3d,mode]);
  if(mode==='unavailable')return <span>当前浏览器无法绘制草图，仍可查看生成中的代码</span>;
  return <>
    <canvas ref={canvas} key={mode} aria-label={is3d?'三维场景构建草图':'游戏场景构建草图'}/>
    {is3d && mode==='canvas' && <span className="pfsp-live-profile">正视图</span>}
  </>;
}

function DraftIcon({is3d}) {
  return <svg viewBox="0 0 140 100" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
    <path strokeOpacity=".5" d="M10 26V10h16m88 0h16v16m0 48v16h-16m-88 0H10V74"/>
    {is3d?<g>
      <path fill="currentColor" fillOpacity=".07" d="M70 14 104 32 70 50 36 32Z"/>
      <path d="M70 14 104 32v36L70 86 36 68V32ZM36 32 70 50 104 32M70 50v36"/>
      <path strokeDasharray="4 4" opacity=".55" d="M70 14v36L36 68M70 50l34 18"/>
    </g>:<g>
      <path d="M27 75H62M82 63H115M42 72V57H57V72" strokeWidth="3"/>
      <path strokeDasharray="4 4" opacity=".8" d="M48 47Q65 12 94 43"/>
      <path fill="currentColor" fillOpacity=".24" d="m94 26 7 9-7 9-7-9Z"/>
    </g>}
    <path className="pfsp-live-scan" d="M20 50h100" strokeWidth="2"/>
  </svg>;
}

function CodeLine({line}) {
  if(/^\s*(?:\/\/|<!--)/.test(line))return <i>{line}</i>;
  return line.split(/(#[a-f\d]{6}\b|\b(?:const|let|function|return|if|else|new|class|var|for|true|false)\b|<\/?[\w-]+|["'][^"']{0,48}["'])/gi)
    .map((text,i)=>i%2?<b key={i} className={/^["'#]/.test(text)?'literal':''}>{text}</b>:text);
}

export default function LiveStage({kind,source='',draft,receiving,phase='generating',trial}) {
  const is3d=kind==='3d',Icon=is3d?Box:Gamepad2;
  const {parts,board,lines,fileCount,name,title}=useMemo(()=>readSketch(kind,source,draft?.project),[kind,source,draft?.project]);
  const last=parts.at(-1),visible=!!(last || board),hasCode=lines.length>0;
  // Keep geometry, animation start times and GPU resources stable across
  // source chunks that only update the code pane.
  const key=JSON.stringify({parts,board});
  const frame=useMemo(()=>JSON.parse(key),[key]);
  const status=trial && phase==='stopping'?'正在停止持续模式':trial?.testing?'正在隔离试跑':
    phase==='stopping'?'当前段结束后停止续写':phase==='query'||phase==='checking'?'正在自动查询原任务':
    phase==='processing'?'原任务生成中，完成后自动保存':phase==='retrying'?'正在重新获取进度':
    receiving?'正在接收代码':hasCode?'正在生成':'等待首段代码';
  return <section className={'pfsp-view pfsp-live'+(is3d?' is-3d':'')+(visible?' has-drawing':'')} aria-label="实时构建草图">
    <div className="pfsp-live-heading">
      <Icon size={18}/><strong>构建草图</strong>
      {trial && <span>第 {trial.round} 轮</span>}
      {last && <span>{parts.length} 个{is3d?'部件':'元素'}</span>}
      {board && <span>地图已绘制 {board.map.length} 行</span>}
      {last && <span className="pfsp-live-part"><i style={{backgroundColor:last.color}}/>{last.name}</span>}
      {hasCode && <span role="status" className="pfsp-live-status">{status}</span>}
    </div>
    <div className="pfsp-live-area">
      {visible?<div className={'pfsp-live-art'+(board?' is-map':'')}>
        <SketchCanvas key={kind} is3d={is3d} frame={frame}/>
      </div>:<div className="pfsp-live-wait">
        <DraftIcon is3d={is3d}/>
        {title && <strong>{title}</strong>}
        <span role="status">{hasCode && phase==='generating' && !trial?.testing?(is3d?'等待首个部件':'等待首个场景元素'):status}</span>
      </div>}
    </div>
    {hasCode && <div className="pfsp-live-feed">
      <div className="pfsp-live-file">
        <FileCode2 size={15}/>
        <span>{name || (is3d?'场景数据':'关卡数据')}</span>
        {fileCount>1 && <small>{fileCount} 个文件</small>}
        <small>{source.length.toLocaleString('zh-CN')} 字符</small>
      </div>
      <div className="pfsp-live-feed-lines">
        {lines.slice(visible?-3:-7).map((line,i)=><code key={i} dir="ltr"><span><CodeLine line={line}/></span></code>)}
      </div>
    </div>}
  </section>;
}
