import { userCredits } from "../lib/credits";
import RememberService from "./RememberService";
import React, { useEffect, useRef, useState } from "react";
import ModelPicker from "./ModelPicker";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  ServerCog,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import {
  buildProviderHeaders,
  customImageModelId,
  EMPTY_PROVIDER_CONFIG,
  isProviderConfigComplete,
  IMAGE_MODEL_OPTIONS,
  DEFAULT_PLATFORM_MODEL,
  savedImageModelFields,
} from "../lib/provider";
import { CLIENT_HEADERS } from "../lib/client";
import { canConfigureNegativePrompt } from "../lib/negativePrompt";

const API_BASE = "/api";
const CUSTOM_SELECT_VALUE = "__custom__";
const AUTH_TYPE_OPTIONS = [
  { value: "bearer", label: "Bearer Token" },
  { value: "x-api-key", label: "x-api-key" },
];

function getSelectChoice(value, options) {
  if (!value) return "";
  return options.some((option) => option.value === value) ? value : CUSTOM_SELECT_VALUE;
}

function validateDraft(draft) {
  if (!draft.apiKey.trim()) return "请输入 API Key";
  if (!draft.endpoint.trim()) return "请输入图片生成接口地址";
  if (!draft.model.trim()) return "请输入模型标识";
  if (!draft.authType.trim()) return "请输入鉴权方式";
  try {
    const endpoint = new URL(draft.endpoint.trim());
    if (endpoint.protocol !== "https:") return "公开部署仅支持 HTTPS 中转站";
  } catch {
    return "接口地址格式不正确";
  }
  return "";
}

