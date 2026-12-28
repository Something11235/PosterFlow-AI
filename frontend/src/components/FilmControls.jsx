import {useEffect,useState} from "react";
import {
  FILM_TRANSITIONS, FILM_SOUND_ROLES, filmSounds, editFilmSound, muteFilmRole,
  duplicateFilmClip, splitFilmClip, setFilmClip, setFilmTransition, editFilmCues, offsetFilmCues, filmSrt,
} from "../lib/canvasFilm.js";
import {filmCaptionRows} from "../lib/canvasFilmMedia.js";
import {saveBrowserFile} from "../lib/browserSave.js";

const sec=ms=>Number((ms/1000).toFixed(3));
const millis=value=>Math.round(Number(value)*1000);
const time={type:"number",min:0,step:"0.001",required:true};

export function TrackMute({role,film,edit,disabled}) {
  const name=role==="original"?"全部原声":FILM_SOUND_ROLES[role];
  const muted=Boolean(film.mutes?.[role]);
  return <button type="button" disabled={disabled} aria-label={name+"静音"} aria-pressed={muted}
    onClick={()=>edit(p=>muteFilmRole(p,role,!muted))}>{muted?"恢复":"静音"}{role==="original"?"原声":"整轨"}</button>;
}

export function ClipActions({picked,position,edit,disabled,choose,last}) {
  const [kind,setKind]=useState(picked.transition?.kind||"cut");
  const [duration,setDuration]=useState(String(sec(picked.outMs||400)));
  function duplicate(){
    const id=crypto.randomUUID();
    edit(p=>duplicateFilmClip(p,picked.id,id),()=>choose(id));
  }
  return <>
    <div className="cf-row">
      <button type="button" disabled={disabled} title={"在 "+sec(position)+" 秒分割"}
        onClick={()=>edit(p=>splitFilmClip(p,picked.id,Math.round(position)))}>播放头分割</button>
      <button type="button" disabled={disabled} onClick={duplicate}>复制片段</button>
      <button type="button" disabled={disabled} aria-pressed={Boolean(picked.muted)}
        onClick={()=>edit(p=>setFilmClip(p,picked.id,{muted:!picked.muted}))}>{picked.muted?"恢复片段":"片段静音"}</button>
    </div>
    {!last&&<details className="cf-edit">
      <summary>转场至下一段 · {FILM_TRANSITIONS[picked.transition?.kind||"cut"]}{picked.outMs?" "+sec(picked.outMs)+" 秒":""}</summary>
      <form className="cf-trim" onSubmit={e=>{e.preventDefault();edit(p=>setFilmTransition(p,picked.id,kind,millis(duration)));}}>
        <label>转场方式<select value={kind} disabled={disabled} onChange={e=>setKind(e.target.value)}>
          {Object.entries(FILM_TRANSITIONS).map(([k,v])=><option key={k} value={k}>{v}</option>)}
        </select></label>
        <label>重叠时长（秒）<input {...time} min=".001" max="3" value={duration} disabled={disabled||kind==="cut"} onChange={e=>setDuration(e.target.value)}/></label>
        <button type="submit" disabled={disabled}>应用转场</button>
      </form>
      <small>两段原声随转场交叉淡化，连续预览和导出可听到混音。</small>
    </details>}
  </>;
}

