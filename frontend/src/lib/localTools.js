import {readGridImage,splitName} from "./imageGridSplitter.js";
import {extractCanvasTailFrame} from "./creationCanvasTailFrame.js";

export const TOOL_NAMES={info:"读取参数",image:"裁剪、压缩与格式",join:"拼接图片",mark:"添加水印",still:"视频截帧",sound:"提取音轨 / 转 WAV",rename:"批量命名"};
const MB=1024*1024;
export function localName(name,ext,used) {
  const base=splitName(name);
  const suffix=String(ext||"").replace(/[^a-z0-9]/gi,"").slice(0,12);
  const filename=n=>base+(n?" ("+(n+1)+")":"")+(suffix?"."+suffix.toLowerCase():"");
  let n=0;
  while(used.has(filename(n).toLowerCase()))n++;
  const value=filename(n);
  used.add(value.toLowerCase());
  return value;
}
export function imageFormats(){
  const canvas=document.createElement("canvas");
  return ["png","jpeg","webp"].filter(f=>canvas.toDataURL("image/"+f).startsWith("data:image/"+f));
}
export function imageRect(width,height,options){
  const {left=0,top=0,right=0,bottom=0,maximum=4096}=options;
  if(![left,top,right,bottom].every(v=>v>=0&&v<=99)||left+right>=100||top+bottom>=100)throw new Error("裁剪后没有剩余画面，请减小边距。");
  const x=Math.round(width*left/100),y=Math.round(height*top/100);
  const w=width-x-Math.round(width*right/100),h=height-y-Math.round(height*bottom/100);
  if(w<1||h<1||!Number.isInteger(maximum)||maximum<1||maximum>16384)throw new Error("请检查裁剪范围与最长边。");
  const factor=Math.min(1,maximum/Math.max(w,h));
  return {x,y,w,h,width:Math.max(1,Math.round(w*factor)),height:Math.max(1,Math.round(h*factor))};
}
function limit(file,media=false){
  if(!file?.size)throw new Error("文件为空。");
  if(file.size>MB*(media?256:40))throw new Error("文件超过本机工具的 "+(media?256:40)+" MB 限制。");
}
const suffix=fmt=>fmt==="jpeg"?"jpg":fmt;
const encode=(canvas,format,q)=>new Promise((resolve,reject)=>canvas.toBlob(blob=>{
  if(!blob || blob.type!=="image/"+format)reject(new Error("此浏览器不支持所选格式。"));
  else resolve(blob);
},"image/"+format,Math.min(1,Math.max(.05,q/100))));
export async function composeImages(files,options,signal){
  const {format="png",quality=90,operation,vertical,watermark}=options;
  const bitmaps=[],canvas=document.createElement("canvas");
  try{
    let pixels=0;
    for(const file of files){
      signal?.throwIfAborted();limit(file);
      if(!file.type.startsWith("image/")||file.type==="image/svg+xml")throw new Error(file.name+" 不是可处理的位图。");
      const img=await readGridImage(file);
      bitmaps.push(img);
      pixels+=img.width*img.height;
      if(pixels>60000000)throw new Error("拼接图片总像素过大，请先缩小。");
    }
    const rects=bitmaps.map(img=>imageRect(img.width,img.height,options));
    const extent=(axis,sum)=>rects.reduce((n,r)=>sum?n+r[axis]:Math.max(n,r[axis]),0);
    const w=extent("width",!vertical),h=extent("height",vertical);
    if(!w||!h||w*h>40000000||w>16384||h>16384)throw new Error("输出超过 4000 万像素或单边 16384 像素。");
    canvas.width=w;canvas.height=h;
    const ctx=canvas.getContext("2d");
    if(!ctx)throw new Error("画布不可用。");
    if(format==="jpeg"){ctx.fillStyle="white";ctx.fillRect(0,0,w,h);}
    ctx.imageSmoothingQuality="high";
    let at=0;
    rects.forEach((r,i)=>{
      ctx.drawImage(bitmaps[i],r.x,r.y,r.w,r.h,vertical?Math.round((w-r.width)/2):at,vertical?at:Math.round((h-r.height)/2),r.width,r.height);
      at+=vertical?r.height:r.width;
    });
    if(operation==="mark"){
      if(!watermark?.trim())throw new Error("请填写水印文字。");
      const size=Math.max(10,Math.min(w,h)*.05);
      ctx.font="600 "+size+"px sans-serif";ctx.textAlign="right";ctx.fillStyle="rgba(255,255,255,.86)";
      ctx.shadowColor="#000";ctx.shadowBlur=size*.2;ctx.fillText(watermark,w-size*.6,h-size*.6,w*.85);
    }
    signal?.throwIfAborted();
    return {blob:await encode(canvas,format,quality),ext:suffix(format),info:w+" × "+h};
  }finally{bitmaps.forEach(b=>b.close?.());canvas.width=canvas.height=0;}
}

