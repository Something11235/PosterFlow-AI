import {IMAGE_RATIOS} from "../provider.js";
// Explicit proportions describe the frame. "3:4 竖版" names one choice,
// while "横版和竖版" genuinely needs a decision.
const pattern=/(?<![\d:])(?:\d{1,2})\s*:\s*(?:\d{1,2})(?![\d:])/g;
const ratios=new Set(Object.values(IMAGE_RATIOS));
const aspect=value=>{
  const [w,h]=value.split(":").map(Number);
  return w===h?"方版":w<h?"竖版":"横版";
};
const formatNames=/横竖[屏版向]?|竖横[屏版向]?|横[屏版向]|竖[屏版向]|横拍|竖拍|正方形|方形构图|方版|纵向|横构图|竖构图/g;
const portrait=/竖[版屏向构]|竖拍|纵向/;
const landscape=/横[版屏向构]|横拍/;
const square=/正方形|方版|方形构图|(?:^|[，,。\s])方形(?:$|[，,。\s])/;
export function frameChoices(text){
  const raw=String(text||"").normalize("NFKC");
  const exact=new Set([...raw.matchAll(pattern)].map(m=>m[0].replaceAll(/\s/g,"")).filter(n=>ratios.has(n)));
  const both=/横竖|竖横/.test(raw);
  const options=[...exact];
  if((portrait.test(raw)||both)&&!options.some(n=>aspect(n)==="竖版"))options.push("9:16");
  if((landscape.test(raw)||both)&&!options.some(n=>aspect(n)==="横版"))options.push("16:9");
  if(square.test(raw)&&!exact.has("1:1"))options.push("1:1");
  return options;
}
// Unsupported explicit image ratios should get a choice instead of quietly
// using "auto". Do not treat clock times in the scene as aspect ratios.
export function unsupportedFrame(text){
  const raw=String(text||"").normalize("NFKC");
  for(const item of raw.matchAll(pattern)){
    const clean=item[0].replace(/\s/g,"");
    const before=raw.slice(Math.max(0,item.index-12),item.index);
    const after=raw.slice(item.index+item[0].length,item.index+item[0].length+6);
    if(ratios.has(clean)||/时间|时钟|钟表|点钟|几点|上午|下午|晚上|凌晨|中午|钟面|显示|闹钟|倒计时|写着|文字/.test(before))continue;
    if(/比例|比率|画幅|宽高比|纵横比|尺寸/.test(before)||/^\s*(?:竖版|横版|比例|构图|画幅)/.test(after)||
      /^[1-9]\s*:\s*[1-9]$/.test(item[0]))return clean;
  }
}
export function framing(text,forced){
  if(forced)return forced;
  const choices=frameChoices(text);
  if(choices.length>1)throw Object.assign(new Error("这次想用哪种画幅？"),{choice:{kind:"ratio",values:choices}});
  return choices[0]||"";
}
export function chooseFrame(text,value){
  if(!ratios.has(value))throw new Error("请重新选择画幅。");
  let used=false;
  const insert=()=>{if(used)return "";used=true;return value+" "+aspect(value);};
  const unsupported=unsupportedFrame(text);
  const revised=text.normalize("NFKC").replace(pattern,m=>ratios.has(m.replaceAll(/\s/g,""))||m.replaceAll(/\s/g,"")===unsupported?"\u0000":m)
    .replace(formatNames,"\u0000").replaceAll("\u0000",insert)
    .replace(/(?:或是|或者|还是|和|或|与|、|及|以及|\/|各一版|各一个)\s*(?=[，,。！？!?\n]|$)/g,"").trim();
  return used?revised:revised+"\n画幅用 "+value;
}

// Distinguish exclusions inside a requested image from cancelling the task.
// Work only on a routing copy. Excluded details stay in the actual prompt.
export function visualRequest(value){
  const text=String(value??"").normalize("NFKC");
  return text.replace(/(?:不要|别|不用|不必|不需要|禁止)(?:画出|画|生成|绘制)(?:任何|多余的|额外的)?(?=文字|字样|水印|边框|字幕|标志|商标|签名|背景|人物|人像|动物|线条|阴影|多余|Logo|二维码|其他元素)/gi,"避免");
}
// Recognise a single still even when the user hasn't used the UI's noun “生图”.
export function asksForImage(value){
  const text=visualRequest(value);
  if(/不(?:要|用|需要|必)|先别|别|禁止|暂缓/.test(text)&&
    /(?:不(?:要|用|需要|必)|先别|别|禁止|暂缓)(?:帮我|给我|实际|再|直接|自动|马上|现在|先|去|调用|进行|任何){0,5}(?:生图|出图|绘制|画|生成|制作|作图|配图)/.test(text))return false;
  if(/(?:^|帮我|请|给我|我想)(?:画|做|生成|设计|来|要|需要|想要).{0,26}(?:图片|插画|海报|壁纸|头像|照片|绘画|图标|封面图|贴纸|logo|表情包|宣传图|肖像|画作)|(?:模型|来|能|再|去|请|帮我|给我)(?:帮我|给我|来)?画(?:一|张|幅|个|只|头|两|几|条|座|朵|匹|\d)/i.test(text))return true;
  if(/(?:生成|创作|做|给我来|来|出|想要|我需要)(?:出|个|一共)?\s*[一二两三四五六七八九十\d]+\s*(?:张|幅)(?!表格|清单|卡片清单|幻灯片|单据|报价单|发票|文档)/.test(text))return true;
  if(/(?:帮我|请|给我|我想|^)(?:绘一|画[^\s布面幅风质册稿法笔框图展廊室板画种作家]|画张|画一|画个)/.test(text))return true;
  return /(?:^|[，,。\s]|帮我|给我|请|你|随便|来|想|再|能|要|先|去|随手)(?:画(?:出|个|幅|张|[一二两三四五六七八九十\d]+|只|点|条|朵|头|座|匹|些|一个|一下)|绘制|出图|生图|作图|画图)|(?:生成|创作|制作|做|来|设计|画|给我|要)(?:出|个|[一两二三四五六七八九十\d]+)?(?:张|幅)[^。！？!?]{0,120}(?:图|画|照片|封面|壁纸|海报|头像)|(?:生成|创作|画|绘制|做|设计).{0,16}(?:图像|图片|插画|插图|绘画|海报|壁纸|头像|照片|配图)|(?:文生图|图生图|图像生成|生成.{0,10}张图|交付\s*[一1]张.{0,10}(?:图|画))|(?:draw|paint|illustrate|generate an? image)\s/i.test(text);
}
export function stillOnly(text){
  // A game poster, animation style or video thumbnail is a still.
  const medium=String(text||"").replace(/(?:游戏|视频|短片|动画|[Pp][Pp][Tt]|演示稿)(?=的?(?:海报|封面|壁纸|图标|头像|截图|宣传图|插画|风格|角色|立绘|人物|配图|场景画))/g,"");
  return asksForImage(text)&&!/分镜|文生视频|图生视频|视频|短片|成片|动画(?!风)|游戏|PPT|表格|报价单|Excel|演示稿|首尾帧|逐镜|提示词助写|反推|局部重绘|参考视频|模型对比|工作流|拆镜|多镜头|(?:^|[^\d])\d+\s*秒|3D\s*建模/i.test(medium);
}
