import React, { useId, useRef, useState } from "react";
import { Check, ChevronDown, Clapperboard, Image as ImageIcon, Layers3, LayoutTemplate, Scaling, SlidersHorizontal } from "lucide-react";
import { IMAGE_RATIOS, PROMPT_ASPECT_LABEL, imageCreditCost, imageRatioKeys, imageSelectedPricingLabel } from "../lib/provider";

const FALLBACK_SIZES = {
  square_1_1: { label: "正方形 1:1", width: 1024, height: 1024 },
  landscape_16_9: { label: "横版 16:9", width: 1792, height: 1008 },
  portrait_9_16: { label: "竖版 9:16", width: 1008, height: 1792 },
  landscape_4_3: { label: "横版 4:3", width: 1360, height: 1024 },
  portrait_3_4: { label: "竖版 3:4", width: 1024, height: 1360 },
  wide_21_9: { label: "超宽 21:9", width: 2016, height: 864 },
};

const FORMATS = {
  png: {label:"PNG 静态图", Icon:ImageIcon},
  svg: {label:"SVG 分层矢量图", Icon:Layers3},
  gif: {label:"GIF 动图", Icon:Clapperboard},
};

const SIZE_USES = {
  square_1_1: "社媒封面", landscape_16_9: "官网/横幅", portrait_9_16: "竖版海报",
  landscape_4_3: "演示配图", portrait_3_4: "信息单页", wide_21_9: "大屏横幅",
  landscape_3_2: "横幅摄影", portrait_2_3: "竖幅摄影",
  landscape_5_4: "横版印刷", portrait_4_5: "竖版封面",
  landscape_4_1: "横向条幅", portrait_1_4: "竖向条幅", landscape_8_1: "超长横幅", portrait_1_8: "超长竖幅",
};

