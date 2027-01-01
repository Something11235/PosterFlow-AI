import {framing} from "./visualIntent.js";
import {durationSeconds,omissions,quantities} from "../productionInstructions.js";
import {pictureIntent} from "./pictureIntent.js";
import {requestedModel} from "./modelIntent.js";
import {constraints} from "./plan.js";
import {KLING45} from "../kling45.js";

// A chat response is a brief, never a graph, model payload or approval.
// Accept a simple, human-editable shot sheet. Omit model-only directives
// from the per-shot description, but keep them in the project script.
function shotSheet(text){
  const rows=[];
  const rest=text.replace(/(?:^|[\n；;。,])\s*(?:[-*#\d.]+\s*)?(?:第\s*(\d+)\s*个?(?:分镜|镜头|镜)|(?:分镜|镜头)\s*(\d+))\s*[*]*\s*(?:[|｜:：、]|(?:拍摄?|展示|呈现|是)|(?=远景|中景|近景|特写|全景|景别|航拍))\s*([^\n；;。,]+(?:,(?!\s*(?:第\s*\d+\s*个?(?:分镜|镜头|镜)|(?:分镜|镜头)\s*\d+))[^\n；;。,]*)*)/g,(_line,a,b,body)=>{
    const fields=body.replaceAll("**","").split(/[|｜]/).map(v=>v.trim()).filter(Boolean);
    const seconds=fields[0]?.match(/^(\d+)\s*(?:秒|s)$/i);
    if(seconds)fields.shift();
    if(+(a||b)!==rows.length+1||!fields.length)throw new Error("请从第 1 镜连续写明镜号和画面，每镜单独一行。");
    rows.push({description:fields[0],camera:fields.slice(1).join("，"),duration:seconds?+seconds[1]:null});
    return "\n";
  });
  return {rows,rest};
}

export function canvasBrief({goal,options={},assets=[],shots,instruction=""}){
  const script=String(goal||"").trim();
  if(!script)throw new Error("先写下想拍的内容，再搭建画布。");
  const text=quantities(script.normalize("NFKC"));
  const {rows:parsed,rest}=shotSheet(text);
  const specified=shots?.length?shots:parsed;
  const settings=options.film||{};
  const {clean,noVoice,noScore}=omissions(rest);
  const ratio=framing(clean,settings.ratio);
  const per=clean.match(/每(?:个|一)?(?:镜头|镜|段|个镜头)\s*(?:时长|为)?\s*(\d+)\s*秒/);
  const timeText=per?clean.replace(per[0],""):clean;
  const total=settings.seconds?Number(settings.seconds):durationSeconds(timeText,null);
  const stated=timeText.replace(/(?:第|上|下|每|最后|前后)\s*\d+\s*个?(?:分镜|镜头|镜)/g,"")
    .match(/(\d+(?:\.\d+)?)\s*(?:个|组|张)?\s*(?:分镜|镜头|镜)/)?.[1];
  const images=assets.filter(f=>f.assetKind==="image");
  const use=pictureIntent(script,images);
  if(use?.error)throw new Error(use.error);
  const chain=/(?:尾帧|最后一帧).{0,10}(?:续|接|下[一个1]|首帧)|(?:延续|承接|接上|提取|用上[一个1]).{0,10}尾帧|连续续拍/.test(text);
  const storyImage=/分镜图|先.{0,4}生图|先(?:生成|绘制|画).{0,6}(?:图片|画面)|逐镜生图|参考图生图/.test(clean)||!!requestedModel(text,"image")?.model;
  const onlyText=/文生视频|纯文字|纯文本|不要(?:先)?生图|不(?:用|要|需要)分镜图|跳过生图/.test(text);
  const pair=use?.mode==="ends"||/首尾帧/.test(clean);
  const multi=use?.mode==="videoReference"||/多图参考|参考多张图/.test(clean);
  const references=use?.refs||images;
  // A reply cannot silently expand a budget or drop local-only restrictions.
  // Read restrictions locally without copying the user's chat into the script.
  const policy=constraints(instruction?instruction+"\n"+script:script,options,null);
  const uploadedVideo=assets.filter(f=>f.assetKind==="video");
  const tailInput=chain&&uploadedVideo.length===1;
  const other=assets.filter(f=>f.assetKind!=="image");
  if(onlyText&&(storyImage||pair||multi||assets.length))throw new Error("文生视频只用文字，请移除制作附件或取消文生视频。");
  if(pair&&multi)throw new Error("首尾帧和多图参考不能混用，请选一种。");
  if(multi&&!references.length&&!other.length)throw new Error("请先在制作附件中添加用于多图参考的图片。");
  if(pair&&references.length&&references.length!==2)throw new Error("请指定首帧和尾帧各一张图片，也可以不带图，让画布生成两帧。");
  if(pair&&other.length||chain&&(pair||multi||other.length>1||tailInput&&images.length))throw new Error("尾帧续拍、指定首尾帧与多素材参考请分开搭建。");
  if((use||multi||pair&&references.length)&&storyImage||onlyText&&chain)
    throw new Error("本次同时要求直接使用素材和另行生图，请分别说明需要哪种方式。");
  if(other.length&&storyImage)throw new Error("生图只支持图片参考。请移除音视频附件，或让视频节点直接使用素材。");
  const direct=!!assets.length&&!storyImage;
  if(policy.uploadsOnly&&!direct)throw new Error("已选择只用提供的素材，请添加图片或视频并取消另行生图。");
  const inferred=per?Number(per[1]):5;
  const sequence=specified.length?null:sceneSequence(rest);
  const count=Number(settings.count??stated??(specified.length||sequence?.scenes.length||(
    !total||direct||pair||onlyText?1:Math.max(1,Math.round(total/inferred)))));
  if(!Number.isInteger(count)||count<1||count>24)throw new Error("每次可搭建 1 至 24 个镜头，请分段搭建长片。");
  if((specified.length&&specified.length!==count)||(sequence&&sequence.scenes.length!==count))throw new Error("镜头数量与逐镜内容不一致，请核对镜号。");
  for(const m of text.matchAll(/第\s*(\d+)\s*个?(?:镜头|分镜|镜)/g)){
    if(+m[1]<1||+m[1]>count)throw new Error("第 "+m[1]+" 镜超出了本次镜头数。");
  }
  const fixed=Array.from({length:count},(_,i)=>specified[i]?.duration??(per?inferred:null));
  const seconds=total??fixed.reduce((sum,t)=>sum+(t??5),0);
  if(!Number.isInteger(seconds)||seconds<=0||seconds>count*60||fixed.some(t=>t!==null&&(!Number.isInteger(t)||t<1)))
    throw new Error("请填写有效的整秒时长，或增加镜头数。");
  const mode=onlyText?"text":direct?"direct":"illustrate";
  const sound=(noVoice&&noScore||/静音|无声视频|关闭声音/.test(text))?false:/原生音频|同步生成声音|有声视频/.test(text)?true:null;
  const imageSize=clean.match(/(?:生图|图片|分镜图|出图)(?:(?!视频|短片)[^\n,。]){0,14}?(1k|2k|4k)\b|\b(1k|2k)\b/i);
  const motion=imageSize?clean.replace(imageSize[0],""):clean;
  return {script,text,rest,ratio,mode,pair,multi,chain,tailInput,images:references,sequence,
    assets:pair||use?[...references,...other]:assets,shots:specified,count,seconds,fixed,requestedSeconds:total!==null,
    countPinned:!!(settings.count||stated||specified.length||sequence?.scenes.length),
    maxUnits:policy.onlyPlan?0:policy.budget,allowCustom:!policy.onlyPlan&&policy.allowCustom,sound,
    resolution:motion.match(/(?:^|[^a-z0-9])(360p|480p|540p|720p|1080p|2160p|4k)(?![a-z0-9])/i)?.[1]?.toLowerCase().replace("2160p","4k"),
    imageResolution:imageSize?.slice(1).find(Boolean)?.toUpperCase()};
}

export function inputMode(brief,index,model){
  if(brief.chain&&(index||brief.tailInput))return "animate";
  if(brief.pair)return "ends";
  if(brief.mode==="text")return "movie";
  if(brief.mode==="illustrate")return "animate";
  if(brief.multi||brief.assets.some(f=>f.assetKind!=="image"))return "videoReference";
  if(brief.images.length===2&&model===KLING45)return "ends";
  return brief.images.length>1?"videoReference":"animate";
}

const beats=[
  ["开场","交代地点、时间和主体位置，建立整体氛围","广角全景缓慢推近"],
  ["出现","主体进入画面，背景让出视觉焦点","中景侧向跟随"],
  ["细节","聚焦最能体现质感的局部，捕捉细微变化","微距特写，轻微移焦"],
  ["动作","展示主体与环境的互动，动作清晰连贯","低机位稳定跟拍"],
  ["转折","通过景别变化呈现动作的结果","从侧后方小幅绕拍"],
  ["收束","主体回到画面重心，末尾自然停留","缓慢拉远，最后定格"],
];
// Keep the full brief in the script. Don't repeat routing, pricing or
// camera setup instructions in every prompt submitted to a media model.
function visualText(text){
  return text.split(/[，,。；;\n]/).map(t=>t.trim()
    .replace(/^【制作要求】\s*/,"")
    .replace(/^(?:请|帮我|给我)?(?:用|使用|选择|指定|采用)\s*([^\n,。]{1,55}?)(?=做|拍|制作|生成)/i,
      (part,name)=>requestedModel(name,"video",null,null,true)?.model||requestedModel(name,"image",null,null,true)?.model?"":part)
    .replace(/^(?:请|帮我|给我|我想要?|想要?|自动|在|(?:用|上|打开)?(?:AI\s*)?(?:创作)?画布上?|搭建?|搭好|新建|创建|建好|制作|做|生成|设计|拍|首尾帧|视频节点(?:并连线)?|文生视频|一?[个支条张部]|一?[段份套]|(?:共|总长|总时长|时长|每镜)?\s*\d+\s*(?:秒|分钟|个?镜头?|个?分镜|[sS]\b)的?|横[屏版]|竖[屏版]|\s)+/i,"").trim()
  ).filter(t=>t&&!/^(?:模型|(?:第\d+镜头?)?(?:视频|生图|分镜图|图片)?(?:用|使用|指定)\s*(?:GPT|Seedance|可灵|Kling|Wan|即梦|Flux|MJ|Gemini|香蕉|模型|万相)|(?:视频|生图|图片|分镜图)?\s*(?:\d+[pk]|\d+:\d+)$|(?:预算|最多花|我确认|等我确认|顺序为|上一?1镜尾帧|图[一两二三四五六七八九十\d]+(?:作|做|为|当)))/i.test(t)
    &&!requestedModel(t,"video",null,null,true)?.model&&!requestedModel(t,"image",null,null,true)?.model).join("，");
}

function sceneSequence(text){
  if(!/先拍|先看|先是|首先/.test(text))return null;
  const parts=text.split(/(?:[,。，；;\n]\s*)?(?:首先(?:拍|展示)?|先是|先拍|先看|接着(?:拍|展示)?|然后(?:拍|展示)?|再拍|再看|最后(?:是|拍|展示)?)(?![1一]镜)/).map(visualText);
  return parts.length>=3&&parts.slice(1).every(Boolean)?{general:parts[0],scenes:parts.slice(1)}:null;
}

export function scenePlan(brief){
  return brief.sequence||{general:visualText(brief.rest),scenes:[]};
}
export function shotPrompts(brief,durations,{general,scenes}=scenePlan(brief)){
  return durations.map((duration,i)=>{
    const row=brief.shots[i];
    const [title,action,camera]=beats[brief.count===1?0:i===brief.count-1?5:i===0?0:1+(i-1)%4];
    const scene=row?.description||scenes[i];
    const description=scene||(brief.count===1?"主体清晰入画，动作自然展开，结尾稳定停留":action);
    const subject=[general,brief.ratio&&brief.ratio+" 画幅"].filter(Boolean).join("，");
    const base=[subject,brief.count>1&&"保持主体外观、色彩和光线一致"].filter(Boolean).join("。");
    const short=scene?.split(/[，,。；;、]/)[0].slice(0,9);
    return {duration,ratio:brief.ratio,title:row?.title||String(i+1).padStart(2,"0")+" · "+(short||(brief.count===1?"主镜头":title)),
      description,camera:row?.camera||camera,
      imagePrompt:row?.imagePrompt||[base,"表现本镜动作开始前的瞬间，构图为动作留出空间。"].filter(Boolean).join("。"),
      videoPrompt:row?.videoPrompt||[base,(duration?duration+" 秒内":"")+"完成本镜动作，过渡自然，无突兀切换。"].filter(Boolean).join("。")};
  });
}
