import RememberService from "./RememberService";
import { ServiceKey } from "./ServiceSettings";

export default function ChatConnectionFields({ area, draft, update, guest, disabled }) {
  const tavern = area === "tavern";
  return <div className="pf-service-fields">
    <ServiceKey name={area + "-key"} required maxLength={tavern ? 2048 : 4096} value={draft.apiKey || ""}
      onChange={apiKey => update({ apiKey })} disabled={disabled}/>
    <label className="pf-service-field">{tavern ? "对话接口地址" : "中转站地址"}
      <input name={area + "-endpoint"} type="url" value={draft.endpoint || ""} required maxLength={tavern ? 1000 : undefined}
        disabled={disabled} autoComplete="off" spellCheck={false} onChange={e => update({ endpoint: e.target.value })}
        placeholder={tavern ? "https://api.example.com/v1/chat/completions" : "https://api.example.com/v1"}/>
      <small className="pf-service-note">{tavern
        ? "填写兼容 OpenAI 的公网 HTTPS 接口地址，以 /chat/completions 结尾。"
        : "支持兼容 OpenAI Chat Completions 的 HTTPS 服务，可填写基础地址或完整接口地址。"}</small>
    </label>
    <label className="pf-service-field">{tavern ? "文字模型" : "模型 ID"}
      <input name={area + "-model"} type="text" required value={draft.model || ""} disabled={disabled}
        autoComplete="off" spellCheck={false} maxLength={tavern ? 120 : 200} placeholder="填写服务商提供的模型 ID"
        onChange={e => update({ model: e.target.value })}/>
    </label>
    <RememberService guest={guest} disabled={disabled} checked={Boolean(draft.remember)} onChange={remember => update({ remember })}/>
    <p className="pf-service-note">{tavern
      ? "角色设定和对话上下文将经本站转发至所填接口。API Key 不会写入角色卡或聊天记录。"
      : area === "codeVideo"
        ? "创作要求、图片、脚本文本和节拍信息会发给所选服务商。修改或修复时也会发送当前源码。音乐原件留在本机。"
        : "消息、对话上下文及附件摘录将经本站转发到你填写的中转站。"}费用由服务商收取，不扣平台积分。</p>
  </div>;
}
