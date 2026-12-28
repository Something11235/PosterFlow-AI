import {strToU8,strFromU8,zipSync,unzipSync} from "fflate";
import {filmSrt} from "../canvasFilm.js";
import {shotFiles,validateMotion,MOTION_FORMAT} from "./document.js";
import {timeline} from "./clock.js";
import {digest,mediaBlob,usedAssets,storeMedia} from "./store.js";

const max=180*1024*1024;
const encode=value=>strToU8(JSON.stringify(value,null,2));
const read=value=>JSON.parse(strFromU8(value));
const shotName=id=>"shots/"+id+".json";
const assetName=id=>"assets/"+id;
const allowed=/^(?:manifest\.json|original\.json|timeline\.json|tracks\.json|checks\.json|captions\.srt|shots\/[a-z0-9][\w-]{0,79}\.json|assets\/[a-f0-9]{64})$/i;

export function subtitles(doc) {
  return filmSrt(timeline(doc).clips.flatMap(c=>{
    const text=doc.shots[c.id].caption;
    return text?[{startMs:c.startMs,endMs:c.endMs,text}]:[];
  }));
}

export async function motionArchive(owner,doc,report) {
  const {header,shots}=shotFiles(doc);
  const {tracks,assets,sourceFilm,...data}=header;
  const files={"tracks.json":encode(tracks),"timeline.json":encode(timeline(doc)),
    "captions.srt":strToU8(subtitles(doc))};
  if(sourceFilm)files["original.json"]=encode(sourceFilm);
  if(report)files["checks.json"]=encode({version:doc.version,issues:report.issues||[],frames:report.frames||[]});
  const checksums={},index={};
  for(const [id,text] of Object.entries(shots))files[shotName(id)]=strToU8(text);
  for(const [path,bytes] of Object.entries(files))checksums[path]=await digest(bytes);
  let total=Object.values(files).reduce((n,v)=>n+v.length,0);
  for(const key of usedAssets(doc)){
    index[key]=assets[key];
    const blob=await mediaBlob(owner,key);
    if(!blob)continue;
    total+=blob.size;
    if(total>max-1024*1024)throw new Error("工程包超过 180 MB，请先减小素材。");
    files[assetName(key)]=new Uint8Array(await blob.arrayBuffer());
  }
  files["manifest.json"]=encode({...data,assets:index,checksums});
  if(total+files["manifest.json"].length+20000>max)throw new Error("工程包超过 180 MB，请先减小素材。");
  return new Blob([zipSync(files,{level:0})],{type:"application/zip"});
}

// No extraction to disk. Only read bounded, stored entries produced by the exporter.
export async function readArchive(blob){
  if(!blob?.size||blob.size>max)throw new Error("请选择本站导出的 180 MB 以内的分镜工程包。");
  const names=new Set();
  let total=0;
  const files=unzipSync(new Uint8Array(await blob.arrayBuffer()),{filter:entry=>{
    total+=entry.originalSize;
    if(entry.compression!==0||entry.originalSize!==entry.size||total>max||names.size>136||
      !allowed.test(entry.name)||names.has(entry.name))throw new Error("工程包含重复、超限或未知的文件。");
    names.add(entry.name);return true;
  }});
  if(!files["manifest.json"]||files["manifest.json"].length>500000)throw new Error("未找到有效的分镜清单。");
  const header=read(files["manifest.json"]);
  if(header?.format!==MOTION_FORMAT||!Array.isArray(header.order)||header.order.length>32)throw new Error("不支持此工程版本。");
  const shots={};
  async function checked(path){
    const value=files[path];
    if(!value||await digest(value)!==header.checksums?.[path])throw new Error("工程文件缺失或已变化 · "+path);
    return read(value);
  }
  for(const id of header.order){
    if(typeof id!=="string"||!allowed.test(shotName(id)))throw new Error("镜头编号无效。");
    shots[id]=await checked(shotName(id));
  }
  const sourceFilm=header.checksums?.["original.json"]?await checked("original.json"):null;
  const doc=validateMotion({...header,shots,sourceFilm,tracks:await checked("tracks.json")});
  const missing=[],media=[];
  for(const key of usedAssets(doc)){
    const data=files[assetName(key)];
    if(!data){missing.push(key);continue;}
    const {name,size,type}=doc.assets[key];
    if(size!==data.length||await digest(data)!==key)throw new Error("请重新导出素材 · "+name);
    media.push({key,blob:new Blob([data]),type,name});
  }
  return {doc,media,missing};
}

export async function importMotion(owner,file){
  const data=await readArchive(file);
  for(const {blob,key,type,name} of data.media)await storeMedia(owner,blob,type,name,key);
  const doc={...data.doc,id:crypto.randomUUID()};
  delete doc.canvasId;
  return doc;
}
