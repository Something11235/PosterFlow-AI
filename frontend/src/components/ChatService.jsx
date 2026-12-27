import { useId, useState } from "react";
import { createPortal } from "react-dom";
import { chatConnection } from "../lib/aiChat";
import { tokenBillingHint } from "../lib/textBilling";
import { clearProfile, writeProfile } from "../lib/serviceProfiles";
import ChatConnectionFields from "./ChatConnectionFields";
import { ServiceDialog, ServiceModes, ServiceSummary } from "./ServiceSettings";
import ModelPicker from "./ModelPicker";

export default function ChatService({owner, profile, signedIn, onLogin, onClose, models, model, onModelChange, pending, area="chat", initialMode}) {
  const video = area === "codeVideo";
  const kind = video ? "代码视频" : "对话";
  const formId = useId();
  const [draft,setDraft] = useState({...profile,mode:initialMode || profile.mode});
  const [platformModel,setPlatformModel] = useState("");
  const [error,setError] = useState("");
  const own = draft.mode === "own_key";
  const selected = models.find(option => option.id === (platformModel || model));
  const update = patch => { setError(""); setDraft(prev => ({...prev,...patch})); };
  function apply(event) {
    event.preventDefault();
    if (own && !signedIn) { onClose(); onLogin(); return; }
    try {
      const fields = own ? chatConnection(draft) : profile;
      writeProfile(owner,area,{...fields,mode:draft.mode,remember:own ? draft.remember : profile.remember});
      if (!own && selected && selected.id !== model) onModelChange(selected.id);
      onClose();
    } catch (err) { setError(err.message); }
  }
  return createPortal(<ServiceDialog kind={kind} onClose={onClose} footer={<>
    {(profile.apiKey || profile.invalidated || profile.unreadable) && <button type="button" className="pf-service-secondary"
      onClick={() => { clearProfile(owner,area); onClose(); }}>清除配置</button>}
    <button type="button" className="pf-service-secondary" onClick={onClose}>取消</button>
    <button className="pf-service-primary" type="submit" form={formId} formNoValidate={own && !signedIn}>
      {own ? signedIn ? "保存并使用" : "登录后设置" : "使用平台积分"}
    </button>
  </>}>
    <form id={formId} onSubmit={apply} autoComplete="off">
      <ServiceModes value={draft.mode} onChange={mode => update({mode})}/>
      {own ? <ChatConnectionFields area={area} draft={draft} update={update} guest={!signedIn}/>
        : <ServiceSummary kind={kind} model={selected?.label || "暂未读取"}
          selector={models.length > 0 && <ModelPicker aria-label={"平台" + kind + "模型"} value={selected?.id || model} disabled={pending}
            options={models.map(m => ({value:m.id, label:m.label}))} onChange={setPlatformModel}/>}>
          <p className="pf-service-note">生成时分次暂占少量积分。{tokenBillingHint}，结算后退回差额。</p>
        </ServiceSummary>}
      {error && <p role="alert" className="text-sm text-error">{error}</p>}
    </form>
  </ServiceDialog>, document.body);
}
