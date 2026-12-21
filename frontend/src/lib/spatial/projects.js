import { checkScene, validName } from './scene.js';
import { checkGame, gameProject } from './game.js';
import { checkFreeProject, isFree, sourceProject } from './free.js';
import { projectJsonLimit } from './source.js';
import { advanceCheckpoint } from './generation.js';
import { TEXT_BODY_LIMIT } from '../contextTokens.js';

export const kindLabel = {'3d':'3D 创作',game:'游戏创作'};

export function checkProject(kind, data, editing=false) {
  if (isFree(data)) return checkFreeProject(kind,data,editing);
  if (kind === '3d') return checkScene(data,editing);
  if (kind === 'game') return checkGame(data,editing);
  throw new Error('无法识别此工程类型。');
}

export function projectTitle(value) {
  const title = typeof value === 'string' ? value.trim().slice(0,36) : '';
  return validName(title) ? title : '未命名作品';
}

export function newProject(kind,title,project,source='') {
  checkProject(kind,project,true);
  return {
    id:crypto.randomUUID(), title:projectTitle(title), project, source, prompt:'', modify:false, updated:Date.now(),
  };
}

export function blankProject(kind,free=false) {
  if (free) return newProject(kind,kind==='3d'?'未命名场景':'未命名游戏',sourceProject(kind));
  return kind==='3d'
    ? newProject(kind,'未命名场景',{version:1,world:'harbor',light:1,objects:[]})
    : newProject(kind,'未命名游戏',gameProject('platform',{blank:true}));
}

export function exportFile(kind,draft) {
  return JSON.stringify({
    format:'posterflow', kind, title:draft.title, project:checkProject(kind,draft.project,true),
    ...(draft.source ? {source:draft.source} : {}),
  },null,2);
}

export function importFile(kind,text) {
  if (text.length>projectJsonLimit || new TextEncoder().encode(text).length>projectJsonLimit)
    throw new Error('工程文件过大，请选择 3 MiB 以内的 JSON。');
  const file=JSON.parse(text);
  if (file?.format!=='posterflow' || file.kind!==kind) throw new Error('请选择从「'+kindLabel[kind]+'」导出的工程文件。');
  const source=typeof file.source==='string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(file.source) ? file.source : '';
  const draft=newProject(kind,file.title,file.project,source);
  if (isFree(file.project))draft.modify=!!(file.project.html || file.project.code);
  return draft;
}

