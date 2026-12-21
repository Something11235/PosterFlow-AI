import { midjourneyFields } from "./midjourney.js";
import { isMidjourney, apimartImageModel, imageResolutionSpec } from "./provider.js";
import { creditUnits } from "./credits.js";

export function imageServiceFor(model, services) {
  if (!apimartImageModel(model)) return services.legacy;
  return model.startsWith("gpt-image-2.6-") ? services.buytoken : services.apimart;
}

export function lowBalance(balance, cost) {
  if (!cost || balance == null) return false;
  try { return creditUnits(balance) < creditUnits(cost); }
  catch { return false; } // Server still authorizes and settles each image.
}

// The comparison retains the submitted inputs in memory, never provider headers.
// Every model owns its request and reference paths, even when file bytes match.
export function comparisonRequest(draft, model, id) {
  const spec = imageResolutionSpec(model);
  return {
    model, files:draft.referenceFiles, comparison:draft.source,
    body:{
      prompt:draft.prompt.trim(), request_id:id, count:1, quality:"auto",
      ...(draft.billingMode === "platform" ? {platform_model:model} : {}),
      ...midjourneyFields(model, draft.mjSettings, draft.referenceFiles?.length),
      ...(draft.negativePrompt?.trim() && (isMidjourney(model) || (draft.negativeModel === model && draft.billingMode === "own_key"))
        ? {negative_prompt:draft.negativePrompt.trim()} : {}),
      ...(draft.size ? {size:draft.size} : {}),
      ...(draft.size === "custom" ? {custom_width:draft.customSize.width, custom_height:draft.customSize.height} : {}),
      ...(spec && !spec.automaticResolution ? {resolution:draft.resolution} : {}),
      ...(spec?.outputFormats ? {output_format:draft.outputFormat} : {}),
    },
  };
}

export function comparisonRows(jobs, tasks) {
  const byId = new Map(tasks.map(task => [task.id, task]));
  return jobs.map(job => {
    const task = byId.get(job.id);
    return {...job, task, status:task?.status || (job.message ? 'skipped' : job.sent ? 'missing' : 'queued')};
  });
}

// Reserving an id before submission keeps repeated renders and double clicks
// from issuing another paid request. An uncertain job may only be queried.
export function nextComparisons(rows, tasks, reserved, limit) {
  const slots = limit - tasks.filter(task => task.active).length;
  return rows.filter(row => row.status === 'queued' && !reserved.has(row.id)).slice(0, Math.max(0,slots));
}

export function retryComparison(batch, row, createId) {
  if (!['failed','skipped'].includes(row.status) || row.task?.active) return batch;
  return {...batch, jobs:batch.jobs.map(job => job.id === row.id
    ? {...job, id:createId(), sent:false, message:''} : job)};
}
