import {
  ALL_FORMATS, AudioBufferSink, AudioBufferSource, BlobSource, BufferTarget, CanvasSink, CanvasSource,
  Input, Mp4OutputFormat, Output, canEncodeAudio, canEncodeVideo,
} from "mediabunny";
import {filmCaptionRows} from "./canvasFilmMedia.js";
import {FILM_FORMATS, filmTimeline, filmAt, filmSounds} from "./canvasFilm.js";
import {readCanvasDownload} from "./creationCanvasDownloads.js";

function drawCaption(ctx, text, width, height) {
  const size=Math.round(Math.min(width,height)*0.048);
  ctx.font="600 "+size+"px sans-serif";
  ctx.textAlign="center";
  ctx.textBaseline="middle";
  const lines=[];
  for (const paragraph of text.split("\n")) {
    let line="";
    for (const char of Array.from(paragraph)) {
      if (line && ctx.measureText(line+char).width > width*0.86) {lines.push(line);line="";}
      line+=char;
    }
    if (line) lines.push(line);
  }
  const step=size*1.34;
  lines.slice(0,5).forEach((line,i,visible)=>{
    const y=height*0.88-(visible.length-1-i)*step;
    ctx.lineWidth=Math.max(2,Math.round(size*0.15));
    ctx.lineJoin="round";
    ctx.strokeStyle="#101521";
    ctx.fillStyle="#fff";
    ctx.strokeText(line,width/2,y);
    ctx.fillText(line,width/2,y);
  });
}

async function scheduleSound(mix, input, start, end, at, volume, signal, required=false, clip) {
  if (volume <= 0 || end <= start) return;
  const track=await input.getPrimaryAudioTrack();
  if (!track && !required) return;
  if (!track || !await track.canDecode()) throw new Error("当前浏览器无法解码所选音轨。");
  const gain=mix.createGain();
  gain.gain.value=volume/100;
  if(clip?.inMs) {
    gain.gain.setValueAtTime(0,at);
    gain.gain.linearRampToValueAtTime(volume/100,at+clip.inMs/1000);
  }
  if(clip?.outMs) {
    gain.gain.setValueAtTime(volume/100,at+(end-start)-clip.outMs/1000);
    gain.gain.linearRampToValueAtTime(0,at+(end-start));
  }
  gain.connect(mix.destination);
  for await (const {buffer,timestamp} of new AudioBufferSink(track).buffers(start,end)) {
    signal?.throwIfAborted();
    const from=Math.max(timestamp,start), to=Math.min(timestamp+buffer.duration,end);
    if (from>=to) continue;
    const sample=mix.createBufferSource();
    sample.buffer=buffer;
    sample.connect(gain);
    sample.start(Math.max(0,at+from-start),from-timestamp,to-from);
  }
}

function frameTimes(clips,durationMs,fps) {
  const times=new Set(clips.flatMap(c=>[c.atMs,c.untilMs]));
  for(let i=0;i*1000/fps<durationMs;i++)times.add(i*1000/fps);
  return [...times].sort((a,b)=>a-b);
}

// Keep at most two streaming decoders open (only during a transition).
async function openClip(clip,film,scope,times,mix,width,height,signal) {
  const blob=await readCanvasDownload(clip.source,scope);
  const input=new Input({source:new BlobSource(blob),formats:ALL_FORMATS});
  try{
    const track=await input.getPrimaryVideoTrack();
    if(!track||!await track.canDecode())throw new Error("当前浏览器无法解码这个视频。");
    const start=(await track.getFirstTimestamp())+clip.startMs/1000;
    const end=start+(clip.endMs-clip.startMs)/1000;
    if(mix&&!clip.muted&&!film.mutes?.original){
      await scheduleSound(mix,input,start,end,clip.atMs/1000,film.originalGain,signal,false,clip);
    }
    const stamps=times.filter(ms=>ms>=clip.atMs&&ms<clip.untilMs).map(ms=>start+(ms-clip.atMs)/1000);
    const sink=new CanvasSink(track,{width,height,fit:"contain",poolSize:2});
    const frames=sink.canvasesAtTimestamps(stamps);
    let previous=null;
    return {
      async read(){
        const result=await frames.next();
        const frame=result.value?.canvas||previous;
        if(!frame)throw new Error("所选裁剪区间没有可用视频帧。");
        previous=frame;
        return frame;
      },
      async close(){
        try{await frames.return?.();}finally{input.dispose();}
      },
    };
  }catch(e){input.dispose();throw e;}
}

function paint(ctx,frames,kind,mix,width,height) {
  ctx.save();
  ctx.fillStyle="#000";
  ctx.fillRect(0,0,width,height);
  if(kind==="slide"){
    const delta=Math.round(width*mix);
    ctx.drawImage(frames[0],-delta,0,width,height);
    ctx.drawImage(frames[1],width-delta,0,width,height);
  }else if(kind==="dip"){
    ctx.globalAlpha=Math.abs(mix*2-1);
    ctx.drawImage(frames[mix<.5?0:1],0,0,width,height);
  }else{
    ctx.drawImage(frames[0],0,0,width,height);
    if(frames[1]){
      ctx.globalAlpha=mix;
      ctx.drawImage(frames[1],0,0,width,height);
    }
  }
  ctx.restore();
}

