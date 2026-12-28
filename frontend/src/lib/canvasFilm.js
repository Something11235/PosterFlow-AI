import {canvasBatchDownloads, canvasNodeDownloads} from "./creationCanvasDownloads.js";

export const FILM_FORMATS = {
  "9:16": {width: 720, height: 1280},
  "16:9": {width: 1280, height: 720},
};
export const FILM_MAX_MS = 180000;
export const FILM_MAX_CLIPS = 32;
export const FILM_SOUND_ROLES = {voice: "对白 / 配音", music: "背景音乐"};

const emptyFilm = {ratio:"9:16", clips:[], voice:null, music:null, captions:null, originalGain:100};

export function getCanvasFilm(project) {
  return {...emptyFilm, ...project?.film};
}

export function canvasFilmSources(project, kind) {
  return canvasBatchDownloads(project).filter(item => item.kind === kind && (kind !== "subtitle" ||
    /\.srt(?:$|[?])/i.test(item.name || item.url || "")));
}

export function storyboardFilmSources(project, ids) {
  const selected = new Set(ids);
  return (project.storyboard?.shots || []).flatMap(shot => {
    if (!selected.has(shot.id)) return [];
    const video = project.nodes.find(node => node.id === shot.videoNodeId);
    const source = video && canvasNodeDownloads(project,video).find(item => item.kind === "video");
    return source ? [{...source, title:shot.title, shotId:shot.id}] : [];
  });
}

function validateSource(source, kind) {
  if (source?.kind !== kind || (!source.assetId && !source.url)) throw new Error("请选择可以读取的素材。");
  if (kind !== "subtitle" && (!Number.isSafeInteger(source.durationMs) || source.durationMs <= 0)) {
    throw new Error("无法确认素材时长。");
  }
  return {...source};
}

function saveFilm(project, film) {
  const duration = filmTimeline(film).durationMs;
  if (film.clips.length > FILM_MAX_CLIPS || duration > FILM_MAX_MS) {
    throw new Error("每个成片最多 32 个片段、3 分钟，可以先裁剪已有片段。");
  }
  const previous=getCanvasFilm(project);
  if(JSON.stringify(previous)===JSON.stringify(film))return project;
  return {...project,film,filmUndo:[...(project.filmUndo||[]).slice(-11),previous]};
}

export function undoFilm(project) {
  if(!project.filmUndo?.length)return project;
  return {...project,film:project.filmUndo.at(-1),filmUndo:project.filmUndo.slice(0,-1)};
}

export function splitFilmClip(project,id,atMs) {
  const film=getCanvasFilm(project);
  const {clips}=filmTimeline(film);
  const i=clips.findIndex(c=>c.id===id), clip=clips[i];
  if(!clip||!Number.isInteger(atMs)||atMs<=clip.atMs||atMs>=clip.untilMs)
    throw new Error("请将播放头移到要分割的片段内部。");
  if(atMs<=clip.atMs+clip.inMs||atMs>=clip.untilMs-clip.outMs)
    throw new Error("播放头位于转场内，请先移到转场外再分割。");
  const cut=clip.startMs+atMs-clip.atMs, original=film.clips[i];
  const next=[...film.clips];
  next.splice(i,1,{...original,endMs:cut,transition:null},{...original,id:crypto.randomUUID(),startMs:cut});
  return saveFilm(project,{...film,clips:next});
}

export function duplicateFilmClip(project,id,newId=crypto.randomUUID()) {
  const film=getCanvasFilm(project), clips=[...film.clips], i=clips.findIndex(c=>c.id===id);
  if(i<0)throw new Error("请重新选择片段。");
  clips.splice(i+1,0,{...clips[i],id:newId});
  return saveFilm(project,{...film,clips});
}

export const FILM_TRANSITIONS={cut:"直接切换",blend:"叠化",dip:"淡入黑场",slide:"平移"};
export function setFilmTransition(project,id,kind,ms) {
  const film=getCanvasFilm(project);
  const clips=[...film.clips],i=clips.findIndex(c=>c.id===id);
  if(!(i>=0&&i<clips.length-1)||!Object.hasOwn(FILM_TRANSITIONS,kind))throw new Error("请在两个片段之间设置转场。");
  if(kind!=="cut"&&(!Number.isInteger(ms)||ms<1||ms>3000))throw new Error("转场时长须为 0.001 至 3 秒。");
  clips[i]={...clips[i],transition:kind==="cut"?null:{kind,ms}};
  const next={...film,clips},timeline=filmTimeline(next);
  if(kind!=="cut"&&timeline.clips[i].outMs!==ms)throw new Error("转场长于相邻片段的可用时长，请缩短。");
  return saveFilm(project,next);
}

