import {mentionedImageModels, requestedModel} from "./modelIntent.js";

// Never send service-selection instructions to an image model as if they
// were text to typeset. Only remove standalone, recognisable control clauses.
const ordinal=/(?:网站|平台|站内|模型|列表|生图|图片|图像|中|第[零〇一二两三四五六七八九十\d]+(?:个|位|项|种|款)?|的|里|菜单|显示|选择|当前|默认|上)+/;
const selection=/^(?:请|要|帮我|给我|就|此次|本次|这次)*(?:图片|生图|图像|画图|绘图|出图|生成图片)?(?:模型)?(?:请|选择|选用|选|指定|为|是|改为|改用|使用|采用|调用|用|换成|换为|[:：])+\s*/;
function removeControl(part){
  const clean=part.trim();
  if(!clean||/[“”「」《》『』"']/u.test(clean))return part;
  if(/^(?:具体)?模型(?:原名|名称|名)?以(?:网站|平台|站内)(?:实际)?显示为准$/.test(clean))return "";
  if(/^(?:本次|此次)?(?:生图|生成)?(?:积分(?:上限|预算)|预算|最多(?:花|用)?|不超过|上限)[是为:：\s]*[\d.零〇一二两三四五六七八九十百]+\s*(?:个?积分)?$/.test(clean))return "";
  const tail=clean.replace(selection,"").trim();
  if(clean===tail&&!mentionedImageModels(clean).length)return part;
  const detail=tail.replace(/(?:来|进行)?(?:图片生成|图像生成|生图|绘图|画图|出图|生成图片|生成图像|绘制|生成)(?:即可|就好|吧)?$/,"").trim();
  if(new RegExp("^"+ordinal.source+"$").test(detail)&&/第.+(?:个|位|项|款|种)/.test(detail))return "";
  if(/^(?:gpt[\s-]*)?image(?:\s*2\.[56])?(?:\s*(?:flare|sunburst))?(?:模型)?$/i.test(detail))return "";
  if(mentionedImageModels(detail).length&&requestedModel(detail,"image",null,undefined,true)?.model)return "";
  return part;
}
export function artworkText(goal){
  const fragments=String(goal).split(/([，,。；;\n]+)/);
  let result="";
  for(let i=0;i<fragments.length;i+=2){
    const part=removeControl(fragments[i]);
    if(part.trim())result+=part+(fragments[i+1]||"");
  }
  return result.trim().replace(/[,，；;]+$/,"").trim();
}
const openEnded=/随便|随意|自由发挥|你来|你定|你喜欢|你决定|你看着|发挥想象|任选|你想画|帮我想|给我惊喜|都可以|都行|由你|给个惊喜|你选|你设计|看着办|交给你|任意|发挥创意|不用问我|自己决定|都好/;
export function directImagePrompt(text){
  if(openEnded.test(text)||/^(?:再|给我|请|帮我|麻烦|继续|想|要|来|重新)*(?:画|绘制|生成|出|做|来)(?:好看|[出张幅一个只点图片吧呢下的几。！!\s])*$/u.test(text))return false;
  // Check for substance without stripping any words from the actual prompt.
  const remainder=artworkText(text).normalize("NFKC")
    .replace(/(?:图片|图像|生图)?(?:指定|使用|采用|选用|用|选择)\s*[A-Za-z0-9 ._-]+/g,"")
    .replace(/(?:图片|生图)?模型(?:列表中的)?|第[一二三四五六七八九十\d]+个|[一二两三四五六七八九十\d]+\s*(?:张|幅|版)|\d+\s*:\s*\d+|\d+(?:\.\d+)?\s*k/gi,"")
    .replace(/(?:我需要|想要|我想|帮我|给我|请|我|要|来|看看|做|创作|创意|设计|生成|图片|图像|插画|海报|头像|壁纸|照片|绘制|配图|画|生图|图|片|个|使用|随手|张|幅|一|竖版|横版|正方形|高清|高质量|好看|漂亮|有趣|好玩|精美|很|好的|的|一下|点|吧|[，,！!。：:\s])/g,"");
  return !!remainder&&!/^(?:个|只|幅|朵|条|张|些|图|什么|东西|啥|这种|这个|那种|那个|不知|没想好|还没想好|特别|随心|优质|照片|image|please|draw|paint|generate an?)$/i.test(remainder);
}
const visual=/图|颜色|色温|色调|形状|明暗|光线|亮度|对比度|饱和|阴影|风格|光影|背景|场景|前景|细节|质感|表情|衣服|帽子|姿势|画面|构图|比例|画幅|照片|文字|水印|边框|留白|主角|主体|人物|角色|猫|狗|头发|眼睛|天空|星星|第一张|第二张|这张|第\s*[\d一二三四]\s*张|上张|上一张|刚才那|它|她|他|红色|蓝色|绿色|黄色|黑白|油画|水彩|动漫|卡通|赛博|写实|像素|横版|竖版|正方形/;
const edit=/(?:改|换|调|移除|添加|加|去掉|删掉|变|画|穿|戴|暖|亮|暗|冷|笑|修|做成|保留|放大|缩小|淡|浓|深|浅|长一点|更|清晰|再来|换成)/;
const unrelated=/分镜|视频|短片|PPT|表格|对话|程序|代码|开关|权限|接口|入口|文件夹|目录|写一|发给|发布|浏览器|操作|发到|海报文案|文档|分析|建议|下载|保存|积分|售价|账单|情况|总结|解释|描述一下|付费|生图版块|主题色|画布|软件|单据|说说|整理|邮箱|音量|音乐|声音|播放|电脑|屏幕|网页|系统|设置|微信|消息|名字|昵称|按钮|密码|文件名|时间|闹钟|键盘|鼠标|[?？]|Blender/i;
export function requestsEdit(text){
  if(unrelated.test(text)||/(?:另起|另画|全新|从头|重新开始|不要参考|不参考|无需参考|不用参考|不基于|别参考|不要用|不要改|别改|不用改|先别|不做修改|不要动|不修改)/.test(text))return false;
  if(/^(?:再|请|帮我|给我|麻烦|继续|重新|我想|想)*(?:来一(?:张|版)|换一(?:张|版)|改一下|重绘|放大|缩小|调亮|调暗|亮一点|再亮|更亮|加上|加一个|换成|改成|换个|变成|调成|改为|加一|去掉)/.test(text))return true;
  return visual.test(text)&&edit.test(text)&&
    /(?:^|[，,。\s]|帮我|给我|请|再|接着|继续|想|就)(?:把|将|让|给|去掉|删掉|移除|加|添加|换|改|调整|保留|重绘|重新画|放大|缩小|调|变|修改|第|这张|上张|上一张)|(?:背景|颜色|色调|人物|光线|场景|衣服|帽子|文字|这张图|上张图|上一张|它|主体|亮度|画面|风格|天空)(?:改|换|变|加|再|去掉|调|做成|更)/.test(text);
}
