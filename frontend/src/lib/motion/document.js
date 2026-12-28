import {frameAt,timeline} from "./clock.js";
import {singleShotIndex,changeText} from "../scopedEdit.js";

export const MOTION_FORMAT="posterflow-motion-2";
export const RENDER_VERSION="studio-2.2";
export const MAX_SHOTS=32;
export const TRANSITIONS={cut:"匹配切",sweep:"掠光",iris:"圆形揭示",blend:"叠化"};
export const ENGINES={vector:"2D 设计",spatial:"立体场景",image:"指定图片",script:"隔离绘制脚本"};
export const SUBJECTS={headphones:"耳机",bottle:"瓶装产品",device:"屏幕设备",ring:"光环装置"};
export const TRACKS={score:"原创程序配乐",music:"本机音乐",voice:"旁白",ambience:"环境声",foley:"拟音"};
export const RATIOS=["16:9","9:16","1:1"];
export const COLORS={"金色":"#e8b965","暖金":"#e8b965","香槟金":"#e8c98f","深蓝":"#3161a4","蓝色":"#4b89e5","橙色":"#f28341","紫色":"#9969c9","薄荷绿":"#67c6ab","绿色":"#419e82","红色":"#c7494a","白色":"#e7edf6","黑色":"#202c40","银色":"#afc2d5"};
export const BRIEF_FIELDS={name:"片名",product:"产品主体",audience:"受众",claim:"一句主张",required:"要出现",avoid:"避免出现",delivery:"交付渠道",sound:"声音来源"};
export const SHOT_FIELDS={goal:"用途",picture:"画面",title:"主标题",caption:"字幕",camera:"景别与运镜",entry:"入场",exit:"出场",sound:"声音落点",origin:"素材来源",accept:"验收条件"};
const integer=(v,a,b)=>Number.isSafeInteger(v)&&v>=a&&v<=b;
const validId=id=>typeof id==="string"&&/^[\da-z][\w-]{0,79}$/i.test(id)&&!Object.hasOwn(Object.prototype,id);
const hash=value=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
const color=value=>typeof value==="string"&&/^#[a-f\d]{6}$/i.test(value);
function check(condition,label="内容"){if(!condition)throw new Error("分镜工程的"+label+"无效，请检查文件或参数。");}
function string(v,max=500){check(typeof v==="string"&&v.length<=max,"文字长度");return v;}
function fields(data,labels){return Object.fromEntries(Object.keys(labels).map(k=>[k,string(data[k]??"",k==="title"?90:2000)]));}
function flag(v){return v===true;}
function keyOf(v,dict){check(typeof v==="string"&&Object.hasOwn(dict,v),"类型");return v;}
function number(v,lo,hi){check(integer(v,lo,hi),"数值范围");return v;}
function handle(v){if(!v)return "";check(hash(v),"素材摘要");return v;}
// Shared once per project. A cut only stores its original half-open frame range.
function readSource(raw){
  check(raw&&[30,60].includes(raw.fps)&&Number.isFinite(raw.duration)&&raw.duration>=5&&raw.duration<=120,"原片时长");
  check(Number.isFinite(raw.offset)&&raw.offset>=0&&raw.offset<=120&&
    Number.isFinite(raw.bpm)&&raw.bpm>=40&&raw.bpm<=240,"原片节拍");
  check(Array.isArray(raw.accents)&&raw.accents.length<=64&&raw.accents.every(t=>Number.isFinite(t)&&t>=0&&t<=600),"原片重音");
  const code=string(raw.code,3000000);
  check(code.trim(),"原片脚本");
  return {code,fps:raw.fps,duration:raw.duration,offset:raw.offset,accents:[...raw.accents],bpm:raw.bpm};
}
function readShot(raw,id,fps,source) {
  check(raw?.id===id&&color(raw.color),"镜头编号或颜色");
  const engine=keyOf(raw.engine,ENGINES);
  let sourceRange;
  if(raw.sourceRange!=null){
    check(engine==="script"&&source&&!raw.code,"原片引用");
    const total=frameAt(source.duration,source.fps);
    const start=number(raw.sourceRange.start,0,total-1);
    sourceRange={start,end:number(raw.sourceRange.end,start+1,total)};
  }else if(engine==="script")check(typeof raw.code==="string"&&raw.code.trim(),"绘制脚本");
  if(engine==="image")check(hash(raw.asset),"图片引用");
  check(Array.isArray(raw.images)&&raw.images.length<=4&&raw.images.every(hash),"镜头图片");
  return {id,engine,...(sourceRange&&{sourceRange}),subject:keyOf(raw.subject,SUBJECTS),transition:keyOf(raw.transition,TRANSITIONS),
    ...fields(raw,SHOT_FIELDS),frames:number(raw.frames,1,fps*120),color:raw.color,seed:number(raw.seed,0,4294967295),
    asset:handle(raw.asset),images:[...raw.images],code:string(raw.code||"",3000000),locked:flag(raw.locked),
    allowStill:flag(raw.allowStill),allowBlack:flag(raw.allowBlack),allowSilence:flag(raw.allowSilence),
    light:number(raw.light??100,20,200),depth:number(raw.depth??50,0,100),particles:number(raw.particles??56,0,160),
    material:keyOf(raw.material||"metal",{metal:1,matte:1,glass:1})};
}

