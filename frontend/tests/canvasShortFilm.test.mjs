import assert from "node:assert/strict";
import test from "node:test";
import { applyShortFilmShots, shortFilmProject, shortFilmStage, shortFilmTextInput } from "../src/lib/canvasShortFilm.js";
import { getShotNodes, setShotModel, storyboardPlan } from "../src/lib/creationCanvasStoryboard.js";

const brief = "一位钟表匠在关门前发现停摆的旧闹钟里藏着一封信。";
const initial = () => ({
  id: "short-film", nodes: [], edges: [],
  ...shortFilmProject({ name: "最后一封信", brief, style: "暖光", ratio: "16:9" }),
});

test("the short film uses six five-second shots, initializes compatible aspect ratios, and opens with an unsubmitted quote", () => {
  const start = initial();
  assert.deepEqual(start.film, { ratio: "16:9" });
  assert.equal(start.storyboard.shots.length, 0);
  const project = applyShortFilmShots(start, {});
  const shots = project.storyboard.shots;
  assert.equal(shots.length, 6);
  assert.ok(project.nodes.every(item => item.run === undefined));
  for (const shot of shots) {
    const { video, videoPrompt } = getShotNodes(project, shot);
    assert.equal(video.params.duration, 5);
    assert.equal(video.params.size, "16:9");
    assert.match(videoPrompt.text, /暖光/);
    assert.ok(videoPrompt.text.includes(brief));
  }
  const changed = setShotModel(project, shots[0].id, "video", "seedance-2-5-flash");
  assert.deepEqual(getShotNodes(changed, shots[0]).video.params, { duration: 5, size: "16:9" });
  const quote = storyboardPlan(project, shots.map(shot => shot.id), "video");
  assert.ok(quote.items.every(item => !item.error && item.quote.credits > 0));
  assert.ok(quote.reservedCredits >= quote.credits);
  assert.throws(() => applyShortFilmShots(project, {}), /已有分镜/);
});

test("AI suggestions are tied to the reviewed story and keep five-second timing", () => {
  const project = initial();
  const input = shortFilmTextInput(project);
  assert.equal(input.shot_count, 6);
  assert.ok(input.script.includes(brief));
  const proposal = { id: "draft", input, shots: Array.from({ length: 6 }, (_, i) => ({
    title: "草案 " + (i + 1), duration: 7, description: "钟表匠拆信",
  })) };
  const next = applyShortFilmShots(project, {}, proposal);
  assert.ok(next.storyboard.shots.every(shot => shot.suggestedDuration === 5));
  assert.throws(() => applyShortFilmShots({ ...project, storyboard: { script: "改过的剧情", shots: [] } }, {}, proposal), /梗概已更新/);
});

test("stage review omits completed and pending jobs, and a single-shot retry quotes just that shot", () => {
  const project = applyShortFilmShots(initial(), {});
  const ids = project.storyboard.shots.map(shot => shot.id);
  const jobs = new Map(project.storyboard.shots.slice(0, 3).map((shot, i) => [shot.videoNodeId, ["completed", "pending", "failed"][i]]));
  const partial = {
    ...project, nodes: project.nodes.map(node => jobs.has(node.id) ? {
      ...node, run: { requestId: node.id + "-original-run", status: jobs.get(node.id) },
    } : node),
  };
  assert.deepEqual(shortFilmStage(partial, "video"), { completed: 1, pending: 1, failed: 1, remaining: ids.slice(2) });
  const retry = storyboardPlan(partial, [ids[2]], "video");
  assert.equal(retry.items.length, 1);
  assert.equal(retry.items[0].requestId, project.storyboard.shots[2].videoNodeId + "-original-run");
  assert.equal(retry.items[0].error, "");
  assert.equal(retry.credits, retry.items[0].quote.credits);
});
