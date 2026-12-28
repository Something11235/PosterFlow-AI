import {evenStops, gridSlices} from "./imageGridSplitter.js";
import {canvasNodePrompt, getShotQuote, getStoryboard, setShotReference} from "./creationCanvasStoryboard.js";
import {canvasGenerationSettings, canvasEffectiveControls} from "./creationCanvasGeneration.js";

export function initialGrid(count, ratio) {
  let rows = Math.max(1, Math.floor(Math.sqrt(count)));
  while (count % rows && rows > 1) rows--;
  const columns = Math.ceil(count / rows);
  const pair = columns > 8 ? [Math.min(count, 8), Math.ceil(count / 8)] : [columns, rows];
  return ratio === "9:16" ? pair.reverse() : pair;
}

export function draftGrid(width, height, [cols, rows], inset = 0) {
  const cells = gridSlices(evenStops(width, cols), evenStops(height, rows), "分镜");
  return cells.map(cell => {
    const trim = Math.min(Math.floor((Math.min(cell.width, cell.height) - 1) / 2), Math.max(0, Math.round(inset)));
    return {...cell, x:cell.x+trim, y:cell.y+trim, width:cell.width-2*trim, height:cell.height-2*trim};
  });
}

export function frameIssues(project, ids, count, shotId) {
  const shots = getStoryboard(project).shots.filter(item => !shotId || item.id === shotId);
  const seen = new Map(), issues = [];
  if (!shots.length) return ["镜头已移除，请重新选择。"];
  for (let i=0; i<Math.max(count, shots.length, ids.length); i++) {
    const id = ids[i], shot = shots.find(item => item.id === id);
    const cell = "第 " + (i+1) + " 格";
    if (i>=count) issues.push(cell+"缺图");
    else if (i>=shots.length) issues.push(cell+"多余");
    else if (!shot) issues.push(cell+"未选有效镜头");
    else if (seen.has(id)) issues.push(cell+"与第 "+seen.get(id)+" 格重复绑定");
    else if (shot.frame?.locked) issues.push(cell+"的「"+shot.title+"」已锁定");
    if (shot) seen.set(id,i+1);
  }
  return issues;
}

// A storyboard still is a separate, local version. It never impersonates a paid
// generation or changes the run, request ID or output of an image/video node.
export function bindFrames(project, ids, files, ratio, shotId, personal) {
  const issues = frameIssues(project, ids, files.length, shotId);
  if (issues.length) throw new Error(issues.join("，"));
  const previous = [], board = getStoryboard(project);
  const shots = board.shots.map(shot => {
    const cell = ids.indexOf(shot.id);
    if (cell<0) return shot;
    if (!files[cell]) throw new Error("第 "+(cell+1)+" 格缺图");
    const frame = {assetId:files[cell], ...(shotId&&personal&&{personal}), ratio, cell:cell+1, version:(shot.frame?.version || 0)+1};
    previous.push({id:shot.id, frame:shot.frame, applied:frame.assetId});
    return {...shot,frame};
  });
  return {...project, storyboard:{...board, shots, previous}};
}

export function undoFrames(project) {
  const {previous, ...board} = getStoryboard(project);
  if (!previous?.length) throw new Error("没有上一版分镜。");
  const shots = board.shots.map(shot => {
    const item = previous.find(row=>row.id===shot.id);
    if (!item) return shot;
    if (shot.frame?.locked || shot.frame?.assetId !== item.applied) throw new Error("画面已锁定或发生变化。");
    const next = {...shot};
    if (item.frame) next.frame = item.frame;
    else delete next.frame;
    return next;
  });
  return {...project, storyboard:{...board,shots}};
}

export function connectFrameForVideo(project,id,context) {
  const shot = getStoryboard(project).shots.find(item=>item.id===id);
  if (!shot?.frame) throw new Error("请先绑定画面。");
  let next = project;
  const found = project.nodes.find(n=>n.frameOf===id && n.assetId===shot.frame.assetId);
  const node = found || {id:crypto.randomUUID(), type:"reference", frameOf:id, assetId:shot.frame.assetId,
    assetKind:"image", title:shot.title+" · 预览 v"+shot.frame.version, filename:"分镜.png",
    x:0,y:project.nodes.reduce((bottom,n)=>Math.max(bottom,n.y+350),0)};
  if (!found) next = {...project,nodes:[...project.nodes,node]};
  for (const edge of project.edges.filter(e=>e.to===shot.videoNodeId && e.from!==node.id)) {
    if (next.nodes.some(n=>n.id===edge.from && n.frameOf===id)) next=setShotReference(next,id,"video",edge.from,false,context);
  }
  return setShotReference(next,id,"video",node.id,true,context);
}

