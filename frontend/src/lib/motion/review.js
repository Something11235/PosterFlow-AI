import {timeline,timecode} from "./clock.js";
import {motionRenderer,transitionFrames} from "./render.js";
import {mixMotion} from "./audio.js";
import {missingMedia} from "./store.js";
import {patchMotion} from "./document.js";

export function reviewFrames(doc,clip){
  const {start,end}=clip,n=transitionFrames(doc,clip.id);
  const points=[start,Math.floor((start+end)/2),end-1,start+Math.floor((end-start)*.13),start+Math.floor((end-start)*.88)];
  if(n)points.push(start+Math.floor(n/2),start+n-1,start+n);
  return [...new Set(points)].filter(p=>p>=start&&p<end).sort((a,b)=>a-b);
}

function analyze(ctx,canvas){
  ctx.drawImage(canvas,0,0,64,36);
  const pixels=ctx.getImageData(0,0,64,36).data,levels=new Uint8Array(64*36);
  let maximum=0,mean=0;
  for(let i=0;i<levels.length;i++){
    const v=(pixels[4*i]*.3+pixels[4*i+1]*.59+pixels[4*i+2]*.11);
    levels[i]=v;maximum=Math.max(maximum,v);mean+=v;
  }
  return {black:maximum<14&&mean/levels.length<6,levels};
}

const difference=(a,b)=>a.reduce((n,v,i)=>n+Math.abs(v-b[i]),0)/a.length;

export async function reviewMotion(owner,doc,{signal,progress,only,preparedMix}={}){
  const tl=timeline(doc),issues=[],frames=[],failures=new Set();
  const missing=await missingMedia(owner,doc);
  function issue(clip,frame,code,message,blocking=false){
    if(issues.some(i=>i.id===clip?.id&&i.code===code))return;
    issues.push({id:clip?.id,index:clip?.index,frame,at:timecode(frame,doc.fps),code,message,blocking});
  }
  let mix=preparedMix;
  if(!mix){
    try{mix=await mixMotion(owner,doc,{signal});}
    catch(e){signal?.throwIfAborted();issue(null,0,"audio",e.message,true);}
  }
  if(mix?.rawPeak>1)issue(null,0,"peak","原混音峰值超限，已限制输出。建议降低音量。");
  if(mix?.buffer&&Math.abs(mix.buffer.length-tl.samples)>1)issue(null,0,"drift","音轨采样数与画面时长不一致。",true);
  const renderer=motionRenderer(owner,doc,288,{features:mix?.features,signal});
  const sample=document.createElement("canvas");sample.width=64;sample.height=36;
  const ctx=sample.getContext("2d",{willReadFrequently:true});
  const scope=tl.clips.filter(c=>!only||only.includes(c.id));
  try{
    for(const [i,clip] of scope.entries()){
      signal?.throwIfAborted();
      progress?.({message:"检查第 "+(clip.index+1)+" 镜",value:i/scope.length});
      const shot=doc.shots[clip.id];
      if([shot.asset,...shot.images].some(key=>missing.includes(key))){
        issue(clip,clip.start,"missing","请重连本镜缺失的素材。",true);
        failures.add(clip.id);continue;
      }
      if(shot.engine!=="script"&&Array.from(shot.title).length>Math.ceil(shot.frames/doc.fps*.8*6))issue(clip,clip.start,"reading","标题停留过短，建议精简或延长镜头。");
      let previous,maxDelta=0;
      for(const frame of reviewFrames(doc,clip)){
        try{
          const prev=doc.order[clip.index-1];
          const result=await renderer.frame(frame,{isolated:failures.has(prev)});
          const {levels,black}=analyze(ctx,result.canvas);
          frames.push(frame);
          if(black&&!shot.allowBlack&&!(prev&&doc.shots[prev].allowBlack&&frame<clip.start+transitionFrames(doc,clip.id)))
            issue(clip,frame,"black","疑似意外黑帧，请检查绘制内容或标为设计黑场。",true);
          if(previous&&frame-clip.start>=transitionFrames(doc,clip.id))maxDelta=Math.max(maxDelta,difference(levels,previous));
          if(frame>=clip.start+transitionFrames(doc,clip.id))previous=levels;
          if(result.overflow)issue(clip,frame,"overflow","文字超过安全区，请缩短标题或字幕。",true);
        }catch(e){
          signal?.throwIfAborted();
          issue(clip,frame,"draw",e.message,true);failures.add(clip.id);break;
        }
      }
      if(!failures.has(clip.id)&&!shot.allowBlack&&!shot.allowStill&&maxDelta<.26&&clip.end-clip.start>=doc.fps)
        issue(clip,clip.start,"still","可能为静帧，若为有意停留可标记。");
      if(!shot.allowSilence&&mix?.buffer){
        const pcm=mix.buffer.getChannelData(0);
        let heard=false;
        for(let n=clip.startSample;n<clip.endSample;n+=31)if(Math.abs(pcm[n])>.0001){heard=true;break;}
        if(!heard)issue(clip,clip.start,"silence","本镜没有可辨声音，请核对音轨或标记为静音段。");
      }
    }
    progress?.({message:"检查完成",value:1});
    return {version:doc.version,frames,issues,peak:mix?.peak||0,rawPeak:mix?.rawPeak||0,
      seconds:tl.seconds,samples:tl.samples,total:tl.frames,blocking:issues.some(i=>i.blocking)};
  }finally{renderer.destroy();}
}

export function localRepair(doc,issue){
  const shot=doc.shots[issue.id];
  if(!shot)throw new Error("请先在音轨设置中处理。");
  if(issue.code==="still")return patchMotion(doc,{id:shot.id,patch:{allowStill:true}});
  if(issue.code==="silence")return patchMotion(doc,{id:shot.id,patch:{allowSilence:true}});
  if(issue.code==="black"&&shot.allowBlack)return doc;
  let patch;
  if(issue.code==="overflow"||issue.code==="reading")patch={
    title:Array.from(shot.title).slice(0,Math.min(12,Math.ceil(shot.frames/doc.fps*.8*6))).join(""),
    caption:Array.from(shot.caption).slice(0,30).join(""),
  };
  else if(["draw","black"].includes(issue.code))patch={engine:shot.asset?"image":"vector",
    title:shot.title||doc.brief.product,origin:"本机替代画面",transition:"cut"};
  else throw new Error("请在镜头中重连素材或手动调整。");
  return patchMotion(doc,{id:shot.id,patch});
}

export async function checkRepair(owner,doc,next,id,options={}){
  const scope={...options,only:[id]};
  const before=await reviewMotion(owner,doc,scope);
  const after=await reviewMotion(owner,next,scope);
  const score=report=>report.issues.reduce((n,i)=>n+(i.blocking?10:1),0);
  if(after.blocking||score(after)>=score(before))throw new Error("复检未改善，已保留原版。可手动调整镜头后再检。");
  return {doc:next,report:after};
}
