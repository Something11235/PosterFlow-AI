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

// Map former defaults for display only. Never rewrite stored titles or user-named assets.
export function canvasViewProject(project) {
  const legacy = node => (node.type === "prompt" && node.title === "视频提示词")
    || (node.type === "reference" && node.title === "参考图");
  if (!project.nodes.some(legacy)) return project;
  return { ...project, nodes: project.nodes.map(node => legacy(node)
    ? { ...node, title: CANVAS_NODE_TYPES[node.type].label } : node) };
}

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

export function placeBeside(nodes, source, next, side = "right") {
  const box = canvasNodeBox(next);
  next.x = side === "left" ? source.x - box.width - 72 : source.x + canvasNodeBox(source).width + 72;
  for (const other of nodes.map(canvasNodeBox).sort((a, b) => a.y - b.y)) {
    if (next.x < other.x + other.width && next.x + box.width > other.x &&
        next.y < other.y + other.height && next.y + box.height > other.y) {
      next.y = other.y + other.height + 36;
    }
  }
  return next;
}

// Toolbar additions have no explicit drop point. Pick a nearby free spot,
// including on narrow screens where only one column fits in the viewport.
export function placeCanvasNode(nodes, node, view, width, height) {
  const rects = nodes.map(canvasNodeBox);
  const box = canvasNodeBox(node);
  const {k} = view;
  const left = (16 - view.x) / k, right = Math.max(left,(width-16-view.x)/k-box.width);
  const top = (12 - view.y) / k, bottom = Math.max(top,(height-42-view.y)/k-box.height);
  const distance = (n,start,end) => Math.max(0,start-n,n-end);
  let best = Infinity, position;
  function offer(x,y) {
    x = Math.round(x); y = Math.round(y);
    const cost = Math.hypot(x-box.x,y-box.y) + 5*Math.hypot(distance(x,left,right),distance(y,top,bottom));
    if (cost >= best || rects.some(r => x < r.x+r.width+24 && x+box.width+24 > r.x &&
      y < r.y+r.height+16 && y+box.height+16 > r.y)) return;
    best = cost; position = {x,y};
  }
  offer(box.x,box.y);
  for (const r of rects) {
    for (const x of [r.x,box.x]) {
      offer(x,r.y+r.height+32);
      offer(x,r.y-box.height-32);
    }
    for (const y of [r.y,box.y]) {
      offer(r.x+r.width+64,y);
      offer(r.x-box.width-64,y);
    }
  }
  return {...node,...position};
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

export { needsFrameUpdate } from "../lib/creationCanvasFrames.js";
