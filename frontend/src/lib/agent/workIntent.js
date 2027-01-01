import {canCreateImage,editRequest,isQuestion} from "./dialogueIntent.js";
import {quantities} from "../productionInstructions.js";
import {scopeFlags} from "./plan.js";
import {pictureIntent} from "./pictureIntent.js";
import {narrationTool} from "./filmPlan.js";
import {canvasCommand} from "./creativeSkills.js";

const verb=/(?:改写|修改|换成|改成|调整|动起来|加水印|转(?:成|为|换为)?\s*wav|取帧|截帧|截取|续写|延长|分轨|批量命名|混音|合并音轨|帮我|请|来一|来个|给我|我要|我想|做|创建|生成|制作|写|整理|配音|朗读|剪辑|剪成|拼接|合成|导出|搭建|转为|改编|设计|创作|编写|开发|建模|画个|拍一|拍个|念|读|翻配|配上|加上|处理|提取|分离|压缩|分析节拍|裁剪|裁切|切图|重命名|转成|编曲|出个|整一|弄个|produce|make |create |generate |build )/i;
const stop=/^(?:(?:先|暂时|好的?|那就|这次|请)\s*)?(?:不用了|不要了|算了|不做了|取消|停一下|停止|先等等|等等|等一下|停下|不用做了|先不做了)(?:(?:本次|这次)?(?:任务|生成|制作))?[！!。 ]*$/;
const approve=/^(?:确认(?:生成|制作|执行|开始)?|就按(?:这个|此方案)(?:来|生成|制作)|开始(?:制作|生成)|按(?:这个|原方案)来|同意生成|可以生成了)[！!。 ]*$/;
const help=/(?:不|不用|别|不必|不要|先别|先不|无需|暂时不|先不要|请勿|不想|别再|先停|先暂停)(?:帮我|给我|自动|直接|现在|去|开始|立即|就|真|实际|继续|再){0,4}(?:做|执行|生成|制作|提交|调用|扣费|花钱|运行|创建|发起|合成|创建|配音|朗读|剪辑|写|发给)|只(?:是|想|需|要)?(?:问|讨论|看|聊天|建议|教程|说明|文字|文本|方案|提示词)|先聊|先问|先看看|先出方案|等我确认|示例指令|能不能|如何|如果|示范一下|为什么|介绍一下|有办法|能否|大概多少钱|用多少|要多少|需要多少|评估|(?:写|设计|起草|润色|改|编写|优化|帮我想|提供|给我).{0,36}(?:提示词|提示语|指令|教程|想法|思路|攻略|歌词|代码示例)|(?:脚本|提纲|方案|大纲|建议|创意)[。！!\s]*$|[？?]/i;
const omitAudio=/(?:不需要|不要|不想要|不用|无需|没有|不|别)(?:加上?|生成|做|带|用|需要|有)?(?:配音|背景音乐|音乐|配乐|字幕|旁白|声音)/g;
const film=/逐镜|多镜头|一条龙|自动成片|(?:\d+|多|几个)\s*个?(?:镜头|镜|分镜)|分镜生图|分镜图.{0,10}视频|配音.{0,6}字幕|字幕.{0,6}配音/;
const video=/视频|短片|宣传片|广告片|成片|动画片|短视频|动画短片|微电影|拍一条|拍一支|图生视频|文生视频|让.{0,10}(?:图|照片).{0,8}动起来|让它动起来|视频续写|text.to.video/i;
const song=/歌曲|音乐|配乐|乐曲|曲子|纯音[乐轨]|伴奏|旋律|作曲|谱曲|编曲|(?:首|段|个|写|唱|做|原创|创作).{0,16}(?:歌|曲)(?!词)|suno|flow\s*music/i;
const speech=/朗读|配音|旁白|念[给出一]|读一下|读一遍|读出来|语音合成|合成语音|文字转语音|转成语音|文生音频|生成.{0,10}(?:音频|声音|语音)|tts\b/i;
const deck=/pptx?|幻灯片|演示(?:稿|文稿)|路演稿/i;
const game=/游戏|game\b/i;
const scene=/(?:3[\s-]?d|三维).{0,20}(?:模型|场景|物体|建模|展品|展示|地球|星球)|建模|(?:做|制作|建|生成|创建|画|搭|设计|开发|要个|来个).{0,12}(?:3[\s-]?d|三维)/i;
const webpage=/互动页|落地页|交互页面|网页|交互网站|展示页|html\s*页面/i;
const docs=/报价表|报表|清单表|表格|xlsx|excel|word|docx|文档|pdf|折线图|柱状图|数据图表/i;
const utilities=/裁剪|裁切|加水印|批量命名|批量改名|重命名|转.{0,3}wav|拼图|拼接图|图片转(?:格式|换|成?(?:jpg|png|webp|jpeg))|九宫格切|网格切分|切图|取帧|截帧|(?:提取|截取|导出|保存).{0,14}(?:尾帧|首帧|最后一帧|音轨|声音|音频|参数)|(?:读取|查看).{0,12}参数|文件参数|压缩图片|分析节拍|混音|合并音轨|导出工作流|分享工作流|发布草稿|广场草稿|提取文档|反推提示词/i;
const sounds=/配声|翻配|分离人声|音轨分离|分轨提取|人声分离|音频分离|分离音轨|参考录音|参考音频生成声音|拟音|音效/;
const change=/^(?:我想|那就|再|帮我|麻烦|请|能否|要|把|将|就|用|调整|还是|只|增加|加上|替换|变|换|改|颜色|风格|模型|配色|第|增强|继续|横|竖|\d)/;
const edit=/改成|改为|换成|换个|调整|换为|再做一版|再来一版|继续修改|换一种|把.{0,20}(?:变成|改|去掉)|(?:更|再).{0,8}一[点些]|语速|换个音色|继续完善/;
export const requiresRights=tool=>["personalVoice","inspo","adapt","dub","soundReference"].includes(tool);

