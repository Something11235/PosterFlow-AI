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
  const duration = film.clips.reduce((total, clip) => total + clip.endMs - clip.startMs, 0);
  if (film.clips.length > FILM_MAX_CLIPS || duration > FILM_MAX_MS) {
    throw new Error("每个成片最多 32 个片段、3 分钟，可以先裁剪已有片段。");
  }
  return {...project, film};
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
    return {...clip, startMs, endMs};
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
  return saveFilm(project,{...film,[role]:{source,offsetMs,gain}});
}

export function filmTimeline(film) {
  let durationMs = 0;
  const clips = film.clips.map(clip => {
    const atMs = durationMs;
    durationMs += clip.endMs - clip.startMs;
    return {...clip,atMs,untilMs:durationMs};
  });
  return {clips,durationMs};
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
