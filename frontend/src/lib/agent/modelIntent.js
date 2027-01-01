import {MODEL_BADGE_GROUPS} from "../modelBadgeCatalog.js";
import {SEED_TTS_MODEL} from "../audioModels.js";
import {quantities} from "../productionInstructions.js";

// Only aliases point to IDs. The live selection lists determine what exists.
const aliases={
  "gpt-6.3-astra":["Astra","6.3 Astra","GPT 6.3"],
  "gpt-6.2-sol":["Sol","6.2 Sol","GPT 6.2"],
  "claude-opus-5-6":["Opus 5.6","Claude 5.6","Claude 5.6 Opus"],
  "deepseek-v4.1-flash":["DeepSeek 4.1","DeepSeek V4.1","深度求索4.1","深度求索4.1 Flash"],
  "gemini-nano-banana-3":["香蕉3","纳米香蕉3","Banana 3"],
  "gemini-nano-banana-2.1":["香蕉2.1","纳米香蕉2.1","Banana 2.1"],
  "seedream-5-5":["即梦5.5"],
  "seedream-5-0-pro":["即梦5.0 Pro"],
  "seedream-5-0-flash":["即梦5.0 Flash"],
  "midjourney-v9":["MJ V9","MJ 9","Midjourney 9"],
  "midjourney-v8.2":["MJ 8.2","MJ V8.2","Midjourney 8.2"],
  "midjourney-niji-8":["MJ Niji 8","Niji 8"],
  "kling-v4.5-preview":["可灵4.5","可灵4.5预览版","可灵4.5 Preview","Kling 4.5","Kling V4.5"],
  "wan3.0-video":["万相3.0","通义万相3.0"],
  "flux-3-video":["Flux 3"],
  "gemini-omni-1.1-flash":["Omni 1.1 Flash","Omni"],
  "doubao-seed-tts-3.0":["豆包 TTS 3.0","豆包 Seed TTS 3.0","Seed TTS","Seed TTS 3","豆包语音3.0"],
  "seed-audio-1.5":["豆包 Seed Audio 1.5","Seed Audio","豆包音频1.5"],
};
const compact=s=>s.normalize("NFKC").toLowerCase().replace(/[\s._·()-]/g,"").replace(/(?<=\d)点(?=\d)/g,"");
const names=new Map();
const family=runner=>runner==="tts"?"audio":runner;
for(const group of MODEL_BADGE_GROUPS){
  if(group.value==="music")continue;
  for(const {value:model,label} of group.options){
    const runner=group.value==="text"?"chat":model===SEED_TTS_MODEL?"tts":group.value;
    const variants=[model,label,label.replace(/^（.+?）/,""),...(aliases[model]||[])];
    if(model.startsWith("gpt-image-"))variants.push(label.replace("GPT Image ",""));
    if(model.startsWith("seedance-")){
      for(const prefix of ["即梦","豆包","即梦视频"])variants.push(label.replace("Seedance ",prefix));
      variants.push(label.replace("Flash","闪电版").replace("Fast","快速版").replace("Mini","迷你版"));
    }
    for(const name of variants)names.set(compact(name),{model,label,runner});
  }
}
export function productionModelLabel(model){
  return names.get(compact(model))?.label||model;
}

// Help questions can mention models without requesting a paid operation.
// Match longer names first, so e.g. a Flash variant is not counted twice.
function mentionedModels(text, choices) {
  let remaining=compact(text);
  const found=new Map();
  for(const [key,choice] of choices){
    if(!remaining.includes(key))continue;
    found.set(choice.model,choice);
    remaining=remaining.replaceAll(key," ");
    if(found.size>=3)break;
  }
  return [...found.values()];
}
const videoNames=[...names].filter(([key,c])=>c.runner==="video" && key!=="omni").sort((a,b)=>b[0].length-a[0].length);
const imageNames=[...names].filter(([,choice])=>choice.runner==="image").sort((a,b)=>b[0].length-a[0].length);
export const mentionedVideoModels=text=>mentionedModels(text,videoNames);
export const mentionedImageModels=text=>mentionedModels(text,imageNames);

