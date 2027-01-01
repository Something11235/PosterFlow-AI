import {getStoryboard,updateStoryboardShot,setShotPrompt} from "./creationCanvasStoryboard.js";
import {singleShotIndex,changeText,verifyScopedEdit} from "./scopedEdit.js";

export const CANVAS_FIELDS={
  camera:["镜头与运镜",500,"video"],description:["画面描述",2000,"image"],title:["镜头名称",120,"image"],
  image:["生图提示词",6000,"image"],video:["视频提示词",6000,"video"],text:["节点提示词",6000,"image"],
};

export function canvasTargets(project) {
  const shots=getStoryboard(project).shots;
  const mapped=new Set(shots.flatMap(s=>[s.imagePromptNodeId,s.videoPromptNodeId]));
  return [...shots.map((s,i)=>({type:"shot",id:s.id,label:"第 "+(i+1)+" 镜 · "+s.title})),
    ...project.nodes.filter(n=>n.type==="prompt"&&!mapped.has(n.id)).map((n,i)=>({type:"node",id:n.id,label:"节点 "+(i+1)+" · "+n.title}))];
}

function read(project,id,field) {
  const index=getStoryboard(project).shots.findIndex(s=>s.id===id);
  const shot=getStoryboard(project).shots[index];
  const def=CANVAS_FIELDS[field];
  if(!Object.hasOwn(CANVAS_FIELDS,field)||!def||Boolean(shot)===(field==="text"))throw new Error("选中的镜头或节点已失效。");
  if(shot?.locked||shot?.frame?.locked)throw new Error("此镜头已锁定，请先解锁。");
  const prompt=["image","video","text"].includes(field);
  const nodeId=prompt?(shot?shot[field+"PromptNodeId"]:id):null;
  const node=prompt&&project.nodes.find(n=>n.id===nodeId&&n.type==="prompt");
  if(prompt&&!node)throw new Error("提示词节点已被移除，请先恢复节点。");
  const outgoing=project.edges.filter(e=>e.from===nodeId);
  if(prompt&&outgoing.length>1)throw new Error("此提示词被多个节点使用。请先拆成独立提示词，再局部修改。");
  const attached=project.nodes.find(n=>n.id===outgoing[0]?.to);
  if(attached?.run?.status==="pending"||shot&&project.nodes.some(n=>[shot.imageNodeId,shot.videoNodeId].includes(n.id)&&n.run?.status==="pending"))
    throw new Error("所选内容正在生成，请等原任务结束后再编辑。");
  return {projectId:project.id,id,nodeId,field,index,kind:field==="text"&&attached?.type==="video"?"video":def[2],
    label:(shot?"第 "+(index+1)+" 镜 · ":"")+def[0],maxLength:prompt?Number.MAX_SAFE_INTEGER:def[1],before:prompt?node.text||"":shot[field]||""};
}

export function targetCanvasEdit(project,{target="",field="auto",instruction}){
  if(!instruction?.trim())throw new Error("请先描述修改要求。");
  const number=singleShotIndex(instruction);
  const shots=getStoryboard(project).shots;
  if(number!==null&&(!shots[number]||target&&target!==shots[number].id))throw new Error("文字中的镜头与选中范围不一致，或镜头不存在。");
  const active=target||shots[number]?.id;
  const item=canvasTargets(project).find(t=>t.id===active);
  if(!item)throw new Error("请选中一个节点或写明第几镜。");
  if(item.type==="node")field="text";
  else if(field==="auto"){
    field=/标题|镜头名称|改名/.test(instruction)?"title":/视频提示词/.test(instruction)?"video":/生图提示词|图片提示词/.test(instruction)?"image"
      :/景别|特写|全景|远景|近景|中景|运镜|[仰俯跟]拍|推镜|拉远|推进|摇镜|环绕/.test(instruction)?"camera":"description";
  }
  return read(project,active,field);
}

export function previewCanvasEdit(project,options){
  const scope=targetCanvasEdit(project,options);
  const edit={...scope,after:changeText(scope.before,options.instruction,scope.field)};
  verifyScopedEdit(edit,scope.before);
  return edit;
}

export function scopedTextInput(project,options){
  const scope=targetCanvasEdit(project,options);
  return {action:scope.before.trim()?"polish":"draft",kind:scope.kind,text:scope.before,fieldLabel:scope.label,
    maxLength:Math.min(6000,scope.maxLength),context:"只返回这一项的新文本。"+options.instruction.trim(),
    nodeId:scope.nodeId||undefined,shotId:scope.index>=0?scope.id:undefined,scopedEdit:scope};
}

export function validateCanvasScope(project,scope){
  if(project.id!==scope.projectId)throw new Error("当前项目已切换。");
  const target=read(project,scope.id,scope.field);
  if(target.nodeId!==scope.nodeId||target.index!==scope.index||target.before!==scope.before)throw new Error("选中内容已经变化，请重新预览。");
}

export function applyCanvasEdit(project,edit,undo=false){
  const target=read(project,edit.id,edit.field);
  validateCanvasScope(project,{...edit,before:undo?edit.after:edit.before});
  const text=verifyScopedEdit({...edit,maxLength:target.maxLength},target.before,undo);
  const next=edit.field==="text"?{...project,nodes:project.nodes.map(n=>n.id===edit.id?{...n,text}:n)}
    :edit.nodeId?setShotPrompt(project,edit.id,edit.field,text):updateStoryboardShot(project,edit.id,{[edit.field]:text});
  const history=project.assistantUndo||[];
  return {...next,assistantUndo:undo?history.slice(0,-1):[...history.slice(-11),edit]};
}

export function undoCanvasEdit(project){
  const edit=project.assistantUndo?.at(-1);
  if(!edit)throw new Error("没有可撤销的助手修改。");
  return applyCanvasEdit(project,edit,true);
}
