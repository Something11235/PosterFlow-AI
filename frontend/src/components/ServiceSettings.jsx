import React, { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { Eye, EyeOff, ServerCog, ShieldCheck, X } from "lucide-react";
import { userCredits } from "../lib/credits";
import { AccountContext } from "../lib/accountAvatar";
import "./service-settings.css";

const Kind = createContext("");
const descriptions = {
  图片: "填写你使用的 OpenAI 兼容图片中转站参数。",
  视频: "选择平台视频服务，或使用自己的视频生成接口。",
  音乐: "选择平台音乐服务，或使用自己的音乐生成接口。",
  音频: "选择平台音频服务，或使用自己的音频生成接口。",
  对话: "选择平台对话服务，或连接自己的 OpenAI 兼容接口。",
  代码视频: "选择平台模型，或连接兼容 OpenAI 的对话接口。这里只更改代码视频的设置。",
  酒馆: "选择平台酒馆服务，或使用自己的对话接口。",
};

export function ServiceButton({ kind, custom, configured = true, compact, className = "", label, ...props }) {
  const text = label || (custom ? "自带 API Key" : "平台" + kind + "服务");
  return <button type="button" className={"pf-service-button " + className} data-ready={Boolean(configured)}
    aria-label={kind + "服务配置"} aria-haspopup="dialog" title={text + " · " + kind + "服务配置"} {...props}>
    <ServerCog size={16} aria-hidden="true"/>{!compact && <span>{text}</span>}
  </button>;
}

export function ServiceDialog({ kind, description, className = "", onClose, footer, children, ...props }) {
  const ref = useRef(null);
  const heading = useId();
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog className={"pf-service-dialog " + className} aria-labelledby={heading} ref={ref}
    onCancel={event => { if (event.target === ref.current) { event.preventDefault(); onClose(); } }} {...props}>
    <Kind.Provider value={kind}>
      <div className="pf-service-heading">
        <div className="pf-service-icon"><ServerCog size={20}/></div>
        <div className="min-w-0 flex-1"><h2 id={heading}>{kind}服务配置</h2>
          <p>{description || descriptions[kind] || "选择平台服务，或使用自己的 API Key。"}</p>
        </div>
        <button className="pf-service-close" type="button" aria-label="关闭服务配置" onClick={onClose}><X size={19}/></button>
      </div>
      <div className="pf-service-content">
        <div className="pf-service-privacy">
          <ShieldCheck size={18}/>
          <div><strong>密钥边界清晰可见</strong><p>平台积分使用网站服务。自带 Key 由所选服务商计费，配置仅存于本机，不同步到云端。</p></div>
        </div>
        {children}
      </div>
      {footer && <div className="pf-service-footer">{footer}</div>}
    </Kind.Provider>
  </dialog>;
}

export function ServiceModes({ value, onChange, disabled, platformLabel = "平台积分" }) {
  const kind = useContext(Kind);
  return <div className="pf-service-modes" role="group" aria-label={kind + "计费方式"}>
    {[["platform", platformLabel], ["own_key", "自带 API Key"]].map(([id,label]) =>
      <button key={id} type="button" disabled={disabled} aria-pressed={value === id} onClick={() => onChange(id)}>{label}</button>)}
  </div>;
}

export function ServiceSummary({ kind, model, selector, children, title }) {
  const accountState = useContext(AccountContext);
  const parentKind = useContext(Kind);
  const { account, signedIn, loading } = accountState || {};
  const name = "平台" + (kind || parentKind) + "服务";
  return <div className="pf-service-summary">
    <strong>{title || name}</strong>
    {selector}
    <div className="pf-service-stats">
      <div><small>当前积分</small><b>{userCredits(account?.credits?.balance, account?.is_admin, signedIn ? loading ? "…" : "—" : "0.0")}</b></div>
      <div><small>{name}</small><span>{model || "—"}</span></div>
    </div>
    {!signedIn && <div className="pf-service-login">请先登录。完成邮箱验证后会自动获得注册赠送积分。</div>}
    {children}
  </div>;
}

export function ServiceKey({ value, onChange, label = "API Key", disabled, ...inputProps }) {
  const [visible, setVisible] = useState(false);
  const id = useId();
  return <div className="pf-service-field">
    <label htmlFor={inputProps.id || id}>{label}</label>
    <div className="pf-service-key">
      <input id={id} autoComplete="off" spellCheck={false} placeholder="输入你自己的服务商 Key"
        value={value || ""} disabled={disabled} {...inputProps} type={visible ? "text" : "password"} onChange={event => onChange(event.target.value)}/>
      <button type="button" aria-label={visible ? "隐藏 API Key" : "显示 API Key"} disabled={disabled} onClick={() => setVisible(v => !v)}>
        {visible ? <EyeOff size={17}/> : <Eye size={17}/>}
      </button>
    </div>
  </div>;
}