export default function ProviderSettings({
  open,
  config,
  serverProviderConfigured,
  serverProviderHost,
  billingMode = "own_key",
  onBillingModeChange,
  platformReady = false,
  platformModel = DEFAULT_PLATFORM_MODEL,
  onPlatformModelChange,
  session,
  account,
  onSave,
  onClear,
  onClose,
}) {
  const [draft, setDraft] = useState(config);
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState(false);
  const [modelChoice, setModelChoice] = useState("");
  const [authChoice, setAuthChoice] = useState("bearer");
  const keyInputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setDraft(config);
    setError("");
    setChecked(false);
    setShowKey(false);
    setModelChoice(getSelectChoice(config.model, IMAGE_MODEL_OPTIONS));
    setAuthChoice(getSelectChoice(config.authType || "bearer", AUTH_TYPE_OPTIONS));
    const timer = window.setTimeout(() => billingMode === "own_key" && keyInputRef.current?.focus(), 80);
    return () => window.clearTimeout(timer);
  }, [billingMode, config, open]);

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  const updateDraft = (patch) => {
    setDraft((current) => {
      const next = { ...current, ...patch };
      if ("model" in patch || "endpoint" in patch) {
        next.supportsNegativePrompt = next.endpoint.trim() === config.customModelEndpoint
          && next.model.trim() === config.customModel && config.customNegativePrompt === true;
      }
      return next;
    });
    setError("");
    setChecked(false);
  };

  const handleModelChoiceChange = (value) => {
    setModelChoice(value);
    const saved = draft.endpoint.trim() === config.customModelEndpoint ? config.customModel : "";
    updateDraft({ model: value === CUSTOM_SELECT_VALUE ? saved || "" : value });
  };

  const handleAuthChoiceChange = (value) => {
    setAuthChoice(value);
    updateDraft({ authType: value === CUSTOM_SELECT_VALUE ? "" : value });
  };

  const checkConfiguration = async () => {
    const validationError = validateDraft(draft);
    if (validationError) {
      setError(validationError);
      return false;
    }
    setChecking(true);
    setError("");
    setChecked(false);
    try {
      const response = await fetch(`${API_BASE}/provider/validate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...CLIENT_HEADERS, ...buildProviderHeaders(draft) },
      });
      const data = await response.json();
      if (!response.ok || data.error) {
        setError(data.detail || data.error || "配置检查失败");
        return false;
      }
      setChecked(true);
      return true;
    } catch {
      setError("无法连接后端，请确认服务已经启动");
      return false;
    } finally {
      setChecking(false);
    }
  };

  const handleSave = async () => {
    const valid = checked || (await checkConfiguration());
    if (!valid) return;
    const endpoint = draft.endpoint.trim();
    const model = draft.model.trim();
    onSave({
      preset: draft.preset,
      endpoint,
      model,
      authType: draft.authType.trim(),
      apiKey: draft.apiKey.trim(),
      ...(customImageModelId(model)
        ? { supportsNegativePrompt: canConfigureNegativePrompt(draft) && draft.supportsNegativePrompt === true }
        : savedImageModelFields({ ...config, model, endpoint })),
      remember: Boolean(draft.remember),
    });
  };

  const hasBrowserConfig = isProviderConfigComplete(config);
  const platformCredits = account?.credits?.balance ?? 0;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="provider-settings-title"
    >
      <div className="flex max-h-[94dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-lg border border-border-default bg-bg-secondary shadow-2xl sm:rounded-lg">
        <div className="flex items-start justify-between gap-4 border-b border-border-subtle px-4 py-4 sm:px-5">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg border border-accent/30 bg-accent/12 text-accent">
              <ServerCog size={20} strokeWidth={1.8} />
            </div>
            <div>
              <h2 id="provider-settings-title" className="text-base font-semibold text-text-primary">
                图片服务配置
              </h2>
              <p className="mt-1 text-sm leading-6 text-text-muted">填写你使用的 OpenAI 兼容图片中转站参数。</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-md text-text-muted transition hover:bg-bg-elevated hover:text-text-primary"
            aria-label="关闭服务配置"
          >
            <X size={19} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-5">
          <div className="mb-5 flex items-start gap-3 rounded-lg border border-mint/25 bg-mint/8 p-3">
            <ShieldCheck size={18} className="mt-0.5 flex-shrink-0 text-mint" />
            <div>
              <p className="text-sm font-medium text-text-primary">密钥边界清晰可见</p>
              <p className="mt-1 text-xs leading-6 text-text-muted">
                平台积分使用网站服务。自带 Key 由所选服务商计费，配置仅存于本机，不同步到云端。
              </p>
            </div>
          </div>

          <div className="mb-5 grid grid-cols-2 gap-2 rounded-lg border border-border-subtle bg-bg-tertiary p-1" role="tablist" aria-label="生图计费模式">
            <button type="button" onClick={() => onBillingModeChange?.("platform")} className={`min-h-11 rounded-md px-3 text-sm font-medium transition ${billingMode === "platform" ? "bg-accent text-white" : "text-text-secondary hover:bg-bg-elevated"}`} aria-selected={billingMode === "platform"}>平台免费积分</button>
            <button type="button" onClick={() => onBillingModeChange?.("own_key")} className={`min-h-11 rounded-md px-3 text-sm font-medium transition ${billingMode === "own_key" ? "bg-accent text-white" : "text-text-secondary hover:bg-bg-elevated"}`} aria-selected={billingMode === "own_key"}>自带 API Key</button>
          </div>

          {billingMode === "platform" ? (
            <div className="space-y-4 rounded-lg border border-accent/30 bg-accent/8 p-4">
              <p className="text-sm font-semibold text-text-primary">平台积分生图</p>
              <label htmlFor="platform-image-model" className="text-sm font-medium text-text-secondary">模型</label>
              <ModelPicker id="platform-image-model" value={platformModel} onChange={onPlatformModelChange} options={IMAGE_MODEL_OPTIONS}/>
              <div className="grid grid-cols-2 gap-3"><div className="rounded-lg border border-border-subtle bg-bg-primary/50 p-3"><p className="text-xs text-text-muted">当前积分</p><p className="mt-1 text-xl font-semibold text-accent">{userCredits(platformCredits, account?.is_admin)}</p></div><div className="rounded-lg border border-border-subtle bg-bg-primary/50 p-3"><p className="text-xs text-text-muted">平台图片服务</p><p className="mt-1 truncate text-sm font-medium text-text-primary">{IMAGE_MODEL_OPTIONS.find(option => option.value === platformModel)?.label || platformModel}</p></div></div>
              {!session && <p className="rounded-md border border-gold/30 bg-gold/10 px-3 py-2 text-sm text-gold">请先登录。完成邮箱验证后会自动获得注册赠送积分。</p>}
              {session && !platformReady && <p className="rounded-md border border-gold/30 bg-gold/10 px-3 py-2 text-sm text-gold">平台积分服务尚未完成配置，请切换到自带 Key 模式。</p>}
            </div>
          ) : (
          <>
          <div className="mt-5 space-y-4">
            <div>
              <label htmlFor="provider-key" className="text-sm font-medium text-text-secondary">
                API Key <span className="text-error">*</span>
              </label>
              <div className="relative mt-2">
                <KeyRound size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
                <input
                  ref={keyInputRef}
                  id="provider-key"
                  type={showKey ? "text" : "password"}
                  value={draft.apiKey}
                  onChange={(event) => updateDraft({ apiKey: event.target.value })}
                  autoComplete="off"
                  spellCheck="false"
                  placeholder="输入你自己的服务商 Key"
                  className="min-h-12 w-full rounded-lg border border-border-default bg-bg-primary pl-10 pr-12 text-base text-text-primary placeholder:text-text-muted focus:border-accent/65"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((current) => !current)}
                  className="absolute right-1 top-1/2 flex min-h-10 min-w-10 -translate-y-1/2 items-center justify-center rounded-md text-text-muted transition hover:bg-bg-elevated hover:text-text-primary"
                  aria-label={showKey ? "隐藏 API Key" : "显示 API Key"}
                >
                  {showKey ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="provider-endpoint" className="text-sm font-medium text-text-secondary">
                图片生成接口 <span className="text-error">*</span>
              </label>
              <input
                id="provider-endpoint"
                type="url"
                value={draft.endpoint}
                onChange={(event) => updateDraft({ endpoint: event.target.value, preset: "custom" })}
                placeholder="https://example.com/v1/images/generations"
                className="mt-2 min-h-12 w-full rounded-lg border border-border-default bg-bg-primary px-3 text-base text-text-primary placeholder:text-text-muted focus:border-accent/65"
              />
              <p className="mt-1.5 text-xs leading-5 text-text-muted">填写完整的 OpenAI 兼容图片接口，而不是网站首页地址。</p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_180px]">
              <div>
                <label htmlFor="provider-model" className="text-sm font-medium text-text-secondary">
                  模型标识 <span className="text-error">*</span>
                </label>
                <ModelPicker billingMode="own_key" id="provider-model" value={modelChoice} onChange={handleModelChoiceChange} className="mt-2 min-h-12" options={[
                  {value: "", label: "请选择模型", disabled: true},
                  ...IMAGE_MODEL_OPTIONS,
                  {value: CUSTOM_SELECT_VALUE, label: "自定义模型"},
                ]}/>
                {modelChoice === CUSTOM_SELECT_VALUE && (
                  <input
                    id="provider-model-custom"
                    type="text"
                    value={draft.model}
                    onChange={(event) => updateDraft({ model: event.target.value })}
                    placeholder="填写中转站支持的模型标识"
                    className="mt-2 min-h-12 w-full rounded-lg border border-border-default bg-bg-primary px-3 text-base text-text-primary placeholder:text-text-muted focus:border-accent/65"
                  />
                )}
              </div>
              <div>
                <label htmlFor="provider-auth" className="text-sm font-medium text-text-secondary">
                  鉴权方式
                </label>
                <select
                  id="provider-auth"
                  value={authChoice}
                  onChange={(event) => handleAuthChoiceChange(event.target.value)}
                  className="mt-2 min-h-12 w-full rounded-lg border border-border-default bg-bg-primary px-3 text-base text-text-primary focus:border-accent/65"
                >
                  {AUTH_TYPE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  <option value={CUSTOM_SELECT_VALUE}>自定义请求头</option>
                </select>
                {authChoice === CUSTOM_SELECT_VALUE && (
                  <input
                    id="provider-auth-custom"
                    type="text"
                    value={draft.authType}
                    onChange={(event) => updateDraft({ authType: event.target.value })}
                    placeholder="填写自定义请求头名称"
                    className="mt-2 min-h-12 w-full rounded-lg border border-border-default bg-bg-primary px-3 text-base text-text-primary placeholder:text-text-muted focus:border-accent/65"
                  />
                )}
              </div>
            </div>
            {canConfigureNegativePrompt(draft) && (
              <label className="flex cursor-pointer items-start gap-2 text-sm text-text-secondary">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
                  checked={draft.supportsNegativePrompt === true}
                  onChange={event => updateDraft({supportsNegativePrompt: event.target.checked})}
                />
                <span>该接口和模型支持独立负面提示词
                  <span className="mt-1 block text-xs leading-5 text-text-muted">请确认生成或编辑接口接受 negative_prompt 后再勾选。</span>
                </span>
              </label>
            )}
          </div>
          </>
          )}

          {billingMode === "own_key" && <RememberService checked={Boolean(draft.remember)} guest={!session} disabled={checking} onChange={remember => updateDraft({remember})} />}
          {billingMode === "own_key" && serverProviderConfigured && !hasBrowserConfig && (
            <div className="mt-4 rounded-lg border border-border-subtle bg-bg-tertiary p-3 text-xs leading-6 text-text-muted">
              当前服务器已配置 {serverProviderHost || "服务器图片服务"}。不填写个人 Key 时，生成任务会使用服务器配置。
            </div>
          )}

          {error && (
            <div className="mt-4 rounded-lg border border-error/35 bg-error/10 p-3 text-sm leading-6 text-error" role="alert">
              {error}
            </div>
          )}
          {checked && !error && (
            <div className="mt-4 flex items-center gap-2 rounded-lg border border-mint/30 bg-mint/10 p-3 text-sm text-mint" role="status">
              <CheckCircle2 size={17} />
              配置格式有效，可以保存使用
            </div>
          )}
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-border-subtle bg-bg-primary/45 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div>
            {(hasBrowserConfig || config.apiKey || config.unreadable) && (
              <button
                type="button"
                disabled={checking}
                onClick={() => {
                  onClear();
                  setDraft(EMPTY_PROVIDER_CONFIG);
                }}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 text-sm text-text-muted transition hover:bg-error/10 hover:text-error"
              >
                <Trash2 size={16} />
                清除配置
              </button>
            )}
          </div>
          <div className="flex gap-2">
            {billingMode === "own_key" && <button
              type="button"
              onClick={checkConfiguration}
              disabled={checking}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg border border-border-default px-4 text-sm text-text-secondary transition hover:bg-bg-elevated hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
            >
              {checking ? <Loader2 size={16} className="animate-spin-soft" /> : <ShieldCheck size={16} />}
              {checking ? "检查中" : "检查配置"}
            </button>}
            <button
              type="button"
              onClick={() => billingMode === "platform" ? onClose() : handleSave()}
              disabled={checking}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-accent px-5 text-sm font-semibold text-white transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
            >
              {billingMode === "platform" ? "使用平台积分" : "保存并使用"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
