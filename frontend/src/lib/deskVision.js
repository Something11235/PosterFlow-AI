import { premiumTextModels, TEXT_MODEL_NAMES } from "./textModels.js";
import { stopChatRequest } from "./chatControls.js";

const EVENT = "posterflow:desk-vision";
const signIn = "请在启动器中进入工作区并登录，再返回启动器。";
const incomplete = "未收到完整建议，请核对积分记录。没有自动重发或操作窗口。";

async function modelsFromWebsite(signal) {
  const res = await fetch("/api/chat/config", { signal, cache: "no-store", redirect: "error" });
  if (!res.ok) throw new Error();
  return (await res.json()).models;
}

function validImage(image) {
  return typeof image === "string" && image.length <= 780000 &&
    /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/u.test(image);
}

// The local window is the sole producer of requests. A DOM event contains
// only a nonce. Its one-use payload is claimed from the native process.
// No API keys, account identifiers or control methods cross this channel.
export function attachDeskVision({ owner, authHeaders, refreshAccount }, page = window, {
  config = modelsFromWebsite,
  chat = () => import("./aiChat.js"),
  stop = stopChatRequest,
} = {}) {
  const host = page.__TAURI_INTERNALS__;
  if (page !== page.top || page.location.origin !== "https://www.posterflow-ai.xyz" ||
      page.__PF_LAUNCHER__ !== 1 || page.__PF_DESK_VISION__ !== 1 || typeof host?.invoke !== "function") return;
  let active, closed = false;
  let menu;
  const cancel = () => {
    const job = active;
    if (!job) return;
    active = undefined;
    job.abort.abort();
    if (job.rid) void stop(authHeaders, job.rid).catch(() => {});
  };
  const receive = async ({ detail }) => {
    const { nonce, op } = detail || {};
    if (closed || typeof nonce !== "string" || !/^[0-9a-f]{32}$/u.test(nonce)) return;
    if (op === "stop") {
      if (active?.nonce === nonce) cancel();
      return;
    }
    if (active || (op !== "models" && op !== "analyze")) return;
    const job = { nonce, abort: new AbortController() };
    active = job;
    const signal = job.abort.signal;
    const respond = result => host.invoke("assist_reply", { nonce, result });
    let claimed = false;
    try {
      const req = await host.invoke("assist_claim", { nonce, op });
      if (!req || req.op !== op || signal.aborted) return;
      claimed = true;
      if (!owner || owner === "guest") return await respond({ error: signIn });
      if (op === "models") {
        menu = undefined;
        const list = await config(signal);
        if (signal.aborted) return;
        const models = premiumTextModels
          .filter(id => list.some(m => m?.id === id && !m.disabled && !m.paused))
          .map(id => ({ id, name: TEXT_MODEL_NAMES[id] }));
        if (!models.length) return await respond({ error: "当前暂无可用的图片理解模型。" });
        // Binding to this listener also invalidates a review on logout/account change.
        menu = { ticket: page.crypto.randomUUID(), models };
        return await respond(menu);
      }
      const { model, prompt, image, ticket } = req;
      if (!menu || menu.ticket !== ticket || !menu.models.some(m => m.id === model) ||
          typeof prompt !== "string" || !prompt.trim() || prompt.length > 32000 || !validImage(image)) {
        return await respond({ error: "窗口分析的授权或内容已失效，请重新选择模型并核对画面。" });
      }
      const { chatRequest } = await chat();
      if (signal.aborted) return;
      job.rid = page.crypto.randomUUID();
      const answer = await chatRequest(authHeaders, job.rid, {
        model, messages: [{ role: "user", content: prompt }], images: [image], auto_continue: false,
      }, null, null, null, null, signal);
      if (signal.aborted) return;
      if (answer?.status !== "succeeded" || answer.stopped || answer.stop_requested ||
          answer.balance_exhausted || answer.budget_exhausted || typeof answer.reply !== "string" ||
          !answer.reply.trim() || answer.reply.length > 16384) return await respond({ error: incomplete });
      const charge = answer.billing?.charged_credits;
      await respond({ reply: answer.reply, charge: charge != null && Number.isFinite(+charge) && +charge >= 0 ? +charge : null });
    } catch {
      if (claimed && !signal.aborted) {
        await respond({ error: op === "models" ? "读取模型失败，请检查工作区登录和网络。" : incomplete }).catch(() => {});
      }
    } finally {
      if (active === job) active = undefined;
      if (job.rid && !closed) void refreshAccount();
    }
  };
  page.addEventListener(EVENT, receive);
  return () => {
    closed = true;
    page.removeEventListener(EVENT, receive);
    cancel();
  };
}