export function validateMotion(raw){
  check(raw?.format===MOTION_FORMAT&&validId(raw.id)&&integer(raw.version,1,1000000),"版本");
  check([30,60].includes(raw.fps)&&RATIOS.includes(raw.ratio)&&color(raw.brand),"画幅、帧率或品牌色");
  const {id,fps,order}=raw;
  check(Array.isArray(order)&&order.length>=1&&order.length<=MAX_SHOTS&&new Set(order).size===order.length&&order.every(validId),"镜头顺序");
  const sourceFilm=order.some(key=>raw.shots?.[key]?.sourceRange!=null)?readSource(raw.sourceFilm):null;
  const shots=Object.fromEntries(order.map(key=>[key,readShot(raw.shots?.[key],key,fps,sourceFilm)]));
  const tracks={};
  for(const role of Object.keys(TRACKS)){
    const item=raw.tracks?.[role];
    check(!!item,"音轨");
    tracks[role]={asset:handle(item.asset),locked:flag(item.locked),enabled:flag(item.enabled),
      gain:number(item.gain,0,150),offsetMs:number(item.offsetMs??0,0,119999),loop:flag(item.loop)};
  }
  check(raw.assets&&typeof raw.assets==="object"&&Object.keys(raw.assets).length<=96,"素材索引");
  const assets=Object.fromEntries(Object.entries(raw.assets).map(([key,item])=>{
    check(hash(key)&&["audio","image"].includes(item?.type),"素材引用");
    return [key,{name:string(item.name,180),type:item.type,size:number(item.size,1,30000000)}];
  }));
  for(const shot of Object.values(shots)){
    for(const key of [...shot.images,shot.asset].filter(Boolean))check(assets[key]?.type==="image","图片索引");
  }
  for(const item of Object.values(tracks))if(item.asset)check(assets[item.asset]?.type==="audio","音轨索引");
  const doc={format:MOTION_FORMAT,id,version:raw.version,parent:raw.parent==null?null:number(raw.parent,1,raw.version-1),
    fps,ratio:raw.ratio,bpm:number(raw.bpm,40,240),brand:raw.brand,lockBrand:flag(raw.lockBrand),lockCopy:flag(raw.lockCopy),
    seed:number(raw.seed,0,4294967295),brief:fields(raw.brief||{},BRIEF_FIELDS),order:[...order],shots,tracks,assets,
    ...(sourceFilm&&{sourceFilm}),
    ...(validId(raw.canvasId)&&{canvasId:raw.canvasId})};
  const clock=timeline(doc);
  check(clock.seconds>=5&&clock.seconds<=120,"时长（须为 5 到 120 秒）");
  return doc;
}

