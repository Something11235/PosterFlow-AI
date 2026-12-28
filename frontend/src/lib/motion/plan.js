import {CINEMATIC_PRESET} from "../cinematicPreset.js";
import {MOTION_FORMAT,validateMotion} from "./document.js";
import {durationSeconds,omissions} from "../productionInstructions.js";
import {musicCuts} from "./clock.js";
import {checkShotCount,manualTiming,requestedShots,sourceCuts} from "./sequence.js";

export const DEMO_BRIEF="为虚构品牌「澄音 H1」制作 30 秒横版耳机宣传片，受众是每天乘地铁的年轻人。主张：把喧闹留在身后。";
const parts=[
  ["建立","从画外的余光看清产品外形","全景，慢慢靠近","从暗蓝中显影","轮廓迎向光带","第一拍落下，环境声进入","主体完整出现"],
  ["引入","目光跟随一道细光勾勒外缘","近景，沿轮廓滑动","沿上一镜光线切入","边缘光收拢","短促的划过声","轮廓与背景有区分"],
  ["细节","近看转角与表面纹理，再停住","特写，缓慢推进","匹配上一镜形状","高光从中间穿过","轻触落在重拍","主体细节清楚"],
  ["变化","两层空间错位，主体移到光下","中景，侧向跟拍","外环展开","空间向中心收束","环境声变轻","动作有明确结束"],
  ["主峰","产品转向观众，光环随节拍放大","环绕后停稳","跟随低频进入","亮部沉淀为品牌色","主重音与转身对应","重音时主体在安全区"],
  ["落版","逐渐拉开空间，留出标题与产品","全景，停留","接住上一镜的轮廓","保持落版至余音结束","最后一拍后淡出","主张可完整读完"],
];
const sound=(enabled,gain,asset="",loop=false)=>({enabled,gain,asset,loop,locked:false,offsetMs:0});
function capture(text,key){
  return text.match(new RegExp("(?:"+key+")\\s*(?:是|为|[：:])\\s*([^。；;，,\\n]{1,72})"))?.[1]?.trim();
}
export function briefFromText(input,hasImages=false) {
  const text=String(input||"").replace(CINEMATIC_PRESET.text,"").trim();
  const product=(capture(text,"产品名称|我的产品|产品名|产品|品牌名")||text.match(/[《「“]([^」”》]{1,46})[」”》]/)?.[1]
    ||text.match(/(?:为|给)([^，。；：\n]{1,32}?)(?:制作|做一|设计|拍一)/)?.[1]
    ||text.replace(/^(帮我|一支|制作|做一支|拍一支|一个|\s)+/g,"").split(/[,，：。\n]/)[0]?.slice(0,26)||"").trim();
  const subject=/耳机|headphones/i.test(text)?"headphones":/瓶|香水|饮料|护肤|洗发|精华/.test(text)?"bottle":
    /手机|软件|网页|网站|系统|工作台|电脑|屏幕|平板|应用|app|工具/i.test(text)?"device":"ring";
  const promise=capture(text,"主张|口号|标语|文案|主题")||(/耳机/.test(text)?"给自己一点安静":product?"看见"+product.slice(0,12)+"的细节":"看见细节");
  const name=(product||"我的产品").slice(0,42);
  return {subject,name,brief:{name:name+" · 宣传片",product:product||(hasImages?"图片中的产品":""),
    audience:capture(text,"面向|受众|观众")||"第一次了解产品的观众",claim:promise,
    required:capture(text,"必需|必须出现|需要展示|必须|需要出现")||"产品主体和片尾主张",
    avoid:capture(text,"禁止|不要出现|不能出现|避免|不要")||"未经核实的参数、销量和功效",
    delivery:/竖屏|竖版|9:16/.test(text)?"手机竖屏":/方形|方版|1:1/.test(text)?"方形信息流":"横屏播放",sound:"本机原创程序配乐与拟音"}};
}

// Keep a single ending even when a creator requests more than six shots.
function partIndex(index,count){
  if(index===count-1)return 5;
  if(index===0)return 0;
  if(count<=6)return Math.round(index*5/(count-1));
  return index===count-2?4:1+(index-1)%3;
}

