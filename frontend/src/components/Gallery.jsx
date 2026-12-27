import { imageResolutionSpec } from "../lib/provider";
import ImageToolButton from "./ImageToolButton";
import PromptAssistButton from "./PromptAssistButton";
import React, { useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Expand,
  ImagePlus,
  Loader2,
  Maximize2,
  PanelsTopLeft,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import CommunityPublishButton from "./community/CommunityPublishButton";
import BackupImageDownload from "./BackupImageDownload";
import GalleryImagePreview from "./GalleryImagePreview";
import { isPendingImageTaskError } from "../lib/imageTaskRecovery";
import { imageRefundError } from "../lib/imageRefund";
import { imageAuthNeedsRefresh, imageAuthRefreshHint, imageDiagnosticText, imageFailureTitle, referenceNetworkInterrupted, referenceNetworkRetryHint } from "../lib/imageGenerationError";

export default function Gallery({
  mjActions = [], onMjAction,
  images,
  isGenerating,
  error,
  autoRecovery = false,
  requestId,
  currentPrompt,
  mode,
  billingMode = "own_key",
  selectedCount,
  onPreview,
  onModify,
  selectedImages,
  onSelectImage,
  onSelectAll,
  onClearSelection,
  onDownloadBatch,
  onDownloadImage,
  downloadingImages,
  downloadError,
  onDismissDownloadError,
  isExporting = false,
  onAddToCanvas,
  onCopyPrompt,
  onRetry,
  onQueryTask,
  providerModel,
  presetName,
  presetCategory,
  authenticated = false,
  authHeaders,
}) {
  const [modifyTarget, setModifyTarget] = useState(null);
  const [modifyText, setModifyText] = useState("");

  const hasImages = images.length > 0;
  const resultModel = imageResolutionSpec(providerModel);
  const visibleDownloadError = hasImages && downloadError?.filenames?.some(filename => images.some(image => image.filename === filename)) ? downloadError : null;

  return (
    <div className="surface flex min-h-0 flex-1 flex-col rounded-lg">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-4 py-3">
        <div className="min-w-0 flex-[1_1_18rem]">
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-text-primary">
            <ImagePlus size={17} className="text-accent" />
            生成画廊
            {hasImages && (
              <span className="rounded-md bg-bg-elevated px-2 py-0.5 text-xs font-medium text-text-muted">
                {resultModel?.fixedCount === images.length ? `${resultModel.label} · 固定生成 ${images.length} 张` : `${images.length} 张`}
              </span>
            )}
          </div>
          <p className="mt-1 truncate text-xs text-text-muted">
            {currentPrompt ? currentPrompt : "等待创建第一组图片视觉。"}
          </p>
          {hasImages && <p className="mt-2 text-xs leading-5 text-text-secondary">图片临时保留 12 小时，请及时下载。若网络不佳或下载失败，可使用图片下方的“备用下载”。</p>}
        </div>

        <div className="flex max-w-full flex-wrap items-center gap-2 whitespace-nowrap">
          <CommunityPublishButton draft={{kind:"image"}}>发布已有图片</CommunityPublishButton>
          {(currentPrompt || hasImages) && (
            <button
              type="button"
              onClick={onCopyPrompt}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-border-subtle px-3 text-xs text-text-secondary transition hover:bg-bg-elevated hover:text-text-primary"
            >
              <Copy size={14} />
              复制提示词
            </button>
          )}
          {hasImages && (
            <>
              <button
                type="button"
                onClick={selectedCount === images.length ? onClearSelection : onSelectAll}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-border-subtle px-3 text-xs text-text-secondary transition hover:bg-bg-elevated hover:text-text-primary"
              >
                <Check size={14} />
                {selectedCount === images.length ? "取消选择" : "全选"}
              </button>
              <button
                type="button"
                onClick={onDownloadBatch}
                disabled={selectedCount === 0 || isExporting}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition ${
                  selectedCount === 0 || isExporting
                    ? "cursor-not-allowed bg-bg-elevated text-text-muted"
                    : "bg-accent text-white hover:bg-accent-hover"
                }`}
              >
                {isExporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                {isExporting ? "正在打包" : "批量导出"}
              </button>
              <button
                type="button"
                onClick={() => onAddToCanvas([...selectedImages])}
                disabled={selectedCount === 0}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition ${
                  selectedCount === 0
                    ? "cursor-not-allowed border-border-subtle text-text-muted"
                    : "border-accent/40 bg-accent/10 text-accent hover:bg-accent/16"
                }`}
              >
                <PanelsTopLeft size={14} />
                加入画布
              </button>
            </>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {visibleDownloadError && <div role="alert" aria-label="图片下载未完成" className="mb-4 rounded-lg border border-warning/30 bg-warning/5 p-4">
          <p className="text-sm font-semibold text-text-primary">{visibleDownloadError.message}</p>
          <p className="mt-1 text-xs leading-6 text-text-secondary">{visibleDownloadError.detail}</p>
          <p className="mt-1 text-xs leading-6 text-text-secondary">生成图片仍保留在下方。若网络不佳或下载失败，请点击每张图片下的“备用下载”；也可减少选择数量后重试。</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => visibleDownloadError.kind === "batch" ? onDownloadBatch() : onDownloadImage(visibleDownloadError.filenames[0])}
              disabled={isExporting || (visibleDownloadError.kind === "batch" ? selectedCount === 0 : downloadingImages?.has(visibleDownloadError.filenames[0]))}
              className="inline-flex min-h-10 items-center gap-2 rounded-md border border-accent/40 px-3 text-xs text-accent transition hover:bg-accent/10 disabled:opacity-50"><RefreshCw size={14} />{visibleDownloadError.kind === "batch" ? "重试批量下载" : "重试下载原图"}</button>
            <button type="button" onClick={onDismissDownloadError} className="min-h-10 rounded-md px-3 text-xs text-text-muted hover:bg-bg-elevated">关闭下载提示</button>
          </div>
        </div>}
        {isGenerating && <LoadingState />}
        {!isGenerating && error && <ErrorState error={error} billingMode={billingMode} onRetry={onRetry} onQueryTask={onQueryTask} autoRecovery={autoRecovery} requestId={requestId} />}
        {!isGenerating && !error && !hasImages && <EmptyState mode={mode} presetName={presetName} presetCategory={presetCategory} />}
        {!isGenerating && !error && hasImages && (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,260px),1fr))] gap-4">
            {images.map((img, index) => {
              const selected = selectedImages.has(img.filename);
              return (
                <article
                  key={img.filename}
                  className={`group overflow-hidden rounded-lg border bg-bg-tertiary transition ${
                    selected ? "border-accent/65 shadow-lg shadow-accent/10" : "border-border-subtle hover:border-border-default"
                  }`}
                >
                  <div className="relative aspect-[16/10] max-h-[48dvh] w-full overflow-hidden bg-bg-primary">
                    <GalleryImagePreview filename={img.filename} index={index} authenticated={authenticated} authHeaders={authHeaders} />
                    <div className="absolute inset-x-0 top-0 flex items-center justify-between p-3">
                      <label className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md bg-bg-primary/78 px-2.5 text-xs text-text-secondary backdrop-blur">
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => onSelectImage(img.filename)}
                          className="h-4 w-4 accent-accent"
                        />
                        选择
                      </label>
                      <span className="rounded-md bg-bg-primary/78 px-2.5 py-1 text-xs font-medium text-text-secondary backdrop-blur">
                        #{index + 1}
                      </span>
                    </div>

                    <div className="absolute inset-x-0 bottom-0 flex translate-y-2 items-center justify-end gap-2 bg-gradient-to-t from-bg-primary/88 to-transparent p-3 opacity-0 transition group-hover:translate-y-0 group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => onPreview(img.filename)}
                        className="flex min-h-10 min-w-10 items-center justify-center rounded-md bg-bg-secondary/90 text-text-secondary transition hover:text-text-primary"
                        title="放大预览"
                      >
                        <Expand size={16} />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDownloadImage(img.filename)}
                        disabled={downloadingImages?.has(img.filename)}
                        aria-busy={downloadingImages?.has(img.filename) || false}
                        className="flex min-h-10 min-w-10 items-center justify-center rounded-md bg-bg-secondary/90 text-text-secondary transition hover:text-text-primary disabled:cursor-wait disabled:opacity-65"
                        title={downloadingImages?.has(img.filename) ? "正在读取原图…" : "下载"}
                        aria-label={downloadingImages?.has(img.filename) ? "正在读取原图…" : "下载"}
                      >
                        {downloadingImages?.has(img.filename) ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
                      </button>
                      {onModify && (
                        <button
                          type="button"
                          onClick={() => {
                            setModifyTarget(img.filename);
                            setModifyText("");
                          }}
                          className="flex min-h-10 min-w-10 items-center justify-center rounded-md bg-accent text-white transition hover:bg-accent-hover"
                          title="迭代修改"
                        >
                          <RefreshCw size={16} />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-text-primary">生成图片版本 {index + 1}</p>
                      <p className="mt-0.5 truncate text-xs text-text-muted">{img.filename.endsWith("_svg.png") ? "SVG + PNG" : "PNG"} · {providerModel || "图片模型"} · 可下载</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <ImageToolButton source={{ filename: img.filename }} />
                      {img.filename.endsWith("_svg.png") && (
                        <button type="button" aria-label="下载分层 SVG" title="下载分层 SVG"
                          className="flex min-h-9 items-center gap-1 rounded-md border border-accent/40 px-2 text-xs text-accent hover:bg-accent/10"
                          disabled={downloadingImages?.has(img.filename.slice(0, -4) + ".svg")}
                          onClick={() => onDownloadImage(img.filename.slice(0, -4) + ".svg")}>
                          <Download size={14} /> SVG
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onAddToCanvas([img.filename])}
                        className="flex min-h-9 min-w-9 items-center justify-center rounded-md border border-border-subtle text-text-muted transition hover:border-accent/35 hover:bg-accent/10 hover:text-accent"
                        aria-label="加入无限画布"
                        title="加入无限画布"
                      >
                        <PanelsTopLeft size={15} />
                      </button>
                      <button
                        type="button"
                        onClick={() => onPreview(img.filename)}
                        className="flex min-h-9 min-w-9 items-center justify-center rounded-md border border-border-subtle text-text-muted transition hover:bg-bg-elevated hover:text-text-primary"
                        aria-label="查看原图"
                        title="查看原图"
                      >
                        <Maximize2 size={15} />
                      </button>
                    </div>
                  </div>
                  <div className="px-3 pb-3">
                    {mjActions.length > 0 && <details className="mb-2 rounded-lg border border-accent/25 bg-accent/5 text-xs">
                      <summary className="cursor-pointer px-3 py-3 font-semibold text-accent">Midjourney · 变体{mjActions.some(a=>a.count===1) && "与放大"}</summary>
                      <div className="grid grid-cols-2 gap-2 px-2 pb-2">
                        {mjActions.map(action=><button type="button" key={action.id}
                          className="min-h-11 rounded-md border border-border-default bg-bg-primary px-1 py-2 text-text-secondary hover:border-accent hover:text-accent"
                          onClick={()=>onMjAction(action,index+1)}>
                          <span className="block font-medium">{action.label}</span>
                          <span className="mt-1 block text-text-muted">{action.count} 张 · {billingMode==="platform" ? action.credits+" 积分" : "自带 Key"}</span>
                        </button>)}
                      </div>
                    </details>}
                    {requestId && billingMode === "platform" && <CommunityPublishButton draft={{kind:"image", source_id:requestId, asset_index:index, title:currentPrompt?.slice(0,60)}} />}
                    <BackupImageDownload filename={img.filename} authenticated={authenticated} authHeaders={authHeaders} />
                    <p className="mt-2 text-xs leading-5 text-text-muted">若网络不佳或下载失败，请点击“备用下载”。</p>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {modifyTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-lg border border-border-default bg-bg-secondary p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
                <RefreshCw size={17} className="text-accent" />
                迭代修改
                <PromptAssistButton value={modifyText} onApply={setModifyText} purpose="image" fieldLabel="图像迭代修改要求" maxLength={6000} />
              </div>
              <button
                type="button"
                onClick={() => setModifyTarget(null)}
                className="min-h-9 rounded-md px-2 text-sm text-text-muted transition hover:bg-bg-elevated hover:text-text-primary"
              >
                关闭
              </button>
            </div>
            <textarea
              value={modifyText}
              onChange={(e) => setModifyText(e.target.value)}
              rows={5}
              placeholder="描述本轮需要调整的内容，例如：减少文字、提升留白、强化芯片主体、降低霓虹感。"
              className="w-full resize-y rounded-lg border border-border-default bg-bg-primary px-3 py-3 text-sm leading-6 text-text-primary placeholder:text-text-muted focus:border-accent/65"
            />
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModifyTarget(null)}
                className="min-h-10 rounded-md border border-border-subtle px-4 text-sm text-text-secondary transition hover:bg-bg-elevated hover:text-text-primary"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!modifyText.trim()) return;
                  onModify(modifyText, modifyTarget);
                  setModifyTarget(null);
                }}
                className="min-h-10 rounded-md bg-accent px-4 text-sm font-medium text-white transition hover:bg-accent-hover"
              >
                生成迭代版
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function LoadingState() {
  const skeletonCards = [0, 1, 2, 3];

  return (
    <div className="min-h-[520px]">
      <div className="mb-4 rounded-lg border border-accent/25 bg-accent/8 p-4">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg border border-accent/35 bg-accent/12 text-accent">
            <Loader2 size={21} className="animate-spin-soft" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-text-primary">正在生成图片资产</p>
            <p className="mt-1 text-sm leading-6 text-text-muted">
              结果完成后会显示在当前画廊。刷新或切换页面后，可从“我的作品 → 生图任务”继续查看原任务，请勿重复提交。
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4" aria-hidden="true">
        {skeletonCards.map((item) => (
          <div key={item} className="overflow-hidden rounded-lg border border-border-subtle bg-bg-tertiary">
            <div className="aspect-[16/10] animate-pulse bg-gradient-to-br from-bg-elevated via-bg-hover to-bg-tertiary" />
            <div className="space-y-3 p-3">
              <div className="h-3 w-3/5 animate-pulse rounded-full bg-bg-elevated" />
              <div className="h-3 w-2/5 animate-pulse rounded-full bg-bg-elevated" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ErrorState({ error, billingMode, onRetry, onQueryTask, autoRecovery, requestId }) {
  const [querying,setQuerying]=useState(false);
  const errorInfo =
    typeof error === "string"
      ? {
          message: error,
          code: "GENERATE_FAILED",
          recovery: [],
        }
      : error;
  const platform = (errorInfo?.billing_mode || billingMode) === "platform";
  const refunded = imageRefundError(errorInfo, errorInfo?.billing_mode || billingMode);
  const uploadQuotaExceeded = errorInfo?.code === "REFERENCE_UPLOAD_QUOTA_EXCEEDED";
  const uploadRateLimited = errorInfo?.code === "REFERENCE_UPLOAD_RATE_LIMITED";
  const referenceLinkUnavailable = errorInfo?.code === "REFERENCE_LINK_UNAVAILABLE";
  const referenceUploadFailed = ["REFERENCE_UPLOAD_FAILED", "REFERENCE_IMAGE_INVALID"].includes(errorInfo?.code);
  const uploadLimitDetail = uploadQuotaExceeded
    ? "图片服务的参考素材上传额度已用尽，本次尚未提交生图。请等待额度恢复；如持续无法使用，请联系站主。"
    : uploadRateLimited ? "图片服务暂时限制参考图上传，本次尚未提交生图。请稍后重试，避免连续提交。"
    : referenceLinkUnavailable ? "参考图临时链接暂时无法准备，本次尚未提交生图。请稍后重试；如持续无法使用，请联系站主。" : null;
  const uploadRecovery = uploadQuotaExceeded
    ? ["等待上传额度恢复", platform ? "持续无法使用请联系站主" : "在服务商后台核对上传额度"]
    : uploadRateLimited ? ["稍后重试", "避免连续提交"]
    : referenceLinkUnavailable ? ["稍后重试", "持续失败请联系站主"] : null;
  const timedOut = errorInfo?.code === 'IMAGE_PROVIDER_TIMEOUT';
  const configurationError = ['IMAGE_PRICING_CHANGED', 'IMAGE_PROVIDER_CHANGED', 'IMAGE_FEATURE_UNSUPPORTED', 'BUYTOKEN_ENDPOINT_INVALID'].includes(errorInfo?.code);
  const inputOrAccountError = ['PROMPT_INVALID', 'CREDITS_INSUFFICIENT', 'EMAIL_UNVERIFIED', 'AUTH_REQUIRED', 'ACCOUNT_FROZEN'].includes(errorInfo?.code);
  const processing = errorInfo?.code === 'IMAGE_TASK_PENDING';
  const saving = errorInfo?.code === 'IMAGE_SAVE_PENDING';
  const duplicate = errorInfo?.code === 'REQUEST_ALREADY_PROCESSED';
  const closed = errorInfo?.code === 'IMAGE_TASK_CLOSED';
  const pending = isPendingImageTaskError(errorInfo);
  const refreshAuth = !refunded && imageAuthNeedsRefresh(errorInfo?.code);
  const diagnostic = imageDiagnosticText(errorInfo?.diagnostic);
  const referencePreparation = errorInfo?.diagnostic_phase === 'reference';
  const knownTitle = imageFailureTitle(errorInfo?.code);
  const genericFailure = !errorInfo?.code || ['GENERATE_FAILED','IMAGE_TASK_FAILED','APIMART_TASK_FAILED','IMAGE_UNDELIVERED_REFUNDED'].includes(errorInfo.code);
  const showFailureAdvice = !pending && !diagnostic && !errorInfo?.upstream_error?.message && !referencePreparation && !uploadLimitDetail && !knownTitle && genericFailure;
  const recoveryHint = autoRecovery
    ? "提交后的 20 分钟内，页面保持前台时系统会自动查询原任务，成功后更新图片；不会重新生图或重复扣积分。"
    : "请点击下方按钮查询原任务，也可以从“我的作品 → 生图任务”继续查看。请勿重复提交。";
  let recovery = [];
  if (refunded) recovery = refunded.recovery;
  else if (pending) recovery = ["查询原任务，不会重复扣积分", "请勿重复生成"];
  else if (refreshAuth) recovery = [];
  else if (closed) recovery = errorInfo.recovery || ["查看原任务记录"];
  else if (uploadRecovery) recovery = uploadRecovery;
  else if (configurationError) recovery = errorInfo.recovery || ["刷新页面，核对当前积分后再生成"];
  else if (timedOut) recovery = errorInfo.recovery?.length ? errorInfo.recovery : ["至少等待 2 分钟后再尝试；已有任务请先查询原任务，勿重复提交。"];
  else if (referenceUploadFailed) recovery = ["稍后重试上传", "持续失败请联系站主"];
  else if (inputOrAccountError) recovery = errorInfo.recovery || [];
  else recovery = errorInfo?.recovery || [];

  const statusTitle = refunded ? knownTitle || (!saving && !processing && !duplicate && errorInfo.cause) || refunded.message
    : refreshAuth ? knownTitle
    : saving ? "图片已生成，正在保存"
    : duplicate ? "已找到原任务，正在确认结果"
    : processing ? "任务正在处理，请稍候"
    : pending ? knownTitle || "结果暂未确认，请查询原任务"
    : uploadQuotaExceeded ? "图片服务的参考素材上传额度已用尽"
    : uploadRateLimited ? "图片服务暂时限制参考图上传"
    : referenceLinkUnavailable ? "参考图临时链接暂时无法准备"
    : referencePreparation ? knownTitle || errorInfo?.message
    : errorInfo?.message || knownTitle;
  let detail;
  if (refreshAuth) detail = pending ? imageAuthRefreshHint + ' 刷新后可继续查询原任务。' : imageAuthRefreshHint;
  else if (pending) detail = recoveryHint;
  else if (refunded) detail = refunded.detail;
  else if (uploadLimitDetail) detail = uploadLimitDetail;
  else if (referencePreparation || referenceUploadFailed) detail = [errorInfo.detail !== statusTitle && errorInfo.detail, '生图请求尚未提交，请处理参考图后重试。'].filter(Boolean).join(' ');
  else if (errorInfo?.diagnostic_phase === 'preparation') detail = '生图请求尚未提交，请检查输入后重试。';
  else if (timedOut) detail = errorInfo.detail || "图片生成服务响应超时，可能是服务繁忙或上游处理耗时过长。已有任务请先查询原任务。";
  else detail = errorInfo?.detail;
  if ((referencePreparation || referenceUploadFailed) && !pending && referenceNetworkInterrupted(errorInfo?.diagnostic) && !detail?.includes(referenceNetworkRetryHint)) {
    detail = [detail, referenceNetworkRetryHint].filter(Boolean).join(' ');
  }
  if (detail === statusTitle || /^(?:失败)?一般为以下原因/.test(detail || '')) detail = null;
  const diagnosticPhase = {query:'查询原任务时',reference:'上传参考图时',preparation:'准备生图请求时'}[errorInfo?.diagnostic_phase] || '提交生图请求时';
  const upstream = platform && errorInfo?.upstream_error ? Object.fromEntries(
    Object.entries(errorInfo.upstream_error).filter(([,value]) => typeof value === 'string' || typeof value === 'number')
  ) : null;

  return (
    <div className={`grid items-center gap-5 xl:grid-cols-[0.95fr_1.05fr] ${pending ? 'min-h-[320px]' : 'min-h-[520px]'}`}>
      <div className="max-w-xl">
        <div role={pending ? 'status' : undefined} className={`mb-4 inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium ${pending ? 'border-accent/30 bg-accent/10 text-accent' : 'border-warning/25 bg-warning/10 text-warning'}`}>
          {pending && autoRecovery ? <Loader2 size={16} className="animate-spin" /> : <AlertTriangle size={16} />}
          {refunded ? "预留积分已退回" : saving ? "图片保存中" : processing ? "生成处理中" : pending ? "正在确认原任务状态" : platform ? "本次生成未完成" : "服务状态需要处理"}
        </div>
        <h2 className="max-w-lg text-2xl font-semibold leading-tight text-text-primary">
          {showFailureAdvice && !refunded ? "生图未完成，具体原因暂未确认" : statusTitle || "本次生成未完成"}
        </h2>
        {diagnostic && <p className="mt-3 max-w-lg text-sm leading-7 text-text-secondary">{diagnosticPhase}，{diagnostic}</p>}
        {upstream?.message && <p className="mt-3 max-w-lg whitespace-pre-wrap break-words text-sm leading-7 text-text-secondary">图片服务返回的说明：{upstream.message}</p>}
        {showFailureAdvice && <div className="mt-3 max-w-lg space-y-2 text-sm leading-7 text-text-secondary">
          <p>{refunded ? "这笔任务没有记录具体失败原因。可排查以下情况：" : "可排查以下情况："}</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>提示词或参考图有违规或涉及版权的内容，或模型不支持的参数</li>
            <li>网络波动，改用科学上网且尽量不要使用公用网络</li>
          </ol>
          <p>请调整提示词或参考图，更换网络环境重试</p>
        </div>}
        {detail && <p className="mt-3 max-w-lg whitespace-pre-line text-sm leading-7 text-text-muted">{detail}</p>}
        {pending && ['BROWSER_OFFLINE','CONNECTION_INTERRUPTED'].includes(errorInfo.diagnostic) && <p className="mt-2 text-xs leading-6 text-text-muted">如果连接持续中断，可切换网络，或尝试使用科学上网后刷新重试。</p>}
        {recovery.length > 0 && <div className="mt-5 flex flex-wrap gap-2">
          {recovery.map((chip) => (
            <span key={chip} className="rounded-md border border-border-subtle bg-bg-tertiary px-3 py-1.5 text-xs text-text-secondary">
              {chip}
            </span>
          ))}
        </div>}
        {pending && onQueryTask && <button type="button" disabled={querying} onClick={async()=>{setQuerying(true);try{await onQueryTask();}finally{setQuerying(false);}}} className="mt-5 inline-flex min-h-12 items-center gap-2 rounded-lg bg-accent px-5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"><RefreshCw size={17} className={querying?'animate-spin':''}/>{querying?'正在查询原任务…':'查询原任务 · 找回图片'}</button>}
        {refreshAuth && <button type="button" onClick={() => window.location.reload()} className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-lg bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover"><RefreshCw size={16} />刷新页面</button>}
        {!pending && !refreshAuth && <button
          type="button"
          onClick={onRetry}
          className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-lg bg-accent px-4 text-sm font-medium text-white transition hover:bg-accent-hover"
        >
          <RefreshCw size={16} />
          {refunded ? '发起新生成' : '重新生成'}
        </button>}
      </div>

      <div className="rounded-lg border border-border-default bg-bg-primary/62 p-5">
        <div className="flex items-center justify-between gap-3 border-b border-border-subtle pb-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
            <ShieldCheck size={17} className="text-mint" />
            {refunded ? "退款结果" : pending ? "查询进度" : platform ? "错误详情" : "运行诊断"}
          </div>
          <span className={`rounded-md border px-2 py-1 text-xs font-medium ${refunded ? 'border-mint/30 bg-mint/10 text-mint' : pending ? 'border-accent/30 bg-accent/10 text-accent' : 'border-error/30 bg-error/10 text-error'}`}>
            {refunded ? '已退回' : saving ? '保存中' : processing ? '处理中' : pending ? '待确认' : '未完成'}
          </span>
        </div>
        <dl className="mt-4 space-y-3 text-sm">
          {requestId && <div><dt className="mb-1 text-text-muted">任务编号</dt><dd className="select-text break-all font-mono text-xs leading-6 text-text-secondary">{requestId}</dd></div>}
          <div className="flex items-start justify-between gap-4">
            <dt className="shrink-0 text-text-muted">{pending ? "任务状态" : platform ? "错误类别" : "当前状态"}</dt>
            <dd className="min-w-0 break-all text-right font-medium text-text-primary">{errorInfo?.code || "GENERATE_FAILED"}</dd>
          </div>
          {upstream?.code && <div className="flex items-start justify-between gap-4">
            <dt className="text-text-muted">上游错误码</dt>
            <dd className="min-w-0 break-all text-right text-text-secondary">{upstream.code}</dd>
          </div>}
          {upstream?.type && upstream.type !== upstream.code && <div className="flex items-start justify-between gap-4">
            <dt className="text-text-muted">上游错误类型</dt>
            <dd className="min-w-0 break-all text-right text-text-secondary">{upstream.type}</dd>
          </div>}
          {upstream?.http_status && <div className="flex items-start justify-between gap-4">
            <dt className="text-text-muted">上游 HTTP 状态</dt>
            <dd className="text-right text-text-secondary">{upstream.http_status}</dd>
          </div>}
          {upstream?.request_id && <div>
            <dt className="mb-1 text-text-muted">服务商请求编号</dt>
            <dd className="break-all text-xs leading-6 text-text-secondary">{upstream.request_id}</dd>
          </div>}
          <div className="flex items-start justify-between gap-4">
            <dt className="text-text-muted">恢复动作</dt>
            <dd className="text-right font-medium text-text-primary">{refunded ? '原任务已结束，可主动发起新任务' : refreshAuth ? '刷新页面更新登录状态' : pending ? autoRecovery ? '自动查询原任务，也可手动查询' : '查询原任务，不会重复扣积分' : '按建议处理后重试'}</dd>
          </div>
          {recovery.length > 0 && <div>
            <dt className="mb-2 text-text-muted">建议说明</dt>
            <dd className={`rounded-lg border p-3 text-sm leading-6 text-text-secondary ${pending ? 'border-accent/25 bg-accent/8' : 'border-error/25 bg-error/8'}`}>
              {recovery.join(" / ")}
            </dd>
          </div>}
        </dl>
      </div>
    </div>
  );
}

function EmptyState({ mode, presetName, presetCategory }) {
  const chips =
    mode === "create"
      ? ["摄影", "插画", "3D渲染", "产品展示"]
      : ["参考图继承", "结构优化", "细节微调", "批量出图"];

  return (
    <div className="relative min-h-[520px] overflow-hidden rounded-md">
      <img
        src="/assets/demo-poster.png"
        alt="通用图片生成示例预览"
        className="absolute inset-0 h-full w-full object-cover opacity-54"
        loading="eager"
      />
      <div className="absolute inset-0 bg-gradient-to-r from-bg-secondary via-bg-secondary/92 to-bg-secondary/38" />
      <div className="absolute inset-0 bg-gradient-to-t from-bg-secondary via-transparent to-transparent" />

      <div className="relative z-10 flex min-h-[520px] items-center p-5 sm:p-6">
        <div className="max-w-xl">
          <div className="mb-4 inline-flex items-center gap-2 rounded-lg border border-accent/25 bg-accent/14 px-3 py-2 text-sm font-medium text-accent backdrop-blur">
            <Sparkles size={16} />
            通用视觉工作台
          </div>
          <h2 className="max-w-xl text-2xl font-semibold leading-tight text-text-primary sm:text-3xl">
            从预设或自由提示词开始，生成任何类型的视觉资产。
          </h2>
          <p className="mt-3 max-w-lg text-sm leading-7 text-text-secondary">
            生成后，点图片下方的「工具箱」制作角色三视图、表情或分镜。已有图片也可以从「参考素材」旁打开工具箱。
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            {chips.map((chip) => (
              <span
                key={chip}
                className="rounded-md border border-white/12 bg-bg-primary/62 px-3 py-1.5 text-xs text-text-secondary backdrop-blur"
              >
                {chip}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="absolute bottom-5 right-5 z-10 hidden w-64 rounded-lg border border-white/12 bg-bg-primary/72 p-3 backdrop-blur sm:block">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-text-primary">{presetName || "自由创作示例"}</p>
            <p className="mt-0.5 text-xs text-text-secondary">{presetCategory || "多类型图片"} · 16:9 · 高清导出</p>
          </div>
          <span className="rounded-md border border-mint/25 bg-mint/12 px-2.5 py-1 text-xs font-medium text-mint">
            Preview
          </span>
        </div>
      </div>
    </div>
  );
}