// PCM16 interleaved, copied into a new buffer. Never rewrite the user's source.
export function wavBlob(audio){
  const channels=audio.numberOfChannels, rate=audio.sampleRate;
  const n=audio.length*channels*2;
  if(!n||n>MB*240)throw new Error("音轨为空或过长，请先裁短。");
  const bytes=new ArrayBuffer(n+44), out=new DataView(bytes);
  const str=(i,s)=>{for(let j=0;j<s.length;j++)out.setUint8(i+j,s.charCodeAt(j));};
  const u16=(i,v)=>out.setUint16(i,v,true),u32=(i,v)=>out.setUint32(i,v,true);
  str(0,"RIFF");u32(4,n+36);str(8,"WAVEfmt ");u32(16,16);u16(20,1);u16(22,channels);
  u32(24,rate);u32(28,rate*channels*2);u16(32,channels*2);u16(34,16);str(36,"data");u32(40,n);
  for(let c=0;c<channels;c++){
    const input=audio.getChannelData(c);
    for(let i=0;i<audio.length;i++){
      const sample=Math.max(-1,Math.min(1,input[i]));
      out.setInt16(44+(i*channels+c)*2,Math.round(sample*(sample<0?32768:32767)),true);
    }
  }
  return new Blob([bytes],{type:"audio/wav"});
}
export async function mediaInfo(file,signal){
  if(file.type.startsWith("image/")){
    limit(file);
    const img=await readGridImage(file);
    try{return {width:img.width,height:img.height};}finally{img.close?.();}
  }
  limit(file,true);
  if(!/^(audio|video)\//.test(file.type))throw new Error("此格式不支持读取媒体参数。");
  const el=document.createElement("video"), url=URL.createObjectURL(file);
  let timer,cancel;
  try{
    el.muted=true;el.preload="metadata";
    await new Promise((resolve,reject)=>{
      cancel=()=>reject(new Error("读取已取消。"));
      el.onloadedmetadata=resolve;el.onerror=()=>reject(new Error("此浏览器无法解码文件。"));
      timer=setTimeout(()=>reject(new Error("读取超时。")),16000);
      signal?.addEventListener("abort",cancel,{once:true});
      el.src=url;
    });
    if(!Number.isFinite(el.duration))throw new Error("无法确定时长。");
    return {duration:el.duration,...el.videoWidth&&{width:el.videoWidth,height:el.videoHeight}};
  }finally{
    clearTimeout(timer);signal?.removeEventListener("abort",cancel);el.removeAttribute("src");el.load();URL.revokeObjectURL(url);
  }
}
export async function localProcess(file,options,signal){
  signal?.throwIfAborted();limit(file,true);
  switch(options.operation){
    case "info":{
      const m=await mediaInfo(file,signal);
      const info=[file.type,file.size+" 字节",m.width&&m.width+" × "+m.height,m.duration&&m.duration.toFixed(3)+" 秒"].filter(Boolean).join(" · ");
      return {info,blob:new Blob([JSON.stringify({type:file.type,bytes:file.size,...m},null,2)],{type:"application/json"}),ext:"json"};
    }
    case "rename": return {blob:file,ext:file.name.includes(".")?file.name.split(".").at(-1):""};
    case "sound":{
      if(!globalThis.OfflineAudioContext)throw new Error("浏览器未开放音频解码。");
      const {duration}=await mediaInfo(file,signal);
      if(duration>600)throw new Error("音轨超过 10 分钟，请先裁短。");
      const context=new OfflineAudioContext(2,1,Number(options.rate)||48000);
      const buffer=await context.decodeAudioData(await file.arrayBuffer()).catch(()=>{throw new Error("没有可解码音轨，请检查媒体格式。");});
      signal?.throwIfAborted();
      return {blob:wavBlob(buffer),ext:"wav",info:buffer.sampleRate+" Hz · "+buffer.numberOfChannels+" 声道 · "+buffer.duration.toFixed(2)+" 秒"};
    }
    case "still":{
      if(!file.type.startsWith("video/"))throw new Error("请选择视频文件。");
      return {blob:await extractCanvasTailFrame(file,options.tail?undefined:Number(options.seconds),signal),ext:"png"};
    }
    case "image":case "mark":return composeImages([file],options,signal);
    default:throw new Error("请选择本机工具。");
  }
}
