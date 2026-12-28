import {readGridImage,evenStops,gridSlices,splitName,exportSlices} from "../imageGridSplitter.js";
import {localProcess,composeImages,localName,wavBlob} from "../localTools.js";
import {decodeMotionAudio,mixMotion} from "../motion/audio.js";
import {planMotion} from "../motion/plan.js";
import {jsonFile} from "./content.js";

async function pickImage(ctx){
  const choices=[
    ...ctx.inputs.filter(i=>i.meta.kind==="image").map(i=>({file:i.file,meta:i.meta})),
    ...ctx.refs.filter(f=>["image","frame"].includes(f.kind)).map(meta=>({meta})),
  ];
  const index=ctx.step.params.index??1;
  if(!Number.isInteger(index)||!choices[index-1])
    throw new Error("共收到 "+choices.length+" 张图片或尾帧，请调整选用的编号。");
  const {meta,file}=choices[index-1];
  const blob=file||await ctx.read(meta);
  const note="第 "+index+" / "+choices.length+" 张 · "+meta.name;
  return [{kind:"image",blob,name:meta.name,note},jsonFile("图片来源.json","report",
    {index,total:choices.length,hash:meta.hash,source:meta.id,version:meta.version||1},{internal:true})];
}
async function slice(ctx){
  const {params}=ctx.step;
  const file=(await ctx.files("image"))[0],image=await readGridImage(file);
  const match=ctx.task.goal.match(/(\d)\s*[×x*]\s*(\d)/i);
  const cols=Number(params.p0||match?.[1]||3),rows=Number(params.p1||match?.[2]||3);
  try{
    const grid=gridSlices(evenStops(image.width,cols),evenStops(image.height,rows),splitName(file.name));
    const images=await exportSlices(image,grid,{signal:ctx.signal,onProgress:(i,n)=>ctx.report("切分 "+i+" / "+n,i/n)});
    return images.map(blob=>({blob,name:blob.name,kind:"image"}));
  }finally{image.close?.();}
}
async function sound(ctx){
  const {step,signal}=ctx;
  const duration=step.params.seconds||30;
  if(!Number.isFinite(duration)||duration<1||duration>120)throw new Error("请把音频长度设为 1 至 120 秒。");
  if(step.tool==="mix"){
    const files=await ctx.files("audio");
    if(!files.length||files.length>12)throw new Error("请选择 1 至 12 条音轨。");
    const tracks=[];
    for(const file of files){
      signal.throwIfAborted();
      const decoded=await decodeMotionAudio(file);
      if(decoded.duration>120)throw new Error("请先把音轨裁短到两分钟内。");
      tracks.push(decoded);
    }
    const samples=Math.max(...tracks.map(t=>t.length));
    const world=new OfflineAudioContext(2,samples,48000);
    const gains=tracks.map((_,i)=>Math.min(150,Math.max(0,Number(step.params["gain"+i]??100)))/100);
    const total=Math.max(1,gains.reduce((v,n)=>v+n,0));
    if(!gains.some(g=>g>0))throw new Error("请至少保留一条有音量的音轨。");
    tracks.forEach((track,i)=>{
      const source=world.createBufferSource(),level=world.createGain();
      level.gain.value=gains[i]/total;
      source.buffer=track;source.connect(level);level.connect(world.destination);source.start(0);
    });
    return [{name:"合成音轨.wav",kind:"audio",blob:wavBlob(await world.startRendering())}];
  }
  const doc=planMotion({prompt:ctx.info?.product||"原创音轨",seconds:Math.max(5,duration),fps:30});
  doc.bpm=Math.max(40,Math.min(200,Math.round(Number(step.params.bpm)||doc.bpm)));
  const {buffer}=await mixMotion(ctx.owner,doc,{signal,solo:step.tool});
  let result=buffer;
  if(duration<5){
    const trimmed=new AudioBuffer({numberOfChannels:2,length:Math.round(48000*duration),sampleRate:48000});
    for(let i=0;i<2;i++)trimmed.copyToChannel(buffer.getChannelData(i).slice(0,trimmed.length),i);
    result=trimmed;
  }
  return [{name:step.tool==="foley"?"镜头拟音.wav":"程序配乐.wav",kind:"audio",blob:wavBlob(result)}];
}
async function pack(ctx){
  const entries=Object.create(null),used=new Set();
  const files=ctx.refs.filter(meta=>!meta.internal);
  if(files.reduce((n,f)=>n+f.size,0)>256*1024*1024)throw new Error("本次可交付文件合计超过 256 MB，请单独下载。");
  for(const file of files){
    ctx.signal.throwIfAborted();
    const suffix=file.name.split(".").at(-1);
    const name=localName(file.name,suffix,used);
    entries[name]=new Uint8Array(await (await ctx.read(file)).arrayBuffer());
  }
  if(!files.length)throw new Error("没有可打包的文件。");
  const {zipSync}=await import("fflate");
  return [{name:"交付文件.zip",kind:"zip",blob:new Blob([zipSync(entries,{level:0})],{type:"application/zip"}),note:files.length+" 份文件"}];
}
export async function localTool(ctx){
  const {task,step,signal}=ctx;
  const {tool,params:p}=step;
  if(tool==="pickImage")return pickImage(ctx);
  if(tool==="slice")return slice(ctx);
  if(["score","foley","mix"].includes(tool))return sound(ctx);
  if(tool==="package")return pack(ctx);
  const format=p.format||(/webp/i.test(task.goal)?"webp":/jpe?g/i.test(task.goal)?"jpeg":"png");
  const opts={format,quality:Number(p.quality||90),maximum:Number(p.maximum||4096),
    left:Number(p.p0||0),top:Number(p.p1||0),right:Number(p.p2||0),bottom:Number(p.p3||0)};
  if(tool!=="crop")Object.assign(opts,{left:0,top:0,right:0,bottom:0});
  if(tool==="join"){
    const files=await ctx.files("image");
    if(files.length<2)throw new Error("请至少选择两张需要拼接的图片。");
    const joined=await composeImages(files,{...opts,operation:"join",vertical:p.vertical??/竖向|上下|纵向/.test(task.goal)},signal);
    return [{name:"拼接."+joined.ext,kind:"image",blob:joined.blob,note:joined.info}];
  }
  const operation={probe:"info",crop:"image",watermark:"mark",still:"still",wav:"sound",rename:"rename"}[tool];
  const kind={probe:"data",crop:"image",watermark:"image",still:"image",wav:"audio",rename:"download"}[tool];
  const files=["probe","rename"].includes(tool)?ctx.inputs.map(i=>i.file):tool==="wav"?
    [...await ctx.files("audio"),...await ctx.files("video")]:await ctx.files(tool==="still"?"video":"image");
  const result=[],used=new Set();
  for(const [i,file] of files.entries()){
    ctx.report(step.label+" · "+(i+1)+"/"+files.length,i/files.length);
    if(tool==="probe"&&!/^(image|audio|video)\//.test(file.type)){
      result.push(jsonFile(localName(file.name,"json",used),kind,{name:file.name,type:file.type,size:file.size}));continue;
    }
    const processed=await localProcess(file,{...opts,operation,watermark:p.p0||step.note||ctx.info?.product,
      rate:Number(p.rate||48000),tail:!p.p0,seconds:p.p0},signal);
    const base=tool==="rename"?(p.p0||"素材")+"-"+String(i+1).padStart(2,"0"):file.name;
    result.push({name:localName(base,processed.ext,used),kind,blob:processed.blob,note:processed.info});
  }
  return result;
}