export function planMotion({shotCount,customShots,markers,prompt="",instructions=prompt,assets={},images=[],music="",analysis,board,legacy,legacyImages=[],id=crypto.randomUUID(),fps,seconds,ratio,seed=379,script=""}={}){
  const text=prompt+"\n"+script.slice(0,3000);
  const {subject,name,brief}=briefFromText(text,images.length>0);
  const manual=Array.isArray(customShots);
  if(!brief.product&&!board&&!legacy&&!manual)throw new Error("请补充产品名称或添加产品图片，也可以先打开六镜样例。");
  const fromBoard=board?.format==="posterflow-shots-1"&&board.shots?.length;
  if(board&&!fromBoard)throw new Error("请选择有效的画布分镜清单。");
  const split=!!legacy&&shotCount!=null;
  const count=checkShotCount(fromBoard||(shotCount??(legacy?1:manual?customShots.length:requestedShots(instructions))));
  if(manual&&(legacy||fromBoard||customShots.length!==count))throw new Error("请核对自定义镜头数量。");
  fps=legacy?.fps||fps||(/30\s*(?:帧|fps)/i.test(text)?30:60);
  const duration=legacy?.duration??seconds??(fromBoard?board.shots.at(-1).endMs/1000:
    durationSeconds(text));
  if(!Number.isFinite(duration)||duration<5||duration>120)throw new Error("分镜版支持 5 至 120 秒，请调整片长。");
  ratio=legacy?.ratio||ratio||board?.ratio||(/竖屏|竖版|9:16/.test(text)?"9:16":/方形|方版|1:1/.test(text)?"1:1":"16:9");
  const order=Array.from({length:count},(_,i)=>fromBoard?board.shots[i].id:crypto.randomUUID());
  const cuts=split?sourceCuts(count,duration,fps,markers):manual?manualTiming(count,duration,fps,customShots).cuts:
    musicCuts(Array.from({length:count+1},(_,i)=>i===count?duration:fromBoard?board.shots[i].startMs/1000:i*duration/count),fromBoard?[]:analysis?.accents,fps);
  const titles=subject==="headphones"?["人潮汹涌","给自己一刻","靠近，听见","喧闹渐远","回到自己的节奏",name]:
    [name,"由远及近","细节浮现","换个角度",brief.claim,name];
  const captions=subject==="headphones"?["城市醒了","光穿过人群","一寸光，一次呼吸","这一刻，留给自己","轻轻戴上",brief.claim]:
    ["","沿着光的方向","让目光停留","","",brief.claim];
  const {noCaptions,noScore}=omissions(instructions);
  const sourceLines=script.split(/\r?\n/).map(v=>v.replace(/^\s*(?:镜头\s*)?[\d一二三四五六七八九十]+[)）.、：:]\s*/,"").trim()).filter(Boolean);
  const shots=Object.fromEntries(order.map((key,i)=>{
    const original=board?.shots?.[i],num=partIndex(i,count),custom=customShots?.[i];
    const [goal,picture,camera,entry,exit,sound,accept]=parts[num];
    const asset=manual?custom?.asset||"":images[i%images.length]||"";
    const engine=legacy?"script":asset?"image":!manual&&(num===2||num===4)?"spatial":"vector";
    const title=legacy?"":manual?custom?.title||"":(original?.title||titles[num]).slice(0,80);
    const caption=manual?custom?.caption||"":legacy||noCaptions?"":(original?.description||sourceLines[i]||captions[num]).slice(0,100);
    return [key,{id:key,frames:cuts[i+1]-cuts[i],goal:split?"原片片段":legacy?"旧版独立副本":manual?"自定义":goal,
      picture:split?"原视频第 "+(cuts[i]+1)+" 至 "+cuts[i+1]+" 帧":manual?custom?.picture||"":original?.description||picture,
      camera:split?"沿用原片":manual?custom?.camera||"":original?.camera||camera,title,caption,
      ...(!split&&!manual&&{entry,exit,sound,accept}),
      origin:split?"原片绘制代码":legacy?"旧版绘制源码":asset?assets[asset].name:engine==="spatial"?"本机三维几何体":"本机矢量绘制",
      transition:manual||split?"cut":["cut","sweep","iris","blend","sweep","blend"][i%6],color:"#4d8fd6",seed:seed+i*29,
      engine,subject,code:split?"":legacy?.source||"",asset,images:legacyImages,locked:!!original?.frame?.locked,
      ...(split&&{sourceRange:{start:cuts[i],end:cuts[i+1]}})}];
  }));
  const silent=legacy?legacy.music==="none":noScore;
  if(legacy&&legacy.music!=="file")music="";
  brief.sound=silent?"无声":music?"授权的本机音轨":"本机原创程序配乐与拟音";
  if(fromBoard){brief.name=board.name||"画布分镜";brief.product=board.name||"画布素材";}
  if(manual){brief.name=prompt.trim().slice(0,60)||"我的分镜";brief.product=prompt.trim().slice(0,42);
    brief.claim="";brief.required="";brief.avoid="";brief.audience="";}
  if(legacy){brief.name=split?(prompt.trim().slice(0,28)||"代码视频")+" · 分镜副本":"旧版单镜副本";brief.product="原工程画面";}
  if(!fromBoard)brief.delivery=ratio==="9:16"?"手机竖屏":ratio==="1:1"?"方形信息流":"横屏播放";
  return validateMotion({format:MOTION_FORMAT,id,version:1,parent:null,brief,seed,fps,ratio,brand:"#81dace",
    bpm:Math.round(legacy?.bpm||analysis?.bpm||120),assets,shots,order,
    tracks:{score:sound(!silent&&!music,68),music:sound(!silent&&!!music,76,music,true),
      voice:sound(false,97),ambience:sound(false,26,"",true),foley:sound(!silent&&!legacy,50)},
    ...(split&&{sourceFilm:{code:legacy.source,fps,duration,bpm:legacy.bpm,offset:analysis?.offset??0,accents:analysis?.accents??[]}}),
    ...(fromBoard&&{canvasId:board.projectId})});
}
