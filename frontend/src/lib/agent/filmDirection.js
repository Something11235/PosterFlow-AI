import {omissions} from "../productionInstructions.js";
import {parseFilmScript} from "./filmPrompts.js";

// Only seven typed creative choices can come from the model. It cannot add
// tools, change providers, include files, grant permissions or expand a budget.
const flags=["voice","captions","music","effects"];
const fields=["count","seconds","ratio",...flags];
export function directionLocks(goal,assets){
  const {clean,noVoice,noCaptions,noScore}=omissions(goal);
  const lock={};
  if(noVoice)lock.voice=false;
  else if(/配音|旁白|解说|朗读|人声/.test(clean))lock.voice=true;
  if(noCaptions)lock.captions=false;
  else if(/字幕/.test(clean))lock.captions=true;
  if(noScore)lock.music=false;
  else if(assets.some(a=>a.kind==="audio")||/配乐|背景音乐|BGM/i.test(clean))lock.music=true;
  if(noScore||/(?:请勿|禁止|无需|不要|不用|不必|不加|去掉|关闭|无)(?:添加|加|任何|额外)?音效/.test(goal))lock.effects=false;
  else if(/音效|拟音/.test(clean))lock.effects=true;
  return lock;
}

export function directionHint({menu,locks}){
  const choices=menu.map(([count,seconds,ratio])=>count+"/"+seconds+"/"+ratio).join("、");
  return [
    "你是短片导演。请决定合适的制作参数，同时写出完整的短片分镜剧本。根据题材、叙事节奏、发布场景和受众选择镜头数、时长、画幅与声音。尊重用户写明的限制，镜头足够讲清楚即可。",
    "从下列可行组合中选择一组，格式为镜头数/总秒数/画幅："+choices+"。以下字段已指定，不可更改："+JSON.stringify(locks)+"。",
    '只输出 JSON。结构为 {"direction":{"count":整数,"seconds":整数,"ratio":"画幅","voice":布尔值,"captions":布尔值,"music":布尔值,"effects":布尔值},"style":"全片视觉设定","shots":[{"title":"短标题","description":"起始画面和动作","camera":"景别和运镜","narration":"旁白或字幕"}]}。',
    "voice 是旁白，captions 是字幕，music 是配乐，effects 是音效。四项分别填 true 或 false。任一旁白或字幕开启时每镜写一句文案，含标点最多 floor(seconds*4/count) 个字且不超过 160 字，否则 narration 填空字符串。",
    "按时间顺序写恰好 count 镜。每镜只写连续动作，明确主体、构图、动作终点和衔接。style 统一主体外观、产品细节、场景、色彩与光线。不可捏造产品数据。title 最多 60 字，style、description、camera 各不超过 600 字且非空。不要添加其他字段或代码围栏。"
  ].join("\n");
}

export function parseDirection(value,requirements){
  const d=value?.direction;
  if(!d||typeof d!=="object"||Object.keys(value).length!==3||Object.keys(d).length!==fields.length||
    !Number.isInteger(d.count)||d.count<1||d.count>10||!Number.isInteger(d.seconds)||d.seconds<5||d.seconds>120||
    !["16:9","9:16"].includes(d.ratio)||flags.some(k=>typeof d[k]!=="boolean"))
    throw new Error("AI 返回的制作参数不完整，已停止后续生成。");
  if(requirements&&(!requirements.menu.some(([n,s,r])=>n===d.count&&s===d.seconds&&r===d.ratio)||
    Object.entries(requirements.locks).some(([k,v])=>d[k]!==v)))
    throw new Error("AI 分镜不符合你指定的参数或可用模型限制，未提交生图和视频。");
  const board=parseFilmScript({style:value.style,shots:value.shots},{
    filmCount:d.count,seconds:d.seconds,filmVoice:d.voice,filmCaptions:d.captions
  });
  return {direction:Object.fromEntries(fields.map(k=>[k,d[k]])),...board};
}