export function downloadBlob(title,extension,blob) {
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=projectTitle(title).replace(/[\\/:*?"<>|]/g,'_')+'.'+extension;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}

export function thumbnail(canvas) {
  if (!canvas?.width || !canvas.height) throw new Error('请等预览加载完再发布。');
  const small=document.createElement('canvas');
  small.width=640;
  small.height=384;
  const ctx=small.getContext('2d');
  ctx.drawImage(canvas,0,0,640,384);
  const cover=small.toDataURL('image/jpeg',0.82);
  return cover.length<=200000 ? cover : small.toDataURL('image/jpeg',0.52);
}

const sourceTypes = 'txt md csv log json jsonl js mjs cjs ts tsx jsx css html htm py gd tscn tres gdshader glsl vert frag shader svg xml yaml yml obj mtl gltf lua cs'.split(' ');
const documents = ['pdf','docx','pptx','xlsx'];
export const studioAccept = ['image/jpeg','image/png','image/webp',...[...sourceTypes,...documents].map(ext=>'.'+ext)].join(',');

export async function studioAttachment(file, byteLimit=TEXT_BODY_LIMIT) {
  const name=file.name || '截图';
  const ext=name.split('.').pop().toLowerCase();
  if (['image/jpeg','image/png','image/webp'].includes(file.type)) return {name,image:await readReference(file)};
  const tooBig='附件文字过长，请只保留相关内容。';
  let text;
  if (documents.includes(ext)) {
    const {importPptFile}=await import('../pptFiles.js');
    const {source}=await importPptFile(file,'chat',{limit:byteLimit+1,maxMB:24,pages:Infinity});
    if(source.partial)throw new Error(tooBig);
    text=source.text;
  } else if(sourceTypes.includes(ext)) {
    if(file.size>byteLimit)throw new Error(tooBig);
    const bytes=await file.arrayBuffer();
    try {text=new TextDecoder('utf-8',{fatal:true}).decode(bytes).trim();}
    catch {throw new Error('请另存为 UTF-8 文本再上传。');}
    if(!text || text.includes('\0'))throw new Error('未读取到有效文本。');
  } else throw new Error('暂不支持此格式，请上传图片、文档、日志或文本源码。');
  if(new TextEncoder().encode(text).length>byteLimit)throw new Error(tooBig);
  return {name,text};
}

export function studioContent(prompt,attachments) {
  const notes=attachments.filter(a=>a.text).map(a=>'\n\n参考附件 '+JSON.stringify(a.name)+'\n'+a.text);
  return prompt.trim()+notes.join('');
}

export async function readReference(file) {
  if(!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size>16*1024*1024)
    throw new Error('请选择不超过 16 MB 的 PNG、JPG 或 WebP 图片。');
  const bitmap=await createImageBitmap(file);
  try {
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,960/Math.max(bitmap.width,bitmap.height));
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));
    canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#fff';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    for (const quality of [0.86,0.68,0.5,0.32]) {
      const encoded=canvas.toDataURL('image/jpeg',quality);
      if (encoded.length<285000) return encoded;
    }
    throw new Error('图片细节过多，请先裁剪主体再添加。');
  } finally { bitmap.close(); }
}

// The object-store key always contains the owner's ID and workspace. Neither
// reference images nor service credentials are persisted in a project.
let opened;
function database() {
  if (!opened) {
    opened=new Promise((resolve,reject)=>{
      const req=indexedDB.open('posterflow.interactive',1);
      req.onupgradeneeded=()=>{
        const store=req.result.createObjectStore('projects',{keyPath:['owner','kind','id']});
        store.createIndex('byOwner',['owner','kind']);
      };
      req.onsuccess=()=>{
        const db=req.result;
        db.onversionchange=()=>{db.close();opened=null;};
        resolve(db);
      };
      req.onerror=()=>reject(req.error);
    }).catch(error=>{opened=null;throw error;});
  }
  return opened;
}

async function transaction(mode,operation) {
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('projects',mode);
    const req=operation(tx.objectStore('projects'));
    tx.oncomplete=()=>resolve(req.result);
    tx.onabort=()=>reject(tx.error);
  });
}

export async function fetchProjects(owner,kind) {
  const rows=await transaction('readonly',s=>s.index('byOwner').getAll([owner,kind]));
  return rows.sort((a,b)=>b.updated-a.updated);
}

export function saveProject(owner,kind,draft) {
  return transaction('readwrite',s=>s.put({...draft,owner,kind}));
}

// A detached stream can outlive its editor. Compare the owner, project and
// pending request inside one transaction before writing, even after navigation.
export async function updatePending(owner,kind,id,request,update,copy) {
  let current;
  await transaction('readwrite',store=>{
    const read=store.get([owner,kind,id]);
    read.onsuccess=()=>{
      const row=read.result;
      if (!row || row.pending!==request) return;
      current=update(row);
      // A generated copy and the release of its source's pending ID are atomic.
      if(copy)store.add({...copy,owner,kind});
      if(current!==row)store.put(current);
    };
    return read;
  });
  return current;
}

export async function saveCheckpoint(owner,kind,id,request,source) {
  const current=await updatePending(owner,kind,id,request,row=>advanceCheckpoint(row,request,source));
  return current?.checkpoint;
}

export function removeProject(owner,kind,id) {
  return transaction('readwrite',s=>s.delete([owner,kind,id]));
}