// A family without a version is not an instruction to use the first model.
const families={
  image:["GPT Image","GPT Image 2.5","GPT Image 2.6","Flare","Sunburst","Nano Banana","Banana","纳米香蕉","香蕉","Seedream","即梦","Midjourney","MJ","Niji","Grok","Grok Imagine","Seedream 5.0","即梦5.0"],
  video:["Seedance","Kling","可灵","Wan","通义万相","MiniMax","Flux","Omni","Muse Video"],
  chat:["GPT","Claude","DeepSeek","Opus"],
};
for(const [runner,list] of Object.entries(families))for(const name of list){
  if(!names.has(compact(name)))names.set(compact(name),{runner});
}
const keys=[...names.keys()].sort((a,b)=>b.length-a.length).map(n=>n.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"));
const named=new RegExp("(?<![a-z0-9])(?:"+keys.join("|")+")(?![a-z0-9])","g");
const roles={
  video:"图生视频|文生视频|图片转视频|图转视频|视频|短片|动画|成片",
  image:"分镜图|生图|出图|画图|绘图|图片|图像|海报|画面|插画|图(?=用|选)",
  audio:"语音合成|音频|配音|旁白|朗读|配声|声音|tts",
  chat:"分镜脚本|分镜剧本|拆镜|分镜(?!图)|脚本|剧本|文案|提示词|对话|文本|文字|编剧",
};
const use="指定(?:使用|为)?|选择|选用|采用|调用|使用|改成|改为|换成|换为|交给|而是|由|让|选|用";
const action="(?:模型|来|去|帮我|负责|进行|生成|写|画|绘制|制作|做|出|拍|设计|编写|完成|跑|给我|一个|个){0,5}";
const roleLabel={image:"图片",video:"视频",audio:"配音",chat:"文本"};
const stages=Object.entries(roles).map(([key,role])=>({
  key,
  before:new RegExp("(?:"+role+")(?:生成|创作)?(?:模型|服务)?(?:都|请|只|统一|改|就|想|要|全部|必须){0,5}(?:"+use+"|是|为|:)?[:=]?$"),
  after:new RegExp("^"+action+"(?:"+role+")(?!(?:模型)?(?:"+use+"|:))"),
  request:new RegExp("(?:"+use+")[:=]?(.{1,48}?)"+action+"(?:"+role+")"),
  assignment:new RegExp("(?:"+role+")(?:模型)?(?:指定|采用|使用|选择|改用|用|选|为|是|:|=)[:=]?(.{1,48})$"),
}));
const trigger=new RegExp("(?:"+use+"|模型(?:是|为|:|=))[:=]?$");
const ignore=/对比|比较|区别|哪个好|哪个更|选哪个好|能否|能不能|可不可以|支持吗|怎么样|是否|如何|为什么|怎么用|介绍一下|讨论|提到|提及|聊聊|举例|了解一下|之前用|曾经用|以前用|上次用|(?:吗|呢|么|\?)$/;
const negative=/(?:不要|不用|禁止|不想|不能|不许|不再|不必|不需要|无需|别|不是|而非|请勿|避免|排除|除了|拒绝|不选|不采用)(?:再|指定|选|选择|换成|用|使用|让|采用|调用|给我|:|是)*$/;
const mediaLabel=runner=>roleLabel[family(runner)];
const unclear=runner=>({error:"请为"+mediaLabel(runner)+"指定站内可用模型的完整名称和版本，或在方案中手动选择。"});

// Ordinals refer to the displayed model catalog, never the first substring
// match in the aliases map. A precise name later in the brief takes precedence.
function ordinal(clause,kind,implicitImage=false){
  if(kind!=="image"&&kind!=="video")return null;
  const label=kind==="image"?"(?:生图|画图|出图|绘图|图像|图片)":"(?:视频|生视频|图生视频)";
  const qualifier="(?:(?:网站|站内|本站|平台|当前|可用|的|中|里|模型|列表|顺序|默认|显示|排名|菜单|选项|上|面|下拉|中排在)|"+label+"){0,14}";
  const before=new RegExp("(?:"+use+")"+qualifier+"第([零〇一二两三四五六七八九十\\d]{1,4})(?:个|款|项|位|种)?"+qualifier);
  const m=before.exec(clause);
  if(!m||!/(?:模型|列表|选项)/.test(m[0])||negative.test(clause.slice(0,m.index)))return null;
  const namedKind=new RegExp(label);
  if(!implicitImage&&!namedKind.test(m[0])&&!namedKind.test(clause.slice(0,m.index))&&!namedKind.test(clause.slice(m.index+m[0].length)))return null;
  const index=Number(quantities(m[1]+"张").slice(0,-1))-1;
  const opt=MODEL_BADGE_GROUPS.find(g=>g.value===kind)?.options[index];
  return {...(opt?{model:opt.value,label:opt.label,runner:kind}:unclear(kind)),ordinal:true};
}

function detect(clause,runner,standalone=false,implicitImage=false){
  if(ignore.test(clause))return [];
  const found=[...clause.matchAll(named)],results=[];
  const kind=family(runner);
  if(!found.length){
    const order=ordinal(clause,kind,implicitImage);
    if(order)return [order];
    if(kind==="image"&&/(?:指定|选用|使用|选择|用|改成|改为|图片模型是|生图模型是)(?:gpt)?image(?:\d+(?:flare|sunburst)?)?(?:模型|来画|画图|生图|生成图片|画|生成|绘制|做图|$)/i.test(clause)&&
      !/(?:不要|不用|禁止|不许|别|避免)(?:选|使用|用)?(?:gpt)?image/.test(clause))return [{...unclear(runner),family:"image"}];
  }
  if(!found.length&&kind==="image"&&standalone&&
    /(?:指定|选择|使用|选用|用|换成|改用)[a-z0-9\u4e00-\u9fff]{1,42}模型(?:画|出|生图|进行|$)/i.test(clause)&&
    !/(?:不要|不用|不想|不许|别|无需|任意|自动|你来|你选|你定|合适|适合|默认|平台|随便|选择一个|可用|站内|推荐|免费)/.test(clause))return [unclear(runner)];
  let active=false,excluded=false;
  for(const match of found){
    const end=match.index+match[0].length;
    const before=clause.slice(Math.max(0,match.index-32),match.index),after=clause.slice(end,end+32);
    const source=names.get(match[0]);
    const prefix=stages.find(s=>s.before.test(before)),suffix=stages.find(s=>s.after.test(after));
    const role=suffix?.key||prefix?.key;
    const linked=/(?:或|或者|还是|和|跟|与|、|\+|\/)$/.test(before);
    excluded=linked&&excluded||negative.test(before)||/^(?:以外|之外|不用|不要|不选|不行|不考虑|不适合|是什么|的区别)/.test(after);
    if(excluded&&family(source.runner)===kind)results.push({exclude:source.model||true});
    active=!excluded&&(trigger.test(before)||linked&&active||!!role||standalone&&!before&&!after);
    if(!active)continue;
    if(role&&role!==family(source.runner)){
      if(role===kind)results.push(unclear(runner));
      continue;
    }
    if(family(source.runner)!==kind)continue;
    const alternatives=/^(?:或|或者|还是|\/|、)(?:[a-z0-9]|即梦|可灵)/.test(after);
    results.push(source.model&&!alternatives?source:!source.model&&kind==="image"&&!alternatives?
      {...unclear(runner),family:match[0]}:unclear(runner));
  }
  if(found.length||results.length)return results;
  // Detect an explicit unsupported model name. Ordinary assets and descriptions
  // such as “用产品参考图生成视频” are not service selections.
  const stage=stages.find(s=>s.key===kind);
  const value=stage.request.exec(clause)?.[1]||stage.assignment.exec(clause)?.[1];
  if(!value||negative.test(clause.slice(0,clause.indexOf(value)))||stage.before.test(value)||
    /参考|素材|照片|原图|图片|附件|音色|工具|平台|版块|板块|功能|自动|默认|随便|自带|脚本|分镜|产品|文字|提示词|提供|上传|自己的|^ai(?![a-z0-9])|^agent|给我|帮我|一个|我的|^模型$|色$|风格|写实|插画|画面|背景|场景|海边|动物|人物|角色|形象|素材库/.test(value))return [];
  return /[a-z]/.test(value)||/模型|指定/.test(clause)||/^[\u4e00-\u9fff]{2,4}\d*$/.test(value)?[unclear(runner)]:[];
}

export function requestedModel(goal,runner,shot=null,shotCount,selection=false){
  if(!goal||!Object.hasOwn(roles,family(runner)))return null;
  const global=[],specific=[];
  const text=quantities(String(goal).normalize("NFKC").replace(/首镜|开场镜头/g,"第1镜").replace(/最后一(?:个)?镜头?|尾镜/g,shotCount?"第"+shotCount+"镜":"第0镜").replace(/(?:镜头|分镜)([一二两三四五六七八九十]{1,3})(?=\s*(?:用|使用|改用|:))/g,"第$1镜")).replace(/【[^】]{1,200}】|《[^》]{1,200}》/g,"");
  const implicitImage=runner==="image"&&/(?:画|插画|图片|图像|壁纸|海报|头像|生图|出图)/.test(text)&&!/视频|配音|歌|对话|文本|语言模型|文案模型|分镜/.test(text);
  for(const part of text.split(/[\n,;。!]|(?=第\s*\d+\s*个?(?:分镜|镜头|镜))/)){
    const clause=compact(part).replace(/["“”‘’「」『』]/g,"");
    const group=/第?\d+(?:、|到|至|-)\d+个?(?:分镜|镜头|镜)/.test(part.replace(/\s/g,""));
    const marker=clause.match(/第(\d+)个?(?:分镜|镜头|镜)|(?:镜头|分镜)(\d+)(?![\d秒])/);
    if(!group&&marker&&Number(marker[1]||marker[2])!==shot)continue;
    const rest=marker?clause.replace(marker[0],""):clause;
    for(const phrase of rest.split(/(?:再|然后|最后|并且|接着)(?=用|使用|选用)/)){
      const choices=detect(phrase,runner,selection,implicitImage);
      if(group&&choices.length)return {error:"请把多个镜头的模型分开写，例如「第一镜用可灵 4.5，第二镜用 Seedance 2.6」。"};
      (marker?specific:global).push(...choices);
    }
  }
  const matches=(specific.some(c=>!c.exclude)?specific:global).filter(c=>!c.exclude);
  const explicit=matches.filter(c=>c.model&&!c.ordinal);
  const candidates=explicit.length?matches.filter(c=>!c.ordinal&&(!c.family||
    !explicit.some(p=>compact(p.label).includes(c.family)||compact(p.model).includes(c.family)))):matches;
  if(!candidates.length){
    const exclude=[...global,...specific].map(c=>c.exclude).filter(Boolean);
    if(selection&&exclude.includes(true))return unclear(runner);
    return selection&&exclude.length?{exclude}:null;
  }
  const error=candidates.find(c=>c.error);
  if(error)return error;
  if(new Set(candidates.map(c=>c.model)).size>1)return {error:"同一"+mediaLabel(runner)+"步骤指定了多个模型，请只选一个或分别写明镜号。"};
  const candidate=candidates[0];
  if([...global,...specific].some(c=>c.exclude===true||c.exclude===candidate.model))
    return {error:"本次"+mediaLabel(runner)+"模型要求包含相互冲突的选择和排除条件，请核对后再试。"};
  return candidate.runner===runner?{model:candidate.model,label:candidate.label}:null;
}