export function appendFilmSources(project, sources) {
  const film = getCanvasFilm(project);
  const byShot = new Set(film.clips.flatMap(clip => clip.source.shotId || []));
  const clips = sources.filter(source => {
    if (!source.shotId) return true;
    if (byShot.has(source.shotId)) return false;
    byShot.add(source.shotId);
    return true;
  }).map(source => ({
    id:crypto.randomUUID(), source:validateSource(source,"video"), startMs:0, endMs:source.durationMs,
  }));
  return saveFilm(project, {...film, clips:[...film.clips, ...clips]});
}

export function setFilmClip(project, id, changes) {
  const film = getCanvasFilm(project);
  const clips = film.clips.map(clip => {
    if (clip.id !== id) return clip;
    if (changes.source) {
      const source = validateSource(changes.source, "video");
      return {...clip, source:{...source, ...(clip.source.shotId && {shotId:clip.source.shotId})}, startMs:0, endMs:source.durationMs};
    }
    const {startMs = clip.startMs, endMs = clip.endMs} = changes;
    if (![startMs,endMs].every(Number.isSafeInteger) || startMs < 0 || endMs <= startMs || endMs > clip.source.durationMs) {
      throw new Error("裁剪范围须在原视频时长内，结束时间须晚于开始时间。");
    }
    return {...clip, startMs, endMs, ...(typeof changes.muted==="boolean"&&{muted:changes.muted})};
  });
  return saveFilm(project, {...film, clips});
}

export function moveFilmClip(project, from, to) {
  const film = getCanvasFilm(project);
  const clips = [...film.clips];
  const start = clips.findIndex(clip => clip.id === from), end = clips.findIndex(clip => clip.id === to);
  if (start < 0 || end < 0 || start === end) return project;
  clips.splice(end, 0, clips.splice(start, 1)[0]);
  return saveFilm(project, {...film, clips});
}

export function removeFilmClip(project, id) {
  const film = getCanvasFilm(project);
  return saveFilm(project, {...film, clips:film.clips.filter(clip => clip.id !== id)});
}

export function updateFilmSettings(project, changes) {
  const film = getCanvasFilm(project);
  if (Object.hasOwn(FILM_FORMATS,changes.ratio)) film.ratio = changes.ratio;
  if (Number.isFinite(changes.originalGain)) film.originalGain = Math.min(100,Math.max(0,changes.originalGain));
  return saveFilm(project, film);
}

export function setFilmTrack(project, role, changes) {
  if (!Object.hasOwn(FILM_SOUND_ROLES,role) && role !== "captions") throw new Error("未知轨道。");
  const film = getCanvasFilm(project);
  if (!changes) return saveFilm(project,{...film,[role]:null});
  const previous = film[role] || {};
  const source = validateSource(changes.source || previous.source,role === "captions" ? "subtitle" : "audio");
  const offsetMs = Number(changes.offsetMs ?? previous.offsetMs ?? 0);
  const gain = Number(changes.gain ?? previous.gain ?? (role === "music" ? 30 : 100));
  if (!Number.isSafeInteger(offsetMs) || offsetMs < 0 || offsetMs >= FILM_MAX_MS) throw new Error("轨道开始时间须在 0–180 秒内。");
  if (!Number.isFinite(gain) || gain < 0 || gain > 100) throw new Error("音量须在 0–100% 之间。");
  return saveFilm(project,{...film,[role]:{...(!changes.source&&previous),source,offsetMs,gain}});
}

// Intervals are half open. No three-way overlaps, even after an adjacent trim or move.
export function filmTimeline(film) {
  let until=0, incoming=0;
  const clips=film.clips.map((clip,i)=>{
    const atMs=until-incoming,length=clip.endMs-clip.startMs;
    const next=film.clips[i+1], transition=clip.transition;
    const outMs=next&&transition?.ms>0&&transition.kind!=="cut"?
      Math.max(0,Math.min(transition.ms,length-incoming-1,next.endMs-next.startMs-1)):0;
    until=atMs+length;
    const row={...clip,atMs,untilMs:until,inMs:incoming,outMs};
    incoming=outMs;
    return row;
  });
  return {clips,durationMs:until};
}

export function filmAt(timeline,ms) {
  const active=timeline.clips.filter(c=>c.atMs<=ms&&ms<c.untilMs);
  const [first,next]=active;
  return {active,kind:next?first.transition.kind:"cut",mix:next?(ms-next.atMs)/next.inMs:0};
}

export function filmSounds(film,role) {
  return Object.keys(FILM_SOUND_ROLES).flatMap(key=>{
    if(role&&role!==key)return [];
    const main=film[key]?[{...film[key],id:key,role:key}]:[];
    return [...main,...(film.layers||[]).filter(item=>item.role===key)].map(item=>({
      ...item,startMs:item.startMs??0,endMs:item.endMs??item.source.durationMs,
      silent:Boolean(film.mutes?.[key]||item.muted),
    }));
  });
}

