// Frames, playhead and cue boundaries are absolute. Round only at the destination.
export const SAMPLE_RATE=48000;
export const sampleAt=seconds=>Math.round(seconds*SAMPLE_RATE);
export const frameAt=(seconds,fps)=>Math.round(seconds*fps);
export const msAt=(frame,fps)=>Math.round(frame*1000/fps);
export const frameSample=(frame,fps)=>sampleAt(frame/fps);
export const beatAt=(index,bpm,offset=0)=>offset+index*60/bpm;

export function timeline(doc) {
  let frame=0;
  const clips=doc.order.map((id,i)=>{
    const shot=doc.shots[id],start=frame;
    frame+=shot.frames;
    return {id,index:i,start,end:frame,startMs:msAt(start,doc.fps),endMs:msAt(frame,doc.fps),
      startSample:frameSample(start,doc.fps),endSample:frameSample(frame,doc.fps)};
  });
  return {clips,frames:frame,seconds:frame/doc.fps,samples:frameSample(frame,doc.fps),fps:doc.fps};
}

export function atFrame(tl,frame) {
  const index=Math.max(0,Math.min(tl.frames-1,Math.floor(frame)));
  const clip=tl.clips.find(c=>c.end>index);
  return {...clip,frame:index,local:index-clip.start,seconds:index/tl.fps,progress:(index-clip.start)/(clip.end-clip.start)};
}

export function timecode(index,fps){
  const pad=x=>String(Math.floor(x)).padStart(2,"0");
  return [pad(index/fps/60),pad(index/fps%60),pad(index%fps)].join(":");
}

export function musicCuts(seconds,marks,fps) {
  const candidates=(marks||[]).filter(t=>Number.isFinite(t)&&t>0);
  // Use the nearest genuine onset, never quantize an already-rounded interval.
  return seconds.map((s,i)=>{
    if(!i||i===seconds.length-1)return frameAt(s,fps);
    const tolerance=Math.min(.45,(s-seconds[i-1])/3,(seconds[i+1]-s)/3);
    const closest=candidates.reduce((m,t)=>Math.abs(t-s)<Math.abs(m-s)?t:m,Infinity);
    return frameAt(Math.abs(s-closest)<=tolerance?closest:s,fps);
  });
}
