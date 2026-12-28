import {characterOverview} from "../tavernCharacterIntro.js";
import {addInput,checkAssets,putTask} from "./store.js";
import {planGoal} from "./plan.js";
import {openCreativeProject} from "../creativeProjects.js";

// Never accept a conversation, provider profile or entire character as an attachment.
export function selectedRole(character){
  const credit=character.sourcePage||character.communityCredit;
  const original=credit?.originalCreator||character.creator||"";
  const adapter=credit?.adapter||(credit?.originalCreator&&character.creator!==original?character.creator:"");
  let url="";
  try{
    const page=new URL(credit?.url);
    if(page.protocol==="https:"&&!page.username&&!page.password)url=page.href;
  }catch{ /* There may be no public link for a private role. */ }
  return {name:String(character.name).slice(0,100),description:characterOverview(character),
    author:[original,adapter&&"改编　"+adapter].filter(Boolean).join(" · ").slice(0,600),
    source:[credit?.platform,url].filter(Boolean).join(" ").slice(0,2300)};
}
export function selectedRequest({text,files,imageCount},pictures=[]){
  const docs=(files||[]).map(f=>({name:String(f.name||"文档"),text:String(f.text||""),partial:!!f.partial}));
  const images=pictures.filter(i=>typeof i==="string"&&i.startsWith("data:image/jpeg;base64,")).slice(0,4);
  return {goal:text||"",docs,images,missing:Math.max(0,(imageCount||0)-images.length)};
}
export function selectionFiles({card,docs=[],images=[]}){
  const files=[];
  if(card){
    if(!card.author.trim()||!card.source.trim())throw new Error("请补充该角色真实的作者与出处。");
    files.push({file:new File([JSON.stringify(card)],card.name+".json",{type:"application/json"}),
      options:{origin:"酒馆选定角色",kind:"character"}});
  }
  for(const [i,doc] of docs.entries()){
    files.push({file:new File([doc.text],(i+1)+"-"+doc.name+(doc.partial?"-摘录":"")+".txt",{type:"text/plain"}),
      options:{origin:"AI 对话附件文字",kind:"text"}});
  }
  for(const [i,image] of images.entries()){
    const bytes=Uint8Array.from(atob(image.slice(image.indexOf(",")+1)),v=>v.charCodeAt(0));
    files.push({file:new File([bytes],"对话附图-"+(i+1)+".jpg",{type:"image/jpeg"}),options:{origin:"AI 对话附图"}});
  }
  return files;
}
export async function fromSelection(owner,{goal,card,docs=[],images=[]}){
  if(!goal?.trim()||goal.length>6000)throw new Error("请将要求整理到 1 至 6000 字。");
  const files=selectionFiles({card,docs,images});
  checkAssets(files.map(item=>item.file));
  const assets=[];
  for(const {file,options} of files)assets.push(await addInput(owner,file,options));
  const plan=planGoal(goal,assets);
  const result=await putTask(owner,{...plan,origin:card?"角色介绍":"AI 对话",error:plan.questions.join(" ")});
  openCreativeProject("agent",result.id);
}