export function addFilmSound(project,role,source) {
  if(!Object.hasOwn(FILM_SOUND_ROLES,role))throw new Error("请选择配音或配乐轨。");
  const film=getCanvasFilm(project);
  if(!film[role])return setFilmTrack(project,role,{source});
  const items=filmSounds(film,role);
  if(items.length>=32)throw new Error("每条音轨最多添加 32 段。");
  const end=Math.max(...items.map(t=>t.offsetMs+t.endMs-t.startMs));
  const offsetMs=end<filmTimeline(film).durationMs?end:0;
  const layer={source:validateSource(source,"audio"),role,id:crypto.randomUUID(),offsetMs,gain:role==="music"?30:100};
  return saveFilm(project,{...film,layers:[...(film.layers||[]),layer]});
}

export function editFilmSound(project,id,changes) {
  const film=getCanvasFilm(project);
  const found=filmSounds(film).find(t=>t.id===id);
  if(!found)throw new Error("找不到要编辑的音频片段。");
  const role=found.role;
  const layers=[...(film.layers||[])];
  const index=layers.findIndex(t=>t.id===id);
  if(!changes){
    if(index>=0)layers.splice(index,1);
    else{
      const next=layers.findIndex(t=>t.role===role);
      film[role]=next>=0?layers.splice(next,1)[0]:null;
    }
  }else{
    const next={...found,...changes};
    delete next.silent;
    if(changes.source){
      next.source=validateSource(changes.source,"audio");
      next.startMs=0;
      next.endMs=next.source.durationMs;
    }
    if(![next.offsetMs,next.startMs,next.endMs].every(Number.isSafeInteger)||next.offsetMs<0||next.offsetMs>=FILM_MAX_MS
      ||next.startMs<0||next.endMs<=next.startMs||next.endMs>next.source.durationMs
      ||!Number.isFinite(next.gain)||next.gain<0||next.gain>100)throw new Error("请检查音频位置、裁剪范围和音量。");
    if(index>=0)layers[index]=next;
    else film[role]=next;
  }
  return saveFilm(project,{...film,layers});
}

export function muteFilmRole(project,role,muted){
  if(!["original","voice","music"].includes(role))throw new Error("请选择音轨。");
  const film=getCanvasFilm(project);
  return saveFilm(project,{...film,mutes:{...film.mutes,[role]:Boolean(muted)}});
}

export function editFilmCues(project,sourceId,cues) {
  const film=getCanvasFilm(project);
  if(!film.captions||film.captions.source.id!==sourceId)throw new Error("字幕来源已更改，请重新打开。");
  if(!cues.length||cues.length>2000)throw new Error("请保留 1 至 2000 条字幕。");
  const rows=cues.map(({startMs,endMs,text},i)=>{
    if(![startMs,endMs].every(Number.isSafeInteger)||startMs<0||endMs<=startMs||!text?.trim()||text.length>2000)
      throw new Error("请检查第 "+(i+1)+" 条字幕的起止时间和文字。");
    return {startMs,endMs,text:text.trim()};
  }).sort((a,b)=>a.startMs-b.startMs);
  return saveFilm(project,{...film,captions:{...film.captions,cues:rows}});
}

export function offsetFilmCues(cues,offsetMs=0) {
  return cues.map(c=>({...c,startMs:c.startMs+offsetMs,endMs:c.endMs+offsetMs}));
}

export function filmSrt(cues) {
  const pad=(n,width=2)=>String(n).padStart(width,"0");
  const clock=t=>pad(Math.floor(t/3600000))+":"+pad(Math.floor(t/60000)%60)+":"+pad(Math.floor(t/1000)%60)+","+pad(t%1000,3);
  return cues.map((c,i)=>[i+1,clock(c.startMs)+" --> "+clock(c.endMs),c.text].join("\r\n")).join("\r\n\r\n")+"\r\n";
}

export function parseFilmSrt(text, offsetMs = 0) {
  const time = raw => {
    const match = /^(\d{1,3}):(\d{2}):(\d{2})[,.](\d{3})$/.exec(raw);
    if (!match || Number(match[2]) >= 60 || Number(match[3]) >= 60) return NaN;
    return Number(match[1])*3600000 + Number(match[2])*60000 + Number(match[3])*1000 + Number(match[4]);
  };
  return String(text).replace(/^\uFEFF/,"").trim().split(/\r?\n\s*\r?\n/).flatMap(block => {
    const lines = block.split(/\r?\n/);
    const timing = lines.findIndex(line => line.includes("-->"));
    if (timing === -1) return [];
    const [start,end] = lines[timing].split("-->").map(item => time(item.trim().split(/\s+/)[0]));
    const caption = lines.slice(timing + 1).join("\n").replace(/<\/?(?:i|b|u)>/gi,"").trim();
    return Number.isFinite(start) && end > start && caption ? [{startMs:start+offsetMs,endMs:end+offsetMs,text:caption}] : [];
  }).sort((a,b)=>a.startMs-b.startMs);
}
