import React, { useContext, useId } from "react";
import { Columns2 } from "lucide-react";
import { imagePickerOptions, imageSelectedPricingLabel } from "../lib/provider";
import { SavedImageModelContext } from "../lib/imageToolboxContext";
import { checkModelBadges } from "../lib/modelBadges";
import ModelPicker from "./ModelPicker";

export default function ImageModelSelect({ model = "", billingMode = "platform", onModelChange, onOpenProvider, onCompare, disabled = false, referenceCount = 0, resolution = "", outputFormat = "png", mjSettings }) {
  const id = useId();
  const savedModel = useContext(SavedImageModelContext);
  return <div className="iw-model mb-4 rounded-lg border border-border-subtle bg-bg-primary/40 p-3">
    <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
      <label htmlFor={id} className="mr-auto text-sm font-medium text-text-secondary">图片模型</label>
      {onCompare && <button type="button" aria-haspopup="dialog" disabled={disabled}
        onClick={() => { checkModelBadges(); onCompare(); }}
        className="inline-flex min-h-8 items-center justify-center gap-1 rounded-md border border-accent/45 bg-accent/10 px-2 text-xs font-medium text-text-primary transition-colors hover:border-accent hover:bg-accent/20 disabled:opacity-50 pointer-coarse:min-h-11 max-[360px]:order-last max-[360px]:w-full">
        <Columns2 size={15} className="text-accent" aria-hidden="true"/>多模型对比
      </button>}
      <button type="button" onClick={onOpenProvider} className="min-h-8 rounded px-1 text-xs text-accent hover:text-accent-hover pointer-coarse:min-h-11">服务设置</button>
    </div>
    <ModelPicker billingMode={billingMode} id={id} value={model} onChange={onModelChange} disabled={disabled}
      options={imagePickerOptions(model, billingMode, savedModel)}/>
    <p className="mt-2 text-xs text-text-muted">{billingMode === "platform" ? "平台积分" : "自带 API Key"}</p>
    {model && <p className="mt-2 text-xs leading-5 text-text-muted" aria-live="polite">{billingMode === "platform" ? imageSelectedPricingLabel(model, referenceCount, resolution, outputFormat, mjSettings) : "自带 API Key 不扣网站积分。"}</p>}
  </div>;
}
