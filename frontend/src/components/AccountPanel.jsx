import { userCredits } from "../lib/credits";
import { textTransactionName } from "../lib/textBilling";
import React, { useContext, useEffect, useRef, useState } from "react";
import { CreditCard, Gift, LogOut, MailCheck, RefreshCw, Trash2, X } from "lucide-react";
import { AccountContext } from "../lib/accountAvatar";
import AvatarEditor from "./AvatarEditor";

export default function AccountPanel({ open, account, loading, error, onRefresh, onClose, onSignOut, onDelete, onOpenRecharge, onOpenReferrals }) {
  const [deleting, setDeleting] = useState(false);
  const dialog = useRef(null);
  const { name, avatar } = useContext(AccountContext);
  useEffect(() => {
    if (!open) return;
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, [open]);
  if (!open) return null;
  const profile = account?.profile || {};
  const credits = account?.credits || {};
  const verified = Boolean(profile.email_confirmed_at || profile.email_verified || account?.email_verified);
  const email = account?.email || profile.email;
  const display = value => userCredits(value, account?.is_admin, loading ? "…" : "—");
  const deleteAccount = async () => {
    if (!window.confirm("确定删除账号吗？该操作不可撤销。")) return;
    setDeleting(true);
    try { await onDelete?.(); } finally { setDeleting(false); }
  };
  return (
    <dialog ref={dialog} className="pf-account-dialog" aria-labelledby="account-panel-title"
      onCancel={event => {event.preventDefault(); onClose();}}
      onClick={event => {if (event.target === event.currentTarget) onClose();}}>
      <section>
        <header className="flex items-center justify-between border-b border-border-subtle px-5 py-2">
          <h2 id="account-panel-title" className="text-base font-semibold text-text-primary">个人中心</h2>
          <button type="button" onClick={onClose} className="flex min-h-11 min-w-11 items-center justify-center rounded-md text-text-muted hover:bg-bg-elevated hover:text-text-primary" aria-label="关闭个人中心"><X size={18}/></button>
        </header>
        <div className="space-y-4 px-5 py-5">
          <AvatarEditor>
            <h3 className="break-all text-lg font-semibold">{profile.username || name || "PosterFlow 用户"}</h3>
            {email && email !== (profile.username || name) && <p className="mt-1 break-all text-sm text-text-muted">{email}</p>}
            {account && <p className={`mt-1 flex items-center gap-1 text-xs ${verified ? "text-mint" : "text-gold"}`}><MailCheck size={14}/>{verified ? "邮箱已验证" : "验证邮箱后可领取注册赠送积分"}</p>}
          </AvatarEditor>
          <section className="pf-account-balance" aria-label="平台积分">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1 text-sm text-text-secondary">当前积分
                  <button type="button" aria-label="刷新积分" title="刷新积分" onClick={() => void onRefresh()} disabled={loading} className="rounded-md p-2 hover:bg-bg-elevated">
                    <RefreshCw size={14} className={loading ? "animate-spin" : ""}/>
                  </button>
                </div>
                <strong aria-live="polite" className="break-all text-3xl tabular-nums">{display(credits.balance)}</strong>
              </div>
              {verified && <button type="button" onClick={onOpenRecharge} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-accent px-4 text-sm font-semibold text-white transition hover:bg-accent-hover"><CreditCard size={16}/>购买积分</button>}
            </div>
            {error && <p role="status" className="mt-3 text-sm text-gold">积分暂未同步，请点击刷新。</p>}
            <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-border-default pt-3">
              {[["累计发放", credits.total_granted], ["累计消费", credits.total_spent], ["已退款", credits.total_refunded]].map(([label,value]) =>
                <div key={label}><dt className="text-xs text-text-muted">{label}</dt><dd className="mt-1 break-all font-medium tabular-nums">{display(value)}</dd></div>)}
            </dl>
          </section>
          <button type="button" onClick={onOpenReferrals} className="inline-flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border border-accent/30 bg-accent/5 px-4 py-3 text-sm text-accent transition hover:bg-accent/10"><span className="inline-flex shrink-0 items-center gap-2 font-semibold"><Gift size={17}/>邀请奖励</span><span className="text-xs text-text-secondary">好友兑换，你获 10% 奖励积分</span></button>
          <div><h3 className="text-sm font-semibold text-text-primary">最近积分流水</h3><div className="mt-2 divide-y divide-border-subtle rounded-lg border border-border-subtle bg-bg-tertiary">
            {(account?.transactions || []).slice(0, 6).map(item => <TransactionRow admin={account?.is_admin} key={item.id} item={item}/>)}
            {!account?.transactions?.length && <p className="px-3 py-4 text-sm text-text-muted">{loading ? "正在同步积分流水…" : error ? "流水暂未同步" : "暂时没有流水记录"}</p>}
          </div></div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-4">
            <button type="button" disabled={deleting || avatar.saving} onClick={onSignOut} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border-default px-3 text-sm text-text-secondary hover:bg-bg-elevated"><LogOut size={16}/>退出登录</button>
            <button type="button" disabled={deleting || avatar.saving} onClick={deleteAccount} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-2 text-sm text-error hover:bg-error/10 disabled:opacity-50"><Trash2 size={16}/>{deleting ? "删除中" : "删除账号"}</button>
          </div>
        </div>
      </section>
    </dialog>
  );
}

function TransactionRow({ admin, item }) {
  const textTask = textTransactionName(item.metadata || {});
  const settled = textTask && item.type === "spend";
  const title = textTask ? `${textTask} · ${item.type === "reserve" ? "暂占积分" : item.type === "refund" ? "积分退回" : settled ? "已结算" : "积分变动"}`
    : item.type === "referral_bonus" ? "邀请奖励积分" : item.type === "signup_bonus" ? "注册奖励" : item.type === "refund" ? "生成退款" : item.type === "purchase" ? "充值到账" : item.type === "spend" ? "创作消费" : item.type === "reserve" ? "生成预扣" : "积分调整";
  return <div className="flex items-center justify-between gap-3 px-3 py-3 text-sm"><span className="min-w-0 text-text-secondary">{title}{settled && <small className="mt-1 block text-xs text-text-muted">按实际 Token 结算，已抵扣暂占积分</small>}</span><strong className={`flex-shrink-0 text-right ${!settled && Number(item.delta) >= 0 ? "text-mint" : "text-text-primary"}`}>{settled ? <>消费 {userCredits(item.metadata.charged_credits, admin, "待确认")}</> : <>{Number(item.delta) > 0 ? "+" : ""}{userCredits(item.delta, admin)}</>}</strong></div>;
}
