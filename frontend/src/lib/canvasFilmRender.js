import {
  ALL_FORMATS, AudioBufferSink, AudioBufferSource, BlobSource, BufferTarget, CanvasSink, CanvasSource,
  Input, Mp4OutputFormat, Output, canEncodeAudio, canEncodeVideo,
} from "mediabunny";
import {FILM_FORMATS, filmTimeline, parseFilmSrt} from "./canvasFilm.js";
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

async function scheduleSound(mix, input, start, end, at, volume, signal, required=false) {
  if (volume <= 0 || end <= start) return;
  const track=await input.getPrimaryAudioTrack();
  if (!track && !required) return;
  if (!track || !await track.canDecode()) throw new Error("当前浏览器无法解码所选音轨。");
  const gain=mix.createGain();
  gain.gain.value=volume/100;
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

function* timestamps(start,end,fps) {
  for (let index=0; start+index/fps<end-0.000001; index++) yield start+index/fps;
}

export async function renderCanvasFilm(film, scope, {preview=false,signal,onProgress}={}) {
  const {clips,durationMs}=filmTimeline(film);
  if (!clips.length) throw new Error("请先加入至少一个视频片段。");
  const duration=durationMs/1000;
  const base=FILM_FORMATS[film.ratio];
  const width=preview?base.width/2:base.width, height=preview?base.height/2:base.height;
  const fps=preview?20:24, bitrate=preview?900000:4000000;
  const audioOptions={numberOfChannels:2,sampleRate:48000,bitrate:128000};
  if (!await canEncodeVideo("avc",{width,height,frameRate:fps,bitrate})) {
    throw new Error("当前浏览器无法编码 H.264 MP4，请使用支持本机视频编码的 Chrome 或 Edge。");
  }
  const captionTrack=film.captions;
  const captions=captionTrack?parseFilmSrt(await (await readCanvasDownload(captionTrack.source,scope)).text(),captionTrack.offsetMs):[];
  if (captionTrack && !captions.length) throw new Error("字幕为空或无法解析，请重新导入 SRT。");
  const sound=Boolean(film.originalGain || film.voice?.gain || film.music?.gain);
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
    for (const [index,clip] of clips.entries()) {
      signal?.throwIfAborted();
      onProgress?.({at:clip.atMs,total:durationMs,title:clip.source.title,index});
      const blob=await readCanvasDownload(clip.source,scope);
      const input=new Input({source:new BlobSource(blob),formats:ALL_FORMATS});
      try {
        const track=await input.getPrimaryVideoTrack();
        if (!track || !await track.canDecode()) throw new Error("当前浏览器无法解码这个视频。");
        const origin=await track.getFirstTimestamp();
        const start=origin+clip.startMs/1000,end=origin+clip.endMs/1000;
        if (mix) await scheduleSound(mix,input,start,end,clip.atMs/1000,film.originalGain,signal);
        const sink=new CanvasSink(track,{width,height,fit:"contain",poolSize:2});
        let frame=0;
        for await (const result of sink.canvasesAtTimestamps(timestamps(start,end,fps))) {
          signal?.throwIfAborted();
          const offset=frame/fps;
          const time=clip.atMs/1000+offset;
          ctx.fillStyle="#000";
          ctx.fillRect(0,0,width,height);
          if (result) ctx.drawImage(result.canvas,0,0,width,height);
          const visible=captions.filter(cue=>cue.startMs<=time*1000&&time*1000<cue.endMs);
          if (visible.length) drawCaption(ctx,visible.map(cue=>cue.text).join("\n"),width,height);
          await videoSource.add(time,Math.min(1/fps,(clip.endMs-clip.startMs)/1000-offset),{keyFrame:frame===0});
          if (frame++%fps===0) onProgress?.({at:Math.round(time*1000),total:durationMs,title:clip.source.title,index});
        }
        if (!frame) throw new Error("所选裁剪区间没有可用视频帧。");
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new Error("「"+clip.source.title+"」"+error.message);
      } finally {input.dispose();}
    }
    videoSource.close();
    if (mix) {
      for (const item of [film.voice,film.music]) {
        if (!item?.gain || item.offsetMs>=durationMs) continue;
        signal?.throwIfAborted();
        const blob=await readCanvasDownload(item.source,scope);
        const input=new Input({source:new BlobSource(blob),formats:ALL_FORMATS});
        try {
          const track=await input.getPrimaryAudioTrack();
          const start=await track?.getFirstTimestamp() || 0;
          const offset=item.offsetMs/1000;
          await scheduleSound(mix,input,start,start+Math.min(duration-offset,item.source.durationMs/1000),offset,item.gain,signal,true);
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
