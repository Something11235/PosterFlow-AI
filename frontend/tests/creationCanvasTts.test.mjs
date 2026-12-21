import test from "node:test";
import assert from "node:assert/strict";
import {
  CANVAS_NODE_TYPES, canvasNodeAtPoint, canvasNodeBox, incomingNodes, initialCanvasFields, isCanvasAudioNode, newCanvasNode, resizeCanvasNode,
} from "../src/components/creationCanvasLayout.js";
import { CANVAS_ICONS } from "../src/components/creationCanvasIcons.js";
import { SEED_TTS_MODEL } from "../src/lib/audioModels.js";
import { connectCanvasNodes } from "../src/lib/creationCanvasProject.js";
import { canvasAudioInputs } from "../src/lib/creationCanvasAudio.js";
import { canvasInputInfo, readCanvasReference } from "../src/lib/creationCanvasMedia.js";
import { canvasBatchDownloads, canvasDownloadName, canvasNodeDownloads } from "../src/lib/creationCanvasDownloads.js";
import { canvasFilmSources } from "../src/lib/canvasFilm.js";
import {
  addStoryboardShots, setShotModel, setShotReference, storyboardItemSignature, storyboardPlan,
} from "../src/lib/creationCanvasStoryboard.js";

function speechNode() {
  return { ...newCanvasNode("tts", 10, 25), run: {
    status: "completed", requestId: "read-1", duration_ms: 2400, billingMode: "platform",
    outputs: [{ kind: "audio", name: "voice.mp3", url: "https://example.invalid/voice.mp3", label: "朗读音频" }],
  } };
}

test("both creation menus list speech immediately before audio generation without changing explicit node titles", () => {
  const entries = Object.values(CANVAS_NODE_TYPES).map(spec => spec.label);
  const speech = entries.indexOf("语音合成");
  assert.ok(speech >= 0);
  assert.equal(entries[speech + 1], "音频生成");
  assert.equal(newCanvasNode("tts", 0, 0).title, "语音合成");
  assert.equal(newCanvasNode("audio", 0, 0).title, "音频生成");
  assert.equal(initialCanvasFields().nodes.find(node => node.type === "audio").title, "音频生成");
  for (const title of ["音频", "雨声 · 配声"]) {
    const node = newCanvasNode("audio", 0, 0, title);
    assert.equal(node.title, title);
    assert.equal(node.audioValues.mode, "reference");
  }
});

test("speech synthesis has a distinct creation entry, defaults and a resizable audio card", () => {
  const speech = newCanvasNode("tts", 40, 70), audio = newCanvasNode("audio", 40, 70);
  assert.equal(CANVAS_NODE_TYPES.tts.label, "语音合成");
  assert.ok(CANVAS_ICONS.tts && CANVAS_ICONS.tts !== CANVAS_ICONS.audio);
  assert.ok(isCanvasAudioNode(speech) && isCanvasAudioNode(audio));
  assert.equal(isCanvasAudioNode(null), false);
  assert.equal(speech.model, SEED_TTS_MODEL);
  assert.equal(speech.audioValues.model, SEED_TTS_MODEL);
  assert.equal(speech.audioValues.mode, "tts");
  assert.ok(speech.audioValues.voice_id);
  assert.equal(audio.model, "seed-audio-1.5");
  assert.equal(audio.audioValues.mode, "reference");
  const box = canvasNodeBox(speech);
  assert.deepEqual(box, canvasNodeBox(audio));
  assert.deepEqual(resizeCanvasNode(speech, "nw", -50, -20), { x:-10, y:50, width:box.width+50, height:box.height+20 });
  assert.equal(resizeCanvasNode(speech, "s", 0, -500).height, 168);
  const view = { x:-80, y:-120, k:1.5 };
  const placement = type => canvasNodeAtPoint(type, {x:400, y:390}, view, 900, 630);
  assert.deepEqual(placement("tts"), placement("audio"));
});

