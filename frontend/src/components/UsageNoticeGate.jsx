import React, { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import notice from "../lib/usageNotice.json";
import {
  UsageNoticeReady, accountReceipt, accountReceiptSignal, guestAccepted, guestReceiptKey,
  hasAccountReceipt, receiptKey, rememberAccountReceipt,
} from "../lib/usageNotice";
import UsageNotice from "./UsageNotice";

const guest = "guest";

export default function UsageNoticeGate({ children }) {
  const session = useRef(null);
  const [identity, setIdentity] = useState(supabase ? undefined : guest);
  const [authError, setAuthError] = useState(false);
  const [authRetry, setAuthRetry] = useState(0);
  const [state, setState] = useState(null);
  const [check, setCheck] = useState(0);
  const pending = useRef(null);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    let received = false;
    const receive = value => {
      if (!active) return;
      session.current = value;
      setIdentity(value?.user.id || guest);
      setAuthError(false);
    };
    const timer = window.setTimeout(() => { if (active && !received) setAuthError(true); }, 15000);
    const { data } = supabase.auth.onAuthStateChange((_event, value) => {
      received = true;
      clearTimeout(timer);
      receive(value);
    });
    supabase.auth.getSession().then(({ data, error }) => {
      if (!active || received) return;
      clearTimeout(timer);
      if (error) setAuthError(true);
      else receive(data.session);
    }).catch(() => { if (active && !received) setAuthError(true); });
    return () => { active = false; clearTimeout(timer); data.subscription.unsubscribe(); };
  }, [authRetry]);

  const sync = useCallback(async method => {
    const current = session.current;
    if (!current || current.user.id !== identity || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const timer = setTimeout(() => controller.abort(), 20000);
    const applies = () => pending.current === controller && session.current?.user.id === identity;
    if (method === "POST") setState({ identity, phase: "saving" });
    try {
      const accepted = await accountReceipt(current, method, controller.signal);
      if (!applies()) return;
      if (accepted) rememberAccountReceipt(identity, accepted);
      setState({ identity, phase: accepted ? "accepted" : "prompt" });
      if (accepted && method === "POST") {
        // Older open tabs listen for this signal and confirm the receipt with the server.
        try { localStorage.setItem(accountReceiptSignal, identity + ":" + Date.now()); } catch { /* optional */ }
      }
    } catch {
      if (applies()) setState({ identity, phase: method === "POST" ? "save-error" : "check-error" });
    } finally {
      clearTimeout(timer);
      if (pending.current === controller) pending.current = null;
    }
  }, [identity]);

  useEffect(() => {
    if (identity === undefined) return;
    if (identity === guest) {
      setState({ identity, phase: guestAccepted() ? "accepted" : "prompt" });
    } else if (hasAccountReceipt(identity)) {
      setState({ identity, phase: "accepted" });
    } else {
      setState({ identity, phase: "checking" });
      void sync("GET");
    }
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [identity, check, sync]);

  useEffect(() => {
    const onStorage = event => {
      if (identity === undefined) return;
      if (event.key === null || (identity === guest ? event.key === guestReceiptKey :
          event.key === receiptKey(identity) || (event.key === accountReceiptSignal && event.newValue?.startsWith(identity + ":")))) {
        setCheck(value => value + 1);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [identity]);

  function accept() {
    if (identity === guest) {
      if (session.current) return;
      try { localStorage.setItem(guestReceiptKey, notice.version); } catch { /* This visit can continue. */ }
      setState({ identity, phase: "accepted" });
    } else {
      void sync("POST");
    }
  }
  const cached = identity !== undefined && (identity === guest ? guestAccepted() : hasAccountReceipt(identity));
  const phase = state && state.identity === identity ? state.phase : cached ? "accepted" : "checking";
  const ready = phase === "accepted";
  const prompt = phase === "prompt" || phase === "saving" || phase === "save-error";
  return <UsageNoticeReady.Provider value={ready}>
    <div className="usage-notice-workspace" inert={!ready}>{children}</div>
    {prompt && <UsageNotice key={identity} accountLabel={identity === guest ? null : (session.current?.user.email || "当前账号")}
      saving={phase === "saving"} error={phase === "save-error" ? "未能确认保存结果，请重试。再次提交将保留首次确认时间。" : ""}
      onAccept={accept} />}
    {(authError || phase === "check-error") &&
      <aside className="usage-notice-retry" role="alert">
        <span>{authError ? "暂时无法读取登录状态。" : "暂时无法读取账号的确认记录。"}</span>
        <button type="button" onClick={() => {
          if (authError) { setAuthError(false); setAuthRetry(value => value + 1); }
          else setCheck(value => value + 1);
        }}>重新检查</button>
        <a href="/legal/">阅读完整声明</a>
      </aside>}
  </UsageNoticeReady.Provider>;
}
