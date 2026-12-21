import { defaultSeedAudio, SEED_AUDIO_MODEL } from "../lib/seedAudio.js";
import { SEED_TTS_MODEL } from "../lib/audioModels.js";

export const CANVAS_NODE_TYPES = {
  reference: { label: "参考素材", color: "#73d9b7" },
  prompt: { label: "提示词", color: "#c2aaec" },
  image: { label: "生图", color: "#7daaff" },
  video: { label: "视频", color: "#f3b57b" },
  tts: { label: "语音合成", color: "#f6c978" },
  audio: { label: "音频生成", color: "#e69ac4" },
  frame: { label: "尾帧", color: "#71ced2" },
};

export function isCanvasAudioNode(node) {
  return node?.type === "audio" || node?.type === "tts";
}

export const NODE_WIDTH = 226;
export const NODE_HEIGHT = 177;

export function canvasNodeHeight(type) {
  return type === "image" || type === "video" ? 218 : NODE_HEIGHT;
}

export function canvasNodeBox(node) {
  // Keep room for the parameter strip, audio controls and prompt counter.
  const generation = node.type === "image" || node.type === "video";
  const minimumHeight = generation ? 204 : isCanvasAudioNode(node) ? 168 : 144;
  const minimumWidth = generation ? NODE_WIDTH : node.type === "reference" ? 168 : 204;
  const clamp = (value, fallback, min) => Number.isFinite(value) ? Math.min(1600, Math.max(min, value)) : fallback;
  return {
    x: node.x, y: node.y,
    width: clamp(node.width, NODE_WIDTH, minimumWidth),
    height: clamp(node.height, canvasNodeHeight(node.type), minimumHeight),
  };
}

export function resizeCanvasNode(node, edge, dx, dy) {
  const start = canvasNodeBox(node);
  const box = canvasNodeBox({
    ...node,
    width: start.width + Math.round(edge.includes("w") ? -dx : edge.includes("e") ? dx : 0),
    height: start.height + Math.round(edge.includes("n") ? -dy : edge.includes("s") ? dy : 0),
  });
  if (edge.includes("w")) box.x += start.width - box.width;
  if (edge.includes("n")) box.y += start.height - box.height;
  return box;
}

export function placeBeside(nodes, source, next) {
  const box = canvasNodeBox(next);
  next.x = source.x + canvasNodeBox(source).width + 72;
  for (const other of nodes.map(canvasNodeBox).sort((a, b) => a.y - b.y)) {
    if (next.x < other.x + other.width && next.x + box.width > other.x &&
        next.y < other.y + other.height && next.y + box.height > other.y) {
      next.y = other.y + other.height + 36;
    }
  }
  return next;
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
    ...(type === "audio" && { model: SEED_AUDIO_MODEL, audioValues: defaultSeedAudio() }),
    ...(type === "tts" && { model: SEED_TTS_MODEL, audioValues: defaultSeedAudio("tts", SEED_TTS_MODEL) }) };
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
