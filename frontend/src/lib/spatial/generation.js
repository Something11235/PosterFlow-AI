import {checkpointLimit,entryName,isFree,maxGameFiles,sourceOf,validFileName} from './source.js';
import {continuationTail,sourceReads} from './sourceReads.js';
import {countTokens,REQUEST_BODY_LIMIT,SEARCH_TOKENS,TEXT_BODY_LIMIT} from '../contextTokens.js';
import {ASTRA, CLAUDE_OPUS} from '../textModels.js';

const utf8 = text => new TextEncoder().encode(text).length;
const editPrefix = /^\s*\{\s*"edits"\s*:\s*\[/;

export const studioModels=[ASTRA,CLAUDE_OPUS];
export const studioModel=draft=>studioModels.includes(draft?.model)?draft.model:ASTRA;
export const studioEfforts=['low','medium','high','xhigh','max'];
export function studioEffort(draft) {
  return draft.effort==='auto'||studioEfforts.includes(draft.effort)?draft.effort:'high';
}

export function targetFile(draft) {
  const {project,modify,targetFile:name}=draft;
  return modify && project.files && (name===entryName || project.files.some(f=>f.name===name))?name:'';
}

// The prefix identifies the old wire format even after an app update.
function multipleFiles(draft,continuation) {
  if(draft.project.mode!=='html')return false;
  if(continuation && !editPrefix.test(continuation))return /^\s*<<<FILE[ \t]/.test(continuation);
  return !(draft.modify && draft.project.html) || !!draft.project.files;
}

function gamePrefix(draft,source) {
  const headers=[...source.matchAll(/^[ \t]*<<<FILE[ \t]+([^<>\r\n \t]{1,64})>>>[ \t]*\r?\n/gm)];
  if(!headers.length || source.slice(0,headers[0].index).trim() || headers.length>maxGameFiles ||
     /^[ \t]*<<<END>>>[ \t]*\r?$/m.test(source))return false;
  if(draft.modify && draft.project.html?!draft.project.files:headers[0][1]!==entryName)return false;
  const names=headers.map(h=>h[1]);
  const target=targetFile(draft);
  return (!target || (names.length===1 && names[0]===target)) &&
    new Set(names.map(n=>n.toLowerCase())).size===names.length &&
    names.every(name=>name===entryName || validFileName(name));
}

// Prefixes are never projects. Keep the exact bytes (including trailing
// whitespace). An incomplete edit needs the original source as its base.
export function checkpointOf(draft, source=draft?.checkpoint) {
  if (!draft?.project || !(draft.repair?draft.repairPrompt:draft.prompt)?.trim() ||
      typeof source!=='string' || !source.trim() || utf8(source)>checkpointLimit ||
      /[\p{Cc}]/u.test(source.replace(/[\r\n\t\u007f-\u009f]/g,''))) return '';
  if (draft.repair || editPrefix.test(source)) {
    if (!isFree(draft.project) || !draft.modify || !sourceOf(draft.project) || !editPrefix.test(source)) return '';
    try { JSON.parse(source); return ''; } catch { return source; }
  }
  if (!isFree(draft.project)) {
    if (!/^\s*\{\s*"(?:title|world|light|objects|mode|version|theme|hero|accent|audio|map|layout|goal|speed|seconds|lives)"\s*:/.test(source)) return '';
    try { JSON.parse(source); return ''; } catch { return source; }
  }
  if (draft.project.mode==='html') {
    if(/^\s*<<<FILE[ \t]/.test(source))return gamePrefix(draft,source)?source:'';
    if(draft.modify && draft.project.files)return '';
    if (!/^\s*(?:<!doctype\s+html\s*>\s*)?<html(?=[\s>])/i.test(source) || /<\/html\s*>/i.test(source)) return '';
  } else if (!/^\s*(?:\/\/|\/\*|(?:const|let|var|function|class|scene|camera|renderer|THREE)\b|\()/.test(source) ||
      /^[ \t]*\/\/[ \t]*END_SCENE[ \t]*\r?$/m.test(source)) return '';
  return source;
}

export function advanceCheckpoint(draft, request, source) {
  if (!request || draft?.pending!==request || typeof source!=='string' || !checkpointOf(draft,source)) return draft;
  const previous=checkpointOf(draft);
  if (source===previous || !source.startsWith(previous)) return draft;
  return {...draft,checkpoint:source};
}

export const clearCheckpoint = {checkpoint:null, checkpointAttachments:false, segments:null};

export function studioOptions(kind,draft,images,demo) {
  const free=isFree(draft.project);
  const continuation=checkpointOf(draft);
  const target=targetFile(draft);
  const htmlScene=kind==='3d' && draft.project.mode==='html';
  return {kind,...(free && demo && !htmlScene?{demo:true}:{}),...(free?{format:draft.project.mode}:{}),
    ...(kind!=='3d' && multipleFiles(draft,continuation)?{multifile:true}:{}),...(target?{target_file:target}:{}),
    ...(draft.repair?{repair:true}:{}),...(draft.modify && (!free || sourceOf(draft.project))?{base:draft.project}:{}),
    ...(continuation?{continuation}:{}),
    ...(images.length===1?{reference:images[0]}:images.length?{references:images}:{})};
}

export function isSceneDraft(format,source) {
  return format==='three' && !!source && !editPrefix.test(source);
}

function selectSource(studio,content) {
  const {base,target_file:target,continuation}=studio;
  // Existing full-document checkpoints must resume in their original format.
  const view=base && (!continuation || editPrefix.test(continuation)) && sourceReads(base,target,content);
  // A complete JS prefix lets the model fix earlier lines, including errors
  // outside the usual 48 KiB window. Edit streams keep their original scope.
  const fullScene=isSceneDraft(studio.format,continuation);
  const tail=!fullScene && continuation && continuationTail(continuation);
  if(view)studio.reads=view.reads.map(({file,start,end})=>({file,start,end}));
  if(tail)studio.tail_start=tail.start;
  return {view,tail,fullScene};
}

function readSummary({view,tail,fullScene},base) {
  if(fullScene)return {files:[],fullScene:true};
  if(!view && !tail)return undefined;
  const files=[];
  if(view) {
    const sizes=new Map((base.files || []).map(f=>[f.name,utf8(f.content)]));
    sizes.set(view.files[0],utf8(sourceOf(base)));
    for(const {file,start,end} of view.reads) {
      let item=files.at(-1);
      if(item?.name!==file) {
        item={name:file,total:sizes.get(file),bytes:0};
        files.push(item);
      }
      item.bytes+=end-start;
    }
  }
  return {files,total:view?.files.length,tail:tail && utf8(tail.text)};
}

function inputParts(rates,studio,content,imageCount,{view,tail}={}) {
  const {continuation,target_file:target,base}=studio;
  const settings=studio.kind==='3d' && studio.format==='html'?rates.scene || rates:studio.multifile && rates.multifile || rates;
  const resume=editPrefix.test(continuation)?settings.patch_continuation_overhead:undefined;
  const overhead=continuation?(resume ?? settings.continuation_overhead ?? settings.input_overhead):
    studio.repair || view?settings.repair_overhead:settings.input_overhead;
  // Only content that reaches the model consumes context. Match the labels
  // in spatial.brief, including the unmodified prefix and serialized base.
  const texts=[content];
  if (target) texts.push(target);
  if (base) texts.push('\n当前作品数据：\n'+JSON.stringify(view || base));
  if (continuation) texts.push('\n续写前缀：\n'+(tail?.text || continuation));
  return {texts,overhead:overhead+(target?settings.target_overhead||0:0)+imageCount*rates.image_bound+
    (studio.review?rates.review_overhead||0:0)+(view?rates.read_overhead||0:0)+(tail?rates.tail_overhead||0:0)};
}

// Older API configurations publish byte bounds rather than tokenizer counts.
export function studioInputBytes(rates,draft,content,imageCount,search) {
  const {texts,overhead}=inputParts(rates,studioOptions(null,draft,[]),content,imageCount);
  const size=texts.reduce((n,text)=>n+utf8(text),overhead);
  if (!search || size>rates.input_limit) return size;
  const withSearch=size+(rates.search_bound ?? 49152);
  return search==='auto'?Math.min(withSearch,rates.input_limit):withSearch;
}

// Preview, submission and each continuation share one preflight. Keep the
// independent transport limits even when the text compresses into few tokens.
export async function prepareStudioRequest({kind,model,content,images,search,demo,rates,run,readPrompt,review},draft,rid='0'.repeat(36)) {
  if (rates?.input_limits?.[model]) rates={...rates,input_limit:rates.input_limits[model]};
  const textLimit=rates?.body_limit ?? TEXT_BODY_LIMIT;
  if (content.length>textLimit) return {pause:'transport'};
  const studio=studioOptions(kind,draft,images,demo);
  if(run && review && studio.base && !studio.continuation)studio.review=true;
  const selection=rates?.token_budget && rates.scoped_reads && studio.format?
    selectSource(studio,readPrompt || (studio.repair?draft.repairPrompt:draft.prompt) || content):{};
  // A manual resume uses the same protocol as the next automatic segment.
  // Only the original generation initiates a search.
  if(studio.continuation)search=undefined;
  const body={model,...(search?{web_search:search}:{}),...(run?{allow_stop:true}:{}),reasoning_effort:studioEffort(draft),
    messages:[{role:'user',content}],studio};
  const imageBytes=images.reduce((sum,image)=>sum+image.length,0);
  const fitsTransport=()=>{
    const bytes=utf8(JSON.stringify({...body,request_id:rid}));
    return bytes<=(rates?.request_limit ?? REQUEST_BODY_LIMIT) && bytes-imageBytes<=textLimit;
  };
  if (!fitsTransport()) return {pause:'transport'};
  if (!rates) return {body};
  let size;
  if (rates.token_budget) {
    async function measure() {
      const {texts,overhead}=inputParts(rates,studio,content,images.length,selection);
      const counts=await countTokens(model,texts);
      const total=counts.reduce((n,count)=>n+count,overhead)+(search?(rates.search_bound ?? SEARCH_TOKENS):0);
      if (counts.length!==texts.length || !Number.isSafeInteger(total))throw new Error('Token 计数失败');
      return total;
    }
    try {
      size=await measure();
      if (size>rates.input_limit && selection.fullScene) {
        const tail=continuationTail(studio.continuation);
        if(tail) {
          selection.fullScene=false;
          selection.tail=tail;
          studio.tail_start=tail.start;
          if(!fitsTransport())return {pause:'transport'};
          size=await measure();
        }
      }
    } catch {
      return {pause:'tokenizer'};
    }
  } else size=studioInputBytes(rates,draft,content,images.length,search);
  const reading=readSummary(selection,studio.base);
  return size>rates.input_limit?{size,pause:'capacity',reading}:{size,body,reading};
}
