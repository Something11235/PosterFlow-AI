import { useEffect, useRef, useState } from 'react';
import { Maximize, Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { dimensions, videoRenderer } from '../../lib/codeVideo/project.js';

const pad=n=>String(n).padStart(2,'0');
function clock(t) {return pad(Math.floor(t/60))+':'+pad(Math.floor(t%60));}

function Ruler({audio, duration, time, seek}) {
  const graph=useRef(null);
  useEffect(()=>{
    const ctx=graph.current.getContext('2d');
    ctx.clearRect(0,0,1200,60);
    const samples=audio?.getChannelData(0);
    const step=(audio?.sampleRate||0)*duration/300;
    ctx.fillStyle='#71a6fa';
    for(let i=0;i<300;i++){
      let peak=0;
      if(samples)for(let j=0;j<step;j+=Math.max(1,Math.floor(step/120))){
        peak=Math.max(peak,Math.abs(samples[Math.floor(i*step+j)%samples.length]));
      }
      const height=2+28*Math.sqrt(peak);
      ctx.fillRect(4*i,30-height,2.5,height*2);
    }
  },[audio,duration]);
  return <div className="cv-ruler" style={{'--playhead':time/duration*100+'%'}}>
    <div>{Array.from({length:5},(_,i)=><span key={i}>{clock(duration*i/4)}</span>)}</div>
    <canvas width="1200" height="60" ref={graph} aria-hidden="true"/>
    <input aria-label="视频时间轴" type="range" min="0" max={duration} step=".01" value={time}
      aria-valuetext={time.toFixed(2)+' 秒'} onChange={e=>seek(+e.target.value)}/>
  </div>;
}

export default function Player({active,project,audio,waiting,onError,problem,locked}) {
  const {source,images,ratio,duration,bpm,fps,track}=project;
  const canvas=useRef(null),box=useRef(null),control=useRef(null);
  const [time,setTime]=useState(0),[playing,setPlaying]=useState(false);
  const [ready,setReady]=useState(false),[muted,setMuted]=useState(false);
  const [soundError,setSoundError]=useState('');
  const size=dimensions(ratio,540);

  useEffect(()=>{
    if(!active||waiting)return;
    setTime(0); setReady(false); setPlaying(false); onError('');
    const stop=new AbortController();
    const signal=stop.signal;
    const screen=canvas.current.getContext('2d');
    let renderer, sound, context, gain, raf, epoch, current=0, busy=false, requested=null, running=false;
    function pause(){
      running=false;
      cancelAnimationFrame(raf);
      if(sound){sound.stop();sound.disconnect();sound=null;}
      if(!signal.aborted)setPlaying(false);
    }
    function fail(e){
      if(signal.aborted)return;
      pause(); setReady(false); onError(e.message || '画面绘制失败。');
      stop.abort();
    }
    async function paint(at){
      requested=at;
      if(busy||!renderer)return;
      busy=true;
      try{
        while(requested!==null&&!signal.aborted){
          const stamp=requested;
          requested=null;
          const frame=await renderer.frame(stamp);
          try {
            if(!signal.aborted){
              screen.drawImage(frame,0,0);
              if(requested===null)setTime(stamp);
              setReady(true);
            }
          } finally {frame.close();}
        }
      }catch(e){fail(e);}
      finally{busy=false;}
    }
    const now=()=>context && sound ? context.currentTime : performance.now()/1000;
    function tick(){
      if(!running)return;
      const at=Math.min(duration,now()-epoch);
      if(at>=duration || Math.floor(at*fps)!==Math.floor(current*fps)){
        current=at; paint(at);
      }
      if(at>=duration)pause();
      else raf=requestAnimationFrame(tick);
    }
    function play(){
      if(running){pause();return;}
      if(current>=duration-.001)current=0;
      setSoundError('');
      if(audio){
        try{
          context??=new AudioContext();
          context.resume().catch(()=>{if(!signal.aborted)setSoundError('无法播放配乐，请检查浏览器声音权限。');});
          if(!gain){gain=context.createGain();gain.connect(context.destination);}
          gain.gain.value=control.current.muted?0:1;
          sound=context.createBufferSource();
          sound.buffer=audio;sound.loop=true;sound.connect(gain);
          sound.start(0,current%audio.duration);
        }catch{
          sound=null;setSoundError('无法播放配乐，当前仅预览画面。');
        }
      }
      epoch=now()-current;
      running=true;setPlaying(true);tick();
    }
    control.current={
      play, pause,
      seek(at){pause();current=at;setTime(at);paint(at);},
      mute(value){this.muted=value;if(gain)gain.gain.value=value?0:1;},
    };
    videoRenderer({source,images,ratio,duration,bpm,fps,track},540,signal).then(result=>{
      if(signal.aborted){result.destroy();return;}
      renderer=result;paint(0);
    }).catch(fail);
    const visibility=()=>{if(document.hidden)pause();};
    document.addEventListener('visibilitychange',visibility);
    return ()=>{
      document.removeEventListener('visibilitychange',visibility);
      stop.abort();pause();context?.close();control.current=null;
    };
  },[active,source,images,ratio,duration,bpm,fps,audio,onError,track,waiting]);
  useEffect(()=>{control.current?.mute(muted);},[muted,ready]);
  useEffect(()=>{if(locked)control.current?.pause();},[locked]);

  const disabled=!ready||locked||waiting;
  return <div className="cv-player" ref={box}>
    <div className="cv-stage">
      <button type="button" disabled={disabled} aria-label={playing?'暂停画面':'播放画面'} onClick={()=>control.current?.play()}>
        <canvas {...size} ref={canvas} style={{visibility:ready?'visible':'hidden'}}/>
      </button>
      {!ready&&<div role="status">{problem||'正在准备画面…'}</div>}
    </div>
    <div className="cv-transport">
      <button type="button" disabled={disabled} aria-label={playing?'暂停':'播放'} onClick={()=>control.current?.play()}>
        {playing?<Pause size={17} fill="currentColor"/>:<Play size={17} fill="currentColor"/>}
      </button>
      <button type="button" disabled={!ready} aria-label="回到开头" onClick={()=>control.current?.seek(0)}><RotateCcw size={16}/></button>
      <span>{clock(time)}<small>.{pad(Math.floor(time*100)%100)}</small> / {clock(duration)}</span>
      <button type="button" disabled={!audio} aria-label={muted?'打开预览声音':'预览静音'} onClick={()=>setMuted(!muted)}>
        {muted||!audio?<VolumeX size={18}/>:<Volume2 size={18}/>}
      </button>
      {document.fullscreenEnabled&&<button type="button" aria-label="切换全屏" onClick={()=>
        (document.fullscreenElement?document.exitFullscreen():box.current.requestFullscreen()).catch(()=>setSoundError('浏览器暂不支持全屏。'))
      }><Maximize size={16}/></button>}
    </div>
    <Ruler audio={audio} duration={duration} time={Math.min(time,duration)} seek={at=>control.current?.seek(at)}/>
    {soundError&&<p role="status">{soundError}</p>}
  </div>;
}
