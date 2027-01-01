import { combineSignals } from "./abortSignals.js";
import { generationFetch } from "./generationQueue.js";
import { clearProfile, readProfile, writeProfile } from './serviceProfiles.js';
import { sha256 } from 'js-sha256';
import { DEFAULT_AUDIO_MODEL, SEED_TTS_MODEL, getAudioModel } from './audioModels.js';
import { isSpeechLanguage } from './seedTtsLanguages.js';

export const SEED_AUDIO_MODEL = DEFAULT_AUDIO_MODEL;
export const SEED_AUDIO_MODES = {reference:'视频配声', text:'文字配音', dubbing:'视频翻配', separate:'音轨分离'};
export const SEED_AUDIO_FORMATS = ['mp3','wav','pcm','ogg_opus'];
export const SEED_AUDIO_LANGUAGES = {zh:'中文', en:'英语', ja:'日语', ko:'韩语', th:'泰语', vi:'越南语', id:'印度尼西亚语', ms:'马来语', fil:'菲律宾语', hi:'印地语', ar:'阿拉伯语', tr:'土耳其语', ru:'俄语', de:'德语', fr:'法语', it:'意大利语', 'es-ES':'欧洲西班牙语', 'es-MX':'墨西哥西班牙语', 'pt-BR':'巴西葡萄牙语', 'pt-PT':'欧洲葡萄牙语', nl:'荷兰语', pl:'波兰语', sv:'瑞典语', no:'挪威语', da:'丹麦语', fi:'芬兰语', cs:'捷克语', hu:'匈牙利语', ro:'罗马尼亚语', el:'希腊语'};
export const SEED_AUDIO_INCLUDES = {video_url:'配声成片','subtitles.srt':'目标字幕 SRT','subtitles.jsonl':'目标字幕 JSONL','subtitles_source.srt':'原语言字幕 SRT','subtitles_source.jsonl':'原语言字幕 JSONL'};
export const SEED_AUDIO_FILES = {audio:'.wav,.mp3,.m4a,.ogg,.flac',image:'.jpg,.jpeg,.png,.webp,.gif',video:'.mp4,.mov,.webm',subtitle:'.srt'};
const mib = 1024 * 1024;
const fileLimits = {audio:50*mib,image:20*mib,video:50*mib,subtitle:mib};
const connectionEvent = 'posterflow:seed-audio-connection';
const previousEndpoint='https://api.apimart.ai/v1/audios/generations';
const standardQuery=endpoint=>(endpoint.endsWith('/audios/generations')
  ? endpoint.slice(0,-'/audios/generations'.length) : endpoint.slice(0,endpoint.lastIndexOf('/')))+'/tasks/{task_id}';
