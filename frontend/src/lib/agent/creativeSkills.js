import {guides} from "../featureGuides.js";

// Routing aliases only. Keep the actual instructions in the same walkthroughs
// as the product so button names, costs and steps aren't maintained twice.
export const guideTopics={
  inspiration:["灵感示例",/灵感示例|灵感看板|图像创作.{0,6}示例/],
  compare:["多模型对比",/多模型对比|对比.{0,6}(?:图片|生图|模型)/],
  frames:["分镜图切分",/分镜图切分|切分.{0,5}分镜|分镜.{0,5}切分|九宫格|绑定分镜/],
  library:["项目素材库",/项目素材|素材分类|自定义分类|素材.{0,5}版本/],
  assets:["我的资产",/我的资产|个人资产|资产库|跨项目/],
  mentions:["引用资产",/引用资产|@图|素材引用|引用角色|@素材/],
  recipes:["创作配方",/配方/],
  utilities:["实用工具箱",/实用工具|工具箱|批量改名/],
  recent:["最近创作",/最近创作|最近的作品/],
  community:["作品广场",/作品广场|社区|私密作品|投稿/],
  share:["分享工作流",/(?:发布|分享|导出).{0,5}工作流|工作流.{0,5}(?:分享|发布|隐私)/],
  workflow:["复用工作流",/工作流|同款画布/],
  film:["成片工作台",/成片工作台|音轨|时间线|转场|字幕轨/],
  assistant:["画布助手",/画布助手|只改.{0,5}镜/],
  motionStart:["分镜剪辑",/分镜剪辑|代码视频.{0,5}(?:镜头数|开始|分段|创建)/],
  motion:["分镜工程",/分镜工程|代码视频|六镜样例/],
  canvasBatch:["画布批量生成",/海岸短片|画布批量生成|核对生成|确认生成|暂停后续|画布草稿|导出草稿|pfcanvas|画布.{0,8}(?:到网站|到客户端)/i],
  agent:["Agent 指引",/Agent\s*(?:指引|教程|对话|附件|制作|怎么用)|制作附件|对话附件|回形针|我的任务|制作方案|立即引导|逐镜制作|AI 决定|手动设置|制作参数|制作预算|完全访问|请求批准|执行权限|自动制作|积分上限|Agent.{0,12}(?:扣费|计费|Token|消耗)|对话.{0,6}压缩/i],
};
export const asksHow=text=>/怎么|如何|哪里|在哪|什么|能否|能不能|会不会|是否|可以|会用|会做|会不|支持|功能|区别|教我|教程|操作|使用方法|说明|上手|帮我看看|[?？]|吗\s*[。！]?$/i.test(text);
export const videoRequest=text=>/短片|宣传片|视频|广告片|微电影|分镜脚本|分镜头|镜头脚本|逐镜|拍一条|拍一支|MV\b/i.test(text);

// The composer and the executor must agree before the user hits Send.
export const automaticFilm=text=>videoRequest(text)&&
  !/PPT|演示稿|代码视频|代码动画|原片剪辑|拼接视频|剪辑原片|分镜脚本(?!.*制作视频)/i.test(text);

// Only a direct instruction may take the local route. Questions, chat uploads,
// revisions and ongoing turns remain ordinary conversations.
export function canvasCommand(value){
  const text=String(value||"").trim();
  if(!text || /[?？]|如何|怎么|能不能|可不可以|能否|是否|会不会|如果|假如|吗|先聊|讲解|教程|无限画布|代码视频|修改当前|已有画布|当前画布|原画布|追加到|(?:不|别|禁止|无需).{0,9}(?:搭|建|创建|画布|连线)/.test(text))return false;
  return /(?:搭(?:建|好)?|创建|建好|新建|生成|布置|安排|建)(?:一?[个张份套]|一个新的|新的|我的|视频|分镜|创作|AI|\s){0,5}(?:画布|视频节点|创作画布)|(?:画布|视频节点).{0,12}(?:搭建|搭好|连好线|自动连线|建好节点)/i.test(text)
    || (videoRequest(text)&&/(?:用|在|到|打开|进入)(?:\s*AI)?\s*(?:创作)?画布.{0,15}(?:搭|建|做|生成|制作|安排|规划|设计|拍)/i.test(text));
}

export function guideAdvice(text){
  const target=Object.entries(guideTopics).find(([, [,re]])=>re.test(text));
  if(!target)return "";
  const [id,[name]]=target;
  const steps=guides[id].steps.slice(0,-1);
  const signals=[...new Set(text.match(/对话附件|制作附件|回形针|AI 决定|手动设置|镜头数|制作参数|权限|完全访问|请求批准|积分上限|自动制作|Token|素材|指引|复制|发布|导出|隐藏|版本|绑定|音轨|配音|预算|任务|计费|登录|插话|压缩|续写|对比|参考图|重试|备份|本机|画幅|下载|模型|画布|草稿|网站|pfcanvas|使用|重看/g)||[])];
  const best=steps.map(({title,description},index)=>({index,description,score:signals.reduce((n,key)=>
    n+(title.includes(key)?3:description.includes(key)?1:0),0)}))
    .sort((a,b)=>b.score-a.score).slice(0,3).sort((a,b)=>a.index-b.index);
  return name+"。"+best.map(s=>s.description).join("");
}

export const canvasAdvice="在 Agent 写视频要求，可点「搭建画布」生成独立可编辑草稿，或在现有画布的「助手」里追加镜头。默认「请求批准」时发送「海岸短片」预设只免费搭建画布，不直接出图或生成视频，不直接改其他项目。检查连线、模型、画幅和时长，点「核对生成」看费用，再点「确认生成」。若选择「完全访问」，发送并制作会自动调用模型并扣费。暂停不撤回已提交的任务。";
export const videoDirection="用户明确想做视频时，先厘清主体、风格与时长。要求设计分镜或制作时，给出可编辑的【制作要求】和单行镜头清单，格式如「第1镜｜5秒｜具体画面｜运镜」，逐镜编号，秒数加总符合片长，指定的模型和参数写在总要求。可点「按回复搭画布」预览画布，只描述你建议的动作，不得声称已经建好或执行。";