export default function ParameterPanel({
  size,
  onSizeChange,
  customSize,
  onCustomSizeChange,
  count,
  onCountChange,
  sizes,
  mode,
  billingMode = "platform",
  apimartSpec,
  mjSpeed,
  availableRatios = imageRatioKeys(apimartSpec?.value),
  resolution,
  onResolutionChange,
  outputFormat = "png",
  referenceCount = 0,
  onOutputFormatChange,
}) {
  const sizeMap = {...FALLBACK_SIZES, ...sizes};
  const customSizeActive = size === "custom";
  const priceResolution = customSizeActive && ["seedream-5-5", "seedream-5-0-pro"].includes(apimartSpec?.value)
    ? Number(customSize.width) * Number(customSize.height) > 2601124 ? "2K" : "1K" : resolution;
  const svgMode = apimartSpec?.outputFormats?.includes("svg") && outputFormat === "svg";
  const gifMode = apimartSpec?.outputFormats?.includes("gif") && outputFormat === "gif";

  const [sizesOpen, setSizesOpen] = useState(false);
  const sizeToggle = useRef(null);
  const sizePanel = useId();
  const formatGroup = useId();
  const expanded = sizesOpen && !gifMode;
  const sizeLabel = gifMode ? "自动" : customSizeActive
    ? `${customSize.width || "—"} × ${customSize.height || "—"} px`
    : IMAGE_RATIOS[size] || PROMPT_ASPECT_LABEL;
  const closeSizes = () => {
    setSizesOpen(false);
    sizeToggle.current?.focus({preventScroll:true});
  };

  const updateCustomDimension = (dimension, value) => {
    onCustomSizeChange({ ...customSize, [dimension]: value });
    if (!customSizeActive) onSizeChange("custom");
  };

  return (
    <div className="surface rounded-lg p-4">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
          <SlidersHorizontal size={17} className="text-mint" />
          生成参数
        </div>
        <span className="rounded-md border border-mint/20 bg-mint/10 px-2 py-1 text-[11px] font-medium text-mint">
          实时联动
        </span>
      </div>

      {apimartSpec?.outputFormats?.length > 1 && (
        <fieldset className="mb-4 min-w-0">
          <legend className="mb-2 text-sm font-semibold text-text-primary">输出格式</legend>
          <div className="grid grid-cols-2 gap-2">
            {apimartSpec.outputFormats.map(format => {
              const active = format === outputFormat;
              const { label, Icon } = FORMATS[format];
              return (
                <label key={format} className="relative min-w-0">
                  <input type="radio" name={formatGroup} value={format} checked={active}
                    disabled={mode === "iterative" && format !== "png"}
                    onChange={() => onOutputFormatChange?.(format)} className="peer sr-only" />
                  <span className="flex h-full min-h-16 cursor-pointer flex-wrap items-center max-[380px]:flex-col justify-center gap-x-2 gap-y-1 rounded-lg border border-border-default bg-bg-tertiary px-2 py-3 text-center text-sm font-semibold text-text-primary transition-colors hover:border-accent/60 peer-checked:border-accent peer-checked:bg-accent/15 peer-checked:text-[#b8d7ff] peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-bg-primary peer-disabled:cursor-not-allowed peer-disabled:opacity-50">
                    <Icon size={20} aria-hidden="true" />
                    <span>{label}</span>
                    {active && <Check size={13} strokeWidth={3} aria-hidden="true" className="absolute right-1 top-1" />}
                  </span>
                </label>
              );
            })}
          </div>
          {svgMode && <p className="mt-2 text-xs leading-5 text-text-muted">每次生成一份可编辑的 SVG 和一张 PNG 预览。分辨率仅影响内嵌位图。上传参考图后可留空提示词。</p>}
          {gifMode && <p className="mt-2 text-xs leading-5 text-text-muted">GIF 尺寸自动决定，可选 1–4 个。请在提示词中描述动作和循环方式。</p>}
        </fieldset>
      )}

      <fieldset className="mb-4 min-w-0 disabled:opacity-50" disabled={gifMode}
        onKeyDown={event => {
          if (event.key === "Escape" && expanded) {
            event.stopPropagation();
            closeSizes();
          }
        }}>
        <button type="button" ref={sizeToggle} aria-controls={sizePanel} aria-expanded={expanded}
          onClick={() => setSizesOpen(open => !open)}
          className="flex min-h-12 w-full items-center justify-between gap-2 rounded-lg border border-border-default bg-bg-tertiary/70 px-3 py-2 text-sm hover:border-accent/60">
          <span className="flex shrink-0 items-center gap-2 font-medium text-text-primary">
            <LayoutTemplate size={16} aria-hidden="true" />画面尺寸
          </span>
          <span className="flex min-w-0 items-center gap-2 text-[13px] font-semibold text-[#b8d7ff] sm:text-sm">
            <span className="break-words">{sizeLabel}</span>
            <ChevronDown size={17} aria-hidden="true" className={expanded ? "shrink-0 rotate-180" : "shrink-0"} />
          </span>
        </button>
        <div id={sizePanel} hidden={!expanded}>
          {customSizeActive && (
            <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-3 border-b border-border-subtle pb-3">
              <div>
                <label htmlFor="custom-image-width" className="text-xs font-medium text-text-muted">宽度（px）</label>
                <input
                  id="custom-image-width"
                  type="number"
                  inputMode="numeric"
                  min="256"
                  max="4096"
                  step="8"
                  value={customSize.width}
                  onChange={(event) => updateCustomDimension("width", event.target.value)}
                  className="mt-1.5 min-h-11 w-full rounded-lg border border-border-default bg-bg-primary px-3 text-base text-text-primary focus:border-accent/65"
                />
              </div>
              <span className="pb-3 text-sm text-text-muted" aria-hidden="true">x</span>
              <div>
                <label htmlFor="custom-image-height" className="text-xs font-medium text-text-muted">高度（px）</label>
                <input
                  id="custom-image-height"
                  type="number"
                  inputMode="numeric"
                  min="256"
                  max="4096"
                  step="8"
                  value={customSize.height}
                  onChange={(event) => updateCustomDimension("height", event.target.value)}
                  className="mt-1.5 min-h-11 w-full rounded-lg border border-border-default bg-bg-primary px-3 text-base text-text-primary focus:border-accent/65"
                />
              </div>
              <p className="col-span-3 text-xs leading-5 text-text-muted">单边 256–4096 px，最终支持范围以图片服务商为准。</p>
            </div>
          )}
          <div className="mt-2 grid grid-cols-2 gap-2">
            {["", "custom", ...availableRatios].map(key => {
              const active = size === key;
              const custom = key === "custom";
              const disabled = custom && (apimartSpec?.customSize === false || apimartSpec?.value === "seedream-5-0-lite");
              const pixels = sizeMap[key];
              return (
                <button key={key} type="button" disabled={disabled} aria-pressed={active}
                  title={disabled ? "此模型仅支持预设比例" : undefined}
                  onClick={() => {
                    onSizeChange(key);
                    if (!custom) closeSizes();
                  }}
                  className={`flex min-h-12 flex-wrap items-center justify-center gap-x-2 gap-y-0.5 rounded-lg border px-2 py-2 text-sm transition-colors disabled:opacity-50 ${
                    active ? "border-accent bg-accent/15 text-[#b8d7ff]" : "border-border-subtle bg-bg-tertiary/70 text-text-primary hover:border-border-default"
                  }`}>
                  <span className="inline-flex items-center gap-1 font-semibold">
                    {custom ? <><Scaling size={14} aria-hidden="true"/>自定义</> : IMAGE_RATIOS[key] || PROMPT_ASPECT_LABEL}
                  </span>
                  {SIZE_USES[key] && <span className="text-xs text-text-secondary">{SIZE_USES[key]}</span>}
                  {!apimartSpec && pixels && <span className="text-xs text-text-muted">{pixels.width} × {pixels.height}</span>}
                </button>
              );
            })}
          </div>
        </div>
      </fieldset>

      {!apimartSpec?.fixedCount && <fieldset className="mb-4">
        <legend className="mb-2 text-sm font-medium text-text-secondary">批量生成</legend>
        <div className="grid grid-cols-4 gap-2">
          {[1, 2, 3, 4].filter(value => !apimartSpec || value <= (svgMode ? 1 : apimartSpec.maxCount)).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => onCountChange(value)}
              className={`min-h-11 rounded-lg border text-sm font-semibold transition ${
                count === value
                  ? "border-gold/45 bg-gold/12 text-gold"
                  : "border-border-subtle bg-bg-tertiary text-text-secondary hover:bg-bg-elevated hover:text-text-primary"
              }`}
              aria-pressed={count === value}
            >
              {value}
            </button>
          ))}
        </div>
      </fieldset>}

      {apimartSpec && <div className="mb-4 space-y-3 rounded-lg border border-accent/25 bg-accent/5 p-3">
        {!apimartSpec.automaticResolution && apimartSpec.resolutions.length > 1 && <label className="block text-xs text-text-secondary">分辨率<select aria-label="图片清晰度" value={resolution} disabled={customSizeActive && ["seedream-5-5", "seedream-5-0-pro"].includes(apimartSpec.value)} onChange={event => onResolutionChange(event.target.value)} className="mt-2 min-h-11 w-full rounded-md border border-border-default bg-bg-primary px-3 text-sm text-text-primary disabled:opacity-50">{apimartSpec.resolutions.filter(value => !svgMode || value !== "4K").map(value => <option key={value} value={value}>{value === "quality" ? "质量模式" : value}</option>)}</select>{customSizeActive && ["seedream-5-5", "seedream-5-0-pro"].includes(apimartSpec.value) && <span className="mt-2 block leading-5 text-text-muted">自定义尺寸按总像素计档：当前按 {priceResolution} 计费。</span>}</label>}
        <p className="text-xs leading-5 text-text-muted" aria-live="polite">
          {billingMode === "own_key" ? <>
            {apimartSpec.fixedCount && `固定生成 ${apimartSpec.fixedCount} 张 · `}自带 API Key 不扣网站积分
          </> : <>
            {imageSelectedPricingLabel(apimartSpec.value, referenceCount, priceResolution, outputFormat, mjSpeed)}
            {!apimartSpec.fixedCount && count > 1 && `，${count} 张共 ${count * imageCreditCost(apimartSpec.value, referenceCount, priceResolution, outputFormat)} 积分`}
          </>}
        </p>
      </div>}

      <div className="rounded-lg border border-border-subtle bg-bg-primary/55 p-3">
        <p className="text-xs leading-6 text-text-muted">
          {mode === "create" && "输入提示词即可文生图；上传参考素材后，会按 @图1、@图2 参与构图、主体和风格控制。"}
          {mode === "iterative" && "当前会基于上一张结果继续优化，适合逐轮微调标题、留白、光效和主体结构。"}
        </p>
      </div>
    </div>
  );
}