export function patchMotion(doc,change) {
  const {id,patch={},settings={},track,brief}=change;
  let next={...doc};
  if(id){
    const shot=doc.shots[id];
    if(!doc.order.includes(id))throw new Error("找不到指定镜头。");
    const keys=Object.keys(patch);
    if(shot.locked&&keys.some(k=>k!=="locked"&&patch[k]!==shot[k]))throw new Error("请先解锁这一镜。");
    if((doc.lockCopy||doc.lockBrand)&&((patch.engine==="script"&&shot.engine!=="script")||(patch.engine&&patch.engine!=="script"&&shot.engine==="script")||(keys.includes("code")&&patch.code!==shot.code)))throw new Error("台词或品牌色已锁定，不能切换或修改绘制脚本。");
    if(doc.lockCopy&&keys.some(k=>["title","caption"].includes(k)&&patch[k]!==shot[k]))throw new Error("台词已锁定。");
    if(doc.lockBrand&&patch.color&&patch.color!==shot.color)throw new Error("品牌色已锁定。");
    const updated={...shot,...patch,id};
    if(shot.sourceRange&&(updated.engine!=="script"||updated.code))delete updated.sourceRange;
    next.shots={...doc.shots,[id]:updated};
  }
  if(track){
    const original=doc.tracks[track];
    if(!original||!Object.hasOwn(TRACKS,track))throw new Error("找不到这条音轨。");
    if(original.locked&&Object.keys(patch).some(k=>k!=="locked"&&original[k]!==patch[k]))throw new Error("音轨已锁定。");
    next.tracks={...doc.tracks,[track]:{...original,...patch}};
  }
  if(brief){
    if(doc.lockCopy&&brief.claim!=null&&brief.claim!==doc.brief.claim)throw new Error("台词已锁定。");
    next.brief={...doc.brief,...brief};
  }
  if(change.assets)next.assets={...doc.assets,...change.assets};
  if(change.order){
    if(change.order.length!==doc.order.length||change.order.some(k=>!doc.order.includes(k)))throw new Error("镜头顺序无效。");
    if(change.order.some((k,i)=>doc.shots[k].locked&&k!==doc.order[i]))throw new Error("锁定的镜头不能移动。");
    next.order=change.order;
  }
  for(const key of ["ratio","fps","bpm","brand","lockBrand","lockCopy"]){
    if(!Object.hasOwn(settings,key)||settings[key]===doc[key])continue;
    if(key==="brand"&&doc.lockBrand)throw new Error("品牌色已锁定。");
    if(key==="bpm"&&(doc.tracks.score.locked||doc.tracks.foley.locked))throw new Error("跟随节拍的音轨已锁定。");
    if(key==="fps"){
      const tl=timeline(next);
      next.shots=Object.fromEntries(tl.clips.map(c=>[c.id,{...next.shots[c.id],
        frames:frameAt(c.end/doc.fps,settings.fps)-frameAt(c.start/doc.fps,settings.fps)}]));
    }
    next[key]=settings[key];
  }
  return validateMotion({...next,parent:doc.version,version:doc.version+1});
}

export function explainMotionEdit(doc,instruction,selected){
  const index=singleShotIndex(instruction);
  const id=index===null?selected:doc.order[index];
  if(!id||!doc.order.includes(id))throw new Error("请指定现有镜头。");
  if(selected&&selected!==id)throw new Error("请先选中要修改的那一镜。");
  const shot=doc.shots[id];
  const firstColor=Object.keys(COLORS).find(c=>instruction.includes(c)),hex=instruction.match(/#[a-f\d]{6}/i)?.[0];
  let field="camera",after;
  if(hex||firstColor){field="color";after=hex||COLORS[firstColor];}
  else {
    field=/字幕/.test(instruction)?"caption":/文案|标题/.test(instruction)?"title":/画面描述/.test(instruction)?"picture":"camera";
    after=changeText(shot[field],instruction.replace(/主标题|标题|字幕|文案/,""),field);
  }
  const result=patchMotion(doc,{id,patch:{[field]:after}});
  return {doc:result,id,field,label:field==="color"?"产品颜色":SHOT_FIELDS[field],before:shot[field],after};
}

export function shotFiles(doc){
  const protocol=validateMotion(doc);
  const {shots,...header}=protocol;
  return {header,shots:Object.fromEntries(protocol.order.map(id=>[id,JSON.stringify(shots[id])]))};
}
