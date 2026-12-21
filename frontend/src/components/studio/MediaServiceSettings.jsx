import React, { useId, useState } from "react";
import { createPortal } from "react-dom";
import { Trash2 } from "lucide-react";
import { mediaServiceSettings } from "../../lib/mediaService.js";
import { clearProfile } from "../../lib/serviceProfiles";
import RememberService from "../RememberService";
import { ServiceButton, ServiceDialog, ServiceKey, ServiceModes, ServiceSummary } from "../ServiceSettings";

function MediaServiceDialog({ area, kind, identity, session, profile, model, disabled, onApply, onClose, children }) {
  const formId = useId();
  const music = area === "music";
  const [draft, setDraft] = useState(() => ({
    mode: profile.mode, key: profile.key || "", endpoint: profile.endpoint || "",
    queryTemplate: profile.queryTemplate || "", remember: profile.remember,
    ...(music && { authType: profile.authType || "bearer" }),
  }));
  const [error, setError] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const custom = draft.mode === "own_key";

  function update(changes) {
    setError("");
    setConfirmClear(false);
    setDraft(previous => ({ ...previous, ...changes }));
  }
  function apply(event) {
    event.preventDefault();
    if (disabled) return;
    let settings;
    try {
      settings = custom ? mediaServiceSettings(draft) : { mode: "platform" };
    } catch (err) {
      setError(err.message);
      return;
    }
    onApply(settings);
    onClose();
  }
  function clear() {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    clearProfile(identity, area);
    onClose();
  }

  return <ServiceDialog kind={kind} onClose={onClose} footer={<>
    {custom && (profile.key || profile.endpoint || profile.unreadable) &&
      <button type="button" className="pf-service-secondary" disabled={disabled} onClick={clear}>
        <Trash2 size={15}/>{confirmClear ? "确认清除配置" : "清除配置"}
      </button>}
    <button type="submit" form={formId} className="pf-service-primary" disabled={disabled}>
      {custom ? "保存并使用" : "使用平台积分"}
    </button>
  </>}>
    <ServiceModes value={draft.mode} onChange={mode => update({ mode })} disabled={disabled}/>
    <form id={formId} className="pf-service-fields" onSubmit={apply} noValidate>
      {custom ? <>
        <ServiceKey label={music ? "API Key" : "视频 API Key"} value={draft.key} onChange={key => update({ key })} disabled={disabled}/>
        <div className="pf-service-field">
          <label htmlFor={formId + "-endpoint"}>{kind}生成接口地址</label>
          <input id={formId + "-endpoint"} type="url" value={draft.endpoint} spellCheck={false} disabled={disabled}
            onChange={event => update({ endpoint: event.target.value })} placeholder="填写完整的 HTTPS 生成接口地址"/>
          <p className="pf-service-note">需兼容异步{kind}生成协议，生成时验证接口与 Key。</p>
        </div>
        <div className="pf-service-field">
          <label htmlFor={formId + "-query"}>任务查询地址（可选）</label>
          <input id={formId + "-query"} type="text" value={draft.queryTemplate} spellCheck={false} disabled={disabled}
            onChange={event => update({ queryTemplate: event.target.value })} placeholder="留空时按生成接口自动推导"/>
          <p className="pf-service-note">与生成接口使用相同域名，用 {"{task_id}"} 表示任务编号。</p>
        </div>
        {music && <div className="pf-service-field">
          <label htmlFor={formId + "-auth"}>鉴权方式</label>
          <select id={formId + "-auth"} aria-label="音乐鉴权方式" value={draft.authType} disabled={disabled}
            onChange={event => update({ authType: event.target.value })}>
            <option value="bearer">Bearer Token</option>
            <option value="x-api-key">x-api-key</option>
          </select>
        </div>}
        <RememberService checked={draft.remember} guest={!session} disabled={disabled} onChange={remember => update({ remember })}/>
        {error && <p className="text-sm text-red-300" role="alert"
          ref={node => node?.scrollIntoView({ block: "nearest" })}>{error}</p>}
      </> : <ServiceSummary model={model}>{children}</ServiceSummary>}
    </form>
  </ServiceDialog>;
}

export default function MediaServiceSettings({ area, identity, session, profile, config, disabled, ...props }) {
  const [open, setOpen] = useState(false);
  const kind = area === "music" ? "音乐" : "视频";
  const custom = profile.mode === "own_key";
  const configured = custom ? Boolean(profile.key && profile.endpoint)
    : Boolean(session && config?.platform_configured !== false && config?.database_configured !== false);

  return <>
    <ServiceButton kind={kind} custom={custom} configured={configured} disabled={disabled}
      onClick={() => setOpen(true)}/>
    {open && createPortal(
      <MediaServiceDialog key={Boolean(profile.invalidated)} {...props} area={area} kind={kind} identity={identity} session={session}
        profile={profile} disabled={disabled} onClose={() => setOpen(false)}/>,
      document.body)}
  </>;
}
