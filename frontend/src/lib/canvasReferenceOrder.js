import { incomingNodes, newCanvasNode, placeBeside } from "../components/creationCanvasLayout.js";
import { canvasGenerationSettings, canvasModelCapabilities, imageRoles, validateCanvasInputs } from "./creationCanvasGeneration.js";
import { canvasInputInfo, canvasInputSource } from "./creationCanvasMedia.js";
import { connectCanvasNodes } from "./creationCanvasProject.js";
import { setCanvasReference } from "./creationCanvasFrames.js";
import { KLING45 } from "./kling45.js";
import { MUSE_VIDEO } from "./museVideo.js";

const names = {image:"图", video:"视频", audio:"音频", document:"文档"};
const frames = {first_frame:"首帧", last_frame:"尾帧"};
const media = nodes => nodes.filter(n => n.type !== "prompt");

export function sourceStatus(node, frameStatus) {
  if (node.type === "frame") return frameStatus?.get(node.id) || (node.assetId || node.url ? "" : "等待取帧");
  if (node.run?.status === "pending") return "生成中";
  if (node.run?.status === "failed") return "生成失败";
  const output = canvasInputSource(node);
  if (output?.assetId || output?.url) return "";
  return node.type === "image" ? "等待生图" : node.type === "reference" ? "等待上传" : "等待生成";
}

// The edge order is already persisted and consumed by generation, quotes and
// workflow export. An unfinished image occupies its own position in that order.
export function referenceLayout(settings, inputs) {
  if (!settings?.params || !["image","video"].includes(settings.kind)) return null;
  const {kind, model, params} = settings;
  const nodes = media(inputs);
  const refs = nodes.map(canvasInputInfo);
  const {maxImages, controls} = canvasModelCapabilities(kind, model, params, settings);
  const video = kind === "video";
  const roles = video ? imageRoles(settings, refs) : [];
  const counts = {};
  const items = nodes.map((node,i) => {
    const type = refs[i].kind;
    const ordinal = counts[type] = (counts[type] || 0) + 1;
    const role = model === MUSE_VIDEO && params.generation_type === "frame" ? "first_frame" : roles[i];
    const label = frames[role] || names[type] + " " + ordinal;
    return {node, type, label, ordinal, role};
  });
  const n = counts.image || 0;
  const onlyImages = nodes.length === n;
  const modes = controls.find(c => c.key === "imageMode")?.options?.map(o => o.value) || [];
  const canPair = video && onlyImages && n <= 2 && modes.includes("frames");
  const pair = video && onlyImages && n <= 2 && (model === KLING45 || canPair && (
    params.imageMode === "frames" || params.imageMode === "auto" && n === 1 && roles[0] === "first_frame"));
  const slots = pair ? ["首帧","尾帧"].map((label, i) => items[i] || {type:"image",label,ordinal:i+1}) : items;
  // Bind an edit to the exact target, configuration and connected sources shown.
  const stamp = JSON.stringify([kind,model,params.imageMode,params.generation_type,params.task,
    params.omni_reference_task_type,items.map(({node,type})=>[node.id,type])]);
  return {items, slots, stamp, counts, pair, canPair, maxImages, canReference:canPair && modes.includes("reference"),
    auto:pair && model !== KLING45 && params.imageMode === "auto", mode:params.imageMode};
}

function reorder(project, target, ids) {
  const byId = new Map(project.edges.filter(e => e.to === target).map(e => [e.from,e]));
  let index = 0;
  const edges = project.edges.map(e => e.to === target && ids.includes(e.from) ? byId.get(ids[index++]) : e);
  if (index !== ids.length || new Set(ids).size !== ids.length) throw new Error("连线已变化，请重新选择素材。");
  return {...project, edges};
}

export function editReferenceOrder(project, id, change, context, upload) {
  const target = project.nodes.find(n => n.id === id);
  if (!target || !["image","video"].includes(target.type)) throw new Error("请重新选择生图或视频节点。");
  if (target.run?.status === "pending") throw new Error("请等当前任务结束后再调整素材。");
  const config = {kind:target.type, model:target.model, params:target.params, context};
  let settings = canvasGenerationSettings(config);
  const layout = referenceLayout(settings, incomingNodes(project, id));
  if (change.stamp !== layout.stamp) throw new Error("模型或连线已变化，请重新查看素材顺序。");
  const {action, type = "image", index, to} = change;
  const ids = layout.items.filter(item => item.type === type).map(item => item.node.id);
  let next = project;
  let mode;
  if (action === "move") {
    if (!ids[index] || !ids[to]) throw new Error("只能调整同类素材的顺序。");
    ids.splice(to,0,...ids.splice(index,1));
    next = reorder(project,id,ids);
  } else if (action === "remove") {
    if (!ids[index]) throw new Error("请先选择要断开的素材。");
    return {...project,edges:project.edges.filter(e => !(e.to === id && e.from === ids[index]))};
  } else if (action === "mode") {
    if (!(change.mode === "frames" && layout.canPair || change.mode === "reference" && layout.canReference)) {
      throw new Error("当前模型或素材组合不支持这个图片用途。");
    }
    mode = change.mode;
  } else if (action === "assign") {
    if (type !== "image" || !Number.isInteger(index) || index < 0 || index > ids.length) throw new Error("请先选择首帧。");
    let source = project.nodes.find(n => n.id === change.sourceId);
    if (upload) {
      if (upload.metadata?.assetKind !== "image" || !upload.assetId) throw new Error("请上传图片。");
      source = placeBeside(project.nodes,target,newCanvasNode("reference",0,target.y),"left");
      next = setCanvasReference({...project,nodes:[...project.nodes,source]}, source.id,upload.metadata,upload.assetId);
    }
    if (!source || canvasInputInfo(source).kind !== "image") throw new Error("请连接图片、尾帧或生图节点。");
    const from = ids.indexOf(source.id);
    if (from === index) return project;
    if (from >= 0) {
      if (!ids[index]) throw new Error("这张图已连接，请选择另一个图片节点。");
      [ids[index],ids[from]] = [ids[from],ids[index]];
      next = reorder(project,id,ids);
    } else {
      const old = ids[index];
      const wired = connectCanvasNodes({...next, edges:next.edges.filter(e => !(e.to === id && e.from === old))},source.id,id);
      if (!old) next = wired;
      else {
        const fresh = wired.edges.find(e => e.to === id && e.from === source.id);
        if (!fresh || wired.edges.length !== next.edges.length) throw new Error("请先断开不兼容的视频素材。");
        next = {...next, edges:next.edges.map(e => e.to === id && e.from === old ? fresh : e)};
      }
    }
    // Only explicitly filling the tail slot selects paired frames. Ordinary
    // connections to the general port still follow the model's automatic mode.
    if (layout.auto && index === 1) mode = "frames";
  } else throw new Error("请选择素材操作。");
  if (mode) {
    settings = canvasGenerationSettings({...config, model:settings.model, params:{...settings.params,imageMode:mode}});
    if (settings.params.imageMode !== mode) throw new Error("当前模型不支持这个图片用途。");
    next = {...next,nodes:next.nodes.map(n => n.id === id ? {...n, model:settings.model, params:settings.params} : n)};
  }
  validateCanvasInputs(settings, media(incomingNodes(next,id)).map(canvasInputInfo), {partial:true});
  return next;
}