export function AudioSegments({film,role,disabled,edit,addPicker,durationMs}){
  const items=filmSounds(film,role);
  const [selected,select]=useState("");
  const track=items.find(t=>t.id===selected)||items[0];
  if(!track)return null;
  const label=FILM_SOUND_ROLES[role];
  const update=patch=>edit(p=>editFilmSound(p,track.id,patch));
  return <>
    <div className="cf-row">
      {items.map((t,i)=><button type="button" disabled={disabled} key={t.id} title={t.source.title} aria-label={label+"片段 "+(i+1)} aria-pressed={t.id===track.id}
        onClick={()=>select(t.id)}>{String(i+1).padStart(2,"0")}</button>)}
      <TrackMute role={role} film={film} edit={edit} disabled={disabled}/>
    </div>
    <div className="cf-track-file">
      <span title={track.source.title}>{track.source.title}</span>
      <button type="button" disabled={disabled} aria-pressed={Boolean(track.muted)} onClick={()=>update({muted:!track.muted})}>{track.muted?"恢复此段":"静音此段"}</button>
      <button type="button" disabled={disabled} aria-label={"移除"+label} onClick={()=>update(null)}>移除</button>
    </div>
    <form className="cf-trim" key={[track.id,track.offsetMs,track.gain,track.startMs,track.endMs].join("/")} onSubmit={e=>{
      e.preventDefault();
      const data=new FormData(e.target);
      update({offsetMs:millis(data.get("offset")),gain:Number(data.get("gain")),startMs:millis(data.get("start")),endMs:millis(data.get("end"))});
    }}>
      <label>开始（秒）<input {...time} name="offset" max={179.999} aria-label={label+"开始（秒）"} defaultValue={sec(track.offsetMs)} disabled={disabled}/></label>
      <label>音量（%）<input type="number" min={0} max={100} required name="gain" aria-label={label+"音量（%）"} defaultValue={track.gain} disabled={disabled}/></label>
      <label>截取自（秒）<input {...time} name="start" defaultValue={sec(track.startMs)} disabled={disabled}/></label>
      <label>截至（秒）<input {...time} name="end" max={sec(track.source.durationMs)} defaultValue={sec(track.endMs)} disabled={disabled}/></label>
      <button type="submit" disabled={disabled}>应用音频调整</button>
    </form>
    <details className="cf-edit"><summary>替换选中音频</summary>{addPicker(track.id)}</details>
    <small>{track.offsetMs>=durationMs?"这段音频起点超出成片，导出时听不到。":"每次上传追加一段。开始时间重叠时混音，超出片长的部分自动截断。"}</small>
  </>;
}

export function CaptionEditor({track,scope,edit,disabled}) {
  const [open,toggle]=useState(false),[rows,setRows]=useState([]),[n,select]=useState(0),[error,fail]=useState("");
  const {owner,projectId}=scope;
  useEffect(()=>{
    if(!open)return;
    let active=true;
    filmCaptionRows(track,{owner,projectId},false).then(cues=>{if(active)setRows(cues);}).catch(e=>{if(active)fail(e.message);});
    return ()=>{active=false;};
  },[open,owner,projectId,track]);
  const index=Math.min(n,rows.length-1),current=rows[index];
  const commit=next=>edit(p=>editFilmCues(p,track.source.id,next));
  return <details className="cf-edit" onToggle={e=>toggle(e.currentTarget.open)}>
    <summary>逐条编辑字幕</summary>
    {current&&<>
      <select aria-label="选择字幕" value={index} onChange={e=>select(Number(e.target.value))}>
        {rows.map((row,i)=><option key={i} value={i}>{i+1} · {row.text.slice(0,42)}</option>)}
      </select>
      <form className="cf-trim" key={JSON.stringify([index,current])} onSubmit={e=>{
        e.preventDefault();
        const fields=new FormData(e.target);
        commit(rows.map((row,i)=>i!==index?row:{
          startMs:millis(fields.get("start")),endMs:millis(fields.get("end")),text:fields.get("text"),
        }));
      }}>
        <label>起点（秒）<input {...time} name="start" defaultValue={sec(current.startMs)} disabled={disabled}/></label>
        <label>终点（秒）<input {...time} name="end" defaultValue={sec(current.endMs)} disabled={disabled}/></label>
        <textarea aria-label="当前字幕" name="text" defaultValue={current.text} rows="3" maxLength="2000" required disabled={disabled}/>
        <button type="submit" disabled={disabled}>应用字幕</button>
      </form>
      <small>成片时间 {sec(current.startMs+track.offsetMs)} 至 {sec(current.endMs+track.offsetMs)} 秒，含轨道偏移。</small>
      <div className="cf-row">
        <button type="button" disabled={disabled} onClick={()=>{const startMs=rows.at(-1).endMs;select(rows.length);commit([...rows,{startMs,endMs:startMs+1000,text:"新字幕"}]);}}>添加一句</button>
        <button type="button" disabled={disabled||rows.length===1} onClick={()=>commit(rows.filter((r,i)=>i!==index))}>移除本句</button>
        <button type="button" disabled={disabled} onClick={()=>saveBrowserFile("成片字幕.srt",()=>new Blob([filmSrt(offsetFilmCues(rows,track.offsetMs))],{type:"application/x-subrip"})).catch(e=>fail(e.message))}>导出 SRT</button>
      </div>
    </>}
    {error&&<p role="alert">{error}</p>}
  </details>;
}
