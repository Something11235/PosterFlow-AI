import { useEffect, useMemo, useRef, useState } from "react";
import { mediaActionBlock, mediaRow } from "../../lib/mediaCenter.js";
import { useTaskSource } from "../../lib/taskCenter.js";

export function useMediaTasks({
  type, active, remixId, jobs, scope, mode, ready, sourceReady = true, busy, references, errors, select, query, restore,
}) {
  const outputRef = useRef(null);
  const editorRef = useRef(null);
  const [jump, setJump] = useState(null);
  const drafts = useRef(new Map());
  useEffect(() => {
    const held = drafts.current;
    return () => held.clear();
  }, [scope]);

  // These are immutable React form values, scoped to the live workspace and service.
  function rememberDraft(id, values) {
    const held = drafts.current;
    if (held.size >= 50) held.delete(held.keys().next().value);
    // Track selection identity without retaining the selected files or signed references.
    held.set(id, { values, selection: references.length ? new WeakSet([references]) : null });
  }

  const rows = useMemo(() => jobs.filter(job => !job.billing_mode || job.billing_mode === mode).map(job => {
    const id = job.request_id;
    return mediaRow(type, job, {
      mode, hasDraft: drafts.current.has(id),
      queryFailed: type === "video" ? errors?.[id]?.queryError : errors?.[id] || job.query_failed,
    });
  }), [type, jobs, mode, errors]);

  useTaskSource(type, rows, (action, row) => {
    const job = jobs.find(candidate => candidate.request_id === row.id);
    const blocked = mediaActionBlock(row, job, mode, ready);
    if (blocked) return blocked;
    if (action === "retry") {
      const draft = drafts.current.get(row.id);
      if (!draft || !rows.find(item => item.id === row.id)?.canRetry) {
        return "无法恢复这项任务的原参数，请在创作页核对任务详情。";
      }
      if (busy) return "当前仍在提交或上传素材，完成后再恢复参数。";
      if (draft.selection ? !draft.selection.has(references) : references.length) {
        return "参考素材已变更，请在创作页重新核对原素材与参数。";
      }
      select(row.id);
      restore(draft.values);
      setJump({ edit: true });
      return "已恢复这项任务的参数，请核对素材和费用后手动生成。";
    }
    select(row.id);
    setJump({ edit: false });
    // A normal selection already loads the result in the workspace. Only a
    // deliberate refresh or a missing local record needs an explicit lookup.
    if (!job || (action === "query" && job.status !== "submitting" && job.status !== "not_submitted")) {
      return query(row.id, row.model);
    }
  }, sourceReady);

  useEffect(() => {
    if (remixId) setJump({ edit: true });
  }, [remixId]);

  useEffect(() => {
    if (!jump || !active) return;
    const frame = requestAnimationFrame(() => {
      const panel = (jump.edit ? editorRef : outputRef).current;
      panel?.focus({ preventScroll: true });
      panel?.scrollIntoView({ block: "start" });
      panel?.querySelector(".music-task-tabs [aria-pressed=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
      setJump(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [jump, active]);
  return { rememberDraft, outputRef, editorRef };
}
