import {BlobReader,BlobWriter,TextReader,TextWriter,ZipReader,ZipWriter} from "@zip.js/zip.js/lib/zip-core-native.js";
import {getCanvasAsset,importCanvasProject} from "../creationCanvasProject.js";
import {prepareCanvasReference} from "../creationCanvasMedia.js";
import {digest} from "../motion/store.js";
import {projectCanvas} from "./archiveCanvas.js";
import {MAX_BYTES,MAX_FILES} from "./catalog.js";

// Editable, unsubmitted drafts only. No execution state, approval, credentials,
// library, history, other projects or remote file locations are transferable.
const format="posterflow-canvas-draft-1",options={useWebWorkers:false,level:0},checked={checkSignature:true};
const maxDoc=8*1024*1024;
function valid(value){
  if(!value)throw new Error("画布草稿不完整、格式不符或文件已损坏。请重新导出 .pfcanvas 文件。");
}
const mime=value=>/^(?:image\/(?:png|jpeg|webp|gif|heif|heic|bmp|tiff)|video\/(?:mp4|quicktime|webm)|audio\/(?:mpeg|mp4|wav|x-wav|flac|ogg|webm|x-m4a))$/.test(value)?value:"";
const filename=i=>"media/"+i;
const array=value=>Array.isArray(value)&&value.length>0&&value.length<=24&&new Set(value).size===value.length;

function project(doc,map){
  valid(doc&&Array.isArray(doc.nodes)&&doc.nodes.length<=200&&Array.isArray(doc.edges)&&doc.edges.length<=512);
  valid(doc.nodes.every(n=>["video","image","prompt","reference","frame"].includes(n.type)&&!n.run&&
    (n.type==="reference"?n.assetId&&!n.libraryItemId&&!n.frameOf:!n.assetId)));
  const still=Array.isArray(doc.storyboard?.shots)&&!doc.storyboard.shots.length;
  if(still){
    // A draft without shots is valid only for direct image outputs. Never
    // infer permissions, job state, or extra generators from the archive.
    valid(doc.nodes.every(n=>n.type==="prompt"||n.type==="image"||n.type==="reference"&&n.assetKind==="image"));
    valid(doc.edges.every(e=>doc.nodes.some(n=>n.id===e.from&&(n.type==="prompt"||n.type==="reference"))&&
      doc.nodes.some(n=>n.id===e.to&&n.type==="image")));
    valid(doc.nodes.filter(n=>n.type==="image").every(n=>doc.edges.some(e=>e.to===n.id&&
      doc.nodes.some(p=>p.id===e.from&&p.type==="prompt"&&p.text?.trim()))));
  }else valid(doc.storyboard&&array(doc.storyboard.shots)&&!doc.storyboard.shots.some(s=>s.frame));
  const row=projectCanvas({name:doc.name,nodes:doc.nodes,edges:doc.edges,canvasView:"graph",
    storyboard:doc.storyboard,film:{ratio:doc.film?.ratio}},map);
  const ids=still?row.nodes.filter(n=>n.type==="image").map(n=>n.id):row.storyboard.shots.map(s=>s.videoNodeId);
  valid(array(ids)&&ids.every(id=>row.nodes.some(n=>n.id===id&&n.type===(still?"image":"video"))));
  const used=new Set(ids);
  for(let size=0;size!==used.size;){
    size=used.size;
    for(const {from,to} of row.edges)if(used.has(to))used.add(from);
  }
  valid(row.nodes.every(n=>used.has(n.id)));
  return row;
}