// Only independent deliverables belong in a bundle. A 3D game is still
// one game, and a photo on a slide isn't an extra order for a picture.
// A quotation to read aloud or typeset is payload, even when it mentions other tools.
const instruction=text=>text.replace(/(朗读|配音|念出|读出|原文|正文|原话|排版|原样|保存|请将|把)(?:这段|以下|下面|这句|这一段)?(?:台词|文字|内容|文本)?[：: ]*[「“"]([^」”"]+)[」”"]/g,"$1原文");
export function bundleKinds(text){
  const q=quantities(instruction(text));
  const portions=q.split(/(?:、|以及|还有|另外|同时|再做|并做|还要|再给我|和(?!(?:谐|风|平))|与|[，,]\s*(?:再|加上|另|并|还有))\s*/);
  if(portions.length<2||/(?:放|加|用|排|展示|插入|嵌入)(?:在|到|于|进)?(?:同一页|每页|第.{1,3}页|PPT里|演示稿中)|关于.{1,30}(?:技术|区别|对比|比较|发展|现状)(?:的|做)|(?:讲解|介绍|主题是|科普|内容是|讨论|讲述).{0,50}(?:和|与).{0,32}(?:比较|发展|历史|入门|应用|关系|趋势|的区别)|讲解.{1,30}(?:和|与)/i.test(q))return [];
  const kinds=new Set();
  for(const [i,part] of portions.entries()){
    if(i&&!/^(?:[\s，,]*(?:[0-9一二两三四五六七八九十]+\s*(?:张|幅|款|秒|个|份|首|套|段|条|页)|(?:另|再|并|同时)?(?:做|写|生成|交付|设计|导出|提供|制作|给我|创建|附)|(?:一键)?PPT|Excel|Word|PDF|报价表|海报|幻灯片|插画|短片|视频|游戏|演示稿|小游戏|3D 展品))/i.test(part))continue;
    if(/^(?:不|别|无|不要|不用|无需|不加|不做|不要再)/.test(part))continue;
    if(deck.test(part))kinds.add("slides");
    else if(game.test(part))kinds.add("game");
    else if(scene.test(part))kinds.add("scene");
    else if(/(?:\d+|一套|制作|做个|做|设计|画|出|生成|再来|另附|^)张?(?:幅|款|个)?(?:宣传|活动|产品|预热|主视觉|推广|竖版|横版)?(?:海报|插画|宣传图|封面图)/.test(part))kinds.add("image");
    else if(docs.test(part)&&/报价表|报表|表格|Excel|Word|DOCX|XLSX|PDF|清单表|文档/i.test(part))kinds.add("document");
    else if(video.test(part))kinds.add("video");
    else if(song.test(part)&&/(?:首|单独|另做|再做|再来)/.test(part))kinds.add("music");
    else if(webpage.test(part))kinds.add("webpage");
  }
  if(kinds.size<2||kinds.has("video")&&film.test(q))return [];
  return [...kinds];
}

function classify(goal,assets,options){
  const q=quantities(instruction(goal).replace(omitAudio,""));
  if(/Blender/i.test(q)||canvasCommand(q))return "";
  if(utilities.test(q)&&!/(?:再|然后).{0,12}(?:做|制作|生成)/.test(q))return "utility";
  if(bundleKinds(q).length)return "bundle";
  if(canCreateImage(q)&&!/生成音乐|配音|朗读|转成语音|动起来/.test(q))return "";
  if(/原片剪辑|拼接(?:原片|视频|片段)|合并.{0,5}视频|剪辑原片|分镜剪辑|剪辑时间线|原片裁剪|剪辑.{0,5}视频|代码视频|代码动画/.test(q))return "motion";
  if(/酒馆|角色对白|角色对话|角色卡|角色台词/.test(q))return "character";
  if(/翻配|视频配声|照片配声|图片配声|分离|分轨提取/.test(q))return "sound";
  if(deck.test(q))return "slides";
  if(video.test(q)){
    if(options.film!==false&&(options.film||film.test(q))&&!/首尾帧|文生视频|多图参考|视频编辑|续写视频/.test(q))return "film";
    if(/免费|只用本机|本地剪辑|分镜视频/.test(q))return "motion";
    if(/配音|背景音乐|加字幕|制作字幕|加上字幕|视频剪辑|合并多段/.test(q))return "film";
    return "video";
  }
  if(game.test(q))return "game";
  if(scene.test(q))return "scene";
  if(webpage.test(q))return "webpage";
  if(sounds.test(q))return "sound";
  if(speech.test(q))return "speech";
  if(song.test(q))return "music";
  if(docs.test(q))return "document";
  if(/画布|工作流/.test(q))return "utility";
  if(assets.some(a=>a.kind==="project")&&edit.test(q))return "project";
  return "";
}

export const workLabels={
  video:"视频",music:"音乐",speech:"配音",sound:"音频",film:"逐镜短片",motion:"分镜剪辑",
  slides:"演示文稿",game:"游戏",scene:"3D 场景",webpage:"交互网页",document:"文档",utility:"素材处理",
  character:"角色对话",bundle:"组合创作",project:"调整工程",
};

function missing(goal,kind,assets){
  if(assets.length||/随便|随意|你来|你定|你选|你决定|自由发挥|看着办/.test(goal))return "";
  if(kind==="bundle"&&bundleKinds(goal).includes("image")&&/^(?:请|帮我|制作|生成|做|给我|设计|[一二两三四五六七八九十和与份张个套页款幅]|\d|[\s，、,。]|海报|插画|宣传图|PPTX?|演示稿|宣传片|视频|游戏|表格|报价表)+$/i.test(goal))return "这些作品要围绕什么主题？可以告诉我用途、主题，或让我选。";
  if(kind==="speech"&&/[「“"][^」”"]+[」”"]/.test(goal))return "";
  // A model, runtime or aspect ratio is not an answer to “what should I make?”.
  // Keep the original goal intact for the eventual order.
  const subject=goal
    .replace(omitAudio,"")
    .replace(/(?:使用|选择|采用|用)?\s*(?:seedance|kling|即梦|可灵|veo|hailuo|grok|sora|wan|suno|海螺|flow\s*music)[\s\-v.0-9]*(?:fast|pro|turbo|lite)?(?:模型)?/ig,"")
    .replace(/\d+\s*[:：]\s*\d+|(?:\d+|[一二两三四五六七八九十]+)\s*(?:秒钟?|分钟|页|镜头|镜|段|个|份|首|条|张|支|部|款|套|版)|\d+[kp]/ig,"")
    .replace(/请你?|帮忙|帮我|给我|只要|我需要|想让你|试着|重新|开始|这次|一共|现在|先|就|只需|大约|想要?|我|麻烦|一下|制作|创建|新建|生成|创作|设计|来|做|写|要|个|的/g,"")
    .replace(/(?:带|加上?)?(?:配音|字幕|配乐|旁白)|横屏|竖屏|竖版|横版|正方形|高清|分辨率|清晰度|时长|画幅|控制在|不超过|页数|总共|每页|无声|用|短视频|视频|宣传片|动画短片|短片|广告片|成片|纯音乐|音乐|歌曲|歌|朗读|文字转语音|文生|音频|语音|游戏|建模|场景|模型|三维|3D|PPTX?|演示文稿|演示稿|幻灯片|交互网页|网页|网站|落地页|交互页面|在线表格|文档|PDF|Word|DOCX|Excel|XLSX|报价表|清单表|表格|报表|路演稿/ig,"")
    .replace(/[\p{P}\s~～]/gu,"");
  if(subject&&(kind==="game"||!/^\d+$/.test(subject))&&
    !/^(?:[一些小短微拍剪建配版啊呀吧哦哈嘛呢]|几页|任意数量)+$/.test(subject))return "";
  return ({video:"视频想拍什么？说说主体和动作，或让我选。",film:"短片想讲什么？可以告诉我主题、主角或用途。",
    speech:"要我朗读哪段文字？直接发台词就行。",music:"想要怎样的音乐？比如轻松的纯音乐，或者一首带人声的歌曲。",
    document:"这份文件要写什么？可以直接发主题、原文或表格数据。",webpage:"网页想展示什么？说说主题和希望看到的内容。",
    game:"想玩什么样的游戏？说一种玩法就行。",scene:"想建什么模型或场景？",slides:"这份演示稿讲什么，给谁看？"})[kind]||"";
}

function continuation(text,prior){
  const {kind,goal}=prior;
  return {kind,goal:goal+"\n"+text,previous:prior.previous,values:prior.values,referenceIndex:prior.referenceIndex,
    picture:prior.picture,source:prior.source};
}
export const defersDecision=text=>/^(?:好[吧的]?[，,。 ]*)?(?:(?:我|这|再|先|让我|暂时|得|要|还|一下|不急){0,5}(?:考虑|想一想|想想|想一下|再想|等等|等一下|等下|停一下|缓一缓|没想好|没决定|犹豫|不确定|等会|回头|明天|稍后|晚点|以后|先不做|再说|看一下|再看看)|改天|到时|先?不着急)(?:一?下|一会儿?|再说|再做|再看|再告诉你|等下|再决定|就好|吧|啦|了|哈|呢|[，,\s。.!！])*$/u.test(text.trim());
// These messages must not fall back to the old one-click production route.
export function discussionOnly(text){
  if(stop.test(text)||approve.test(text))return false;
  return /(?:先别|不是要|不要|不用|不必|不需要|禁止|不准|请勿|拒绝|不想|不要再|暂不|先不|不能|还没决定|不可以)(?:帮我|给我|自动|直接|现在|去|开始|立即|就|真|实际|继续|再|让你|进行){0,5}(?:做|执行|生成|制作|提交|调用|扣费|花钱|运行|创建|发起|合成|朗读|剪辑|生图|画|建模|编辑|改写|写|发给)|先讨论|等我确认|等我说|只是(?:说|举个例子|问)|^打开[^，。！]{1,20}(?:板块|版块|创作|工作区|页面|功能)$|直接发布|替我发|上传至|转账|付款/.test(text);
}
export function workRequest({text,latest,previous,assets=[],options={},imagePending=false}){
  text=text.trim();
  if(stop.test(text))return previous?{cancel:true}:null;
  if(approve.test(text))return previous?.offer?{confirm:true}:null;
  if(defersDecision(text))return previous?{repeat:true,hesitating:true}:null;
  const intent=instruction(text)
    .replace(/风铃声|铃声音效/g,"风铃音效")
    .replace(/分析节拍/g,"读取节拍")
    .replace(omitAudio,"");
  if(discussionOnly(intent)||isQuestion(intent)||help.test(intent)||/^(?:请|先|麻烦|我想|帮我|你)?(?:先|帮我)?(?:看看?|阅读|解读|总结|分析一下|介绍|解释|评估|检查|聊聊|研究|讨论|说说|参考一下|学习|了解)(?!完|了)/.test(text)||scopeFlags(text).onlyPlan||canvasCommand(text)||
    /https?:\/\/|自带\s*(?:API|key)|删除|发给|发布到|直接发布|分享给|替我发|上传至|买入|充值|付款|转账/i.test(text))return null;
  const kind=classify(text,assets,options);
  let job;
  if(previous?.awaiting&&!/^(?:算了|换个|重新|另外|改做|新任务)/.test(text)&&(!kind||kind===previous.kind)&&!canCreateImage(text)){
    if(/^(?:是什么|什么意思|举个例子|请解释|你是谁|你好|早上好|晚上好|在吗|辛苦了|还没想好|没想好|先等等|不用|拜拜|再见|稍等|没事|不要|别动|晚点再说|先不|好吧|好的谢谢)[。.！!\s]*$/.test(text))return null;
    if(/^(?:确认|好|好的|继续|可以|嗯嗯?|行|谢谢|知道了|好嘞|行吧|可以的)[！。! ]*$/.test(text)&&
      (!/^继续/.test(text)||!assets.length||previous.question))return {repeat:true};
    if(previous.choice){
      const {values,kind:key}=previous.choice;
      const chosen=values.find(v=>[v.value,v.label,typeof v==="string"?v:null].filter(Boolean).some(t=>String(t).toLowerCase()===text.toLowerCase()));
      if(chosen)return key==="reference"?{...previous,choice:undefined,awaiting:false,referenceIndex:Number(chosen.value)}:
        {...previous,choice:undefined,awaiting:false,values:{...previous.values,[key]:chosen.value??chosen}};
    }
    if(previous.choice)return {repeat:true};
    job=continuation(text,previous);
  }else if(previous?.offer&&(!kind||kind===previous.kind)&&change.test(text)&&
    (edit.test(text)||/^(?:用|换|改|横|竖|时长|声音|页数|模型|\d)/.test(text)))job=continuation(text,previous);
  else if(kind&&(verb.test(text)||kind==="utility"||kind==="sound"&&/分离|配声/.test(text)))job={kind,goal:text};
  else if(latest?.work&&edit.test(text)&&!imagePending&&!canCreateImage(text)&&!kind)
    job={...continuation(text,latest),previous:latest.taskId};
  else return null;
  if(imagePending&&editRequest(text)&&!kind)return null;
  const q=missing(job.goal,job.kind,assets);
  return q?{...job,question:q,awaiting:true}:job;
}

export function soundToolName(kind,goal,assets){
  if(kind==="speech")return narrationTool(goal);
  if(kind==="music")return assets.some(a=>a.kind==="audio")?(/翻唱|改编/.test(goal)?"adapt":"inspo"):"song";
  if(/分离|分轨提取/.test(goal))return "separate";
  if(/翻配/.test(goal))return "dub";
  if(/视频配声/.test(goal))return "sound";
  if(/(?:照片|图片|参考图)配声/.test(goal))return "photoSound";
  if(/参考(?:录音|音频)/.test(goal))return "soundReference";
  return "foley";
}

export function videoToolName(goal,assets){
  const images=assets.filter(a=>a.kind==="image").map(a=>a.id),other=assets.filter(a=>a.kind!=="image");
  const intent=pictureIntent(goal,images);
  if(intent?.error)throw new Error(intent.error);
  const tool=intent?.mode||(/(?:续写|延长|延展).{0,5}视频|视频(?:续写|延长)/.test(goal)?"extend":
    /(?:编辑|修改).{0,6}视频|视频编辑/.test(goal)?"videoEdit":
    /首尾帧/.test(goal)?"ends":/多图参考|多模态参考|混合参考/.test(goal)||other.length||images.length>2?"videoReference":
    /文生视频/.test(goal)?"movie":/图生视频|图片动起来/.test(goal)||images.length?"animate":"movie");
  if(tool==="ends"&&(intent?.refs||images).length!==2)throw new Error("首尾帧需要两张制作图片，请按顺序添加，或指定图号。");
  if(tool==="animate"&&!images.length)throw new Error("请添加一张制作图片，也可以说「用上一张图」。");
  if(tool==="animate"&&images.length>1&&!intent)throw new Error("要用哪张图？可指定图 1 作首帧，或使用首尾帧、多图参考。");
  return {tool,refs:intent?.refs||(tool==="movie"?[]:assets.map(a=>a.id))};
}
