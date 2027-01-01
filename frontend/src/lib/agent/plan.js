import {asksForImage} from "./visualIntent.js";
import {pictureIntent} from "./pictureIntent.js";
import {requestedModel} from "./modelIntent.js";
import {addShotFilm,wantsShotFilm,filmLabel,narrationTool} from "./filmPlan.js";
import {toolFor,units,assertGraph,MAX_STEPS} from "./catalog.js";
import {referenceLinks} from "../webReference.js";
import {CINEMATIC_PRESET} from "../cinematicPreset.js";
import {durationSeconds,omissions,quantities} from "../productionInstructions.js";

const count=(text,re,fallback,max)=>{
  const value=quantities(text).match(re)?.[1];
  if(!value)return fallback;
  const n=Number(value);
  if(!Number.isInteger(n)||n<1||n>max)throw new Error("请把数量调整到 1 至 "+max+" 之间。");
  return n;
};
export function scopeFlags(goal,opts={}){
  const onlyPlan=/(?:只|仅)(?:要|想要|做|写|给|出|用|需)?(?:一份)?(?:方案|提纲|大纲|脚本|计划|文案)|先(?:做|写)?(?:提纲|大纲)|不(?:要|用)?(?:实际)?生成(?:任何)?媒体/.test(goal);
  const uploadsOnly=/(?:只|仅)(?:能|许|限)?(?:使用|用|采用)?(?:我|用户)?(?:已)?(?:上传|提供|给的|现有)/.test(goal)||!!opts.uploadsOnly;
  const {noVoice,noScore}=omissions(goal);
  const free=/(?:只|仅)(?:用|使用)?本机|不要付费|免费完成|不(?:花|扣|用)(?:平台)?积分|不联网/.test(goal);
  return {onlyPlan,free,uploadsOnly,noVoice,noScore};
}
export function constraints(goal,opts={},defaultBudget=0){
  const {onlyPlan,free,uploadsOnly,noVoice,noScore}=scopeFlags(goal,opts);
  const caps=[];
  if(opts.budget!==undefined&&opts.budget!==null&&opts.budget!=="")caps.push(units(opts.budget));
  const terms=quantities(goal);
  for(const match of terms.matchAll(/(?:最多(?:只)?(?:使用|花费|消耗|扣除|支付|用|花|扣)?|上限|预算(?:控制在)?|不超过|不高于|不多于|限额|不得超过|不能超过|不要超过)[约是为不超出：:\s]*(\d+(?:\.\d+)?)\s*个?积分/g))
    caps.push(units(match[1]));
  for(const match of terms.matchAll(/积分(?:上限|预算|限额|最多|不得超过|不超(?:过)?)[约是为：:\s]*(\d+(?:\.\d+)?)/g))
    caps.push(units(match[1]));
  const budget=free?0:caps.length?Math.min(...caps):defaultBudget;
  return {onlyPlan,uploadsOnly,noVoice,noScore,free,budget,
    allowCustom:!free&&!!opts.allowCustom,allowWeb:!free&&!!opts.allowWeb};
}
const id=()=>crypto.randomUUID();
export function createStep(tool,params={},deps=[],refs=[],reason="按本次要求加入",settings={}){
  const spec=toolFor(tool);
  return {id:id(),rid:id(),tool,toolVersion:spec.version,params,reason,label:filmLabel(tool,params,spec.name),
    deps:[...new Set(deps.filter(Boolean))],refs:[...new Set(refs)],status:"ready",locked:false,
    outputs:[],note:"",source:spec.local?"local":spec.paid?settings.source||"platform":"public",
    model:spec.paid?settings.model||"":"",limit:spec.paid&&settings.source!=="own_key"?settings.limit||0:0};
}
export function permits(policy,tool){
  const meta=toolFor(tool);
  if(policy.onlyPlan&&!["web","extract","brief","copy","outline","library","recipe","plan","write","search","role","dialogue","pptCoach","pptOutline","canvasPrompt"].includes(tool))return false;
  if(policy.uploadsOnly&&["movie","animate","ends","videoReference","videoEdit","extend","draft","finalVideo","continueVideo","generate","reference","inpaint","compare","mjVariation","mjReroll","mjUpscale","mjCreative","song","inspo","adapt","score","foley","search","web"].includes(tool))return false;
  if(policy.noVoice&&["speech","voice","personalVoice","soundReference","dub"].includes(tool))return false;
  if(policy.noScore&&["score","foley","song","adapt","inspo","sound","photoSound"].includes(tool))return false;
  return !(policy.free&&!meta.local);
}
export function planGoal(goal,assets=[],opts={}){
  goal=goal.trim();
  if(!goal||goal.length>6000)throw new Error("请用 1 至 6000 字描述想要的作品。");
  const policy=constraints(goal,opts),steps=[],questions=[],urls=referenceLinks(goal);
  const {clean,noCaptions}=omissions(goal.replace(/https?:\/\/[^\s<>，。；、）)]+/ig,""));
  const have=kind=>assets.some(a=>a.kind===kind);
  const files=(...kinds)=>assets.filter(a=>!kinds.length||kinds.includes(a.kind)).map(a=>a.id);
  const refImages=files("image"),audio=files("audio"),clips=files("video");
  const add=(name,params,deps,refs,reason)=>{
    if(!permits(policy,name))return;
    if(name==="personalVoice"&&requestedModel(goal,"tts",params.filmShot)?.model)questions.push("个人音色需要 Seed Audio，系统朗读音色请使用 Seed TTS。");
    const {runner}=toolFor(name);
    const choices=opts.services?.[runner]||{};
    const intent=["search","compare"].includes(name)?null:requestedModel(goal,runner,params.filmShot,params.filmCount);
    if(intent?.error&&!questions.includes(intent.error))questions.push(intent.error);
    const step=createStep(name,params,deps,refs,reason,choices);
    if(intent?.model){
      step.params={...params,requestedModel:intent.model};
      step.model=intent.model;
      if(intent.model!==choices.model)step.limit=0;
      step.reason+="。按要求预选 "+intent.label;
    }
    steps.push(step);return step.id;
  };
  const sources=[];
  if(/联网搜|联网查|网络搜索|查资料/.test(clean))sources.push(add("search",{query:clean.trim().slice(0,500)},[],[],"只用此处的检索词，不发送附件或私聊"));
  if(urls.length>3&&!policy.free&&!policy.uploadsOnly)questions.push("请先选出本次最重要的 1 至 3 个公开网址。");
  if(assets.some(a=>a.origin&&a.origin!=="upload"))sources.push(add("library",{},[],files(),"保留选中素材的版本与出处"));
  if(files("text","document").length)sources.push(add("extract",{},[],files("text","document"),"只读取本次选择的文档内容"));
  if(have("recipe"))sources.push(add("recipe",{},[],files("recipe"),"套用指定配方中的创作文字"));
  if(urls.length&&!policy.free&&!policy.uploadsOnly)for(const url of [...new Set(urls)].slice(0,3))
    sources.push(add("web",{url},[],[],"先尝试读取公开资料，受限页面需你提供原文"));
  if(urls.length&&(policy.free||policy.uploadsOnly)&&!assets.length)questions.push("当前限制不允许联网，请补充页面原文或附件。");
  const wantsMovie=/宣传片|短片|成片|视频制作|制作.{0,24}视频|做.{0,18}视频|生成.{0,24}视频|动效|剪辑|分镜|横版.{0,6}竖版|横竖(?:版|屏)|短视频|广告片|动画/.test(clean);
  const wantsSlides=/ppt|演示[稿文]|幻灯片|路演稿/i.test(clean);
  const pptMode=!wantsSlides?"":
    /(?:给|为)?(?:PPT|幻灯片|演示稿).{0,15}(?:单页动效|加动效|添加动效|添加动画|加动画)/i.test(clean)?"pptMotion":
    /(?:AI|智能).{0,10}(?:修改|改写|编辑|改字|润色).{0,12}(?:PPT|演示稿)|PPT.{0,8}(?:原稿改字|智能改写)/i.test(clean)?"pptRevise":
    /(?:PPT|演示稿).{0,5}(?:智能大纲|AI 大纲)/i.test(clean)?"pptOutline":
    /(?:PPT|演示稿).{0,4}(?:撰写建议|文稿建议|内容建议)/i.test(clean)?"pptCoach":
    /(?:AI|智能)\s*(?:生成|制作|写|做)?(?:一份|一个)?(?:[一二两三四五六七八九十\d]+页)?\s*(?:PPT|演示稿)/i.test(clean)?"pptCompose":"";
  const wantsSong=/生成音乐|写(?:一)?首.{0,8}(?:歌|曲子|乐曲)|创作.{0,8}(?:歌|音乐)|歌曲/.test(clean);
  const original=clean.replace(CINEMATIC_PRESET.text,"").trim();
  const duration=durationSeconds(clean);
  const timelineOnly=clips.length>0&&/拼接(?:原片|视频|片段)|原片剪辑|直接剪辑|剪辑原片|合并(?:上传的?)?(?:原片|视频|片段)|剪辑时间线|原片裁剪|剪辑.{0,10}(?:不加片头|不要片头)/.test(clean);
  const movie=wantsMovie&&!timelineOnly&&!(pptMode==="pptMotion"&&!/短片|成片|视频/.test(clean))&&!policy.onlyPlan&&!/只(?:做|要)分镜/.test(clean);
  if(movie&&(!original||/^(?:[，、。 ]|\d+秒|横版|竖版|和|一支|字幕|封面)+$/.test(original))&&!refImages.length&&!clips.length)
    questions.push("产品是什么？可以补充名称、图片，或选择使用虚构的澄音 H1 耳机样例。");
  if(movie&&policy.uploadsOnly&&!refImages.length&&!clips.length)questions.push("只使用上传素材时，需要至少一张产品图或一个视频。");
  const shotFilm=!!opts.film||(opts.film!==false&&!timelineOnly&&!wantsSlides&&!policy.free&&!policy.uploadsOnly&&wantsShotFilm(original));
  if(movie&&!shotFilm&&(duration<5||duration>120))questions.push("网页分镜支持 5 到 120 秒，请调整片长。");
  const brief=add("brief",{},sources,files("text","document","character","recipe"),"统一各份作品使用的名称和事实，缺少的数据会标为待补充");
  if(opts.film&&policy.onlyPlan)questions.push("要求中写了只做文字方案，请关闭逐镜制作或调整要求。");
  if(policy.onlyPlan)add("outline",{},[brief],[],"仅输出文字提纲，不调用媒体工具");
  else if(shotFilm)addShotFilm({goal,opts,policy,questions,steps,add,brief,sources,refImages,audio,clips});
  else{
    const logo=refImages.slice(0,1);
    const ref=have("character")?add("role",{},[brief],files("character"),"仅读取选中角色的公开设定"):null;
    let copy=ref;
    if(have("character")&&/AI.{0,8}(?:台词|对白|剧情|角色对话)/i.test(clean))
      copy=add("dialogue",{},[brief],files("character"),"只向授权的模型提供选中的角色资料");
    else if(/AI\s*(?:文案|撰稿|写作|文稿|整理|润色)/i.test(clean))
      copy=add("write",{},[brief,...sources.filter(Boolean)],[],"根据授权资料整理文稿");
    else if(wantsSlides&&!pptMode||/文稿|文案|文章|报告|文档|海报|剧本|对白|台词|配音|朗读|旁白/.test(clean))
      copy=add("copy",{},[brief,ref],[],"提炼标题、正文和交付文案");
    const brand=[brief,copy];
    if(/AI\s*(?:方案|规划|制作方案)/i.test(clean))add("plan",{},[brief],[],"模型只提出建议，由你逐项选择");
    if(/反推|分析图片/.test(clean))add(/画布.{0,6}反推/.test(clean)?"canvasAnalysis":"describe",{},[brief],logo,"识别指定图片的视觉要素");
    if(/提示词(?:助写|润色|续写)|润色提示词/.test(clean))
      add("canvasPrompt",{mode:clean.includes("续写")?"complete":clean.includes("助写")?"draft":"polish",
        target:/视频/.test(clean)?"video":/音乐/.test(clean)?"music":"image"},[brief,...sources],[],"调用画布写作服务，结果保留为独立文字");
    let generated,voice,song;
    const imageIntent=requestedModel(goal,"image"),videoIntent=requestedModel(goal,"video");
    const compare=/模型对比|对比.*生图/.test(clean);
    if(!compare&&(!movie&&!wantsSlides&&(!refImages.length||/重绘|生图|生成|(?:帮我|请|给我)?画(?:一|个|张|只)/.test(clean))&&asksForImage(clean)||/文生图|AI 生图|生成.{0,10}(?:张图|图片|背景图)|图生图|重绘/i.test(clean)||
       imageIntent&&/生图|出图|画图|分镜图|图片|图像|海报|插画|图用|图选/.test(clean)))
      generated=add(/重绘/.test(clean)?"inpaint":refImages.length?"reference":"generate",{},[brief],refImages,"按要求生成新素材");
    if(generated){
      const action=/整组重抽/.test(clean)?"mjReroll":/创意放大/.test(clean)?"mjCreative":
        /细节放大/.test(clean)?"mjUpscale":/生成变体/.test(clean)?"mjVariation":"";
      if(action)generated=add(action,{index:count(clean,/第\s*(\d+)\s*张/,1,4)},[generated],[],"使用前一步原单编号，沿用原图的速度和计费来源");
    }
    const pictures=pictureIntent(clean,refImages);
    if(pictures?.error)questions.push(pictures.error);
    const groups=compare?[0,1].map(n=>add("compare",{n},[brief],refImages,"每个模型单独报价，结果并排保留")).filter(Boolean):[];
    if(!pictures&&/(?:用|选|取|保留|挑出|选择|选定)(?:出|中)?第\s*(\d+)\s*(?:张|幅)/.test(quantities(clean))&&
        !/整组重抽|创意放大|细节放大|生成变体/.test(clean)){
      const index=count(clean,/第\s*(\d+)\s*(?:张|幅)/,1,120);
      generated=add("pickImage",{index},groups.length?groups:generated?[generated]:[],groups.length||generated?[]:refImages,
        "按已选顺序取第 "+index+" 张，把确定的文件交给后续步骤");
    }
    const visuals=steps.find(s=>s.id===generated)?.tool==="pickImage"?[]:refImages;
    if(/朗读|配音|旁白|念出来/.test(clean)&&!policy.noVoice&&!/不要.{0,4}配音|翻配/.test(clean))
      voice=add(narrationTool(goal),{},[brief,copy],[],"使用明确选择的音色");
    if(wantsSong&&!(movie&&audio.length))song=add(audio.length?(/改编/.test(clean)?"adapt":"inspo"):"song",{},[brief],audio,"按授权创作原创音频");
    if(/(?:图片|参考图|照片)配声/.test(clean))add("photoSound",{},[brief],logo,"只发送选定的图片");
    if(/参考(?:录音|音频)生成声音|录音配声/.test(clean))add("soundReference",{},[brief],audio,"仅使用取得授权的录音");
    if(/翻配/.test(clean))add("dub",{},[brief,copy],[...clips,...files("srt")],"为指定视频翻配对白");
    if(/视频配声/.test(clean))add("sound",{},[brief],clips,"为选定视频制作音效");
    if(/分离|分轨提取/.test(clean))add("separate",{},[],audio,"读取分离后的音轨");
    const split=/画布.{0,6}(?:智能|AI)?拆镜/.test(clean)?add("canvasStory",{count:6},brand,[],"按画布规则提取镜头及提示词"):/AI\s*(?:拆镜|拆分镜|剧本拆解)/i.test(clean)?add("split",{},brand,[],"按授权把剧本拆成结构化镜头"):null;
    const canvas=/画布(?!图片反推|反推|提示词)|工作流|只(?:做|要)分镜/.test(clean)?
      add("canvas",{},[...brand,split,generated],visuals,"在独立画布建立分镜与素材引用，原件不变"):null;
    if(/工作流/.test(clean))add("workflow",{},[canvas],[],"只生成脱敏预览，不直接发布");
    const mode=pictures?.error?"":pictures?.mode?pictures.mode:
      /生成.{0,6}(?:视频)?样片|视频样片/.test(clean)?"draft":
      /续写视频|视频(?:续写|延长)|延长视频/.test(clean)?"extend":
      /(?:AI|模型)\s*(?:编辑|修改)(?:原|已有的?)?视频|视频(?:模型|AI)编辑/i.test(clean)?"videoEdit":
      /首尾帧/.test(clean)?"ends":
      /多图参考|多张(?:图|图片)参考|参考多张(?:图|图片)|多模态参考|混合参考|参考(?:素材|音频|视频|文档).{0,8}(?:生成|做)(?:一段)?视频/.test(clean)?"videoReference":
      /图生视频/.test(clean)?"animate":
      /文生视频|模型视频|AI\s*生成视频/i.test(clean)||videoIntent&&/视频|宣传片|短片/.test(clean)?(/文生视频/.test(clean)?"movie":clips.length?"videoReference":refImages.length||generated?"animate":"movie"):"";
    const modelRefs=pictures?.refs || (mode==="movie"?[]:["animate","ends"].includes(mode)?visuals:
      [...refImages,...clips,...audio,...(mode==="videoReference"?assets.filter(a=>a.kind==="document"&&/\.(pdf|docx?|pptx?|xlsx?)$/i.test(a.name)).map(a=>a.id):[])]);
    const videoFlags=policy.noScore||policy.noVoice?{settings:{audio:false,generate_audio:false}}:{};
    let raw=mode?add(mode,videoFlags,[brief,!pictures&&mode!=="movie"&&mode!=="ends"&&generated],modelRefs,pictures?.reason||"按要求交给视频模型生成"):null;
    if(raw&&mode==="draft"&&/再.{0,8}正式片|转正式片/.test(clean))
      raw=add("finalVideo",{},[raw],[],"沿用本人已结算的样片，正式片单独计费");
    if(raw&&/再.{0,10}(?:Omni|原任务|原单).{0,4}续写/i.test(clean))
      raw=add("continueVideo",{},[raw],[],"只沿用已完成的本人 Omni 任务，单独计费");
    if(timelineOnly){
      const transition=/叠化|淡入淡出|交叉淡化/.test(clean)?"blend":/黑场/.test(clean)?"dip":/平移/.test(clean)?"slide":"cut";
      add("timeline",{ratio:/竖版|竖屏|9:16/.test(clean)?"9:16":"16:9",short:opts.resolution||1080,
        transition,originalGain:/静音|无声|不要原声|去除原声/.test(goal)?0:100},
        [],[...clips,...policy.noScore?[]:audio,...noCaptions?[]:files("srt")],
        "按所选顺序剪辑上传原片，保留音轨、字幕和可编辑时间线");
    }
    if(movie&&(!raw||/混合(?!参考)|剪辑|合成|再做.{0,6}(?:宣传片|成片|片头|短片)/.test(clean))){
      const beats=audio.length&&!policy.noScore?add("beats",{},[],audio.slice(0,1),"分析已有音乐，保留原件，不重复购买配乐"):null;
      const both=/横竖(?:版|屏|各)|竖横(?:版|屏|各)/.test(clean);
      const portrait=both||/竖屏|竖版|9:16/.test(clean);
      const ratios=portrait&&(both||/横版|横屏|16:9/.test(clean))?["16:9","9:16"]:[portrait?"9:16":/方版|1:1/.test(clean)?"1:1":"16:9"];
      const hybrid=!!(clips.length||raw);
      if(hybrid&&ratios.includes("1:1"))questions.push("混合剪辑支持横版和竖版，请选择这两种画幅之一。");
      const params={seconds:duration,fps:/60\s*(帧|fps)/i.test(clean)?60:30,ratio:ratios[0],style:hybrid?"混合创作":"代码动效",
        silent:!voice&&(policy.noScore||policy.uploadsOnly&&!audio.length),noScore:policy.uploadsOnly||policy.noScore};
      const story=add("story",params,[brief,beats,generated,song,voice,canvas||split],visuals.concat(policy.noScore?[]:audio),
        hybrid?"保留上传画面，把独立片段与片头片尾放上时间线":"先做逐镜可编辑工程，按实测节奏排镜");
      const review=add("inspect",{},[story],[],"逐镜检查黑帧、文字安全区、声音与时间线");
      for(const ratio of ratios)add(hybrid?"edit":"render",{...params,ratio,short:opts.resolution||1080},[story,review,raw],hybrid?[...clips,...noCaptions?[]:files("srt")]:[],
        "按 "+ratio+" 独立构图并回读实际画幅与片长");
      if(/封面/.test(clean))add("cover",{},[story],[],"取产品主画面作为封面");
      if(!hybrid&&/字幕/.test(clean)&&!noCaptions)add("captions",{},[story],[],"按原帧时钟生成可编辑 SRT");
    }
    if(!movie&&!timelineOnly){
      if(/节拍|强拍|卡点/.test(clean))add("beats",{},[],audio,"读取节拍与频段");
      if(!wantsSong&&/配乐|纯音乐|背景音乐|程序音乐/.test(clean)&&!audio.length)add("score",{seconds:duration},[brief],[],"使用现有程序配乐引擎");
      if(/拟音|音效/.test(clean))add("foley",{seconds:duration},[brief],[],"在本机合成原创音效");
      if(/混音|合并音轨/.test(clean))add("mix",{seconds:duration},[],audio,"分别调整音轨并回读合成结果");
    }
    if(pptMode){
      const original=["pptMotion","pptRevise"].includes(pptMode);
      const params=original?{page:count(clean,/第\s*(\d+)\s*页/,1,100)}:
        (pptMode==="pptCoach"?{}:{pages:count(clean,/(\d+)\s*页/,5,16)});
      add(pptMode,params,original?[]:[brief,...sources],original?assets.filter(a=>/\.pptx$/i.test(a.name)).map(a=>a.id):[],
        original?"只处理指定页，本机原稿不会被覆盖":"使用一键 PPT 的文稿服务，保留原始请求号和价格快照");
    }else if(wantsSlides)add("slides",{pages:count(clean,/(\d+)\s*页/,5,30)},[...brand,generated],visuals,"交付含可编辑文字的 PPTX");
    if(/海报|宣传图|主视觉/.test(clean)){
      const n=count(clean,/(\d+)\s*(?:张|幅|版).{0,6}(?:海报|宣传图)/,1,8);
      for(let i=0;i<n;i++)add("poster",{n:i},[...brand,generated],visuals,"采用同一份品牌资料，保留独立版式");
    }
    if(/报价|表格|电子表|xlsx|excel|清单表/i.test(clean)&&!/修改已有|替换表格/.test(clean))add("table",{},[brief],[],"只填有依据的单价与数量，保留可编辑单元格");
    if(/图表|柱状图|折线图/.test(clean))add("chart",{},[brief],[],"读取真实数值制作图表");
    if(/word|docx|报告|文档/i.test(clean)&&!/修改已有|替换文档/.test(clean))add("document",{},brand,logo,"可用 Office 打开并修改");
    if(/pdf/i.test(clean))add("pdf",{},brand,logo,"生成可直接阅读的 PDF");
    const studios=assets.filter(a=>a.kind==="project");
    const asksAI=/(?:AI|智能)(?:\s*制作|\s*做|\s*改|\s*生成|\s*创作|\s*修|\s*续|\s*编)|(?:交互网页|游戏|场景).{0,4}(?:智能|AI)/i.test(clean);
    const scene=/(?:3d|三维|可旋转).{0,12}(?:展品|模型|场景|交互|展示|物体)|(?:做|制作|改|生成).{0,6}3d/i.test(clean);
    const play=/游戏|小游戏/.test(clean),page=/交互网页|互动页|交互页面/.test(clean);
    const create=(tool,ai,reason)=>{
      if(asksAI&&permits(policy,ai))add(ai,{},[brief],logo,"调用专业创作模型，返回可编辑副本和试跑记录");
      else add(tool,{},[brief],logo,reason);
    };
    for(const file of studios){
      const ai=file.projectKind==="3d"?"sceneAI":page?"pageAI":"gameAI";
      const replacement=clean.match(/(?:将|把|替换)?[「“]([^」”]{1,120})[」”]\s*(?:改成|替换(?:成|为)|改为)\s*[「“]([^」”]{1,120})[」”]/);
      if(asksAI&&permits(policy,ai))add(ai,{},[brief],[file.id,...logo],"只向专业工作区发送本份工程与指定参考图，结果另存为副本");
      else add("openStudio",replacement?{p0:replacement[1],p1:replacement[2]}:{},[],[file.id],"只在本机处理工程副本并试跑，保留原件");
    }
    if(scene&&!studios.some(a=>a.projectKind==="3d"))create("scene","sceneAI","在浏览器中旋转展品并保存独立网页");
    if(play&&!studios.some(a=>a.projectKind==="game"))create("game","gameAI","制作原创小游戏并检查输入响应");
    if(page&&!studios.some(a=>a.projectKind==="game"))create("interaction","pageAI","导出可离线打开的展示页");
    for(const studio of steps.filter(s=>toolFor(s.tool).outputs.includes("html"))){
      const kind=studio.tool==="openStudio"?studios.find(a=>a.id===studio.refs[0])?.projectKind:
        ["scene","sceneAI"].includes(studio.tool)?"3d":"game";
      const deliver=(tool,reason)=>add(tool,{},[studio.id],[],reason);
      if(kind==="3d"&&/glb|导出三维模型/i.test(clean))deliver("glb","导出可见模型，核对版本和网格");
      if(kind==="game"&&/Godot/i.test(clean))deliver("godot","整理结构化关卡与资源");
      if(kind==="game"&&/源码|源文件|源代码/.test(clean))deliver("gameSource","保留原始项目文件结构");
      if(/截图|导出画面|场景预览图/.test(clean))deliver("captureStudio","在隔离环境读取画布图像");
    }
    for(const [tool,match,refs] of [
      ["slice",/网格切分|九宫格切|切图/,logo],["crop",/裁剪|裁切|压缩图片|图片转/,refImages],
      ["watermark",/加水印/,refImages],["join",/拼接图|拼图/,refImages],["still",/取帧|截帧|提取尾帧/,clips],
      ["wav",/提取音轨|转.{0,2}wav/i,files("audio","video")],["probe",/读取参数|文件参数/,files()],
      ["rename",/批量命名|重命名/,files()],["revise",/修改已有|替换文档|替换表格/,files("document")],
    ])if(match.test(clean))add(tool,{},tool==="watermark"?[brief]:[],refs);
    if(/发到广场|发布草稿|公开作品/.test(clean))add("publish",{},brand,[],"只准备草稿，发布需在广场单独确认");
    if(!steps.some(s=>!["extract","brief","library","web"].includes(s.tool)))add("outline",{},[brief],[],"先交付可编辑的文字方案");
    if(/打包|压缩包|zip/i.test(clean))add("package",{},steps.map(s=>s.id),[],"整理已通过检查的文件");
  }
  assertGraph(steps);
  const subject=original.match(/[《「“]([^」”》]{1,32})[」”》]/)?.[1];
  const name=policy.onlyPlan?"内容提纲":shotFilm?"逐镜短片":movie?"宣传片":wantsSlides?"演示与物料":steps.some(s=>["scene","game"].includes(s.tool))?"互动作品":steps.at(-1).label;
  return {id:id(),version:1,parent:null,goal,title:subject?subject+" · "+name:(original||goal).split(/[。！；\n]/)[0].slice(0,30),policy,steps,assets,questions,
    status:"ready",events:[],spent:0,approved:false};
}