export async function packCanvasDraft(source,read=id=>getCanvasAsset(source.owner,source.id,id)){
  const draft=source.agentDraft;
  const ids=draft?.imageIds||draft?.videoIds;
  valid(draft?.version===1&&array(ids)&&(!draft.imageIds||!draft.videoIds.length&&!draft.shotIds.length));
  const needed=new Set(ids);
  for(let size=0;size!==needed.size;){
    size=needed.size;
    for(const {from,to} of source.edges)if(needed.has(to))needed.add(from);
  }
  const nodes=source.nodes.filter(n=>needed.has(n.id));
  if(nodes.some(n=>n.run||!draft.nodeIds.includes(n.id)&&!["prompt","reference"].includes(n.type)))
    throw new Error("仅可导出未提交的草稿，已生成的结果请从「批量导出」保存。");
  const shots=source.storyboard.shots.filter(s=>draft.shotIds.includes(s.id));
  if(draft.imageIds)valid(ids.every(id=>nodes.some(n=>n.id===id&&n.type==="image")));
  else valid(shots.length===ids.length);
  const keys=new Map(),files=[];
  const doc=project({name:draft.undo?draft.name||"画布草稿":source.name,
    film:draft.undo?{ratio:draft.ratio||"16:9"}:source.film,
    nodes:nodes.map(n=>({...n,libraryItemId:undefined,libraryVersionId:undefined,frameOf:undefined})),
    edges:source.edges.filter(e=>needed.has(e.to)),storyboard:{script:draft.undo?"":source.storyboard.script,shots}},id=>{
    if(!keys.has(id))keys.set(id,keys.size);
    return filename(keys.get(id));
  });
  valid(keys.size<=MAX_FILES);
  const writer=new ZipWriter(new BlobWriter("application/zip"),options);
  let size=0;
  for(const [id,index] of keys){
    const blob=await read(id);
    valid(blob?.size);
    size+=blob.size;
    if(size>MAX_BYTES)throw new Error("关联素材合计超过 128 MB。请减少文件后再导出。");
    files.push({hash:await digest(blob),size:blob.size,type:mime(blob.type)});
    await writer.add(filename(index),new BlobReader(blob));
  }
  const content=JSON.stringify({format,doc,files,maxUnits:draft.maxUnits??null});
  if(new Blob([content]).size>maxDoc)throw new Error("草稿文字超过 8 MB，请按镜头分批导出。");
  await writer.add("draft.json",new TextReader(content));
  return writer.close();
}

export async function readCanvasDraft(file,signal){
  valid(file?.size&&file.size<=MAX_BYTES+maxDoc+1024*1024);
  const reader=new ZipReader(new BlobReader(file),options);
  try{
    const entries=new Map();
    let total=0;
    for await(const e of reader.getEntriesGenerator()){
      total+=e.uncompressedSize;
      valid(!e.encrypted&&!e.directory&&e.compressionMethod===0&&e.uncompressedSize===e.compressedSize&&
        total<=file.size&&entries.size<=MAX_FILES&&!entries.has(e.filename));
      entries.set(e.filename,e);
    }
    const item=entries.get("draft.json");
    valid(item&&item.uncompressedSize<=maxDoc);
    const data=JSON.parse(await item.getData(new TextWriter(),checked));
    const {files,maxUnits}=data;
    valid(data.format===format&&(maxUnits===null||Number.isSafeInteger(maxUnits)&&maxUnits>=0));
    valid(Array.isArray(files)&&files.length===entries.size-1&&total-item.uncompressedSize<=MAX_BYTES);
    const used=new Set();
    const graph=project(data.doc,key=>{
      valid(typeof key==="string"&&entries.has(key)&&key!=="draft.json");
      used.add(key);
      return key;
    });
    valid(used.size===files.length);
    const media=[];
    for(const [i,meta] of files.entries()){
      signal?.throwIfAborted();
      const key=filename(i),entry=entries.get(key);
      valid(used.has(key)&&entry&&entry.uncompressedSize===meta.size&&meta.size>0);
      const blob=await entry.getData(new BlobWriter(),checked);
      valid(blob.size===meta.size&&await digest(blob)===meta.hash);
      const refs=graph.nodes.filter(n=>n.assetId===key);
      valid(refs.length&&refs.every(n=>n.type==="reference"&&n.filename&&!/[\\/]/.test(n.filename)&&!n.filename.includes(String.fromCharCode(0))));
      const upload=new File([blob],refs[0].filename,{type:mime(meta.type)});
      const info=await prepareCanvasReference(upload,signal);
      valid(["image","video","audio"].includes(info.assetKind)&&refs.every(n=>n.assetKind===info.assetKind));
      for(const n of refs)Object.assign(n,info);
      media.push(upload);
    }
    const shots=graph.storyboard.shots;
    graph.agentDraft={id:crypto.randomUUID(),version:1,nodeIds:graph.nodes.map(n=>n.id),
      videoIds:shots.map(s=>s.videoNodeId),shotIds:shots.map(s=>s.id),maxUnits,allowCustom:false,
      ...!shots.length&&{imageIds:graph.nodes.filter(n=>n.type==="image").map(n=>n.id)}};
    return {graph,media};
  }finally{await reader.close();}
}

export async function openCanvasDraft(owner,file,signal){
  const {graph,media}=await readCanvasDraft(file,signal);
  signal?.throwIfAborted();
  return importCanvasProject(owner,media,ids=>{
    signal?.throwIfAborted();
    for(const n of graph.nodes)if(n.assetId)n.assetId=ids[Number(n.assetId.split("/")[1])];
    return graph;
  });
}
