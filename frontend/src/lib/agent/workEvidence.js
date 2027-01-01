import {toolFor} from "./catalog.js";

// The thread card only points to a task. Recheck the order, step, output and
// provider request together before displaying a result or quoting its prompt.
export function completedSteps(row){
  return row.steps.filter(step=>step.status==="done"&&Array.isArray(step.outputs)&&
    step.outputs.some(f=>f.taskId===row.id&&f.stepId===step.id)&&
    (!toolFor(step.tool).paid||step.rid&&step.receipt?.rid===step.rid&&step.receipt.status==="completed"));
}

export function workReceipts(row){
  const steps=completedSteps(row);
  return {files:steps.flatMap(s=>s.outputs.filter(f=>f.taskId===row.id&&f.stepId===s.id&&!f.internal)),
    complete:steps.length===row.steps.length&&steps.length>0};
}