test("speech reads linked text in connection order, rejects media inputs and feeds audio and video", () => {
  const tts = newCanvasNode("tts", 0, 0);
  tts.audioValues.prompt = "尾声";
  const a = {...newCanvasNode("prompt", 0, 0), text:"第一句"};
  const b = {...newCanvasNode("prompt", 0, 0), text:"第二句"};
  const targets = ["audio", "video", "image", "reference", "frame", "tts"].map(type => newCanvasNode(type, 0, 0));
  const initial = { nodes:[a,b,tts,...targets], edges:[] };
  const project = connectCanvasNodes(connectCanvasNodes(initial, b.id, tts.id), a.id, tts.id);
  assert.deepEqual(incomingNodes(project, tts.id), [b,a]);
  assert.equal(canvasAudioInputs(project, tts).values.prompt, "第二句\n第一句\n尾声");
  for (const target of targets) {
    assert.throws(() => connectCanvasNodes(project, target.id, tts.id), /仅支持连接提示词/);
    if (["audio", "video"].includes(target.type)) {
      const next = connectCanvasNodes(project, tts.id, target.id);
      assert.deepEqual(incomingNodes(next, target.id), [tts]);
      if (target.type === "audio") assert.deepEqual(canvasAudioInputs(next, target).unavailable, [tts.title]);
    } else assert.throws(() => connectCanvasNodes(project, tts.id, target.id));
  }
});

test("a single MP3 is usable for downstream tasks, film assembly, and export with or without a local copy", async () => {
  const node = speechNode(), target = newCanvasNode("audio", 0, 0);
  const project = connectCanvasNodes({nodes:[node,target], edges:[]}, node.id, target.id);
  assert.deepEqual(canvasInputInfo(node), {kind:"audio", name:"voice.mp3", duration_ms:2400});
  const ref = await readCanvasReference("guest", "p", node, "video");
  assert.equal(ref.url, node.run.outputs[0].url);
  assert.equal(ref.duration_ms, 2400);
  node.run.outputs[0].assetId = "local-voice";
  const [item] = canvasNodeDownloads(project, node);
  assert.equal(item.kind, "audio");
  assert.equal(item.assetId, "local-voice");
  assert.equal(item.url, "");
  assert.equal(canvasDownloadName(item), "voice.mp3");
  assert.deepEqual(canvasFilmSources(project,"audio"), [item]);
  assert.deepEqual(canvasBatchDownloads(project), [item]);
  assert.equal(canvasAudioInputs(project, target).connected[0].url, "https://canvas.invalid/local-voice");
  node.run.status = "failed";
  assert.deepEqual(canvasBatchDownloads(project), []);
  await assert.rejects(readCanvasReference("guest", "p", node, "video"), /尚未完成/);
});

test("storyboard reviews verify the actual TTS output, duration and selected video model's audio support", () => {
  const speech = speechNode();
  speech.run.outputs[0].assetId = "cached";
  const project = addStoryboardShots({id:"p", nodes:[speech], edges:[]}, [{title:"海边", videoPrompt:"听海"}], {}, "s");
  const { id, videoNodeId } = project.storyboard.shots[0];
  const add = model => setShotReference(setShotModel(project,id,"video",model),id,"video",speech.id,true);
  assert.throws(() => add("muse-video-2-ext"), /不支持音频/);
  const linked = add("seedance-2.5");
  assert.equal(storyboardPlan(linked,[id],"video").items[0].error, "");
  const signature = storyboardItemSignature(linked,videoNodeId);
  speech.run.outputs[0].assetId = "changed";
  assert.notEqual(storyboardItemSignature(linked,videoNodeId),signature);
  delete speech.run.duration_ms;
  assert.match(storyboardPlan(linked,[id],"video").items[0].error, /时长/);
  speech.run.status = "pending";
  assert.match(storyboardPlan(linked,[id],"video").items[0].error, /请先/);
});
