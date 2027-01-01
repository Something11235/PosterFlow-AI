import { imageCreditCost, isMidjourney, MIDJOURNEY_V9 } from "./provider.js";

// Reuse only creative controls. A saved variation or upscale never resubmits
// its parent task when someone opens the prompt in a new project.
export function midjourneyFields(model, settings = {}, referenceCount = 0) {
  if (!isMidjourney(model)) return {};
  const v9 = model === MIDJOURNEY_V9;
  const fields = {
    count: 4,
    mj_speed: v9 || settings.mj_speed === "fast" ? "fast" : "relax",
    ...(v9 && settings.mj_thinking === true && { mj_thinking: true }),
    mj_action: !v9 && referenceCount && settings.mj_action === "edits" ? "edits" : "imagine",
  };
  for (const key of ["mj_raw", "mj_hd", "mj_tile"]) if (settings[key] === true) fields[key] = true;
  for (const key of ["mj_stylize", "mj_chaos", "mj_weird", "mj_seed"]) {
    if (Number.isFinite(settings[key])) fields[key] = settings[key];
  }
  if (referenceCount && fields.mj_action === "imagine" && Number.isFinite(settings.mj_iw)) {
    fields.mj_iw = Math.min(model === "midjourney-niji-8" ? 2 : 3, settings.mj_iw);
  }
  if (typeof settings.mj_sref === "string" && settings.mj_sref.trim()) {
    fields.mj_sref = settings.mj_sref.trim();
    if (Number.isFinite(settings.mj_sw)) fields.mj_sw = settings.mj_sw;
  }
  return fields;
}

// Follow-ups use the paid parent grid, never the current form or a shared recipe.
export function midjourneyFollowUpFields(task, action, index) {
  const params = task.parameters;
  const v9 = task.model === MIDJOURNEY_V9;
  return {
    mj_parent_request_id: task.id, mj_action: action.id,
    mj_speed: v9 || params.mj_speed === "fast" ? "fast" : "relax",
    mj_hd: params.mj_hd === true,
    ...(v9 && {mj_thinking: params.mj_thinking === true}),
    ...(action.id === "reroll" ? {} : {mj_index:index}),
  };
}

export function midjourneyActions(task) {
  if (!isMidjourney(task?.model) || task.status !== "completed" || !task.images?.length) return [];
  const {mj_action: parent, mj_hd: hd} = task.parameters || {};
  if (!["imagine", "reroll", "variation", "edits"].includes(parent)) return [];
  const v9 = task.model === MIDJOURNEY_V9;
  if (v9 && parent === "edits") return [];
  const cost = imageCreditCost(task.model, 0, "", "png", task.parameters);
  const actions = [{id:"variation", label:"生成变体", count:4}];
  if (parent === "imagine" || parent === "reroll") actions.push({id:"reroll", label:"整组重抽", count:4});
  if (!v9 && !hd) actions.push({id:"upscale", label:"细节放大 2×", count:1}, {id:"upscale_creative", label:"创意放大 2×", count:1});
  return actions.map(action => ({...action, credits:cost * action.count}));
}
