import { sha256 } from "js-sha256";
import { createContext } from "react";
import notice from "./usageNotice.json";

const noticeDigest = sha256(JSON.stringify(notice));
export const guestReceiptKey = "posterflow.usage-notice.accepted";
export const accountReceiptSignal = "posterflow.usage-notice.account-changed";
export const UsageNoticeReady = createContext(true);

export function receiptKey(userId) {
  return `posterflow.usage-notice.receipt.${userId}.${notice.version}.${noticeDigest}`;
}

function isTimestamp(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value) && Number.isFinite(Date.parse(value));
}

export function hasAccountReceipt(userId) {
  try { return isTimestamp(localStorage.getItem(receiptKey(userId))); }
  catch { return false; }
}

export function rememberAccountReceipt(userId, acceptedAt) {
  if (!isTimestamp(acceptedAt)) return;
  try { localStorage.setItem(receiptKey(userId), acceptedAt); }
  catch { /* The server record remains authoritative on the next visit. */ }
}

export function guestAccepted() {
  try { return localStorage.getItem(guestReceiptKey) === notice.version; }
  catch { return false; }
}

export async function accountReceipt(session, method, signal) {
  const response = await fetch("/api/account/usage-notice/" + encodeURIComponent(notice.version), {
    method,
    headers: { Authorization: "Bearer " + session.access_token, "X-Notice-SHA256": noticeDigest },
    credentials: "omit",
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error("无法同步声明记录");
  const receipt = await response.json();
  if (receipt.user_id !== session.user.id || receipt.version !== notice.version ||
      !(receipt.accepted_at === null || isTimestamp(receipt.accepted_at)) ||
      (method === "POST" && !receipt.accepted_at)) throw new Error("声明记录无效");
  return receipt.accepted_at;
}
