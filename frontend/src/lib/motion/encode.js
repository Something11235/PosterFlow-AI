import {
  ALL_FORMATS,AudioBufferSource,BlobSource,BufferTarget,EncodedPacketSink,EncodedVideoPacketSource,Input,
  Mp4OutputFormat,Output,VideoSample,VideoSampleSource,WebMOutputFormat,
} from "mediabunny";
import {encoding} from "../codeVideo/export.js";
import {dimensions} from "../codeVideo/project.js";
import {SAMPLE_RATE,frameSample} from "./clock.js";

const format=codec=>codec==="avc"?new Mp4OutputFormat({fastStart:"reserve"}):new WebMOutputFormat();
const open=blob=>new Input({source:new BlobSource(blob),formats:ALL_FORMATS});
const detail=err=>err?.message||"无法在此浏览器编码。";

export async function encodeSilent(spec,count,read,signal,progress) {
  const output=new Output({format:format(spec.video),target:new BufferTarget()});
  const track=new VideoSampleSource({codec:spec.video,bitrate:spec.bitrate,keyFrameInterval:1});
  output.addVideoTrack(track,{frameRate:spec.fps,maximumPacketCount:count});
  try{
    signal?.throwIfAborted();
    await output.start();
    for(let i=0;i<count;i++){
      signal?.throwIfAborted();
      const canvas=await read(i);
      if(canvas.width!==spec.width||canvas.height!==spec.height)throw new Error("输出画幅发生变化。");
      const sample=new VideoSample(canvas,{timestamp:i/spec.fps,duration:1/spec.fps});
      try{await track.add(sample,{keyFrame:i===0});}finally{sample.close();}
      if(i%8===0)progress?.(i+1);
    }
    track.close();
    await output.finalize();
    signal?.throwIfAborted();
    return new Blob([output.target.buffer],{type:spec.type});
  }catch(e){await output.cancel().catch(()=>{});throw e;}
}

const highSpecs=new WeakSet();
export function deviceIssues({memory,texture,cores,software},short){
  if(short<2160)return "";
  if(software||texture<3840)return "当前图形设备不适合 4K 合成。";
  if(!memory||memory<8||cores<4)return "设备可用内存或处理器信息不足，暂不开放 4K。";
  return "";
}

function inspect(){
  const canvas=document.createElement("canvas");
  const gl=canvas.getContext("webgl2");
  const info=gl?.getExtension("WEBGL_debug_renderer_info");
  const gpu=info?gl.getParameter(info.UNMASKED_RENDERER_WEBGL):"";
  const texture=gl?.getParameter(gl.MAX_TEXTURE_SIZE)||0;
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return {memory:navigator.deviceMemory||0,cores:navigator.hardwareConcurrency||1,texture,
    software:!gl||/swiftshader|software|llvmpipe|basic render/i.test(gpu)};
}

export async function probeMotion(ratio,fps,short,hasSound=true,signal) {
  const device=inspect();
  const reason=deviceIssues(device,short);
  if(reason)throw new Error(reason+" 请使用 1080p 或 720p。");
  if(![30,60].includes(fps)||![720,1080,2160].includes(short)||!["16:9","9:16","1:1"].includes(ratio)
    ||short===2160&&ratio==="1:1")throw new Error("请选用支持的画幅、分辨率与帧率。");
  const {width,height}=dimensions(ratio,short);
  const bitrate=Math.max(2400000,Math.round(width*height*(fps===60?6.5:4.5)));
  const {video,audio,type}=await encoding({width,height,frameRate:fps,bitrate},hasSound);
  const spec={width,height,fps,short,ratio,bitrate,video,audio,type,device};
  const canvas=document.createElement("canvas");
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext("2d",{alpha:false});
  if(!ctx)throw new Error("无法建立试编码所需的画布。");
  const count=short===2160?12:4,start=performance.now();
  try{
    const trial=await encodeSilent(spec,count,i=>{
      ctx.fillStyle="#142239";ctx.fillRect(0,0,width,height);
      ctx.fillStyle="#a2caff";ctx.fillRect(i*width/count,height*.2,width*.08,height*.6);
      return canvas;
    },signal);
    const input=open(trial);
    try{
      const track=await input.getPrimaryVideoTrack();
      if(!track||!await track.canDecode())throw new Error("当前浏览器不能回放试编码视频。");
      const stats=await track.computePacketStats();
      if(stats.packetCount!==count)throw new Error("试编码存在丢帧。");
    }finally{input.dispose();}
    spec.trialMs=Math.ceil(performance.now()-start);
    if(short===2160&&spec.trialMs>6000)throw new Error("4K 试编码过慢。");
    if(short===2160)highSpecs.add(spec);
    return Object.freeze(spec);
  }catch(e){
    signal?.throwIfAborted();
    throw new Error("试编码未通过。"+detail(e)+" 请尝试更低规格或 30 帧。");
  }finally{canvas.width=canvas.height=1;}
}

