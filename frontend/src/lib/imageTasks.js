// Persist only bounded task metadata per owner. Credentials, attachments,
// signed URLs and image bytes never enter this archive.
import { MIDJOURNEY_V9 } from './provider.js';
import { IMAGE_SEND_LIMIT } from './promptDelivery.js';
import { imageRefundError } from './imageRefund.js';
import { imageDiagnosticText, imageFailureTitle } from './imageGenerationError.js';
export const IMAGE_TASK_LIMIT = 3;
const MAX_TASKS=50, MAX_AGE=7*86400000;
const safeText=(value,max)=>typeof value==='string'?value.slice(0,max):'';
// Receipts come only from the task snapshot. Repricing a historical SVG from
// today's tier table would misstate the original reservation and refund.
export function imageTaskBilling(value) {
  const fields = {};
  for (const key of ['reserved_credits','charged_credits']) {
    const amount = value?.[key];
    if ((typeof amount === 'number' || typeof amount === 'string' && amount.trim()) &&
        Number.isFinite(Number(amount)) && Number(amount) >= 0) fields[key] = Number(amount);
  }
  return Object.keys(fields).length ? {receipt:fields} : {};
}
export function imageReceiptLabel(task) {
  if (task?.billingMode !== 'platform' || !task.receipt) return '';
  const {reserved_credits:reserved,charged_credits:charged} = task.receipt;
  if (task.status === 'pending' && reserved > 0) return `已预留 ${reserved} 积分，等待结算`;
  if (task.status !== 'completed' || !Number.isFinite(charged)) return '';
  const refund = Math.round((reserved - charged) * 10000) / 10000;
  return `实扣 ${charged} 积分` + (refund > 0 ? ` · 已退回 ${refund} 积分` : '');
}
function imageParameters(value) {
  const clean = {};
  for (const key of ['size','resolution','quality','count','custom_width','custom_height','reference_count','output_format',
    'mj_speed','mj_hd','mj_thinking','mj_tile','mj_raw','mj_action','mj_stylize','mj_chaos','mj_seed','mj_iw','mj_weird','mj_sref','mj_sw']) {
    const field = value?.[key];
    if (typeof field === 'string' && field.length <= 40 || Number.isFinite(field) || (key.startsWith("mj_") && typeof field === "boolean")) clean[key] = field;
  }
  return clean;
}
function taskMetadata(value, restore=false) {
  if(!value || typeof value.id!=='string' || !/^[A-Za-z0-9_-]{1,100}$/.test(value.id) || !Number.isSafeInteger(value.createdAt) || value.createdAt<=0 || value.createdAt>Date.now()+60000 || value.createdAt<Date.now()-MAX_AGE) return null;
  const images=(Array.isArray(value.images)?value.images:[]).slice(0,4).filter(image=>typeof image?.filename==='string' && /^[A-Za-z0-9_-]{1,180}\.(png|gif|jpe?g|webp)$/i.test(image.filename)).map(image=>({filename:image.filename}));
  const status=restore && value.status==='running'?'pending':['running','completed','failed','pending'].includes(value.status)?value.status:'pending';
  let code=restore && value.status==='running' ? 'IMAGE_SUBMISSION_UNKNOWN' : /^[A-Z0-9_]{1,100}$/.test(value.error?.code||'')?value.error.code:'IMAGE_SUBMISSION_UNKNOWN';
  if (code === 'BACKEND_OFFLINE') code = status === 'pending' ? 'IMAGE_SUBMISSION_UNKNOWN' : 'GENERATE_FAILED';
  const diagnostics = {};
  if (imageDiagnosticText(value.error?.diagnostic)) diagnostics.diagnostic = value.error.diagnostic;
  if (['submission','query','reference','preparation'].includes(value.error?.diagnostic_phase)) diagnostics.diagnostic_phase = value.error.diagnostic_phase;
  const processing = ['IMAGE_TASK_PENDING','IMAGE_SAVE_PENDING'].includes(code);
  const pendingMessage = code==='IMAGE_SAVE_PENDING' ? '图片已返回，正在保存原任务图片。' : processing
    ? '原任务正在生成，请稍候。' : '暂时未确认原任务结果，请查询原任务，不要重新生成。';
  const refunded = imageRefundError({...value.error,code}, value.billingMode);
  return {id:value.id,prompt:Array.from(safeText(value.prompt,IMAGE_SEND_LIMIT*2)).slice(0,IMAGE_SEND_LIMIT).join(''),model:safeText(value.model,100),billingMode:value.billingMode==='own_key'?'own_key':'platform',status,active:!restore && value.active===true,createdAt:value.createdAt,images,
    route:['buytoken','apimart','legacy'].includes(value.route)?value.route:'legacy',
    ...imageTaskBilling(value.receipt),
    ...(value.parameters ? {parameters:imageParameters(value.parameters)} : {}),
    ...(value.backgroundName?{backgroundName:safeText(value.backgroundName,80)}:{}),
    ...(status==='pending'?{error:{code,...diagnostics,message:pendingMessage,submission_unknown:!processing,recovery_confirmed:value.error?.recovery_confirmed===true,billing_mode:value.billingMode==='own_key'?'own_key':'platform'}}:status==='failed'?{error:refunded || {code,...diagnostics,message:imageFailureTitle(code) || '本次任务未完成，可查看原任务记录。',billing_mode:value.billingMode==='own_key'?'own_key':'platform'}}:{})};
}
export function createImageTaskStore(limit = IMAGE_TASK_LIMIT, identity = "guest", options={}) {
  let storage;try{storage=options.storage===undefined?globalThis.localStorage:options.storage;}catch{}
  const key=`posterflow.image-tasks.v2:${identity}`;
  let tasks=[];
  try{const raw=storage?.getItem(key);if(raw && raw.length<=512*1024){const saved=JSON.parse(raw);if(Array.isArray(saved))tasks=saved.map(item=>taskMetadata(item,true)).filter(Boolean).slice(0,MAX_TASKS);}}catch{}
  const listeners = new Set();
  const recovery = new Map();
  const publish = () => { try{storage?.setItem(key,JSON.stringify(tasks.map(item=>taskMetadata(item)).filter(Boolean).slice(0,MAX_TASKS)));}catch{}for (const listener of listeners) listener(); };
  return {
    identity,
    getSnapshot: () => tasks,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    registerRecovery(id, query) { recovery.set(id, query); },
    recover(id) { return recovery.get(id)?.(); },
    importJobs(jobs) {
      for(const job of jobs){const current=tasks.find(item=>item.id===job.id);if(current?.active || current?.status==='completed' && current.images.length && (job.status!=='completed' || !job.images?.length)
        || current?.status==='failed' && current.error?.refunded===true)continue;
        // Keep locally saved style controls, but let the original V9 receipt settle the action and add-ons.
        const parameters = job.model === MIDJOURNEY_V9 && job.parameters
          ? {...current?.parameters, ...job.parameters} : current?.parameters;
        const next=taskMetadata({...job,receipt:{...current?.receipt,...job.receipt},...(current?.prompt?{prompt:current.prompt}:{}),...(parameters?{parameters}:{}),...(current?.backgroundName?{backgroundName:current.backgroundName}:{})},true);
        if(next)tasks=[...tasks.filter(item=>item.id!==next.id),next];}
      tasks=tasks.sort((a,b)=>b.createdAt-a.createdAt).slice(0,MAX_TASKS);publish();
    },
    start(id, { prompt, model, billingMode, route='legacy',backgroundName, parameters }) {
      if (tasks.some(task => task.id === id) || tasks.filter(task => task.active).length >= limit) return false;
      tasks = [{ id, prompt, model, billingMode,route,...(parameters?{parameters:imageParameters(parameters)}:{}),...(backgroundName?{backgroundName}:{}), status: "running", active: true, createdAt: Date.now(), images: [] }, ...tasks];
      tasks = tasks.filter((task, index) => task.active || index < MAX_TASKS);
      for (const id of recovery.keys()) if (!tasks.some(task => task.id === id)) recovery.delete(id);
      publish(); return true;
    },
    finish(id, { images = [], error = null, pending = false, prompt, job } = {}) {
      const task = tasks.find(item => item.id === id);
      if (!task || (!task.active && task.status !== "pending")) return;
      tasks = tasks.map(item => item.id !== id ? item : { ...item, active: false,
        status: error ? (pending ? "pending" : "failed") : "completed",
        ...imageTaskBilling({...item.receipt,...job}),
        images, error, prompt: prompt ?? item.prompt });
      publish();
    },
  };
}

