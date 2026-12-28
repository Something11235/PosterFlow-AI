import { useRef } from "react";
import { ArrowLeft, ArrowRight, Film, Mic, Music2, SkipBack, SkipForward, Trash2 } from "lucide-react";
import { filmSounds, moveFilmClip, removeFilmClip } from "../lib/canvasFilm.js";
import CanvasTimelineMedia from "./CanvasTimelineMedia.jsx";

function clock(ms) {
  const pad=n=>String(n).padStart(2,"0");
  return pad(Math.floor(ms/60000))+":"+pad(Math.floor(ms/1000)%60)+"."+pad(Math.floor(ms/10)%100);
}

export default function CanvasFilmTimeline({film, scope, clips, durationMs, picked, position, seek, edit, disabled, continuous}) {
  const dragging=useRef("");
  if (!picked) return null;
  const index=clips.indexOf(picked);
  const percent=ms=>100*ms/durationMs+"%";
  const shift=by=>edit(p=>moveFilmClip(p,picked.id,clips[index+by].id));
  const interval=[100,250,500,1000,2000,5000,10000,15000,30000].find(value=>value*7>=durationMs);
  const marks=[0];
  for(let time=interval;time<durationMs-interval*.6;time+=interval) marks.push(time);
  marks.push(durationMs);
  return <section className="cf-timeline" aria-label="成片时间线">
    <header>
      <div className="cf-transport">
        <button type="button" aria-label="上一镜头" title="上一镜头" disabled={!index} onClick={()=>seek(clips[index-1].atMs)}><SkipBack size={15}/></button>
        <button type="button" aria-label="下一镜头" title="下一镜头" disabled={index===clips.length-1} onClick={()=>seek(clips[index+1].atMs)}><SkipForward size={15}/></button>
        <output aria-live="off">{clock(position)} <span>/ {clock(durationMs)}</span></output>
        <span>{continuous?"连续预览":"单段预览"}</span>
      </div>
      <div className="cf-transport">
        <span>镜头 {String(index+1).padStart(2,"0")}</span>
        <button type="button" disabled={disabled||!index} title="前移片段" aria-label={"上移片段 "+(index+1)} onClick={()=>shift(-1)}><ArrowLeft size={16}/></button>
        <button type="button" disabled={disabled||index===clips.length-1} title="后移片段" aria-label={"下移片段 "+(index+1)} onClick={()=>shift(1)}><ArrowRight size={16}/></button>
        <button type="button" disabled={disabled} title="移除片段" aria-label={"移除片段 "+(index+1)} onClick={()=>edit(p=>removeFilmClip(p,picked.id))}><Trash2 size={15}/></button>
      </div>
    </header>
    <div className="cf-scroll">
      <div className="cf-sequence" style={{minWidth:Math.max(450,clips.length*108,marks.length*96)+"px"}}>
        <div className="cf-ruler">
          {marks.map(time=><span key={time} style={{left:percent(time)}}>{time%1000?clock(time):clock(time).slice(0,5)}</span>)}
          <input type="range" min={0} max={durationMs} step={1} value={position} aria-label="定位成片时间" aria-valuetext={clock(position)}
            onChange={event=>seek(Number(event.target.value))}/>
        </div>
        <div className="cf-lane"><span><Film size={15}/>视频</span>
          <ol>{clips.map((clip,i)=><li key={clip.id} style={{width:percent(clip.untilMs-clip.atMs-clip.outMs)}}
            draggable={!disabled} onDragStart={event=>{dragging.current=clip.id;event.dataTransfer.effectAllowed="move";event.dataTransfer.setData("text/plain",clip.id);}}
            onDragEnd={()=>{dragging.current="";}} onDragOver={event=>{if(dragging.current&&!disabled)event.preventDefault();}}
            onDrop={event=>{event.preventDefault();const from=dragging.current;dragging.current="";if(from&&from!==clip.id&&!disabled)edit(p=>moveFilmClip(p,from,clip.id));}}>
            <button className="cf-clip-title" type="button" title={clip.source.title+" · "+clock(clip.untilMs-clip.atMs)}
              aria-pressed={clip.id===picked.id} onClick={()=>seek(clip.atMs)}>
              <CanvasTimelineMedia scope={scope} assetId={clip.source.assetId} startMs={clip.startMs} endMs={clip.endMs}/>
              <span>{String(i+1).padStart(2,"0")} <strong>{clip.source.title}</strong>{clip.muted&&" · 静音"}</span>
            </button>
            {clip.outMs>0&&<i className="cf-transition" title={"转场 "+clip.outMs+" 毫秒"} style={{width:percent(clip.outMs/(clip.untilMs-clip.atMs-clip.outMs)*durationMs)}}/>}
          </li>)}</ol>
        </div>
        {["voice","music"].map(role=>{
          const tracks=filmSounds(film,role).sort((a,b)=>a.offsetMs-b.offsetMs);
          const lanes=[[]];
          for(const track of tracks){
            const lane=lanes.find(line=>!line.length||line.at(-1).untilMs<=track.offsetMs);
            const segment={...track,untilMs:track.offsetMs+track.endMs-track.startMs};
            if(lane)lane.push(segment);else lanes.push([segment]);
          }
          return lanes.map((items,i)=><div className={"cf-lane cf-"+role} key={role+i}>
            <span>{role==="voice"?<><Mic size={15}/>配音</>:<><Music2 size={15}/>配乐</>}{i>0?" "+(i+1):""}</span>
            <div className="cf-audio-row">
              {!items.length?<small>尚未添加</small>:items[0].offsetMs>=durationMs?<small>起点超出成片时长</small>:items.map(t=>{
                const length=Math.min(t.untilMs,durationMs)-t.offsetMs;
                return length>0?<div key={t.id} style={{left:percent(t.offsetMs),width:percent(length),opacity:t.silent ? .35:1}}
                  title={t.source.title+" · "+(t.silent?"静音":t.gain+"%")}>
                  <CanvasTimelineMedia scope={scope} assetId={t.source.assetId} startMs={t.startMs} endMs={t.startMs+length} audio/>
                </div>:null;
              })}
            </div>
          </div>);
        })}
        <div className="cf-playhead" aria-hidden="true"><i style={{left:percent(position)}}/></div>
      </div>
    </div>
  </section>;
}
