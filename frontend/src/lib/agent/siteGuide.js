import {asksHow,canvasAdvice,guideAdvice,videoDirection,videoRequest} from "./creativeSkills.js";
import { tools } from "./catalog.js";
import { DISCUSSION_CONTEXT } from "./discussion.js";
import { mentionedImageModels, mentionedVideoModels } from "./modelIntent.js";
import { imageCatalogPricingLabel, imageResolutionSpec, NANO_BANANA_3 } from "../provider.js";
import { videoSupports } from "./videoModes.js";
import { canvasModelCapabilities } from "../creationCanvasCapabilities.js";
import { canvasVideoGuide, canvasOrderGuide } from "../canvasInstructions.js";
import { KLING45 } from "../kling45.js";
import { MUSE_VIDEO } from "../museVideo.js";
import { FLUX3 } from "../flux3.js";

const entries = Object.values(tools);
const groups = [...new Set(entries.map(t => t.group))];
const canvas = /海岸短片|创作画布|搭(?:建)?画布|画布.{0,8}(?:操作|使用|生图|视频)|节点|接线|连线|首帧|首尾帧|尾帧|取帧|截帧|多图参考|素材顺序|参考素材|图号|(?:指定|顺序|排列|设置).{0,12}图\s*[一二三123]/;
const areas = [
  [/图片|生图|重绘|无限画布|修图/,"图像与无限画布"],
  [/视频|剪辑|分镜|短片/,"视频与分镜"],
  [/配音|音频|音乐|声音/,"音乐与声音"],
  [/PPT|演示|文档|表格|PDF/i,"演示文稿与文件"],
  [/酒馆|剧情|角色卡/,"酒馆与剧情"],
  [/游戏|互动|3D/i,"交互作品"],
  [/作品|社区|资产|配方/,"作品与复用"],
  [/本机|创作画布|文件处理/,"画布与本机工具"],
  [/文本|文稿|资料|文案|写作|联网|提示词/,"资料与文本"],
];

function videoFacts({model,label}) {
  const caps = canvasModelCapabilities("video",model,{});
  const uses = model===KLING45 ? "按首帧、尾帧使用，不作普通多图参考" :
    model===FLUX3 ? "有序关键帧，不指定首尾帧" :
    model===MUSE_VIDEO ? "可指定单张首帧或多图参考，不指定尾帧" :
    videoSupports("ends",model) ? "支持首尾帧，也支持参考模式，按当前图片用途和任务限制选择" :
    "以当前任务的图片用途为准，不承诺指定首尾帧";
  return label+" 默认配置最多 "+caps.maxImages+" 张图片，"+uses+"。";
}

function imagePriceFacts(text) {
  if (!/积分|计费|扣费|收费|费用|价格|预留|退回|退还|退差|结算|多少钱|多少分|参考图.*(?:限|几张|多少张)/.test(text)) return [];
  const ids = new Set(mentionedImageModels(text).map(choice => choice.model));
  if (/SVG|nano\s*3/i.test(text)) ids.add(NANO_BANANA_3);
  if (/nano\s*2\.1/i.test(text)) ids.add("gemini-nano-banana-2.1");
  if (/grok\s*(?:imagine\s*)?2\.0(?!\s*ext)/i.test(text)) ids.add("grok-imagine-image-2.0");
  const facts = [];
  for (const id of ids) {
    const spec = imageResolutionSpec(id);
    if (!spec) continue;
    facts.push(`${spec.label} 最多 ${spec.maxReferences} 张参考图。平台生图按所选档位计费，${imageCatalogPricingLabel(id)}。`);
    if (id === "seedream-5-5") facts.push("无限画布标注重绘时，所有标注合并成一张说明图，和原图、其他素材一起计入参考图数量。");
  }
  if (facts.length) facts.push("以提交前显示的报价为准。自带 Key 由服务商计费，不扣网站积分。");
  return facts;
}

