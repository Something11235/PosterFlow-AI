import { usePlatformStatus } from "../lib/modelBadges";
import PromptAssistButton from "./PromptAssistButton";
import React, { useEffect, useRef } from "react";
import ImageModelSelect from "./ImageModelSelect";
import { MAX_REFERENCE_IMAGES, imageResolutionSpec, imageCreditCost, imageSubmitPrice, isMidjourney } from "../lib/provider";
import MidjourneyControls from "./MidjourneyControls";
import { canvasEditCapability, canvasReferenceCount, canvasReferenceError } from "../lib/canvasImageEditing";
import {
  CheckCircle2,
  Eye,
  Frame,
  Image as ImageIcon,
  Loader2,
  ServerCog,
  Sparkles,
  WandSparkles,
  X,
} from "lucide-react";

function ReferenceThumbnail({ image }) {
  const thumbnail = useRef(null);
  useEffect(() => {
    // Reuse the pixels already decoded by Fabric, even for very large imports.
    const source = image.getElement();
    const context = thumbnail.current.getContext("2d");
    const scale = 80 / Math.max(source.width, source.height);
    const w = source.width * scale, h = source.height * scale;
    context.clearRect(0, 0, 80, 80);
    context.drawImage(source, (80 - w) / 2, (80 - h) / 2, w, h);
  }, [image]);
  return <canvas ref={thumbnail} width={80} height={80} aria-hidden="true" className="h-9 w-9 rounded bg-bg-primary" />;
}

import NamedAssets from "./NamedAssets";

