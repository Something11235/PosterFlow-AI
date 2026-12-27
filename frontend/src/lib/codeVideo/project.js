import { encodeChatImage } from '../chatImages.js';
import { createRenderer } from './renderer.js';
import { analyzeTrack } from './analyze.js';
import { validateScripts } from './scripts.js';

export const ratios=['16:9','9:16','1:1'];
export const audioLimit=16*1024*1024;
export function dimensions(ratio,short) {
  const long=Math.round(short*16/9);
  return {width:ratio==='16:9'?long:short,height:ratio==='9:16'?long:short};
}

export function titleOf(source) {
  return source.match(/^\s*\/\/\s*《([^》\n]{1,48})》/)?.[1] || '我的代码视频';
}

// Read metadata from the leading comments only. Never evaluate source to get timing.
export function durationOf(source, fallback) {
  for (const line of source.trimStart().split('\n', 5)) {
    if (!/^\s*(?:\/\/|$)/.test(line)) break;
    const match=line.match(/^\s*\/\/\s*@(?:duration|时长)\s*[:：=]?\s*(\d{1,4}(?:\.\d+)?)\s*(?:秒|s)?\s*$/i);
    if (match) return Math.max(5,Math.min(120,Math.round(+match[1])));
  }
  return fallback;
}

export function autoSettings(project, source) {
  const header=source.trimStart().split('\n',7);
  const first=header.findIndex(line=>!/^\s*(?:\/\/|$)/.test(line));
  const text=header.slice(0,first===-1?header.length:first).join('\n');
  const ratio=text.match(/^\s*\/\/\s*@ratio\s*[:=：]?\s*(16:9|1:1|9:16)\s*$/im)?.[1];
  const tempo=Number(text.match(/^\s*\/\/\s*@bpm\s*[:=：]?\s*(\d{2,3})\s*$/im)?.[1]);
  const music=text.match(/^\s*\/\/\s*@music\s*[:=：]?\s*(none|score|file)\s*$/im)?.[1].toLowerCase();
  const analysis=project.track?.analysis;
  const fallback=analysis?Math.max(5,Math.min(120,Math.round(analysis.seconds))):project.duration;
  return {...project,source,ratio:ratio||project.ratio,duration:durationOf(source,fallback),
    bpm:analysis?.bpm||(tempo>=60&&tempo<=180?tempo:project.bpm),
    music:music==='none'?'none':project.track?'file':music==='score'?'score':project.music};
}

export function validateProject(data) {
  const invalid=new Error('工程内容或格式不正确，请选择本站导出的代码视频工程。');
  const {format,source,prompt,images,ratio,fps,duration,bpm,music,effort,track}=data||{};
  const bounded=(n,a,b)=>Number.isInteger(n)&&n>=a&&n<=b;
  if(format!=='posterflow-motion-1'||typeof source!=='string'||source.length>3000000||
    typeof prompt!=='string'||!ratios.includes(ratio)||![30,60].includes(fps)||
    !bounded(duration,5,120)||!bounded(bpm,60,180)||!['none','score','file'].includes(music)||
    !['auto','none','low','medium','high','xhigh','max'].includes(effort)||
    !Array.isArray(images)||images.length>4||images.some(img=>typeof img?.jpeg!=='string'||
      img.jpeg.length>780000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(img.jpeg))) throw invalid;
  if(track && (typeof track.name!=='string'||typeof track.base64!=='string'||track.base64.length>22400000||
    !/^[A-Za-z0-9+/]+=*$/.test(track.base64))) throw invalid;
  if(music==='file'&&!track)throw invalid;
  // Only the editable project crosses the file boundary, never session or request IDs.
  return {format,source,prompt,images:images.map(({jpeg})=>({jpeg})),ratio,fps,duration,bpm,music,effort,
    ...(typeof data.platformModel==='string'&&/^[a-z0-9._-]{1,100}$/i.test(data.platformModel)?{platformModel:data.platformModel}:{}),
    ...(data.scripts?{scripts:validateScripts(data.scripts,{model:data.platformModel})}:{}),
    track:track?{name:track.name.slice(0,150),base64:track.base64}:null};
}

export async function picture(file) {
  return {jpeg:await encodeChatImage(file)};
}

export async function audioFile(file) {
  if(file.size>audioLimit)throw new Error('音乐文件请控制在 16 MB 以内。');
  const base64=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.onerror=()=>reject(new Error('读取音乐文件失败。'));
    reader.readAsDataURL(file);
  });
  const track={base64,name:file.name};
  await prepareTrack(track);
  return track;
}
export async function prepareTrack(track) {
  track.analysis=analyzeTrack(await decodeTrack(track));
}
const decoded = new WeakMap();
export async function decodeTrack(track) {
  if(decoded.has(track))return decoded.get(track);
  const bytes=Uint8Array.from(atob(track.base64),c=>c.charCodeAt(0));
  try {
    const buffer=await new OfflineAudioContext(2,1,48000).decodeAudioData(bytes.buffer);
    if(buffer.duration>600)throw new Error();
    decoded.set(track,buffer);
    return buffer;
  } catch { throw new Error('请使用浏览器支持的音乐文件，长度不超过 10 分钟。'); }
}

export async function videoRenderer({images,source,ratio,duration,bpm,fps,track},short,signal) {
  const bitmaps=[];
  try {
    for(const img of images) {
      signal.throwIfAborted();
      const blob=new Blob([Uint8Array.from(atob(img.jpeg.split(',')[1]),c=>c.charCodeAt(0))],{type:'image/jpeg'});
      bitmaps.push(await createImageBitmap(blob));
    }
    return await createRenderer({source,...dimensions(ratio,short),duration,bpm,fps,signal,images:bitmaps,
      offset:track?.analysis?.offset,accents:track?.analysis?.accents});
  } finally { for(const bitmap of bitmaps)bitmap.close(); }
}

export function download(name, blob) {
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=name.replace(/[\\/:*?"<>|]/g,'_');
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}

// Store one local draft per account. Assets may exceed the localStorage quota.
let database;
export function draftStore(identity, data) {
  if(!database) database=new Promise((resolve,reject)=>{
    const open=indexedDB.open('posterflow.code-video',1);
    open.onupgradeneeded=()=>open.result.createObjectStore('drafts');
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>resolve(open.result);
  });
  return database.then(db=>new Promise((resolve,reject)=>{
    const tx=db.transaction('drafts',data?'readwrite':'readonly');
    const drafts=tx.objectStore('drafts');
    const request=data?drafts.put(data,identity):drafts.get(identity);
    tx.oncomplete=()=>resolve(request.result);
    tx.onabort=()=>reject(tx.error);
  }));
}
