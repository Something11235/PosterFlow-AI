// Generated videos are versioned by request. Uploaded videos are versioned by
// the immutable project asset id, including replacements with the same name.
function sourceOf(project, frameId) {
  const edge = project.edges.find(e => e.to === frameId);
  return edge && project.nodes.find(n => n.id === edge.from);
}

export function frameReady(source) {
  return source?.type === "reference" ? source.assetKind === "video" && !!source.assetId
    : source?.type === "video" && source.run?.status === "completed" && !!source.run.requestId;
}

export function frameInput(project, frameId) {
  const input = sourceOf(project, frameId);
  if (input?.type === "reference") {
    if (!frameReady(input)) throw new Error("请先在参考素材中上传一段视频。");
    return input;
  }
  if (!frameReady(input)) {
    throw new Error("请连接已上传视频的参考素材，或已生成视频的节点。");
  }
  return input;
}

function matches(source, frame) {
  if (!frameReady(source) || (frame.sourceNodeId && source.id !== frame.sourceNodeId)) return false;
  if (source.type === "reference") {
    return source.assetId === frame.sourceAssetId &&
      source.id === frame.sourceNodeId;
  }
  return source.run.requestId === frame.sourceRequestId;
}

export function needsFrameUpdate(project, node) {
  if (node.type !== "frame" || (!node.assetId && !node.url)) return false;
  return !matches(sourceOf(project, node.id), node);
}

// Called inside the transaction that owns the image blob. A late decoder
// cannot put a frame from an earlier upload on a new input or a deleted node.
export function saveFrame(project, id, input, assetId, url = "") {
  const source = {sourceNodeId:input.id, sourceAssetId:input.type === "reference" ? input.assetId : undefined,
    sourceRequestId:input.type === "video" ? input.run?.requestId : undefined};
  const target = project.nodes.find(n => n.id === id && n.type === "frame");
  if (!target || !matches(sourceOf(project,id), source)) throw new Error("视频输入已变化，请重新提取尾帧。");
  if (!assetId && !url) throw new Error("未读取到尾帧，请重新选择视频。");
  return {...project, nodes:project.nodes.map(n => n === target ? {...n, ...source, assetId, url} : n)};
}

export function acceptsFrameVideo(ref) {
  return ref.assetKind === "video" || (!ref.assetKind && !ref.assetId && !ref.url);
}

function hasFrameOutput(project, id) {
  return project.edges.some(e => e.from === id && project.nodes.some(n => n.id === e.to && n.type === "frame"));
}

export function setCanvasReference(project, id, metadata, assetId) {
  const node = project.nodes.find(n => n.id === id && n.type === "reference");
  if (!node) throw new Error("参考素材节点已移除。");
  if (metadata.assetKind !== "video" && hasFrameOutput(project,id)) {
    throw new Error("这个节点已连接提取尾帧，请选择视频或先断开连线。");
  }
  return {...project, nodes:project.nodes.map(n => n === node
    ? {...n, assetId, url:undefined, duration_ms:undefined, ...metadata} : n)};
}

// Follow explicit wiring and uploads, never a page visit. A generated video
// that finishes later only needs a frame if another node is already using it.
export function framesToPrepare(project, id, {consumersOnly = false} = {}) {
  const source = project.nodes.find(n => n.id === id);
  const targets = new Set(project.edges.filter(e => e.from === id).map(e => e.to));
  return project.nodes.filter(n => n.type === "frame" &&
    (source?.type === "frame" ? n.id === id : targets.has(n.id)) &&
    (!consumersOnly || project.edges.some(e => e.from === n.id)) &&
    frameReady(sourceOf(project, n.id)) && (!(n.assetId || n.url) || needsFrameUpdate(project, n)));
}
