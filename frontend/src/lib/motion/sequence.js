import {frameAt,timeline} from "./clock.js";
import {MAX_SHOTS,validateMotion} from "./document.js";
import {quantities} from "../productionInstructions.js";

// An ordinal ("只改第九镜") or a product number is not a request for nine shots.
export function requestedShots(text="",fallback=6) {
  const clean=quantities(text);
  const pattern=/(?<![A-Za-z0-9.])(\d+)\s*(?:个\s*)?(?:镜头|分镜(?!头)|镜(?=$|[，。、；！？\s]))/g;
  for(const match of clean.matchAll(pattern)){
    const prefix=clean.slice(Math.max(0,match.index-10),match.index).trimEnd();
    if(!/(?:第|最后|每|前|后|上|下|某|这|那|不要|改掉|删除|不足|超过|不超过|最多|至少)$/.test(prefix))
      return Number(match[1]);
  }
  return fallback;
}

export function checkShotCount(count){
  if(!Number.isInteger(count)||count<1||count>MAX_SHOTS)
    throw new Error("镜头数量须为 1 到 "+MAX_SHOTS+" 之间的整数。");
  return count;
}

export function evenCuts(count,seconds,fps){
  checkShotCount(count);
  const total=frameAt(seconds,fps);
  return Array.from({length:count+1},(_,i)=>Math.round(total*i/count));
}

export function manualTiming(count,seconds,fps,shots){
  const base=evenCuts(count,seconds,fps);
  const cuts=[0],defaults=[];
  for(let i=0;i<count;i++){
    const value=shots[i]?.seconds;
    const average=base[i+1]-base[i];
    const frames=value==null||value===""?average:frameAt(Number(value),fps);
    if(!Number.isInteger(frames)||frames<1||frames>120*fps)
      throw new Error("第 "+(i+1)+" 镜时长须至少一帧，且不超过 120 秒。");
    defaults.push(average);
    cuts.push(cuts[i]+frames);
  }
  return {cuts,defaults,total:cuts.at(-1)/fps};
}

export function sourceCuts(count,seconds,fps,markers){
  const cuts=evenCuts(count,seconds,fps);
  if(markers!=null){
    if(!Array.isArray(markers)||markers.length!==count-1)throw new Error("请核对原片分段数量。");
    for(const [i,mark] of markers.entries()){
      if(!Number.isInteger(mark)||mark<=cuts[i]||mark>=cuts.at(-1))
        throw new Error("第 "+(i+1)+" 镜的切点须晚于上一镜，并在片尾之前。");
      cuts[i+1]=mark;
    }
  }
  return cuts;
}

// New shots never inherit a previous shot's private code, source range, audio or attachments.
function blankShot(id,shot,frames){
  return {id,frames,subject:shot.subject,engine:"vector",color:shot.color,
    transition:"cut",goal:"自定义",origin:"本机矢量绘制",code:"",asset:"",images:[],
    seed:(shot.seed+29)>>>0};
}

export function editMotionShots(doc,current,action){
  const index=doc.order.indexOf(current);
  if(index<0)throw new Error("请先选中一个镜头。");
  const shots={...doc.shots},order=[...doc.order],shot=shots[current];
  const frames=timeline(doc).frames;
  let id;
  if(action==="remove"){
    if(order.length===1)throw new Error("工程至少保留一个镜头。");
    if(shot.locked)throw new Error("请先解锁这一镜。");
    if(doc.lockCopy&&(shot.title||shot.caption||shot.engine==="script"))throw new Error("台词已锁定，请先解锁。");
    if(frames-shot.frames<doc.fps*5)throw new Error("删除后不足 5 秒，请先延长其他镜头。");
    order.splice(index,1);
    id=order[Math.min(index,order.length-1)];
    delete shots[current];
  }else if(action==="add"||action==="copy"){
    checkShotCount(order.length+1);
    const available=120*doc.fps-frames;
    if(available<(action==="copy"?shot.frames:1))throw new Error("总时长将超过 120 秒，请先缩短其他镜头。");
    id=crypto.randomUUID();
    shots[id]=action==="copy"?{...shot,id,locked:false}:blankShot(id,shot,Math.min(doc.fps*3,available));
    order.splice(index+1,0,id);
  }else throw new Error("未知的镜头操作。");
  if(doc.order.some((key,i)=>doc.shots[key].locked&&key!==order[i]))
    throw new Error("这会移动已锁定的镜头，请先解锁后面的镜头。");
  const next=validateMotion({...doc,order,shots,parent:doc.version,version:doc.version+1});
  return {doc:next,id};
}
