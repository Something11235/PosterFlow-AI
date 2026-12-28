import {createRenderer} from "../codeVideo/renderer.js";
import {dimensions} from "../codeVideo/project.js";
import {timeline,atFrame} from "./clock.js";
import {soundAt} from "./audio.js";
import {layout,stage,product,placeImage,typography} from "./artwork.js";
import {mediaBlob,digest} from "./store.js";
import {RENDER_VERSION} from "./document.js";

let devices=0;
function withSurface(width,height){
  const c=document.createElement("canvas");c.width=width;c.height=height;
  const ctx=c.getContext("2d",{alpha:false});
  if(!ctx)throw new Error("无法分配视频画布，请降低分辨率。");
  return ctx;
}
function blend(ctx,a,b,t,kind,w,h,color){
  if(t>=1||!a||kind==="cut"){ctx.drawImage(b,0,0);return;}
  ctx.save();
  ctx.drawImage(a,0,0);
  if(kind==="blend")ctx.globalAlpha=t;
  else if(kind==="iris"){
    ctx.beginPath();ctx.arc(w/2,h/2,Math.hypot(w,h)*t*.52,0,Math.PI*2);ctx.clip();
  }else{
    const x=-.2*w+t*1.5*w;
    ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(x,0);ctx.lineTo(x-w*.22,h);ctx.lineTo(0,h);ctx.closePath();ctx.clip();
  }
  ctx.drawImage(b,0,0);ctx.restore();
  if(kind==="sweep"){
    const x=-.2*w+t*1.5*w;
    const g=ctx.createLinearGradient(x-w*.19,0,x,w*w*.19*.22/h);
    g.addColorStop(0,color+"00");g.addColorStop(.8,color+"88");g.addColorStop(1,color+"00");
    ctx.fillStyle=g;ctx.fillRect(0,0,w,h);
  }
}
export function transitionFrames(doc,id){
  const shot=doc.shots[id];
  return shot.transition==="cut"||id===doc.order[0]?0:Math.min(Math.floor(shot.frames*.2),Math.round(doc.fps*.33));
}

export async function renderKey(doc,clip,short,features,format="preview"){
  const dependencies=[clip.id];
  if(transitionFrames(doc,clip.id))dependencies.push(doc.order[clip.index-1]);
  const a=Math.max(0,Math.floor(clip.start*60/doc.fps)-16),b=Math.ceil(clip.end*60/doc.fps)+1;
  const envelope=features?.levels.slice(a,b);
  const events=features?.events.filter(t=>t>=a/60&&t<=b/60);
  const content=dependencies.map(id=>{
    const s={...doc.shots[id]};
    for(const k of ["locked","allowBlack","allowStill","allowSilence","accept","origin"])delete s[k];
    return s;
  });
  const original=content.some(s=>s.sourceRange)?doc.sourceFilm:null;
  return digest(JSON.stringify([RENDER_VERSION,original,format,short,doc.fps,doc.ratio,clip.start,clip.index,doc.order.length,
    doc.bpm,doc.brand,doc.brief.product,content,envelope,events,content.some(s=>s.engine==="script")&&features?.accents]));
}

