import {IMAGE_MODEL_OPTIONS} from './provider.js';
import {AUDIO_MODELS} from './audioModels.js';
import {MUSIC_MODELS,VIDEO_MODELS} from './studioCatalog.js';

export const TEXT_MODEL_NAMES = {
  "gpt-6.3-astra": "GPT-6.3 Astra", "gpt-6.2-sol": "GPT-6.2 Sol", "deepseek-v4.1-flash": "DeepSeek 4.1 Flash",
};

export const MODEL_BADGE_GROUPS=[
  {value:'image',label:'图片模型',options:IMAGE_MODEL_OPTIONS},
  {value:'music',label:'音乐模型',options:MUSIC_MODELS.map(model=>({value:model.id,label:({suno:'Suno',flowmusic:'Flow Music'})[model.id] || model.name}))},
  {value:'video',label:'视频模型',options:VIDEO_MODELS.filter(model=>model.available).map(model=>({value:model.id,label:model.name}))},
  {value:'audio',label:'音频模型',options:AUDIO_MODELS.filter(model=>model.available).map(model=>({value:model.id,label:model.name}))},
  {value:'text',label:'文本模型',options:Object.entries(TEXT_MODEL_NAMES).map(([value,label])=>({value,label}))},
];
export const MODEL_BADGE_OPTIONS=MODEL_BADGE_GROUPS.flatMap(group=>group.options);