function connectionFields(value={},oldRecord=false) {
  const key=typeof value?.key==='string'?value.key.trim():'';
  const endpoint=typeof value?.endpoint==='string'?value.endpoint.trim():'';
  const queryTemplate=typeof value?.queryTemplate==='string'?value.queryTemplate.trim():'';
  const authType=value?.authType==='x-api-key'?'x-api-key':'bearer';
  const legacy=Boolean(key && !endpoint && !queryTemplate && authType==='bearer' && (oldRecord || value?.legacy===true));
  return {mode:value?.mode==='own_key'?'own_key':'platform',key,endpoint,queryTemplate,authType,legacy};
}
export function seedAudioServiceConfiguration(value) {
  const connection=connectionFields(value);
  const {key,endpoint,queryTemplate,legacy}=connection;
  if (!key || /[\r\n]/.test(key)) throw new Error('请填写有效的音频 API Key。');
  if (legacy) return connection;
  function valid(url) {return url.length<=2048 && seedAudioUrl(url) && !/[?#{}\\\s]/u.test(url);}
  if (!valid(endpoint) || new URL(endpoint).pathname==='/') throw new Error('请填写完整的公网 HTTPS 音频生成接口地址，含接口路径。');
  const canonical=new URL(endpoint).href.replace(/\/+$/u,'');
  if (queryTemplate) {
    if (queryTemplate.split('{task_id}').length!==2) throw new Error('任务查询地址需包含一次 {task_id}。');
    const url=queryTemplate.replace('{task_id}','task_placeholder');
    if (!valid(url) || new URL(url).origin!==new URL(canonical).origin || !new URL(url).pathname.includes('task_placeholder')) {
      throw new Error('任务查询地址须使用与生成接口相同的 HTTPS 域名，并在路径中填写 {task_id}。');
    }
  }
  return {...connection,endpoint:canonical};
}
export function isDefaultSeedAudioRoute(value) {
  const c=connectionFields(value);
  return c.mode==='own_key' && Boolean(c.key) && (c.legacy || c.authType==='bearer' && c.endpoint===previousEndpoint &&
    (!c.queryTemplate || c.queryTemplate===standardQuery(previousEndpoint)));
}
export function seedAudioConnectionScope(value) {
  const c=connectionFields(value);
  if(c.mode==='platform')return 'platform';
  const endpoint=c.legacy?previousEndpoint:c.endpoint;
  return sha256(JSON.stringify(['seed-audio-service-v1',c.key,endpoint,c.queryTemplate||(endpoint?standardQuery(endpoint):''),c.authType]));
}
export function seedAudioAccess(connection,session) {
  const needsLogin=connection.mode==='platform' && !session;
  const needsKey=connection.mode==='own_key' && !connection.key?.trim();
  const needsEndpoint=connection.mode==='own_key' && !connection.endpoint && !isDefaultSeedAudioRoute(connection);
  return {needsLogin,needsKey,needsEndpoint,ready:!needsLogin&&!needsKey&&!needsEndpoint};
}
export function seedAudioPendingIds(jobs) {
  return jobs.filter(job=>job.model===SEED_TTS_MODEL && job.status==='submitting' || ['submitted','pending','processing','unknown','submission_unknown'].includes(job.status) &&
    (!['unknown','submission_unknown'].includes(job.status)||job.provider_task_id)).map(job=>job.request_id);
}
export function defaultSeedAudio(mode='reference',model=DEFAULT_AUDIO_MODEL) {
  if (model===SEED_TTS_MODEL) return {mode:'tts',model,prompt:'',voice_id:'multi_female_tuanzi_v3_uranus_bigtts',speed:1,volume:1,language_code:'auto'};
  return {mode,model,prompt:'',reference_kind:'video',output_format:'mp3',sample_rate:'',speech_rate:0,loudness_rate:0,pitch_rate:0,
    watermark:false,include:['reference','dubbing'].includes(mode)?['video_url']:[],target_language:'zh',dialogue_enhancement:'off',glossaries:[],custom_subtitle:'',voices:[]};
}
const configKey = owner => 'posterflow.seed-audio.connection.v1.' + encodeURIComponent(owner || 'guest');
const temporaryConnections=new Map();
function readConnection(key) {
  if (temporaryConnections.has(key)) return temporaryConnections.get(key);
  try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; }
}
function writeConnection(key,value) {
  try {
    if (value) sessionStorage.setItem(key,JSON.stringify(value)); else sessionStorage.removeItem(key);
    temporaryConnections.delete(key);
  } catch { temporaryConnections.set(key,value); }
}
export function loadSeedAudioConnection(identity) {
  const profile = readProfile(identity, 'audio');
  if ('key' in profile || profile.unreadable || profile.mode === 'own_key') {
    return {...connectionFields(profile), remember:profile.remember, model:profile.model, unreadable:profile.unreadable};
  }
  const raw=readConnection(configKey(identity));
  return connectionFields(raw,Boolean(raw && typeof raw==='object' && !('version' in raw) && !('endpoint' in raw)));
}
export function loadPreviousSeedAudioConnection(identity) {
  const previous=readConnection(configKey(identity)+'.previous');
  return previous?.key ? connectionFields({mode:'own_key',key:previous.key,legacy:true}) : null;
}
export function saveSeedAudioConnection(identity, connection,{forgetPrevious=false}={}) {
  const next={...connectionFields(connection), remember:Boolean(connection.remember), model:connection.model};
  const storageKey=configKey(identity),old=loadSeedAudioConnection(identity);
  if (forgetPrevious) writeConnection(storageKey+'.previous',null);
  else if (old.legacy && !next.legacy) writeConnection(storageKey+'.previous',{key:old.key});
  writeConnection(storageKey,null);
  if (forgetPrevious) clearProfile(identity,'audio');
  else writeProfile(identity,'audio',next);
  window.dispatchEvent(new CustomEvent(connectionEvent,{detail:{identity}}));
  return next;
}
export function seedAudioUrl(url, allowVoice=false) {
  if (typeof url !== 'string' || !url || url !== url.trim()) return false;
  if (allowVoice && /^(?:speaker:\/\/[\p{L}\p{N}_.-]{1,160}|file:\/\/voice-[\w-]{1,160})$/u.test(url)) return true;
  try {
    const parsed = new URL(url);
    const host=parsed.hostname.toLowerCase();
    if (parsed.protocol!=='https:' || parsed.username || parsed.password || parsed.port || !host.includes('.') || /\.(?:local|localhost|internal)$/.test(host)) return false;
    if (/^\d+(?:\.\d+){3}$/.test(host)) {
      const [a,b]=host.split('.').map(Number);
      if ([0,10,127].includes(a) || a>=224 || a===169&&b===254 || a===172&&b>=16&&b<=31 || a===192&&b===168 || a===100&&b>=64&&b<=127) return false;
    }
    return true;
  } catch { return false; }
}
function range(value,min,max,integer=false) {
  const n=Number(value);
  if (!Number.isFinite(n) || n<min || n>max || (integer&&!Number.isSafeInteger(n))) throw new Error('请输入允许范围内的音频参数。');
  return n;
}
export function buildSeedAudioParameters(values, references=[], {forQuote=false}={}) {
  const v={...defaultSeedAudio(values.mode),...values}, mode=v.mode,model=getAudioModel(values.model??DEFAULT_AUDIO_MODEL);
  if (!model?.available) throw new Error('音频模型不可用，请重新选择。');
  if (model.id===SEED_TTS_MODEL) {
    const prompt=String(v.prompt||'').trim();
    if (mode!=='tts' || references.length) throw new Error('语音合成只接受朗读文本，请移除参考素材。');
    if (!prompt || Array.from(prompt).length>10000) throw new Error('请输入 1–10000 字的朗读文本。');
    if (!v.voice_id || !isSpeechLanguage(v.language_code)) throw new Error('请选择合成音色和语言。');
    return {model:model.id,prompt,voice_id:v.voice_id,speed:range(v.speed,0.5,2),volume:range(v.volume,0.5,2),language_code:v.language_code};
  }
  if (!Object.hasOwn(SEED_AUDIO_MODES,mode) || !model.modes.includes(mode)) throw new Error('请选择该音频模型支持的任务模式。');
  const generate = mode==='text'||mode==='reference';
  const body={model:model.id,task_type:generate?'generate':mode,output_format:v.output_format,watermark:Boolean(v.watermark)};
  if (!SEED_AUDIO_FORMATS.includes(v.output_format)) throw new Error('请选择支持的音频格式。');
  if (mode!=='dubbing') {
    body.prompt = String(v.prompt || '').trim();
    const canQuoteMedia=forQuote && (mode==='separate' || mode==='reference' &&
      references.some(ref=>['audio','video'].includes(ref.kind) && seedAudioUrl(ref.url)));
    if ((!body.prompt && !canQuoteMedia) || Array.from(body.prompt).length>10000) throw new Error('请输入 1–10000 字的台词或声音说明。');
  }
  const groups={audio:[],image:[],video:[],subtitle:[]};
  const voices=mode==='reference' ? v.voices || [] : [];
  for (const ref of [...references,...voices.map(voice=>({kind:'audio',url:typeof voice==='string'?voice:voice.url}))]) {
    if (!Object.hasOwn(groups,ref.kind) || !seedAudioUrl(ref.url,mode==='reference' && ref.kind==='audio')) throw new Error('素材地址无效，请重新添加。');
    groups[ref.kind].push(ref.url);
  }
  const {audio,image,video,subtitle}=groups;
  if (audio.length>6 || image.length>1 || video.length>1 || subtitle.length>1) throw new Error('最多支持 6 个音频、1 张图片、1 段视频和 1 份字幕。');
  if (image.length && (audio.length||video.length)) throw new Error('参考图片应单独使用，请移除其他音频或视频。');
  if (mode==='text' && references.length) throw new Error('文生音频只接受文字，请切换到参考生成音频。');
  if (mode==='reference' && !audio.length && !video.length && !image.length) throw new Error('请添加参考视频、音频、音色或图片。');
  if (mode==='separate' && (audio.length!==1 || video.length || image.length)) throw new Error('分轨需要一段待拆分的混合音频。');
  if (mode==='dubbing' && (video.length!==1 || audio.length || image.length)) throw new Error('视频翻配需要一段包含原对白的视频。');
  if (subtitle.length && mode!=='dubbing') throw new Error('译文 SRT 仅用于视频翻配。');
  if (audio.length) body.audio_urls=audio;
  if (image.length) body.image_urls=image;
  if (video.length) body.video_urls=video;
  const audioConfig={};
  if (v.sample_rate!=='' && v.sample_rate!=null) audioConfig.sample_rate=range(v.sample_rate,1,2147483647,true);
  if (generate) for (const [key,min,max] of [['speech_rate',-50,100],['loudness_rate',-50,100],['pitch_rate',-12,12]]) {
    if (v[key]!=='' && v[key]!=null && Number(v[key])!==0) audioConfig[key]=range(v[key],min,max,true);
  }
  if (Object.keys(audioConfig).length) body.audio_config=audioConfig;
  const include=(v.include || []).filter(key=>Object.hasOwn(SEED_AUDIO_INCLUDES,key) && mode!=='separate' &&
    (key!=='video_url'||video.length) && (!key.startsWith('subtitles_source.')||mode==='dubbing'));
  if (include.length) body.include=[...new Set(include)];
  if (mode==='dubbing') {
    if (!Object.hasOwn(SEED_AUDIO_LANGUAGES,v.target_language) || !['off','low','medium','high'].includes(v.dialogue_enhancement)) throw new Error('请核对翻配语言与对白增强档位。');
    const options={target_language:v.target_language,dialogue_enhancement:v.dialogue_enhancement};
    const glossary=(v.glossaries || []).filter(row=>row.source?.trim()||row.target?.trim()).map(row=>({source:row.source.trim(),target:row.target.trim()}));
    const srt=subtitle[0] || v.custom_subtitle?.trim();
    if (glossary.length>20 || glossary.some(row=>!row.source||!row.target)) throw new Error('术语表最多 20 对，每行需要原词与译词。');
    if (srt && (glossary.length || !seedAudioUrl(srt))) throw new Error('请提供有效的译文 SRT 地址，并在字幕与术语表中选择一项。');
    if (glossary.length) options.glossaries=glossary;
    if (srt) options.custom_subtitle=srt;
    body.dubbing_config=options;
  }
  return body;
}

export function buildSeedAudioRequest(values,references=[],options={}) {
  const parameters=buildSeedAudioParameters(values,references,options);
  if (parameters.model===SEED_TTS_MODEL) return {parameters};
  const duration_hints=[], reference_receipts=new Set();
  for (const ref of references) {
    if (!['audio','video'].includes(ref.kind) || !seedAudioUrl(ref.url)) continue;
    if (Number.isSafeInteger(ref.duration_ms) && ref.duration_ms>0) {
      duration_hints.push({kind:ref.kind,url:ref.url,duration_ms:ref.duration_ms});
    }
    if (typeof ref.duration_receipt==='string' && ref.duration_receipt) reference_receipts.add(ref.duration_receipt);
  }
  return {parameters,duration_hints,reference_receipts:[...reference_receipts]};
}

export async function readSeedAudioDuration(source,kind,signal) {
  if (!['audio','video'].includes(kind)) return null;
  const {videoMediaDuration}=await import('./video.js');
  const seconds=await videoMediaDuration(source,kind,signal);
  const ms=Math.round(seconds*1000);
  if (!Number.isSafeInteger(ms) || ms<=0) throw new Error('无法读取素材时长，请上传原文件或更换可播放的链接。');
  return ms;
}

export async function fetchSeedAudioQuote(request,{signal}={}) {
  const {quote}=await seedAudioApi('/quote',{body:request,signal});
  const units=request.parameters?.model===SEED_TTS_MODEL ? quote?.characters : quote?.estimated_duration_ms;
  if (!Number.isFinite(quote?.reserved_credits) || quote.reserved_credits<=0 ||
      !Number.isSafeInteger(units) || units<=0) {
    throw new Error('暂未取得有效的音频报价，请重新估算。');
  }
  return quote;
}
export async function seedAudioApi(path,{mode='platform',key='',endpoint='',queryTemplate='',authType='bearer',legacy=false,authHeaders={},signal,body,method=body===undefined?'GET':'POST'}={}) {
  const speech=body?.parameters?.model===SEED_TTS_MODEL;
  if (speech && mode!=='platform') throw new Error('语音合成仅支持平台积分。');
  const headers=new Headers(authHeaders);
  for (const name of ['X-Music-Api-Key','X-Music-Endpoint','X-Music-Query-Template','X-Music-Auth-Type']) headers.delete(name);
  headers.set('X-Billing-Mode',mode);
  if (mode==='own_key') {
    const connection=seedAudioServiceConfiguration({mode,key,endpoint,queryTemplate,authType,legacy});
    headers.set('X-Music-Api-Key',connection.key);
    if (!connection.legacy) {
      headers.set('X-Music-Endpoint',connection.endpoint);
      headers.set('X-Music-Auth-Type',connection.authType);
      if(connection.queryTemplate)headers.set('X-Music-Query-Template',connection.queryTemplate);
    }
  }
  if (body!==undefined) headers.set('Content-Type','application/json');
  const timeout=speech && path==='/generations' ? 600000 : 60000;
  const response=await generationFetch('/api/seed-audio'+path,{method,credentials:'include',cache:'no-store',headers,
    signal,...(body!==undefined?{body:JSON.stringify(body)}:{})},timeout);
  let data;
  try { data=await response.json(); } catch {throw Object.assign(new Error('服务响应暂时无法确认，请通过原任务编号查询。'),{status:response.status,submission_unknown:method==='POST'});}
  if (!response.ok || data.error) throw Object.assign(new Error(typeof data.error==='string'?data.error:'音频请求未完成，请稍后重试。'),
    {status:response.status,code:data.code,submission_unknown:data.submission_unknown??response.status>=500});
  return data;
}
export function seedAudioFile(file,kind,limits=fileLimits) {
  const ext='.'+String(file?.name || '').toLowerCase().split('.').at(-1);
  kind ||= Object.keys(SEED_AUDIO_FILES).find(type=>SEED_AUDIO_FILES[type].split(',').includes(ext));
  if (!Object.hasOwn(SEED_AUDIO_FILES,kind) || !SEED_AUDIO_FILES[kind].split(',').includes(ext)) throw new Error('此文件格式不适用于所选素材类型。');
  const maxBytes=limits?.[kind]??fileLimits[kind];
  if (!file.size) throw new Error('文件为空，请选择有效素材。');
  if (file.size>maxBytes) throw new Error('文件超过 '+maxBytes/mib+' MB。请压缩素材或使用公网链接。');
  const types={'.wav':'audio/wav','.mp3':'audio/mpeg','.m4a':'audio/mp4','.ogg':'audio/ogg','.flac':'audio/flac','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.gif':'image/gif','.webp':'image/webp','.mp4':'video/mp4','.mov':'video/quicktime','.webm':'video/webm','.srt':'application/x-subrip'};
  return {filename:file.name,kind,size:file.size,content_type:types[ext]};
}
export async function uploadSeedAudioReference(file,options={}) {
  const body=seedAudioFile(file,options.kind,options.config?.upload_limits);
  const ticket=await seedAudioApi('/references/uploads',{...options,body});
  const url=new URL(ticket.signed_url,globalThis.location?.href);
  const local=url.origin===globalThis.location?.origin && url.pathname.startsWith('/api/seed-audio/references/local/');
  if (url.username||url.password||(!local && (url.protocol!=='https:' || !url.pathname.startsWith('/storage/v1/object/upload/sign/')))) throw new Error('素材上传地址无效。');
  const timeout=AbortSignal.timeout(240000);
  const type=ticket.content_type || body.content_type;
  const headers={'x-upsert':'false'};
  let upload=file;
  if (local) headers['Content-Type']=type;
  else {
    upload=new FormData();
    upload.append('cacheControl','3600');
    upload.append('',file.type===type?file:file.slice(0,file.size,type),body.filename);
  }
  let res;
  try {
    res=await fetch(url.href,{method:'PUT',headers,body:upload,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
      signal:combineSignals(options.signal, timeout)});
  } catch(error) {
    if(options.signal?.aborted)throw error;
    throw new Error(timeout.aborted?'上传超时，请重试或使用公网素材链接。':'无法连接素材存储，请重试或使用公网素材链接。');
  }
  if (!res.ok) {
    let response={};
    try {response=await res.json();} catch {/* The storage gateway can return HTML. */}
    const code=Number(response.statusCode || res.status);
    const reason=String(response.code || response.error || '');
    if (code===413 || /EntityTooLarge|PayloadTooLarge|SizeLimit/i.test(reason)) throw new Error('文件超过存储上传上限。请压缩、裁剪，或使用可播放的公网链接。');
    if (code===415 || /InvalidMimeType/i.test(reason)) throw new Error('存储不接受此文件格式。请转换为素材入口标注的格式后重试。');
    if ([401,403].includes(code) || /InvalidJWT|SignatureExpired/i.test(reason)) throw new Error('上传凭证无效或已过期，请重新选择文件。');
    throw new Error('素材上传失败（HTTP '+res.status+'）。请重新选择文件，或使用公网素材链接。');
  }
  const data=await seedAudioApi('/references/complete',{...options,body:{upload_ticket:ticket.upload_ticket}});
  if (data.reference?.kind!==body.kind || !seedAudioUrl(data.reference?.url)) throw new Error('素材回执无效，请重新添加。');
  const reference={...data.reference,name:file.name};
  if (['audio','video'].includes(body.kind) && !(reference.duration_ms>0)) {
    try { reference.duration_ms=await readSeedAudioDuration(file,body.kind,options.signal); }
    catch (err) { if (options.signal?.aborted) throw err; }
  }
  return reference;
}
export function seedAudioOutputs(result={}) {
  const outputs=[];
  const add=(kind,url,label,format,trackType)=>{if(seedAudioUrl(url))outputs.push({kind,url,label,format,trackType});};
  const names={speaker:'人声',sfx:'音效',bgm:'背景音乐',composite:'混合轨'};
  for (const [index,item] of (result?.audios || []).entries()) add('audio',item.url,item.description || names[item.type] || '音轨 '+(index+1),result.output_format || 'mp3',item.type);
  add('video',result?.video_url,'配声成片','mp4');
  for (const [items,label] of [[result?.subtitles,'目标字幕'],[result?.subtitles_source,'原语言字幕']]) {
    for (const item of items || []) add('subtitle',item.url,label+' · '+String(item.format || '').toUpperCase(),item.format);
  }
  return outputs;
}