export async function renderCanvasFilm(film, scope, {preview=false,signal,onProgress,short=720,frameRate=24}={}) {
  const {clips,durationMs}=filmTimeline(film);
  if (!clips.length) throw new Error("请先加入至少一个视频片段。");
  const duration=durationMs/1000;
  const base=FILM_FORMATS[film.ratio];
  const scale=preview?.5:short===1080?1.5:1;
  const width=base.width*scale, height=base.height*scale;
  const fps=preview?20:[30,60].includes(frameRate)?frameRate:24, bitrate=preview?900000:short===1080?8000000:4000000;
  const audioOptions={numberOfChannels:2,sampleRate:48000,bitrate:128000};
  if (!await canEncodeVideo("avc",{width,height,frameRate:fps,bitrate})) {
    throw new Error("当前浏览器无法编码 H.264 MP4，请使用支持本机视频编码的 Chrome 或 Edge。");
  }
  const captionTrack=film.captions;
  const captions=await filmCaptionRows(captionTrack,scope);
  if (captionTrack && !captions.length) throw new Error("字幕为空或无法解析，请重新导入 SRT。");
  const layers=filmSounds(film).filter(t=>t.gain&&!t.silent&&t.offsetMs<durationMs);
  const sound=Boolean((film.originalGain&&!film.mutes?.original&&clips.some(c=>!c.muted))||layers.length);
  if (sound && !await canEncodeAudio("aac",audioOptions)) {
    const {registerAacEncoder}=await import("@mediabunny/aac-encoder");
    if (!await canEncodeAudio("aac",audioOptions)) registerAacEncoder();
  }
  const canvas=document.createElement("canvas");
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext("2d",{alpha:false});
  const output=new Output({format:new Mp4OutputFormat({fastStart:"in-memory"}),target:new BufferTarget()});
  const videoSource=new CanvasSource(canvas,{codec:"avc",bitrate});
  output.addVideoTrack(videoSource);
  const mix=sound?new OfflineAudioContext(2,Math.ceil(duration*48000),48000):null;
  const audioSource=mix?new AudioBufferSource({codec:"aac",bitrate:128000}):null;
  if (audioSource) output.addAudioTrack(audioSource);
  try {
    signal?.throwIfAborted();
    await output.start();
    const times=frameTimes(clips,durationMs,fps),streams=new Map();
    try{
      for(let i=0;i<times.length-1;i++){
        signal?.throwIfAborted();
        const ms=times[i],{active,kind,mix:weight}=filmAt({clips},ms);
        for(const [id,decoder] of streams){
          if(!active.some(c=>c.id===id)){await decoder.close();streams.delete(id);}
        }
        const frames=[];
        for(const clip of active){
          try{
            if(!streams.has(clip.id))streams.set(clip.id,await openClip(clip,film,scope,times,mix,width,height,signal));
            frames.push(await streams.get(clip.id).read());
          }catch(error){
            if(signal?.aborted)throw error;
            throw new Error("「"+clip.source.title+"」"+error.message);
          }
        }
        paint(ctx,frames,kind,weight,width,height);
        const visible=captions.filter(c=>c.startMs<=ms&&ms<c.endMs);
        if(visible.length)drawCaption(ctx,visible.map(c=>c.text).join("\n"),width,height);
        const current=active.at(-1);
        await videoSource.add(ms/1000,(times[i+1]-ms)/1000,{keyFrame:ms===current.atMs});
        if(ms===current.atMs||i%fps===0)onProgress?.({at:Math.round(ms),total:durationMs,title:current.source.title,index:clips.indexOf(current)});
      }
    }finally{
      await Promise.allSettled([...streams.values()].map(stream=>stream.close()));
    }
    videoSource.close();
    if (mix) {
      for (const item of layers) {
        signal?.throwIfAborted();
        const blob=await readCanvasDownload(item.source,scope);
        const input=new Input({source:new BlobSource(blob),formats:ALL_FORMATS});
        try {
          const track=await input.getPrimaryAudioTrack();
          const start=(await track?.getFirstTimestamp()||0)+item.startMs/1000;
          const offset=item.offsetMs/1000;
          await scheduleSound(mix,input,start,start+Math.min(duration-offset,(item.endMs-item.startMs)/1000),offset,item.gain,signal,true);
        } finally {input.dispose();}
      }
      onProgress?.({at:durationMs,total:durationMs,title:"正在混合音轨"});
      const mixed=await mix.startRendering();
      signal?.throwIfAborted();
      await audioSource.add(mixed);
      audioSource.close();
    }
    await output.finalize();
    signal?.throwIfAborted();
    return new Blob([output.target.buffer],{type:"video/mp4"});
  } catch (error) {
    await output.cancel().catch(()=>{});
    throw error;
  }
}
