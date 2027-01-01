import {readCanvasDownload} from "./creationCanvasDownloads.js";
import {readCanvasMediaDuration} from "./creationCanvasMedia.js";
import {parseFilmSrt,offsetFilmCues} from "./canvasFilm.js";
import {getCanvasAsset} from "./creationCanvasProject.js";

const limits = {video:200, audio:60, subtitle:1};
const extensions = {video:/\.(mp4|mov|webm)$/i, audio:/\.(wav|mp3|m4a|aac|ogg|flac|opus)$/i, subtitle:/\.srt$/i};

export async function prepareFilmSource(item,scope,signal) {
  const {kind} = item;
  signal?.throwIfAborted();
  const saved = item.assetId && await getCanvasAsset(scope.owner,scope.projectId,item.assetId);
  const blob = saved || scope.localFile || await readCanvasDownload(item,scope);
  if (!blob?.size || blob.size > limits[kind]*1024*1024) throw new Error("文件须有内容，单份最多 "+limits[kind]+" MB。");
  const source = {id:item.id,kind,title:item.title, ...(item.shotId && {shotId:item.shotId}), ...(saved && {assetId:item.assetId})};
  if (kind === "subtitle") {
    if (!parseFilmSrt(await blob.text()).length) throw new Error("该文件没有可读的 SRT 字幕。");
  } else {
    source.durationMs = await readCanvasMediaDuration({blob},kind,signal);
  }
  signal?.throwIfAborted();
  return {source,blob:saved ? null : blob};
}

export async function filmCaptionRows(track,scope,offset=true) {
  if(!track)return [];
  const cues=track.cues??parseFilmSrt(await (await readCanvasDownload(track.source,scope)).text());
  return offsetFilmCues(cues,offset?track.offsetMs:0);
}

export function checkFilmFile(file,kind) {
  if (!extensions[kind].test(file.name)) throw new Error("此轨道不支持该文件格式。");
  if (!file.size || file.size > limits[kind]*1024*1024) throw new Error("文件须有内容，单份最多 "+limits[kind]+" MB。");
}

export function prepareFilmFile(file,kind,signal) {
  checkFilmFile(file,kind);
  const title=file.name.replace(/\.[^.]+$/,"");
  return prepareFilmSource({kind,title,id:crypto.randomUUID()},{localFile:file},signal);
}

export function savePreparedFilmMedia(onEdit,prepared,mutate) {
  return onEdit((latest,ids)=>{
    let next=0;
    return mutate(latest,prepared.map(({source,blob})=>blob ? {...source,assetId:ids[next++]} : source));
  },prepared.flatMap(item=>item.blob || []));
}
