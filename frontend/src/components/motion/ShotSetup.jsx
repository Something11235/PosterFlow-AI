import {useEffect,useRef,useState} from "react";
import {ChevronLeft,ChevronRight,ImagePlus,Minus,Plus,X} from "lucide-react";
import {chatImageTypes} from "../../lib/chatImages.js";
import {MAX_SHOTS} from "../../lib/motion/document.js";
import {videoRenderer} from "../../lib/codeVideo/project.js";

const sec=n=>Number(n.toFixed(3));

export function ShotCounter({value,onChange,busy}){
  return <div className="mv-counter">
    <span>镜头数量</span>
    <div role="group" aria-label="设置镜头数量">
      <button type="button" aria-label="减少一个镜头" disabled={busy||value<=1}
        onClick={()=>onChange(Number(value)-1)}><Minus size={16}/></button>
      <input aria-label="镜头数量" type="number" min={1} max={MAX_SHOTS} required value={value} disabled={busy}
        onFocus={e=>e.target.select()} onChange={e=>onChange(e.target.value)}/>
      <button type="button" aria-label="增加一个镜头" disabled={busy||value>=MAX_SHOTS}
        onClick={()=>onChange(Number(value)+1)}><Plus size={16}/></button>
    </div>
  </div>;
}

function Navigator({value,count,select,busy}){
  return <div className="mv-index">
    <button type="button" aria-label="上一镜" disabled={!value||busy} onClick={()=>select(value-1)}><ChevronLeft size={16}/></button>
    <label>第 <select aria-label="跳到镜头" disabled={busy} value={value} onChange={e=>select(Number(e.target.value))}>
      {Array.from({length:count},(_,i)=><option key={i} value={i}>{i+1}</option>)}
    </select> 镜 <span> / 共 {count} 镜</span></label>
    <button type="button" aria-label="下一镜" disabled={value>=count-1||busy} onClick={()=>select(value+1)}><ChevronRight size={16}/></button>
  </div>;
}

export function ManualShot({index,count,select,fps,average,busy,shot,edit,upload}){
  const file=useRef(null);
  const field=(key,label,example,limit=90)=><label>{label}
    <input maxLength={limit} value={shot[key]||""} placeholder={example} onChange={e=>edit({[key]:e.target.value})}/>
  </label>;
  return <fieldset className="mv-setup mv-manual" disabled={busy} aria-label="逐镜填写">
    <Navigator value={index} count={count} select={select} busy={busy}/>
    {field("title","画面标题","例如，第一缕阳光")}
    {field("caption","字幕","填入本镜要显示的文字",2000)}
    <label>画面描述
      <textarea rows={2} maxLength={2000} value={shot.picture||""} placeholder="记录画面和运镜，作为制作备注"
        onChange={e=>edit({picture:e.target.value})}/>
    </label>
    <div className="mv-shot-details">
      <label>本镜秒数
        <input aria-label="本镜秒数" type="number" step="any" min="0.001" max="120" value={shot.seconds??""}
          placeholder={String(sec(average/fps))} onChange={e=>edit({seconds:e.target.value})}/>
      </label>
      <div className="mv-pictures">
        <input type="file" hidden ref={file} aria-label="添加本镜图片" accept={chatImageTypes}
          onChange={e=>{const item=e.target.files[0];e.target.value="";if(item)upload(item);}}/>
        {shot.image&&<button type="button" aria-label="移除本镜图片" onClick={()=>edit({image:null})}>
          <img alt="" src={shot.image.jpeg}/><X size={14}/></button>}
        <button type="button" onClick={()=>file.current.click()}><ImagePlus size={15}/>{shot.image?"换图":"添加本镜图片"}</button>
      </div>
    </div>
    <small>没有配图的镜头先用图形占位，可在编辑器里替换。</small>
  </fieldset>;
}

// Render the current film in the same isolated worker as the full preview. Dispose
// of both the worker and ImageBitmap even if a user quickly changes the cut.
function SourceFrame({project,frame}){
  const surface=useRef(null);
  const [status,set]=useState({frame:null,message:""});
  useEffect(()=>{
    const controller=new AbortController(),signal=controller.signal;
    const timer=setTimeout(async()=>{
      let player,bitmap;
      try{
        player=await videoRenderer(project,252,signal);
        bitmap=await player.frame(frame/project.fps);
        if(signal.aborted)return;
        const canvas=surface.current;
        canvas.width=bitmap.width;canvas.height=bitmap.height;
        canvas.getContext("2d").drawImage(bitmap,0,0);
        set({frame,message:""});
      }catch(e){if(!signal.aborted)set({frame,message:e.message||"这一帧暂时无法预览"});}
      finally{bitmap?.close();player?.destroy();}
    },150);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[frame,project]);
  return <div className="mv-example-frame mv-source-frame">
    <canvas ref={surface} aria-label="当前代码视频切点预览"/>
    {(status.frame!==frame||status.message)&&<span>{status.frame!==frame?"正在预览…":status.message}</span>}
  </div>;
}

export function SourceShot({project,index,select,count,busy,cuts,markers,move,reset}){
  const {fps}=project;
  const start=cuts[index],end=cuts[index+1],last=index===count-1;
  return <section className="mv-setup" aria-label="原片切点">
    <Navigator value={index} count={count} select={select} busy={busy}/>
    <SourceFrame project={project} frame={end-1}/>
    <div className="mv-source-time">
      <span aria-live="polite">{sec(start/fps)}–{sec(end/fps)} 秒</span>
      <span>本镜最后一帧</span>
    </div>
    {!last&&<label>本镜结束时间（秒）
      <input type="number" min={sec((start+1)/fps)} max={sec((cuts[index+2]-1)/fps)} step="any" disabled={busy}
        value={markers[index]??sec(end/fps)} onFocus={e=>e.target.select()} onChange={e=>move(e.target.value)}/>
      <input type="range" aria-label="调整本镜结束帧" min={start+1} max={cuts[index+2]-1} value={end}
        disabled={busy} onChange={e=>move(String(sec(Number(e.target.value)/fps)))}/>
    </label>}
    {last&&count>1&&<small>最后一镜保留到片尾。可在上一镜调整起点。</small>}
    {count>1&&<button type="button" disabled={busy} onClick={reset}>恢复均分</button>}
  </section>;
}