export default function CanvasAiPanel({
  owner,
  imageModel,
  mjSettings,
  onMjSettingsChange,
  resolution = "1K",
  onResolutionChange,
  onImageModelChange,
  billingMode,
  referenceLimit = MAX_REFERENCE_IMAGES,
  workflow,
  onWorkflowChange,
  onClose,
  ratios,
  ratioKey,
  onRatioChange,
  onCreateFrame,
  selection,
  multiSelect,
  onSetPrimaryImage,
  prompt,
  onPromptChange,
  onWebImage,
  onInsertMention,
  onPreviewReferences,
  previewBusy,
  onGenerate,
  busy,
  error,
  providerConfigured,
  providerName,
  onOpenProvider,
}) {
  const promptRef = useRef(null);
  const paused = usePlatformStatus(imageModel, billingMode) === "paused";
  const resolutionSpec = imageResolutionSpec(imageModel);
  const isFrameWorkflow = workflow === "frame";
  const hasTarget = (isFrameWorkflow ? Boolean(selection.holder) : Boolean(selection.image)) && canvasEditCapability(imageModel).kind !== "disabled";
  const hasInstruction =
    Boolean(prompt.trim()) || (!isFrameWorkflow && Boolean(selection.annotationTexts?.length));
  const editCapability = canvasEditCapability(imageModel);
  const referenceCount = canvasReferenceCount(imageModel, workflow, selection);
  const price = billingMode === "platform" && hasTarget && imageSubmitPrice(imageModel, referenceCount, resolution, "png", 1, mjSettings);
  const referenceProblem = !isFrameWorkflow && canvasReferenceError(imageModel, selection.imageCount || 1, selection.annotationCount, selection.objects);
  const referenceBlocked = Boolean(referenceProblem);
  const generateLabel = isFrameWorkflow ? "生成到选中图框" : "生成重绘版本";
  const insertMention = (index) => {
    const mention = `@图${index}`;
    const input = promptRef.current;
    const start = input?.selectionStart ?? prompt.length;
    const end = input?.selectionEnd ?? start;
    onInsertMention?.(mention, start, end);
    window.setTimeout(() => {
      input?.focus();
      const cursor = start + mention.length;
      input?.setSelectionRange(cursor, cursor);
    }, 0);
  };

  return (
    <aside
      className="absolute inset-x-2 top-2 z-[450] max-h-[calc(100%-1rem)] overflow-y-auto rounded-lg border border-border-default bg-bg-secondary shadow-2xl sm:left-auto sm:right-3 sm:w-[350px]"
      aria-label="画布 AI 工作台"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border-subtle bg-bg-secondary/96 px-4 py-3 backdrop-blur">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md border border-accent/35 bg-accent/12 text-accent">
            <Sparkles size={17} />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-text-primary">画布 AI</h2>
            <p className="truncate text-xs text-text-muted">{providerName || "图片生成服务"}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex min-h-11 min-w-11 items-center justify-center rounded-md text-text-muted transition hover:bg-bg-elevated hover:text-text-primary"
          aria-label="关闭画布 AI 面板"
          title="关闭"
        >
          <X size={17} />
        </button>
      </div>

      <div className="p-4">
        <ImageModelSelect model={imageModel} mjSettings={mjSettings} resolution={resolution} referenceCount={referenceCount} billingMode={billingMode} onModelChange={onImageModelChange} onOpenProvider={onOpenProvider} disabled={busy} />
        {resolutionSpec?.resolutions?.length > 1 && !resolutionSpec.automaticResolution && <label className="mb-4 block text-xs text-text-secondary">分辨率<select aria-label="画布图片分辨率" value={resolution} disabled={busy} onChange={event => onResolutionChange?.(event.target.value)} className="mt-2 min-h-10 w-full rounded border border-border-default bg-bg-primary px-2">{resolutionSpec.resolutions.map(tier => <option key={tier} value={tier}>{tier}{billingMode === 'platform' ? ` · ${imageCreditCost(imageModel, referenceCount, tier)} 积分 / 张` : ''}</option>)}</select></label>}
        {editCapability.kind === "disabled" && <p role="alert" className="mb-3 text-xs leading-5 text-gold">当前模型未确认支持局部编辑，已禁用无限画布 AI 功能。切换模型可继续使用，画布内容已保留。</p>}
        <div className="grid grid-cols-2 rounded-md border border-border-subtle bg-bg-primary p-1" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={isFrameWorkflow}
            disabled={busy}
            onClick={() => onWorkflowChange("frame")}
            className={`flex min-h-11 items-center justify-center gap-2 rounded-md px-3 text-sm transition ${
              isFrameWorkflow ? "bg-bg-elevated text-text-primary shadow-sm" : "text-text-muted hover:text-text-secondary"
            }`}
          >
            <Frame size={15} />
            AI 图片框
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={!isFrameWorkflow}
            disabled={busy}
            onClick={() => onWorkflowChange("redraw")}
            className={`flex min-h-11 items-center justify-center gap-2 rounded-md px-3 text-sm transition ${
              !isFrameWorkflow ? "bg-bg-elevated text-text-primary shadow-sm" : "text-text-muted hover:text-text-secondary"
            }`}
          >
            <WandSparkles size={15} />
            标注重绘
          </button>
        </div>

        {isMidjourney(imageModel) && <fieldset className="mt-3 min-w-0" disabled={busy}>
          <MidjourneyControls model={imageModel} settings={mjSettings} onChange={onMjSettingsChange} billingMode={billingMode}
            referenceCount={referenceCount}/>
        </fieldset>}
        {!isFrameWorkflow && <p className="mt-3 text-xs leading-5 text-text-muted" role="status">
          {editCapability.kind === "mask" ? "支持框选或画笔选区编辑；文字与箭头用于说明。模型会尽量保留选区外内容，无法保证像素完全不变。"
            : editCapability.kind === "interactive" ? "支持坐标与手绘标记编辑。矩形或圆形框会用于定位，画笔、箭头与文字会作为标注说明；无法保证其他区域像素完全不变。"
            : editCapability.kind === "reference" ? "支持参考图与文字修改。圈选标注作为位置提示，当前不支持精确蒙版编辑，其他区域也可能变化。"
              : editCapability.kind === "region" ? "支持单张原图的矩形或圆形选区编辑；当前不支持多图合成或画笔选区。每张结果 1 积分，自带 Key 不扣网站积分。"
              : editCapability.kind === "text" ? "支持 AI 图片框文字生图；本站尚未接入此模型的选区编辑。"
                : "自定义模型的编辑能力由所配置的图片服务决定；当前仅发送参考图与修改说明。"}
          {editCapability.referenceLimit > 0 && editCapability.kind !== "region" && " 标注说明图占用 1 个参考图名额。"}
        </p>}
        {referenceBlocked && <p role="alert" className="mt-3 text-xs leading-5 text-gold">{referenceProblem}</p>}

        {isFrameWorkflow && (
          <div className="mt-4 border-b border-border-subtle pb-4">
            <label htmlFor="canvas-frame-ratio" className="text-xs font-medium text-text-muted">
              新图框比例
            </label>
            <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-2">
              <select
                id="canvas-frame-ratio"
                value={ratioKey}
                onChange={(event) => onRatioChange(event.target.value)}
                className="min-h-11 min-w-0 rounded-md border border-border-default bg-bg-primary px-3 text-sm text-text-primary focus:border-accent/65"
              >
                {Object.entries(ratios).map(([key, ratio]) => (
                  <option key={key} value={key}>
                    {ratio.label}{!isMidjourney(imageModel) && ` · ${ratio.width}×${ratio.height}`}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={onCreateFrame}
                disabled={busy}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-accent/40 bg-accent/10 px-3 text-sm font-medium text-accent transition hover:bg-accent/16 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Frame size={16} />
                新建
              </button>
            </div>
          </div>
        )}

        <div
          className={`mt-4 flex items-start gap-3 rounded-md border px-3 py-3 ${
            hasTarget ? "border-mint/30 bg-mint/8" : "border-border-subtle bg-bg-primary/60"
          }`}
          aria-live="polite"
        >
          {hasTarget ? (
            <CheckCircle2 size={17} className="mt-0.5 flex-shrink-0 text-mint" />
          ) : isFrameWorkflow ? (
            <Frame size={17} className="mt-0.5 flex-shrink-0 text-text-muted" />
          ) : (
            <ImageIcon size={17} className="mt-0.5 flex-shrink-0 text-text-muted" />
          )}
          <div className="min-w-0">
            <p className={`text-sm font-medium ${hasTarget ? "text-text-primary" : "text-text-secondary"}`}>
              {isFrameWorkflow
                ? selection.holder
                  ? `已选 ${selection.holder.meta?.posterflowRatioLabel || "AI 图片框"}`
                  : "请选择一个 AI 图片框"
                : selection.image
                  ? selection.imageCount > 1
                    ? `已选 ${selection.imageCount} 张图 · @图1 为主图`
                    : "已选重绘原图"
                  : "请选择一张画布图片"}
            </p>
            <p className="mt-0.5 text-xs leading-5 text-text-muted">
              {isFrameWorkflow
                ? selection.holder
                  ? `${Math.round(selection.holder.props.w)} × ${Math.round(selection.holder.props.h)} 画布单位`
                  : "新建图框后会自动选中，也可点击已有图框。"
                : selection.image
                  ? selection.annotationCount > 0
                    ? selection.annotationTexts?.length
                      ? (selection.annotationSource === "nearby" ? "自动关联 " : "已选 ") +
                        selection.annotationCount +
                        " 个标注，识别 " +
                        selection.annotationTexts.length +
                        " 条文字"
                      : (selection.annotationSource === "nearby" ? "自动关联 " : "同时包含 ") +
                        selection.annotationCount +
                        " 个标注"
                    : "未选中标注，将使用原图"
                  : "选择原图后，可用矩形框、圆形框或画笔标出修改区域。"}
            </p>
            {!isFrameWorkflow && referenceLimit > 1 && (
              <p className="mt-1 text-xs leading-5 text-text-secondary">
                {multiSelect
                  ? "多选已开启，依次点选图片，再点取消。"
                  : <>点击左侧「多选」，或按住 <strong className="text-accent">Ctrl / Shift</strong>（Mac 用 ⌘）依次点选图片。</>}
                首张为主图。
              </p>
            )}
          </div>
        </div>

        <div className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="canvas-ai-prompt" className="text-xs font-medium text-text-muted">
              {isFrameWorkflow ? "生成提示词" : "修改要求"}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <PromptAssistButton value={prompt} onApply={onPromptChange} purpose="image" freePrompt disabled={busy || previewBusy}
                fieldLabel={isFrameWorkflow ? "画布图框生成提示词" : "画布标注重绘要求"}
                onImage={isFrameWorkflow || editCapability.kind === "disabled" ? undefined : onWebImage}
                imageDisabled={selection.imageCount + Number(Boolean(selection.annotationCount)) >= referenceLimit}/>
            </div>
          </div>
          <textarea
            ref={promptRef}
            id="canvas-ai-prompt"
            value={prompt}
            onChange={(event) => onPromptChange(event.target.value)}
            rows={5}
            placeholder={isFrameWorkflow ? "描述需要生成的完整画面" : "描述需要修改的区域与最终效果"}
            className="mt-2 w-full resize-y rounded-md border border-border-default bg-bg-primary px-3 py-3 text-base leading-6 text-text-primary placeholder:text-text-muted focus:border-accent/65"
          />
          {!isFrameWorkflow && owner && <NamedAssets key={owner} owner={owner} field={promptRef} prompt={prompt} append={onWebImage} count={selection.imageCount} limits={{limit:referenceLimit}} disabled={busy} onChange={next=>onPromptChange(next.prompt)}/>}
          {!isFrameWorkflow && selection.images?.length > 0 && (
            <div className="mt-2 rounded-md border border-border-subtle bg-bg-primary/60 p-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-text-secondary">本次参考图片 {selection.imageCount}/{referenceLimit}</p>
                <span className="text-[11px] text-text-muted">点击插入 @引用</span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {selection.images.map((image, index) => (
                  <div key={image.id || index} className="flex flex-col rounded-md border border-border-default bg-bg-secondary text-xs">
                    <button
                      type="button"
                      onClick={() => insertMention(index + 1)}
                      disabled={busy || previewBusy}
                      className="flex min-h-11 items-center justify-center gap-2 rounded-md px-1 text-text-primary transition hover:bg-accent/10 hover:text-accent"
                      title={`在提示词中插入 @图${index + 1}`}
                    >
                      <ReferenceThumbnail image={image.raw} />
                      @图{index + 1}
                    </button>
                    {index === 0
                      ? <span className="flex min-h-11 items-center justify-center text-mint sm:min-h-8">主画面</span>
                      : <button type="button" disabled={busy || previewBusy} onClick={() => onSetPrimaryImage(image)}
                          className="min-h-11 rounded-b-md text-accent hover:bg-accent/10 sm:min-h-8"
                          aria-label={`将 @图${index + 1} 设为主图`}>设为主图</button>}
                  </div>
                ))}
              </div>
              {selection.imageCount > 1 && <p className="mt-2 text-[11px] leading-5 text-text-muted">主图始终是 @图1。切换主图后，请核对修改要求中的图片编号。</p>}
            </div>
          )}
          <p className="mt-1 text-right text-xs tabular-nums text-text-muted">{Array.from(prompt.trim()).length} 字符{Array.from(prompt.trim()).length > 6000 && " · 生成前可确认节选"}</p>
          {!isFrameWorkflow && selection.annotationTexts?.length > 0 && (
            <div className="mt-2 border-t border-border-subtle pt-2">
              <p className="text-xs font-medium text-mint">已识别的标注要求</p>
              <ol className="mt-1 space-y-1 text-xs leading-5 text-text-secondary">
                {selection.annotationTexts.map((text, index) => (
                  <li key={index}>
                    {index + 1}. {text}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>


        {error && (
          <div className="mt-4 rounded-md border border-error/30 bg-error/10 px-3 py-3" role="alert">
            <p className="text-sm font-medium text-error">{error.message}</p>
            {error.detail && <p className="mt-1 text-xs leading-5 text-text-muted">{error.detail}</p>}
          </div>
        )}

        {!isFrameWorkflow && (
          <button
            type="button"
            onClick={onPreviewReferences}
            disabled={busy || previewBusy || !hasTarget || referenceBlocked}
            className="mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-border-default bg-bg-primary px-4 text-sm font-medium text-text-secondary transition hover:border-accent/45 hover:bg-bg-elevated hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-45"
          >
            {previewBusy ? <Loader2 size={17} className="animate-spin-soft" /> : <Eye size={17} />}
            {previewBusy ? "正在准备参考图" : "检查参考图"}
          </button>
        )}

        {!providerConfigured ? (
          <button
            type="button"
            onClick={onOpenProvider}
            className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-md border border-gold/40 bg-gold/10 px-4 text-sm font-medium text-gold transition hover:bg-gold/15"
          >
            <ServerCog size={17} />
            配置图片服务
          </button>
        ) : (
          <button
            type="button"
            onClick={onGenerate}
            disabled={paused || busy || previewBusy || !hasTarget || !hasInstruction || referenceBlocked}
            className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-semibold text-white transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            {busy ? <Loader2 size={17} className="animate-spin-soft" /> : <Sparkles size={17} />}
            {busy ? "正在生成" : generateLabel + (price && !referenceBlocked ? " · " + price : "")}
          </button>
        )}
      </div>
    </aside>
  );
}