const studioExports=["glb","captureStudio","gameSource","godot"];
const motionInputs=["render","edit","shot","spatial","cover","captions","inspect"];
export function inputChoices(plan,name,index=plan.steps.length){
  const spec=toolFor(name),before=plan.steps.slice(0,index);
  const refs=plan.assets.filter(a=>{
    if(name.startsWith("mj")||["web","search","package","publish","finalVideo","continueVideo"].includes(name))return false;
    if(name==="repair")return false;
    if(name==="edit")return ["video","srt"].includes(a.kind);
    if(name==="brief")return ["text","document","character","recipe"].includes(a.kind);
    return spec.inputs.includes("file")||spec.inputs.includes(a.kind);
  });
  const deps=before.filter(item=>{
    if(["web","search","probe","rename","library","recipe","extract"].includes(name))return false;
    if(name==="package")return true;
    if(name.startsWith("mj"))return toolFor(item.tool).runner==="image"&&!["mjUpscale","mjCreative","inpaint"].includes(item.tool);
    if(name==="finalVideo")return item.tool==="draft";
    if(name==="continueVideo")return toolFor(item.tool).runner==="video";
    if(name==="pptEdit")return toolFor(item.tool).outputs.includes("deck")&&
      (item.status!=="done"||item.outputs.some(f=>f.kind==="deck"));
    if(["pptRevise","pptMotion"].includes(name))return toolFor(item.tool).outputs.includes("pptx");
    if(name==="pptPage")return item.tool==="pptOutline";
    if(["repair","openStudio",...studioExports].includes(name))return toolFor(item.tool).outputs.includes("html");
    if(["sceneAI","gameAI","pageAI"].includes(name)&&toolFor(item.tool).outputs.includes("project"))
      return toolFor(item.tool).outputs.includes("html");
    if(name==="workflow")return item.tool==="canvas";
    if(name==="brief")return ["web","search","extract","recipe","library"].includes(item.tool);
    if(name==="timeline")return item.tool!=="inspect"&&toolFor(item.tool).outputs.some(k=>spec.inputs.includes(k));
    if(name==="edit"&&item.tool==="inspect")return true;
    if(name==="render"&&item.tool==="inspect")return true;
    if(name==="story"&&["beats","split","canvas"].includes(item.tool))return true;
    if(name!=="brief"&&item.tool==="brief"&&!motionInputs.includes(name))return true;
    if(spec.paid&&["generate","movie","song"].includes(name))return false;
    if(item.tool==="inspect"||["story","shot","spatial"].includes(item.tool)&&!motionInputs.includes(name))return false;
    return toolFor(item.tool).outputs.some(kind=>spec.inputs.includes(kind));
  });
  return {refs,deps};
}
export function appendTool(plan,name,params={}){
  if(plan.steps.length>=MAX_STEPS||!permits(plan.policy,name))throw new Error("本次要求不允许这个操作，或已达到单任务步骤上限。");
  const spec=toolFor(name),{refs,deps}=inputChoices(plan,name);
  let chosen=deps;
  if(["repair","workflow","openStudio",...studioExports].includes(name))chosen=deps.slice(-1);
  if(name==="openStudio"&&refs.length)chosen=[];
  if(motionInputs.includes(name)){
    const base=deps.findLast(s=>toolFor(s.tool).outputs.includes("motion"));
    const inspect=deps.findLast(s=>s.tool==="inspect"&&s.deps.includes(base?.id));
    chosen=deps.filter(s=>s===base||s===inspect||name==="edit"&&s.tool!=="inspect"&&toolFor(s.tool).outputs.includes("video"));
  }
  if(name==="timeline"&&refs.some(a=>a.kind==="video"))chosen=[];
  if(name==="pickImage")chosen=deps.filter(d=>toolFor(d.tool).outputs.includes("image")||toolFor(d.tool).outputs.includes("frame"));
  if(spec.paid)chosen=deps.filter(s=>s.tool==="brief");
  if(name.startsWith("mj")||["finalVideo","continueVideo"].includes(name))chosen=deps.slice(-1);
  if(["pptPage","pptEdit","pptRevise","pptMotion"].includes(name)){
    const kind=({pptPage:"outline",pptEdit:"deck"})[name]||"pptx";
    chosen=deps.filter(s=>toolFor(s.tool).outputs.includes(kind)).slice(-1);
  }
  if(["poster","scene","game","interaction","slides","story","pdf"].includes(name))
    chosen=deps.filter(s=>!toolFor(s.tool).outputs.includes("image")||["generate","compare","reference","inpaint","slice","crop","still","pickImage"].includes(s.tool));
  const video=plan.steps.findLast(s=>s.tool==="story")?.params;
  const seconds=Math.min(120,Math.max(5,Number(plan.goal.match(/(\d{1,3})\s*秒/)?.[1]||30)));
  const portrait=/竖版|竖屏|9:16/.test(plan.goal);
  const ratio=video?.ratio||(portrait?"9:16":"16:9");
  const silent=plan.policy.noScore||plan.policy.uploadsOnly&&!refs.some(a=>a.kind==="audio");
  const defaults={
    pptCompose:{pages:5},pptOutline:{pages:5},canvasStory:{count:6},
    poster:{n:plan.steps.filter(s=>s.tool==="poster").length},slides:{pages:5},
    story:{seconds,fps:video?.fps||30,ratio,silent,noScore:plan.policy.noScore||plan.policy.uploadsOnly},
    shot:{shot:3},spatial:{shot:3},render:{ratio,short:1080},edit:{ratio,short:1080},
    timeline:{ratio,short:1080,transition:"cut",originalGain:100},pickImage:{index:1},
    score:{seconds},foley:{seconds},mix:{seconds},
  };
  const files=studioExports.includes(name)&&chosen.length?[]:["pptRevise","pptMotion"].includes(name)?chosen.length?[]:
    refs.filter(a=>/\.pptx$/i.test(a.name)).slice(0,1):refs;
  const step=createStep(name,{...defaults[name],...params},chosen.map(s=>s.id),files.map(a=>a.id));
  if(name==="shot")step.note="改成特写";
  return {...plan,approved:false,steps:[...plan.steps,step]};
}
export function changeStep(plan,id,patch){
  const item=plan.steps.find(s=>s.id===id);
  if(!item)throw new Error("步骤已变化。");
  if(item.params.filmCount&&(!patch||patch.deps||patch.refs))throw new Error("逐镜短片按镜头配对，请在制作要求里调整镜头数和素材。");
  if(item.locked&&(!patch||Object.keys(patch).some(k=>k!=="locked")))throw new Error("请先解锁此步骤。");
  if(!patch&&plan.steps.some(s=>s.deps.includes(id)&&s.locked))throw new Error("锁定的步骤仍依赖此项。");
  if(patch?.refs && ["ends","videoReference"].includes(item.tool)) {
    patch={...patch,reason:item.tool==="ends"?"请按当前图片顺序确认首帧和尾帧。":"请按当前顺序核对图片和提示词中的图号。"};
  }
  if((patch?.refs||patch?.deps)&&item.params.rights)patch={...patch,params:{...item.params,rights:false}};
  if(patch&&toolFor(item.tool).paid&&Object.keys(patch).some(k=>!["allowUpload","locked"].includes(k)))patch={...patch,allowUpload:false};
  const affectsOutput=!patch||Object.keys(patch).some(k=>!["locked","allowUpload","limit"].includes(k));
  const changed=new Set(affectsOutput?[id]:[]);
  const steps=plan.steps.flatMap(s=>{
    if(s.id===id)return patch?[{...s,...patch}]:[];
    if(!s.deps.some(dep=>changed.has(dep))||s.status==="done")return [s];
    if(s.locked)throw new Error("修改会影响已锁定的「"+s.label+"」，请先解锁。");
    changed.add(s.id);
    const deps=patch?s.deps:s.deps.filter(d=>d!==id);
    const params=s.params.rights?{...s.params,rights:false}:s.params;
    return [{...s,deps,params,allowUpload:false}];
  });
  assertGraph(steps);
  let policy=plan.policy;
  if(patch?.params&&(patch.params.url!==item.params.url||patch.params.query!==item.params.query))
    policy={...policy,allowWeb:false};
  if(patch?.source==="own_key"&&item.source!=="own_key")policy={...policy,allowCustom:false};
  return {...plan,approved:false,steps,policy};
}

// Allow a user to see the provenance of intermediate text and rendered files before
// agreeing to transfer them. Listing an ancestor does not grant access to its input.
export function inputProvenance(plan,item){
  const deps=new Set(item.deps),refs=new Set(item.refs);
  for(let i=plan.steps.length-1;i>=0;i--){
    const source=plan.steps[i];
    if(!deps.has(source.id))continue;
    for(const key of source.deps)deps.add(key);
    for(const key of source.refs)refs.add(key);
  }
  return plan.assets.filter(file=>refs.has(file.id));

}