export function requireSpec(doc,spec){
  if(!spec||spec.ratio!==doc.ratio||spec.fps!==doc.fps||spec.short===2160&&!highSpecs.has(spec))
    throw new Error("请先对当前画幅和帧率试编码。");
}

// Each shot starts on a keyframe. Shift PTS once from the absolute frame count;
// packets stay in decode order, and the full audio mix is encoded only once.
export async function muxMotion(parts,spec,audio,tl,signal){
  const output=new Output({format:format(spec.video),target:new BufferTarget()});
  const video=new EncodedVideoPacketSource(spec.video);
  output.addVideoTrack(video,{frameRate:spec.fps,maximumPacketCount:tl.frames});
  const sound=audio&&new AudioBufferSource({codec:spec.audio,bitrate:192000});
  if(sound)output.addAudioTrack(sound,{maximumPacketCount:Math.ceil(tl.seconds*60)+24});
  let cursor=0;
  async function writeSound(until){
    while(sound&&cursor<until){
      const count=Math.min(until-cursor,SAMPLE_RATE);
      const section=new AudioBuffer({numberOfChannels:2,length:count,sampleRate:SAMPLE_RATE});
      for(let ch=0;ch<2;ch++)audio.copyFromChannel(section.getChannelData(ch),ch,cursor);
      await sound.add(section);cursor+=count;
    }
  }
  try{
    await output.start();
    for(const {clip,blob} of parts){
      signal?.throwIfAborted();
      const input=open(blob);
      try{
        const track=await input.getPrimaryVideoTrack(),config=await track.getDecoderConfig();
        const origin=await track.getFirstTimestamp();
        const frames=new Set();
        for await(const packet of new EncodedPacketSink(track).packets()){
          signal?.throwIfAborted();
          const local=Math.round((packet.timestamp-origin)*spec.fps);
          if(local<0||local>=clip.end-clip.start||frames.has(local)||!frames.size&&packet.type!=="key")
            throw new Error("镜头缓存时间码无效，请清除缓存后重试。");
          const absolute=clip.start+local;
          const shifted=packet.clone({timestamp:absolute/spec.fps,duration:1/spec.fps});
          await video.add(shifted,frames.size?undefined:{decoderConfig:config});
          frames.add(local);
          if(sound&&frameSample(absolute,spec.fps)-cursor>=SAMPLE_RATE)await writeSound(cursor+SAMPLE_RATE);
        }
        if(frames.size!==clip.end-clip.start)throw new Error("镜头帧数不完整，请重绘此镜。");
      }finally{input.dispose();}
    }
    video.close();
    if(sound){await writeSound(tl.samples);sound.close();}
    await output.finalize();
    signal?.throwIfAborted();
    return new Blob([output.target.buffer],{type:spec.type});
  }catch(e){await output.cancel().catch(()=>{});throw e;}
}

export async function inspectResult(blob,tl,hasSound){
  const input=open(blob);
  try{
    const video=await input.getPrimaryVideoTrack(),audio=await input.getPrimaryAudioTrack();
    if(!video||hasSound&&!audio)throw new Error("输出缺少画面或音轨。");
    const frames=(await video.computePacketStats()).packetCount;
    const start=await video.getFirstTimestamp(),end=await video.computeDuration();
    const aStart=audio?await audio.getFirstTimestamp():start,aEnd=audio?await audio.computeDuration():end;
    const drift=Math.max(Math.abs(aStart-start),Math.abs(aEnd-end));
    if(frames!==tl.frames||Math.abs(end-start-tl.seconds)>1/tl.fps||drift>Math.max(1/tl.fps,.045))
      throw new Error("导出后检查发现帧数或音画时长不一致，请降低帧率后重试。");
    return {frames,seconds:end-start,driftMs:Math.round(drift*1000),audio:Boolean(audio)};
  }finally{input.dispose();}
}