// This is read-only product help. Never concatenate user text, saved projects,
// attachments or credentials into the trusted instruction.
export function siteHelp(question) {
  const text=String(question||"").slice(0,4000);
  if (!text || !(asksHow(text) || /多少(?:积分|钱|分|张)|几张|几分|定价|计费规则/.test(text))) return "";
  const models=mentionedVideoModels(text);
  const facts=imagePriceFacts(text);
  if(/(?:Agent|对话|聊天).{0,16}(?:生图|画图|画一|出图|改图|修图|图片|插画)|(?:生图|画图|画一|出图|改图|修图|图片|插画).{0,16}(?:Agent|对话|聊天)/i.test(text))
    facts.unshift("Agent 可在原对话生成和修改图片。登录后直接发送「帮我画一只在云上钓星星的小猫，3:4」。要求不明确时可补充回答、点选模型或画幅。「请求批准」要点「确认生成」，「完全访问」要求明确后自动提交并按所选生图模型计费。直接生图无需另建画布。右下角是对话模型，不是生图模型。可在要求里指定图片模型。对话和创意构思按实际 Token 计费。要改图可直接说「把背景换成星空」，也可选图下的「继续修改」。暂停等待后用「查询原图」查原单。");
  if (!facts.length && !asksHow(text)) return "";
  if(/(?:Agent|对话|聊天).{0,20}(?:能做|制作|视频|配音|音乐|游戏|3D|角色|文档|PPT|表格|幻灯片)|(?:停止|引导|排队|插话|收起输入|采纳建议|填入建议)/i.test(text))
    facts.push("在 Agent 里直接描述作品，例如「做一条 5 秒竖版海岸视频」「做一份春游计划 PPT」。需求明确后会在对话中核对或执行，文件完成后可在原对话预览和下载。使用酒馆角色要选角色并确认简介与署名，涉及声音授权时需单独确认。可以问上次用了什么模型、提示词或多少积分。生成中，输入框空白时点右下角方块停止后续，已提交的部分可能仍会扣费。输入后点箭头或按 Enter 排队，按 Ctrl / ⌘ + Enter 或点立即引导调整要求。点建议文字只定位输入，电脑用 Tab、手机点填入才采纳。");
  if(/完全访问|请求批准|积分上限|执行权限|制作预算|Agent.{0,20}(?:token|扣费|费用|积分|消耗|权限)|自动制作/i.test(text))
    facts.push("点 Agent 工具栏左侧的当前权限切换模式。默认「请求批准」，本机搭画布、连线、核价不消耗 LLM Token。对话、AI 决定短片参数并写分镜按文本 Token 计费，生图、视频和配音分别结算，本机合成免费。选「完全访问」后，发送并制作时会自动提交所需制作素材并执行本次任务，按实际用量扣费，无需逐步批准。点权限旁的积分图标设置本次制作积分上限，留空不限，填 0 只用免费步骤。单独对话另计。");
  if(/工具栏|加号|＋|Agent.{0,10}菜单/i.test(text))
    facts.push("Agent 输入框下方，左边「＋」打开附件和工具菜单，旁边分别是执行权限和本次制作积分上限。右侧模型按钮可设置对话模型、思考强度和持续模式。");
  if(/持续模式|思考强度|对话模型|Agent.{0,14}模型|模型.{0,14}Agent/i.test(text))
    facts.push("普通对话时点 Agent 输入框右下方的模型按钮可切换对话模型、调整思考强度或开启持续模式。对话服务在页面右上角。AI 对话、网页 3D 建模、游戏创作和代码视频也在模型按钮里设置持续模式，开启后模型名旁显示 ∞。");
  if(/附件|回形针|联网搜索|作品与配方|加号|＋|Agent.{0,12}(?:素材|资产|配方|上传|联网)/i.test(text))
    facts.push("在 Agent 输入框左下角点「＋」。普通对话时可选「联网搜索」或「添加对话附件」，附件随消息发给 AI 查看，不会自动加入作品。选「添加制作附件」带入原图、脚本或配乐，不随聊天发送。也可选「我的资产」或「作品与配方」。");
  if(/启动器|客户端|本机文件|本地文件|文件夹|操作电脑|电脑文件|自动保存|Blender/i.test(text)){
    facts.push("普通网页不能直接操作电脑。仅在支持的 Windows 启动器中，网页版 Agent 可点「＋」→「连接本机文件夹」，输入指令后点「＋」→「本机处理」。在本机选择项目目录，预览后确认执行。完全访问也不会跳过文件确认。点「带入网页版 Agent」并确认后，文字可追加到输入框，不会自动发送。");
    if(/Blender|3D/i.test(text)) facts.push("在 3D 创作打开「Blender AI 助手」，网页可导出 GLB。启动器里可用「用本机 Blender 制作」导入可见模型，确认后生成独立 .blend 工程，可添加相机和布光。需已安装 Blender。");
    if(/自动保存|保存位置|作品目录|启动器|客户端/.test(text)) facts.push("启动器网页版在「我的作品 → 本机作品 → 保存与备份」开启自动保存新作品，可选文件夹或内置存储。启动器的导出目录和 Agent 授权目录分别设置。");
  }
  const exact=entries.filter(t=>text.includes(t.name)).sort((a,b)=>b.name.length-a.name.length);
  const asked=exact.find(t=>text.includes("「"+t.name+"」"))||exact[0];
  if (asked) facts.push(asked.name+"。"+asked.permission+"。"+asked.quote+"。"+asked.failure+"。");
  const advice=guideAdvice(text);
  if (advice) facts.push(advice);
  if (canvas.test(text)) {
    facts.push(canvasAdvice,"创作画布按下游节点分别保存连线顺序。"+canvasVideoGuide+canvasOrderGuide,
      "选中目标能在来源旁核对图号。点帧位可上传或选已有图。上段尾帧可作下一镜首帧。图号按图片顺序，排序不会改写提示词。多图参考和指定首尾帧用途不同，先核对模型和图片用途。",
      "Agent 制作方案可用「"+tools.ends.name+"」或「"+tools.videoReference.name+"」。制作附件可写“图2做首帧，图1做尾帧”或“多图参考，顺序为图3、图1、图2”。");
  }
  if (models.length) facts.push(...models.map(videoFacts));
  if (!facts.length && (exact.length || /本站|网站|平台|咱们|你能|你会|你可以|你支持|工具|功能|模块|版块|板块|工作台|Agent|PosterFlow/i.test(text))) {
    const match=areas.filter(([re])=>re.test(text)).map(([,group])=>group);
    const list=[...new Set([...exact,...entries.filter(t=>match.includes(t.group))])].slice(0,18);
    facts.push(list.length ? "已登记的相关制作步骤有"+list.map(t=>t.name+(t.local?"（本机）":t.paid?"（需授权）":"")).join("、")+"。" :
      "本站 Agent 的制作工具类别有"+groups.join("、")+"。新建制作方案后可查看和调整步骤。");
  }
  if (!facts.length) return "";
  let guide="本站操作资料，只回答相关步骤。对话看不到用户当前画布。对话附件与制作附件分开，制作权限由用户选择。";
  for(const fact of facts) if(guide.length+fact.length<1100)guide+="\n"+fact;
  return guide;
}

export function discussionContext(question) {
  const guide=siteHelp(question);
  if(guide)return DISCUSSION_CONTEXT+"\n"+guide;
  return videoRequest(question)&&!asksHow(question)?DISCUSSION_CONTEXT+"\n"+videoDirection:DISCUSSION_CONTEXT;
}
