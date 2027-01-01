import {musicVersions} from "./serviceChoices.js";
import {listAvailableVoices} from "./voices.js";
import {defaultSeedAudio,buildSeedAudioRequest,fetchSeedAudioQuote} from "../seedAudio.js";

export function musicFields(item,goal,values){
  const versions=musicVersions(item.model);
  const specified=goal.match(/\bv\d(?:\.\d)?(?:_?(?:ALL|PLUS))?\b/i)?.[0];
  const version=values.version||versions.find(v=>String(v).toLowerCase()===specified?.toLowerCase())||versions[0];
  if(!versions.includes(version))throw new Error("请选择该模型支持的音乐版本。");
  if(specified&&!values.version&&!versions.some(v=>String(v).toLowerCase()===specified.toLowerCase()))
    throw Object.assign(new Error("这个版本当前不可用，请重新选择。"),{choice:{kind:"version",values:versions}});
  const instrumental=values.instrumental??(/纯音乐|伴奏|无人声|不要人声|背景音乐|配乐/.test(goal)?"yes":/歌|人声|演唱|唱一/.test(goal)?"no":"yes");
  Object.assign(item.params,{version,instrumental:instrumental==="yes"});
  return [{kind:"version",title:"版本",current:version,values:versions},
    {kind:"instrumental",title:"演唱",current:instrumental,values:[{value:"yes",label:"纯音乐"},{value:"no",label:"带人声"}]}];
}
const modes={speech:"tts",voice:"text",personalVoice:"reference",photoSound:"reference",soundReference:"reference",
  dub:"dubbing",sound:"reference",separate:"separate"};
export async function audioFields(item,task,values,config,signal,services={}){
  const mode=modes[item.tool];
  const seed=defaultSeedAudio(mode,item.model);
  const fields=[],params=item.params;
  if(mode==="tts"){
    const choices=(config.tts_voices||[]).filter(v=>v.id).map(v=>({value:v.id,label:v.displayName||v.name||v.id}));
    const pick=choices.find(o=>o.value===values.voice)||choices.find(o=>task.goal.includes(o.label))||choices[0];
    if(!pick||values.voice&&pick.value!==values.voice)throw new Error("没有找到选定的系统音色，请重新选择。");
    const speed=Number(values.speed||task.goal.match(/(\d+(?:\.\d+)?)\s*倍(?:速)?/)?.[1]||1);
    if(speed<0.5||speed>2||!Number.isFinite(speed))throw new Error("语速范围是 0.5 到 2 倍。");
    Object.assign(params,{voice:pick.value,speed});
    fields.push({kind:"voice",title:"系统音色",current:pick.value,values:choices},
      {kind:"speed",title:"语速",current:speed,values:[...new Set([.5,.8,1,1.2,1.5,2,speed])].sort((a,b)=>a-b).map(value=>({value,label:value+" 倍"}))});
    Object.assign(seed,{voice_id:pick.value,speed});
  }
  if(item.tool==="personalVoice"){
    const {voices}=await (services.voices||listAvailableVoices)({mode:"platform",signal});
    const voice=voices.find(v=>v.grant===values.voiceGrant);
    const choices=voices.map((v,i)=>({value:v.grant,label:v.description||"个人音色 "+(i+1)}));
    if(!choices.length)throw new Error("还没有可用的授权个人音色，请先在音频创作中添加。");
    if(!voice)throw Object.assign(new Error("请选择本次已获授权的个人音色。"),{choice:{kind:"voiceGrant",values:choices}});
    params.voiceGrant=voice.grant;
    params.voicePage=1;
    seed.voices=[voice];
    fields.push({kind:"voiceGrant",title:"个人音色",current:voice.grant,values:choices});
  }
  if(mode==="dubbing"){
    const langs=[["zh","中文"],["en","英语"],["ja","日语"],["ko","韩语"]];
    const current=values.language||langs.find(([,label])=>task.goal.includes(label))?.[0]||"zh";
    params.language=current;seed.target_language=current;seed.include=["video_url","subtitles.srt"];
    fields.push({kind:"language",title:"目标语言",current,values:langs.map(([value,label])=>({value,label}))});
  }
  const refs=item.refs.map((id,i)=>{
    const a=task.assets.find(f=>f.id===id);
    if(!a)throw new Error("请重新选择本次制作附件。");
    return {kind:a.kind==="srt"?"subtitle":a.kind,url:"https://canvas.invalid/input-"+i,duration_ms:a.duration_ms};
  });
  // Same read-only quote as the audio workspace, without uploading files.
  const request=buildSeedAudioRequest({...seed,prompt:params.prompt},refs,{forQuote:true});
  const quote=await (services.quote||fetchSeedAudioQuote)(request,{signal});
  return {fields,charge:quote.reserved_credits};
}
