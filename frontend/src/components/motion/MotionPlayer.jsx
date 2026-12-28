import {useEffect,useMemo,useRef,useState} from "react";
import {Pause,Play,SkipBack,SkipForward,Volume2,VolumeX,LockKeyhole,Copy,Plus,Trash2} from "lucide-react";
import {motionRenderer,renderKey} from "../../lib/motion/render.js";
import {atFrame,timeline,timecode} from "../../lib/motion/clock.js";
import {MAX_SHOTS} from "../../lib/motion/document.js";
import {mixMotion} from "../../lib/motion/audio.js";

function useMix(owner,doc,active){
  const tl=timeline(doc);
  const stamp=JSON.stringify([owner,doc.tracks,doc.seed,doc.bpm,doc.fps,tl.clips.map(c=>c.end)]);
  const [audio,set]=useState(null);
  const last=useRef(null);
  useEffect(()=>{
    if(!active||last.current===stamp)return;
    const abort=new AbortController();
    mixMotion(owner,doc,{signal:abort.signal}).then(mix=>{
      if(!abort.signal.aborted){last.current=stamp;set({stamp,mix});}
    }).catch(e=>{if(!abort.signal.aborted)set({stamp,error:e.message});});
    return ()=>abort.abort();
  },[owner,doc,stamp,active]);
  return audio?.stamp===stamp?audio:null;
}

