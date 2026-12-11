import { addStoryboardShots, getShotNodes, getStoryboard } from "./creationCanvasStoryboard.js";

export const SHORT_FILM = { id: "30-second-story", label: "30 秒剧情短片", count: 6, seconds: 5 };

const beats = [
  ["开场", "交代主角、地点和正在发生的事。", "全景，缓慢推近"],
  ["目标", "通过一个动作，让观众看清主角想要什么。", "中近景，跟随视线"],
  ["阻碍", "呈现一个打断计划的具体事件。", "中景，随动作轻移"],
  ["抉择", "用一个可见的动作表现主角如何做出选择。", "近景，短暂停留"],
  ["结果", "表现抉择引发的变化，延续上一镜的空间关系。", "中景，跟随主体"],
  ["余韵", "以呼应开场的一幅画面收束故事。", "远景，缓慢拉远"],
];

export function shortFilmProject({ name, brief, style, ratio }) {
  name = name.trim();
  brief = brief.trim();
  style = style.trim();
  if (!name || name.length > 64 || !brief || brief.length > 2400 || style.length > 80 || !["9:16", "16:9"].includes(ratio)) {
    throw new Error("请填写有效的项目名称、故事梗概和成片画幅。");
  }
  return {
    name, canvasView: "storyboard", storyboard: { script: brief, shots: [] },
    workflowTemplate: { id: SHORT_FILM.id, ratio, style }, film: { ratio },
  };
}

export function shortFilmTextInput(project) {
  const { ratio, style } = project.workflowTemplate;
  return {
    action: "split", shot_count: SHORT_FILM.count, workflowTemplate: SHORT_FILM.id,
    script: [
      "制作一支 30 秒剧情短片，分为 6 镜，每镜 5 秒。保持角色造型、场景和动作连续。",
      "按开场、目标、阻碍、抉择、结果、余韵展开。写清各镜可见的动作，原稿有台词时保留关键台词。",
      "画幅 " + ratio + (style ? "，视觉风格 " + style : "") + "。",
      "故事原稿", getStoryboard(project).script.trim(),
    ].join("\n"),
  };
}

export function applyShortFilmShots(project, context, proposal) {
  if (project.workflowTemplate?.id !== SHORT_FILM.id || getStoryboard(project).shots.length) {
    throw new Error("当前项目已有分镜，请先确认现有镜头。");
  }
  const { ratio, style } = project.workflowTemplate;
  const script = getStoryboard(project).script.trim();
  if (!script) throw new Error("请先填写故事梗概。");
  if (proposal && proposal.input?.script !== shortFilmTextInput(project).script) {
    throw new Error("梗概已更新，请重新生成分镜草案。");
  }
  const rows = proposal?.shots || beats.map(([title, description, camera]) => ({
    title, description, camera,
    imagePrompt: script + "\n参考方向：" + description,
    videoPrompt: script + "\n本镜安排：" + description,
  }));
  const direction = "画幅 " + ratio + (style ? "，视觉风格：" + style : "") + "。";
  return addStoryboardShots(project, rows.map(row => ({
    ...row, duration: SHORT_FILM.seconds, ratio,
    imagePrompt: [row.imagePrompt, direction].filter(Boolean).join("\n"),
    videoPrompt: [row.videoPrompt, direction].filter(Boolean).join("\n"),
  })), context, proposal?.id);
}

export function shortFilmStage(project, kind) {
  const stage = { completed: 0, pending: 0, failed: 0, remaining: [] };
  for (const shot of getStoryboard(project).shots) {
    const status = getShotNodes(project, shot)[kind]?.run?.status;
    if (status === "completed" || status === "pending" || status === "failed") stage[status]++;
    if (status !== "completed" && status !== "pending") stage.remaining.push(shot.id);
  }
  return stage;
}