// One drawing operation at a time per renderer. Each script runs in the existing isolated worker.
export function motionRenderer(owner,doc,short,{features,signal,no3d=false}={}){
  const tl=timeline(doc),{width:w,height:h}=dimensions(doc.ratio,short);
  if(!Number.isInteger(short)||short<=0||w*h>3840*2160)throw new Error("预览尺寸无效。");
  const output=withSurface(w,h),layer=withSurface(w,h);
  const warnings=new Set(),pictures=new Map();
  let previous=null,priorId="",script=null,scene=null,stopped=false,busy=false;
  function guard(){
    signal?.throwIfAborted();
    if(stopped)throw new DOMException("已停止绘制。","AbortError");
  }
  async function image(id){
    if(pictures.has(id))return pictures.get(id);
    const blob=await mediaBlob(owner,id);
    if(!blob)throw new Error("本机缺少「"+(doc.assets[id]?.name||"图片")+"」，请重连原件。");
    const bitmap=await createImageBitmap(blob);
    if(stopped){bitmap.close();guard();}
    while(pictures.size>=5){
      const key=pictures.keys().next().value;pictures.get(key).close();pictures.delete(key);
    }
    pictures.set(id,bitmap);
    return bitmap;
  }
  async function draw(ctx,index){
    guard();
    const point=atFrame(tl,index),shot=doc.shots[point.id];
    const time=point.local/doc.fps,phase=point.progress;
    const sound=soundAt(features,point.seconds);
    const pose=layout(w,h,shot,phase,sound);
    ctx.setTransform(1,0,0,1,0,0);
    ctx.globalAlpha=1;
    if(shot.engine==="script"){
      const range=shot.sourceRange,film=range&&doc.sourceFilm;
      if(script?.id!==shot.id){
        script?.worker.destroy();script=null;
        const images=[];
        for(const key of shot.images)images.push(await image(key));
        guard();
        const timing=film||{duration:shot.frames/doc.fps,fps:doc.fps,bpm:doc.bpm,
          offset:(features?.offset||0)-point.start/doc.fps,accents:(features?.accents||[]).filter(t=>t>=point.start/doc.fps&&t<point.end/doc.fps)
            .map(t=>t-point.start/doc.fps)};
        const worker=await createRenderer({width:w,height:h,...timing,source:film?.code||shot.code,images,signal});
        if(stopped){worker.destroy();guard();}
        script={id:shot.id,worker};
      }
      let frame;
      // The isolated script must see the original clock, even after a cut is moved or retimed.
      const seconds=range?(range.start+point.local*(range.end-range.start)/shot.frames)/film.fps:time;
      try{frame=await script.worker.frame(seconds);ctx.drawImage(frame,0,0);}
      catch(e){script?.worker.destroy();script=null;throw e;}
      finally{frame?.close();}
      if(range&&(shot.title||shot.caption))return typography(ctx,pose,shot,doc,point.index,phase);
      return {overflow:false};
    }
    stage(ctx,pose,shot,doc,sound,time,phase);
    if(shot.engine==="image")placeImage(ctx,pose,await image(shot.asset),shot);
    else if(shot.engine==="spatial"){
      if(!scene){
        if(no3d||devices>=2)throw new Error("立体场景不可用，请关闭其他预览或改用 2D 设计。");
        const {createScene}=await import("./spatial.js");guard();
        if(devices>=2)throw new Error("三维预览正在使用，请稍后再试。");
        scene=createScene(Math.ceil(Math.min(1920,short*1.02)));
        devices++;
      }
      scene.paint(ctx,pose,shot,time,sound);
    }else product(ctx,pose,shot,doc,sound);
    return typography(ctx,pose,shot,doc,point.index,phase);
  }
  async function frame(index,{isolated=false}={}){
    guard();
    if(busy)throw new Error("请等待上一帧完成。");
    busy=true;
    const point=atFrame(tl,index),shot=doc.shots[point.id];
    try{
      const count=isolated?0:transitionFrames(doc,point.id);
      const transition=point.local<count;
      if(transition&&priorId!==point.id){
        previous??=withSurface(w,h);
        try{await draw(previous,point.start-1);priorId=point.id;}
        catch(e){throw new Error("上一个镜头的转场画面不可用。"+e.message);}
      }
      const info=await draw(layer,point.frame);
      guard();
      const weight=transition?(point.local+1)/(count+1):1;
      blend(output,previous?.canvas,layer.canvas,weight*weight*(3-2*weight),shot.transition,w,h,doc.brand);
      return {canvas:output.canvas,point,...info};
    }catch(e){
      if(signal?.aborted||e.name==="AbortError")throw e;
      throw Object.assign(new Error("第 "+(point.index+1)+" 镜 · "+e.message),{shotId:point.id,frame:point.frame});
    }finally{busy=false;}
  }
  function destroy(){
    if(stopped)return;
    stopped=true;script?.worker.destroy();
    if(scene){scene.dispose();devices--;}
    for(const value of pictures.values())value.close();
    pictures.clear();
    for(const surface of [previous,output,layer])if(surface)surface.canvas.width=surface.canvas.height=1;
  }
  return {frame,destroy,tl,width:w,height:h,warnings};
}