export default function MotionPlayer({owner,doc,active,id,onSelect,seek,busy,cache,revision,stopToken,editOrder,readOnly}){
  const tl=useMemo(()=>timeline(doc),[doc]),clip=tl.clips.find(c=>c.id===id)||tl.clips[0];
  const [position,setPosition]=useState(clip.start),[problem,report]=useState(""),[playing,toggle]=useState(false);
  const [muted,mute]=useState(false),[loop,repeat]=useState(false),[thumbs,images]=useState({});
  const surface=useRef(null),runtime=useRef(null),clock=useRef(clip.start),playback=useRef(null),focus=useRef(clip.start);
  const strip=useRef(null);
  useEffect(()=>{
    const row=strip.current,button=row?.querySelector('[aria-pressed="true"]');
    if(!button)return;
    const outer=row.getBoundingClientRect(),item=button.getBoundingClientRect();
    if(item.left<outer.left||item.right>outer.right)
      row.scrollLeft+=item.left-outer.left-(outer.width-item.width)/2;
  },[clip]);
  const sound=useMix(owner,doc,active&&!busy);
  const ready=!!sound&&!busy&&active;

  function stop(){
    playback.current?.stop();
    playback.current=null;toggle(false);
  }
  function jump(n,keep=false){
    if(!keep)stop();
    const target=Math.max(0,Math.min(tl.frames-1,n));
    clock.current=target;
    setPosition(target);runtime.current?.draw(target);
  }

  useEffect(()=>{
    stop();
    focus.current=seek?.id===clip.id?Math.min(clip.end-1,Math.max(clip.start,seek.frame)):Math.floor((clip.start+clip.end)/2);
    clock.current=focus.current;setPosition(focus.current);runtime.current?.draw(clock.current);
  },[clip,seek]);
  useEffect(()=>{stop();},[stopToken]);

  useEffect(()=>{
    if(!ready)return;
    const abort=new AbortController(),signal=abort.signal;
    const canvas=surface.current,ctx=canvas.getContext("2d");
    const renderer=motionRenderer(owner,doc,432,{features:sound.mix?.features,signal});
    canvas.width=renderer.width;canvas.height=renderer.height;
    let target=clock.current,working=false,next=0;
    const tiny=document.createElement("canvas");tiny.width=Math.round(canvas.width/3);tiny.height=Math.round(canvas.height/3);
    const thumbnails={};
    images({});report("");
    async function pump(){
      if(working||signal.aborted)return;
      working=true;
      try{
        while(!signal.aborted){
          if(target!=null){
            const request=target;target=null;
            try{
              const view=await renderer.frame(request);
              if(!signal.aborted){ctx.drawImage(view.canvas,0,0);report("");}
            }catch(e){if(!signal.aborted){report(e.message);stop();}}
          }else if(next<tl.clips.length&&!playback.current){
            const row=tl.clips[next++];
            const key=await renderKey(doc,row,tiny.height,sound.mix?.features);
            if(signal.aborted)break;
            try{
              if(!cache.current.has(key)){
                const middle=Math.floor((row.start+row.end)/2);
                const view=await renderer.frame(middle,{isolated:true});
                tiny.getContext("2d").drawImage(view.canvas,0,0,tiny.width,tiny.height);
                if(cache.current.size>64)cache.current.delete(cache.current.keys().next().value);
                cache.current.set(key,tiny.toDataURL("image/jpeg",.86));
              }
              thumbnails[row.id]=cache.current.get(key);
            }catch{thumbnails[row.id]="error";}
            if(!signal.aborted)images({...thumbnails});
          }else break;
        }
      }finally{working=false;}
    }
    runtime.current={draw(n){target=n;void pump();}};
    void pump();
    return ()=>{
      abort.abort();renderer.destroy();runtime.current=null;stop();
    };
  },[ready,doc,owner,cache,sound,tl,revision]);

  function play(){
    if(!ready||playback.current)return;
    const end=loop?clip.end:tl.frames;
    const start=position>=end-1||loop&&position<clip.start?loop?clip.start:0:position;
    let raf,source,context;
    const audio=sound.mix?.buffer;
    if(audio&&!muted){
      context=new AudioContext();
      void context.resume().catch(()=>{});
      source=context.createBufferSource();source.buffer=audio;source.connect(context.destination);
      if(loop){source.loop=true;source.loopStart=clip.start/doc.fps;source.loopEnd=end/doc.fps;}
      source.start(0,start/doc.fps);
    }
    const now=()=>context?context.currentTime:performance.now()/1000;
    const t0=now();
    function tick(){
      let frame=start+Math.floor((now()-t0)*doc.fps);
      if(frame>=end){
        if(loop)frame=clip.start+(frame-clip.start)%(end-clip.start);
        else{stop();jump(end-1,true);return;}
      }
      if(frame!==clock.current)jump(frame,true);
      raf=requestAnimationFrame(tick);
    }
    playback.current={stop(){
      cancelAnimationFrame(raf);if(source)source.stop();void context?.close().catch(()=>{});
    }};
    toggle(true);tick();
  }
  const point=atFrame(tl,position);
  return <section className="mv-view" aria-label="分镜动态预览">
    <div className="mv-screen">
      <canvas ref={surface} aria-label="本机动态预览" style={{aspectRatio:doc.ratio.replace(":","/")}}/>
      {(!sound||problem)&&<p role="status">{problem||"正在准备低分辨率预览…"}</p>}
    </div>
    <input aria-label="定位第几帧" type="range" min={0} max={tl.frames-1} value={position} disabled={!ready}
      onChange={e=>jump(Number(e.target.value))}/>
    <div className="mv-transport">
      <button type="button" aria-label="上一帧" disabled={!ready||!position} onClick={()=>jump(position-1)}><SkipBack size={15}/></button>
      <button type="button" aria-label={playing?"暂停预览":"播放预览"} disabled={!ready} onClick={playing?stop:play}>
        {playing?<Pause size={17}/>:<Play size={17}/>}</button>
      <button type="button" aria-label="下一帧" disabled={!ready||position===tl.frames-1} onClick={()=>jump(position+1)}><SkipForward size={15}/></button>
      <button type="button" aria-label="预览静音" aria-pressed={muted} onClick={()=>{stop();mute(!muted);}}>{muted?<VolumeX size={16}/>:<Volume2 size={16}/>}</button>
      <button type="button" aria-pressed={loop} onClick={()=>{stop();repeat(!loop);jump(clip.start);}}>单镜循环</button>
      <output>{timecode(position,doc.fps)} · {position+1}/{tl.frames} 帧</output>
    </div>
    {sound?.error&&<p role="alert">{sound.error}</p>}
    <div className="mv-sequence" role="group" aria-label="管理镜头">
      <strong>共 {tl.clips.length} 镜</strong>
      <button type="button" disabled={busy||readOnly||doc.order.length>=MAX_SHOTS}
        onClick={()=>{stop();editOrder("add");}}><Plus size={15}/>新增镜头</button>
      <button type="button" aria-label="复制镜头" disabled={busy||readOnly||doc.order.length>=MAX_SHOTS}
        onClick={()=>{stop();editOrder("copy");}}><Copy size={14}/>复制</button>
      <button type="button" aria-label="删除镜头" disabled={busy||readOnly||doc.order.length===1||doc.shots[clip.id].locked}
        onClick={()=>{stop();editOrder("remove");}}><Trash2 size={14}/>删除</button>
    </div>
    <div className="mv-strip" ref={strip} aria-label="分镜顺序">
      {tl.clips.map((c,i)=>{
        const shot=doc.shots[c.id],thumb=thumbs[c.id];
        return <button type="button" key={c.id} aria-label={"选择第 "+(i+1)+" 镜"} aria-pressed={c.id===clip.id} disabled={busy}
          data-playing={point.id===c.id&&playing} onClick={()=>{jump(Math.floor((c.start+c.end)/2));onSelect(c.id);}}>
          {thumb&&thumb!=="error"?<img src={thumb} alt=""/>:<span>{thumb?"待修复":"…"}</span>}
          <small>{String(i+1).padStart(2,"0")} {shot.locked&&<LockKeyhole size={12}/>} {shot.goal==="自定义"&&shot.title?shot.title:shot.goal}</small>
        </button>;
      })}
    </div>
    <div className="mv-notes">
      <strong>第 {clip.index+1} 镜 · {doc.shots[clip.id].goal}</strong>
      <small>从第 {clip.start} 帧到第 {clip.end-1} 帧 · {((clip.end-clip.start)/doc.fps).toFixed(2)} 秒</small>
    </div>
  </section>;
}
