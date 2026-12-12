import { defaultSeedAudio, SEED_AUDIO_MODEL } from "../lib/seedAudio.js";

export const CANVAS_NODE_TYPES = {
  reference: { label: "参考素材", color: "#73d9b7" },
  prompt: { label: "提示词", color: "#c2aaec" },
  image: { label: "生图", color: "#7daaff" },
  video: { label: "视频", color: "#f3b57b" },
  audio: { label: "音频", color: "#e69ac4" },
  frame: { label: "尾帧", color: "#71ced2" },
};

export const NODE_WIDTH = 226;
export const NODE_HEIGHT = 177;
export const PORT_Y = 86;

export function canvasNodeHeight(type) {
  return type === "image" || type === "video" ? 218 : NODE_HEIGHT;
}

// Keep the new card under the pointer, including near the edge of a zoomed board.
export function canvasNodeAtPoint(type, point, view, width, height) {
  function origin(center, translation, extent, size) {
    const start=(8-translation)/view.k;
    const end=(extent-8-translation)/view.k-size;
    return Math.round(Math.max(start,Math.min(center-size/2,end)));
  }
  return {
    x:origin(point.x,view.x,width,NODE_WIDTH),
    y:origin(point.y,view.y,height,canvasNodeHeight(type)),
  };
}

export function moveCanvasNode(project, id, dx, dy, viewport) {
  if ((!dx && !dy) || !Number.isFinite(dx) || !Number.isFinite(dy)) return project;
  return {
    ...project,
    ...(!project.viewport && viewport ? { viewport } : {}),
    nodes: project.nodes.map(node => node.id === id ? { ...node, x: node.x + dx, y: node.y + dy } : node),
  };
}

export function newCanvasNode(type, x, y, title = CANVAS_NODE_TYPES[type].label) {
  return { id: crypto.randomUUID(), type, title, x, y, text: "",
    ...(type === "audio" && { model: SEED_AUDIO_MODEL, audioValues: defaultSeedAudio() }) };
}

export function initialCanvasFields(name = "我的分镜项目") {
  const reference = newCanvasNode("reference", 0, 0);
  const prompt = newCanvasNode("prompt", 0, 214);
  const image = newCanvasNode("image", 298, 107, "生成分镜图");
  const video = newCanvasNode("video", 596, 107, "生成视频镜头");
  const frame = newCanvasNode("frame", 894, 0, "提取尾帧");
  const audio = newCanvasNode("audio", 894, 214);
  const edges = [[reference, image], [prompt, image], [image, video], [video, frame], [video, audio]]
    .map(([from, to]) => ({ id: crypto.randomUUID(), from: from.id, to: to.id }));
  return { name, nodes: [reference, prompt, image, video, frame, audio], edges };
}

export function incomingNodes(project, nodeId) {
  return project.edges.filter(edge => edge.to === nodeId)
    .map(edge => project.nodes.find(node => node.id === edge.from)).filter(Boolean);
}

export function connectionPath(start, end) {
  const bend = Math.max(37, Math.min(150, Math.abs(end.x - start.x) * 0.52));
  return `M ${start.x} ${start.y} C ${start.x + bend} ${start.y}, ${end.x - bend} ${end.y}, ${end.x} ${end.y}`;
}

export function needsFrameUpdate(project, node) {
  if (node.type !== "frame" || (!node.assetId && !node.url)) return false;
  const source = incomingNodes(project, node.id).find(n => n.type === "video");
  return !source || source.run?.status !== "completed" || source.run.requestId !== node.sourceRequestId
    || Boolean(node.sourceNodeId && source.id !== node.sourceNodeId);
}
