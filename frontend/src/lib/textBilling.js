import { userCredits } from "./credits.js";

export function textTransactionName({media_type, kind} = {}) {
  if (media_type === "tavern") return kind === "assist" ? "酒馆 AI 助写" : kind === "summary" ? "酒馆剧情摘要" : "酒馆角色对话";
  if (media_type === "ppt") return kind === "chat" ? "PPT 对话" : "PPT 生成";
  if (media_type === "canvas") return kind === "storyboard" ? "剧本拆镜" : kind === "image-analysis" ? "提示词反推" : "提示词助写";
  if (media_type === "ai_chat") {
    if (typeof kind === "string" && kind.startsWith("3d_")) return "3D 创作";
    if (typeof kind === "string" && kind.startsWith("game_")) return "游戏创作";
    return kind === "blender" ? "Blender AI 助手" : "AI 对话";
  }
  return "";
}

export const tokenBillingHint = "按实际 Token 计费，余额不足时自动停止";

export function textBalanceMessage(code) {
  if (code === "INSUFFICIENT_CREDITS") return "可用积分不足，请补充积分后再试。";
  if (["AI_CHAT_BALANCE_EXHAUSTED", "PPT_BALANCE_EXHAUSTED", "CANVAS_AI_BALANCE_EXHAUSTED", "TAVERN_BALANCE_EXHAUSTED"].includes(code)) {
    return "可用积分不足，生成已停止。请补充积分后再试。";
  }
  if (["AI_CHAT_BUDGET_UNAVAILABLE", "PPT_BUDGET_UNAVAILABLE", "CANVAS_AI_BUDGET_UNAVAILABLE", "TAVERN_BUDGET_UNAVAILABLE"].includes(code)) {
    return "暂时无法核对可用积分，生成已停止。请稍后再试。";
  }
  return "";
}

// A failed generation may still have a settled charge. Only describe a refund
// when the ledger confirms it, including on recovery of an older request.
export function textChargeNote(billing, admin = false) {
  if (billing?.status === "refunded") return "预留积分已退回";
  if (billing?.status === "settled") {
    const amount = userCredits(billing.charged_credits, admin, "");
    return amount ? `实扣 ${amount} 积分` : "已结算";
  }
  return "";
}