export function referenceCapability(spec) {
  const limit = spec?.maxReferences ?? spec?.references ?? 8;
  return { limit, disabled: limit === 0 };
}

// A late successful result must update the selected gallery as well as the list.
// Ignore responses from an old account/store, even after switching back to it.
export function syncImageTaskSelection(store, jobs, { currentStore, currentOwner, selectedId }) {
  if (store !== currentStore || store.identity !== currentOwner) return null;
  const before = getCompletedImageTask(store, selectedId);
  const wasRefunded = store.getSnapshot().some(task => task.id === selectedId && task.error?.refunded === true);
  store.importJobs(jobs);
  if (!jobs.some(job => job.id === selectedId)) return null;
  const refunded = store.getSnapshot().find(task => task.id === selectedId && task.status === 'failed' && task.error?.refunded === true);
  if (refunded) return wasRefunded ? null : refunded;
  const after = getCompletedImageTask(store, selectedId);
  if (!after || (before && before.images.length === after.images.length
    && before.images.every((image, index) => image.filename === after.images[index].filename))) return null;
  return after;
}

export function getCompletedImageTask(store, requestId) {
  const task = store.getSnapshot().find(item => item.id === requestId);
  return task?.status === "completed" && !task.active && task.images.length ? task : null;
}

export function getRefundedImageTask(store, requestId) {
  const task = store.getSnapshot().find(item => item.id === requestId);
  return task?.status === 'failed' && !task.active && task.error?.refunded === true ? task : null;
}
