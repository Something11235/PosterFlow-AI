import {seedAudioApi} from "../seedAudio.js";
import {digest} from "../motion/store.js";

export async function listAvailableVoices(options,page=1){
  if(!Number.isInteger(page)||page<1||page>100000)throw new Error("音色页码无效。");
  const response=await seedAudioApi("/voices?page="+page+"&page_size=20",options);
  const all=response.voices||[];
  const voices=await Promise.all(all.filter(v=>v.status==="active"&&/^voice-[a-zA-Z0-9_-]{1,160}$/.test(v.id)&&
    v.reference==="file://"+v.id).map(async v=>({...v,grant:await digest(v.reference)})));
  return {voices,page,more:Number.isFinite(response.total)?page*20<response.total:all.length===20};
}
export async function chosenVoice(options,params){
  if(!params.rights||!params.voiceGrant)throw new Error("请确认有权在本次任务使用该音色。");
  const {voices}=await listAvailableVoices(options,params.voicePage);
  const choice=voices.find(v=>v.grant===params.voiceGrant);
  if(!choice)throw new Error("音色已失效、不可用或列表有变化，请重新选择并授权。");
  return choice.reference;
}
