import test from "node:test";
import assert from "node:assert/strict";
import { canvasOwnsTask, canvasTaskRows, claimCanvasPolling, pptTaskRows } from "../src/lib/localCenter.js";
import { claimPptStep, finishPptStep, startPptGeneration, resumePptGeneration, pptStepBody } from "../src/lib/pptGeneration.js";
import { newPptProject, restorePptProject } from "../src/lib/pptProject.js";

const source = { id: "p", name: "短片", updatedAt: 50, nodes: [
  { id: "shot", type: "video", run: { requestId: "original", status: "pending", prompt: "private draft", startedAt: 5 } },
  { id: "failed", type: "audio", run: { requestId: "track", status: "failed", message: "预留已退回", billingStatus: "refunded" } },
  { id: "own", type: "image", run: { requestId: "ref", status: "failed", billingMode: "own_key", message: "https://private.invalid", billingStatus: "refunded" } },
  { id: "prompt", type: "prompt" },
] };

test("canvas rows use media request IDs and nodes, never the prompt or service URLs", () => {
  const rows = canvasTaskRows(source);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].id, "original");
  assert.equal(rows[0].projectId, "p");
  assert.equal(rows[0].nodeId, "shot");
  assert.equal(rows[0].createdAt, 5);
  assert.ok(rows[0].canQuery);
  assert.equal(rows[1].refund, "refunded");
  assert.ok(rows[1].canRetry);
  assert.equal(rows[2].billing, "custom");
  assert.equal(rows[2].refund, undefined);
  assert.doesNotMatch(JSON.stringify(rows), /private/);
});

test("live canvas polling is scoped to the open account and original pending requests", () => {
  const rows = canvasTaskRows(source);
  const release = claimCanvasPolling("A", rows);
  assert.equal(canvasOwnsTask("B", "original"), false);
  assert.equal(canvasOwnsTask("A", "track"), false);
  assert.ok(canvasOwnsTask("A", "original"));
  const close = claimCanvasPolling("A", rows);
  release();
  assert.ok(canvasOwnsTask("A", "original"));
  close();
  assert.equal(canvasOwnsTask("A", "original"), false);
});

test("canvas preparation and ambiguous submission are not retryable, and text receipts keep the task ID", () => {
  const project = { ...source, textRequest: { id: "words", at: 6, input: { action: "split", script: "private" } },
    nodes: [{ type: "image", run: { requestId: "one", status: "pending", phase: "preparing" } },
      { type: "video", run: { requestId: "two", status: "pending", message: "提交待确认" } }] };
  const [first, second, words] = canvasTaskRows(project, true);
  assert.ok(!first.canRetry && !first.canQuery);
  assert.equal(first.status, "unknown");
  assert.equal(canvasTaskRows(project, false, new Set(["one"]))[0].status, "running");
  assert.ok(!second.canRetry && second.canQuery);
  assert.equal(second.status, "unknown");
  assert.equal(words.status, "unknown");
  assert.equal(words.id, "words");
  assert.doesNotMatch(JSON.stringify(words), /private/);
  const receipt = { id: "words", status: "failed", at: 6, action: "split", billing: { status: "refunded" } };
  const result = canvasTaskRows({ ...project, textRequest: null, textReceipt: receipt }).at(-1);
  assert.equal(result.id, words.id);
  assert.equal(result.refund, "refunded");
  assert.equal(result.status, "failed");
});

test("PPT reload and duplicate observers cannot automatically submit the same or a legacy step twice", () => {
  const draft = startPptGeneration(newPptProject(), "实验演示");
  const claimed = claimPptStep(draft, draft.pending);
  assert.notEqual(claimed, draft);
  assert.equal(claimPptStep(claimed, draft.pending), claimed);
  const reloaded = restorePptProject(structuredClone(claimed));
  assert.equal(claimPptStep(reloaded, reloaded.pending), reloaded);
  assert.deepEqual(pptStepBody(draft), pptStepBody(reloaded));
  delete reloaded.pending.dispatch;
  assert.equal(claimPptStep(reloaded, reloaded.pending), reloaded);
  const confirmed = claimPptStep(reloaded, reloaded.pending, true);
  assert.notEqual(confirmed, reloaded);
  assert.equal(confirmed.pending.id, draft.pending.id);
  assert.equal(claimPptStep(confirmed, reloaded.pending, true), confirmed);
});

test("a multi-page PPT remains one task across pause, retry and final delivery, with per-step wire IDs", () => {
  const row = project => pptTaskRows(project, "p", 0)[0];
  const start = startPptGeneration(newPptProject(), "研究");
  const first = row(start);
  assert.equal(first.id, start.pending.id);
  const plan = finishPptStep(start, first.id, { status: "succeeded", outline: { title: "研究", slides: [{ title: "问题" }] },
    billing: { status: "settled", charged_credits: 0.1 } });
  assert.equal(row(plan).id, first.id);
  assert.notEqual(pptStepBody(plan).request_id, first.id);
  const paused = finishPptStep(plan, plan.pending.id, { status: "failed", billing: { status: "refunded" } });
  assert.equal(row(paused).id, first.id);
  assert.ok(row(paused).canRetry);
  assert.equal(row(paused).refund, "refunded");
  assert.ok(paused.generation.chargedUnits > 0, "earlier steps still have a charge");
  const retry = resumePptGeneration(paused);
  assert.notEqual(retry.pending.id, plan.pending.id);
  assert.equal(row(retry).id, first.id);
  const done = finishPptStep(retry, retry.pending.id, { status: "succeeded", slide: { id: "p1", elements: [{ id: "el" }] } });
  assert.equal(row(done).id, first.id);
  assert.equal(row(done).createdAt, first.createdAt);
  assert.equal(row(done).status, "completed");
});
