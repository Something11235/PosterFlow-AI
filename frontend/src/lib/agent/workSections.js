// Navigation is an explicit link to a known area. No draft is submitted,
// and a request to open a section never orders an item with the same name.
const areas={
  home:["创作总览","首页","主页"],canvas:["创作画布","画布"],materials:["创作素材","素材库"],
  community:["作品广场","广场"],models:["模型一览","模型列表","模型中心","模型大全"],
  image:["图像创作","图片创作","生图","图片","图像"],video:["视频创作","视频","生视频"],
  music:["音乐创作","音乐"],audio:["音频创作","音频","配音"],"3d":["3D 创作","3D","网页建模","3D 建模"],
  game:["游戏创作","游戏"],tavern:["AI 酒馆","酒馆"],chat:["AI 对话","对话","聊天"],
  ppt:["一键 PPT","演示文稿","PPT"],
};
const normalize=s=>s.replace(/\s/g,"").toLowerCase();
export const sectionLabel=id=>Object.hasOwn(areas,id)?areas[id][0]:"";
export function sectionRequest(text){
  const name=normalize(text).match(/^(?:请|麻烦|帮我|给我|我要|我想|带我)*(?:进入|跳到|打开|转到|前往|去|切到|切换到|返回)(?:一下|网站的|站内的|你们的|我们的)?(.+?)(?:板块|版块|工作区|界面|页面|页|功能)?[。!！]*$/)?.[1];
  if(!name)return "";
  return Object.keys(areas).find(k=>areas[k].some(a=>normalize(a)===name))||"";
}
