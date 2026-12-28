import {appendReferenceFiles, referenceBatchFeedback, referenceFileKey} from "./referenceSelection.js";

export function activeMention(text, cursor) {
  const match=text.slice(0,cursor).match(/@([^@\s，。！？、,.!?:：；;]{0,64})$/u);
  if(!match||/^图\d/.test(match[1]))return null;
  return {start:cursor-match[0].length,end:cursor,term:match[1]};
}
export function numberProblem(text,count) {
  for(const match of text.matchAll(/@图([1-9]\d*)/g)){
    if(+match[1]>count)return match[0]+" 没有对应图片，请重新选择素材或更改编号。";
  }
  return "";
}
export function remapNumbers(text,oldIds,newIds) {
  return text.replace(/@图([1-9]\d*)/g,(all,digits)=>{
    const id=oldIds[+digits-1];
    if(id===undefined)return all;
    const to=newIds.indexOf(id);
    return to<0?"":"@图"+(to+1);
  });
}
export function moveReference(text,files,from,to) {
  const next=files.slice();
  if(!next[from]||!next[to])throw new Error("素材列表已变化。");
  next.splice(to,0,...next.splice(from,1));
  return {referenceFiles:next,prompt:remapNumbers(text,files,next)};
}
export function insertAsset(files,file,limits,replace=-1){
  if(limits.disabled||!limits.limit)throw new Error("当前模型不支持参考图，请先切换模型。");
  const index=files.findIndex(f=>referenceFileKey(f)===referenceFileKey(file));
  if(replace<0&&index>=0)return {referenceFiles:files,index};
  if(replace>=files.length)throw new Error("素材顺序已变化。");
  const existing=files.filter((_,i)=>i!==replace);
  const batch=appendReferenceFiles(existing,[file],limits.limit,limits);
  if(!batch.added)throw new Error(referenceBatchFeedback(batch,limits).text);
  if(replace>=0)batch.files.splice(replace,0,batch.files.pop());
  return {referenceFiles:batch.files,index:replace>=0?replace:files.length};
}