export function frameBasis(project) {
  return JSON.stringify(getStoryboard(project).shots.map(s=>[s.id, s.frame, s.title, canvasNodePrompt(project,s.imageNodeId)]));
}

export function addFrameDraft(project,plan) {
  if (project.nodes.some(n=>n.frameDraft && n.run?.status==="pending")) throw new Error("请先查询原任务。");
  if (frameBasis(project)!==plan.basis) throw new Error("镜头已变化，请重新核对报价。");
  if (plan.error) throw new Error(plan.error);
  const {prompt,model,params,shotId,grid,ratio,ids,nodeId,promptId} = plan;
  const y = project.nodes.reduce((bottom,n)=>Math.max(bottom,n.y+360),0);
  const title = shotId ? "单镜重绘草稿" : "分镜组合草稿";
  const input = {id:promptId, type:"prompt", title:title+" · 描述", text:prompt,x:0,y};
  const target = {id:nodeId, type:"image", model, params, title, frameDraft:{shotId,grid,ratio,ids}, x:300, y};
  const original = getStoryboard(project).shots.find(s=>s.id===shotId);
  const refs = original ? project.edges.filter(e=>e.to===original.imageNodeId && project.nodes.some(n=>n.id===e.from && n.type!=="prompt")) : [];
  return {...project, nodes:[...project.nodes,input,target],
    edges:[...project.edges,{id:crypto.randomUUID(),from:promptId,to:nodeId},...refs.map(e=>({id:crypto.randomUUID(),from:e.from,to:nodeId}))]};
}

export function framePlan(project,context,{shotId,ratio,grid,model,note=""}) {
  const board = getStoryboard(project);
  const shots = board.shots.filter(s=>!shotId || shotId===s.id);
  const lines = shots.map((s,i)=> (i+1)+". "+s.title+" "+(s.description || canvasNodePrompt(project,s.imageNodeId)));
  const prompt = [
    shotId ? canvasNodePrompt(project,shots[0]?.imageNodeId) :
      "生成一张分镜组合图，"+grid[0]+" 列、"+grid[1]+" 行等分，无边框、无编号、无文字，每格画幅 "+ratio+"。按从左往右、从上往下安排，保持角色一致。\n"+board.script+"\n"+lines.join("\n"),
    note.trim(),
  ].filter(Boolean).join("\n");
  const plan = {basis:frameBasis(project),prompt,grid,ratio,shotId,ids:shots.map(s=>s.id),nodeId:crypto.randomUUID(),promptId:crypto.randomUUID()};
  try {
    if (!shots.length || grid[0]*grid[1]!==shots.length) throw new Error("请先让格子数与镜头数一致。");
    if (shots.some(s=>s.frame?.locked)) throw new Error("画面已锁定，请先解锁或选择其他单镜。");
    if (!prompt || Array.from(prompt).length>6000) throw new Error("请填写镜头内容并控制在 6000 字以内。");
    const source = shotId && project.nodes.find(n=>n.id===shots[0].imageNodeId);
    const settings = canvasGenerationSettings({kind:"image",context,model:model||source?.model,params:!model||model===source?.model?source?.params:{}});
    const aspect = canvasEffectiveControls(settings).find(c=>c.label==="画幅");
    const choice = aspect?.options?.find(o=>o.label===ratio||o.value===ratio);
    plan.model=settings.model;
    plan.params=choice?{...settings.params,[aspect.key]:choice.value}:settings.params;
    const temp = addFrameDraft(project,plan);
    const quote = getShotQuote(temp,{imageNodeId:plan.nodeId},"image",context);
    return {...plan,quote,error:quote.error || (quote.imageCount>1 ? "此模型一次生成 "+quote.imageCount+" 张，请选择单张模型。" : "")};
  } catch(error) {return {...plan,error:error.message};}
}

export function exportShotList(project) {
  let endMs=0;
  const shots = getStoryboard(project).shots.map(shot=>{
    const startMs=endMs;
    endMs+=1000*(shot.suggestedDuration || 5);
    const nodes=project.nodes.filter(n=>project.edges.some(e=>e.from===n.id && e.to===shot.imageNodeId));
    return {id:shot.id,title:shot.title,description:shot.description,camera:shot.camera,startMs,endMs,
      frame:shot.frame, references:nodes.filter(n=>n.type!=="prompt").map(n=>({id:n.id,assetId:n.assetId,version:n.libraryVersionId}))};
  });
  return {format:"posterflow-shots-1",projectId:project.id,ratio:project.workflowTemplate?.ratio || "16:9",shots};
}
