// Only a mounted canvas owns polling. Standalone workspaces can take over when
// the project is closed. Never expose a different account's active requests.
const polling = new Map();

export function claimCanvasPolling(owner, rows) {
  const ids = new Set(rows.filter(row => row.type !== "canvas" &&
    (row.status === "running" || row.status === "unknown")).map(row => row.id));
  polling.set(owner, ids);
  return () => { if (polling.get(owner) === ids) polling.delete(owner); };
}

export function canvasOwnsTask(owner, id) {
  return polling.get(owner)?.has(id) ?? false;
}

const mediaNames = { image: "生图", video: "视频", audio: "音频", tts: "语音合成" };
const pptNames = { generate: "生成演示稿", regenerate: "重做指定页", motion: "编排动效", edit: "修改页面", chat: "PPT 对话", partial: "已保存部分页面" };

function reason(value) {
  if (typeof value !== "string" || /https?:|data:|bearer |sk-|api[_ -]?key|token=|[a-z0-9+/]{48}/i.test(value)) return "";
  return value.replace(/\s+/g, " ").trim().slice(0, 110);
}

export function canvasTaskRows(project, missingText = false, activeRuns) {
  if (!project) return [];
  const rows = [];
  for (const node of project.nodes) {
    const run = node.run;
    if (!run?.requestId || !Object.hasOwn(mediaNames, node.type)) continue;
    const preparing = run.status === "pending" && run.phase === "preparing";
    const unknown = /查不到|未查到|未找到|待确认|中断|超时|未确认|网络|遇到问题|暂时无法|无法连接|重新配置|Failed to fetch/i.test(run.message);
    const interrupted = preparing && !activeRuns?.has(run.requestId);
    const status = run.status === "pending" ? (unknown || interrupted ? "unknown" : "running") : run.status;
    const billing = run.billingMode === "own_key" ? "custom" : "platform";
    const type = node.type === "tts" ? "audio" : node.type;
    const expired = status === "completed" && type === "audio" && !run.outputs?.length;
    rows.push({
      id: run.requestId, projectId: project.id, nodeId: node.id, type, status,
      title: project.name + " · " + (node.title || mediaNames[node.type]),
      model: run.model, createdAt: run.startedAt || project.updatedAt, billing,
      refund: billing === "platform" && run.billingStatus === "refunded" ? "refunded" : undefined,
      error: status === "failed" ? reason(run.message) || "生成失败，请到原节点查看详情。" : "",
      canQuery: run.status === "pending" && !preparing, canRetry: status === "failed",
      hint: preparing ? "尚未提交。若准备已中断，请在原节点取消准备。" :
        expired ? "音频链接已失效，请检查本机保存的文件。" :
        status === "unknown" ? "请查询原编号，不要重复生成。" :
        status === "failed" ? "回到此节点确认参数后，可单独重新生成。" : "",
    });
  }
  const task = project.textRequest || project.textProposal || project.textReceipt;
  if (task?.id) {
    const status = project.textRequest ? missingText ? "unknown" : "running" : task.status === "failed" ? "failed" : "completed";
    const action = task.input?.action || task.action;
    rows.push({
      id: task.id, type: "canvas", projectId: project.id, nodeId: task.input?.nodeId || task.nodeId,
      title: project.name + (action === "split" ? " · 剧本拆镜" : " · 提示词助写"),
      model: task.model, createdAt: task.at || (project.textReceipt?.id === task.id && project.textReceipt.at) || project.updatedAt, billing: "platform", status,
      canQuery: Boolean(project.textRequest), canRetry: false,
      refund: task.billing?.status === "refunded" ? "refunded" : undefined,
      error: status === "failed" ? reason(project.textError) || "AI 文本任务未完成。" : "",
      hint: status === "failed" ? "请回到原项目检查输入后再发起。" :
        !project.textProposal && status === "completed" ? "建议已处理，请查看当前项目。" : "",
    });
  }
  return rows;
}

// A deck uses a separate request for its outline and every slide. Track the
// first request ID across steps; the editor keeps querying the current step ID.
export function pptTaskRows(project, projectId, updatedAt, interrupted) {
  const run = project.generation;
  const paused = run?.status === "paused";
  const task = project.pending || (paused ? { id: run.groupId || run.retryId, action: run.mode || "generate",
    at: run.startedAt, model: run.settings?.model, error: run.error } : project.lastTask);
  if (!task?.id) return [];
  const step = task.action === "outline" || task.action === "page";
  const action = step ? run?.mode || "generate" : task.action;
  const status = project.pending ? interrupted ? "unknown" : "running" :
    paused || task.status === "failed" ? "failed" : "completed";
  const total = run?.targets?.length || run?.outline?.slides?.length;
  const progress = (step || paused) && total ? " · " + run.completed + "/" + total + " 页" : "";
  const name = project.name || (step || paused ? run?.outline?.title : project.deck?.title);
  return [{
    id: step && run?.groupId || task.groupId || task.id, type: "ppt", projectId, status,
    title: (name ? name + " · " : "") + (pptNames[action] || "演示稿") + progress,
    createdAt: (step && run?.startedAt) || task.at || updatedAt, billing: "platform", model: task.model,
    refund: (paused ? run.failedStepBilling : task.billing?.status) === "refunded" ? "refunded" : undefined,
    error: status === "failed" ? reason(task.error) || "演示稿任务未完成。" : "",
    canQuery: Boolean(project.pending), canRetry: paused || (status === "failed" && action === "chat"),
    hint: paused ? "在演示稿中确认继续，已完成页保留并按实际用量结算。" :
      status === "failed" && action === "edit" ? "请重新选择原页面的元素并填写修改要求。" :
      status === "unknown" ? "请在演示稿中核实当前步骤的进度。" : "",
  }];
}
