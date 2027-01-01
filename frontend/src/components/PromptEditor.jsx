import {createPortal} from "react-dom";
import FeatureGuide from "./FeatureGuide";
import ImageToolButton, { ReversePromptButton } from "./ImageToolButton";
import { usePlatformStatus } from "../lib/modelBadges";
import CommunityPublishButton from "./community/CommunityPublishButton";
import PromptAssistButton from "./PromptAssistButton";
import WebReference from "./WebReference";
import React, { useMemo, useRef, useState } from "react";
import ReferenceThumbnail from "./ReferenceThumbnail";
import { Clipboard, FileImage, PenLine, Loader2, Paperclip, Plus, Sparkles, Trash2, Undo2, X } from "lucide-react";
import { MAX_REFERENCE_IMAGES, imageSubmitPrice } from "../lib/provider";
import { MAX_REFERENCE_FILE_BYTES } from "../lib/referenceImage";
import { REFERENCE_FILE_ACCEPT, referenceFileKey } from "../lib/referenceSelection";

import MidjourneyControls from "./MidjourneyControls";
import ImageModelSelect from "./ImageModelSelect";
import ReferenceUploadProgress from "./ReferenceUploadProgress";
import "./mobileWorkspaceControls.css";
import { deliveryNotice, promptMeasure } from "../lib/promptDelivery.js";

const NamedAssets=React.lazy(()=>import("./NamedAssets"));

export default function PromptEditor({
  allowBlankPrompt = false,
  imageModel,
  imageReferenceCount = 0,
  imageResolution,
  imageOutputFormat,
  imageCount,
  mjSettings, onMjSettingsChange,
  shareParameters,
  onImageModelChange,
  onCompare,
  billingMode,
  prompt,
  onPromptChange, editorRef, undoExample, submitBar, onBrowseExamples,
  negativePrompt = "",
  onNegativePromptChange,
  negativeSupported,
  onGenerate,
  onOpenProvider,
  isGenerating,
  generationLimitReached = false,
  activeTaskCount = 0,
  referenceLimit = MAX_REFERENCE_IMAGES,
  maxReferenceBytes = MAX_REFERENCE_FILE_BYTES,
  maxTotalReferenceBytes,
  currentPrompt,
  referenceFiles = [], owner, onReferencesChange, recipes,
  onReferenceAdd,
  onReferenceRemove,
  onReferenceClear,
  referenceFeedback, referenceUploads = [], preparingReferences = false,
  mode,
  onCopyPrompt,
  providerConfigured,
  presetName,
  presetCategory,
  hasPreviousImage,
}) {
  const fileInputRef = useRef(null);
  const localRef = useRef(null);
  const promptRef = editorRef || localRef;
  const [mentionHint, setMentionHint] = useState("");
  const { count: charCount, extra } = promptMeasure(prompt);
  const promptTooLong = extra > 0;
  const negativeExtra = negativeSupported ? promptMeasure(negativePrompt).extra : 0;
  const referencesDisabled = referenceLimit === 0;
  const tooManyReferences = !referencesDisabled && referenceFiles.length > referenceLimit;
  const paused = usePlatformStatus(imageModel, billingMode) === "paused";
  const price = billingMode === "platform" && imageSubmitPrice(imageModel, imageReferenceCount, imageResolution, imageOutputFormat, imageCount, mjSettings);
  const generationDisabled = paused || preparingReferences || providerConfigured && (isGenerating || generationLimitReached || (!allowBlankPrompt && !prompt.trim()) || tooManyReferences);
  const promptQuality = useMemo(() => {
    if (promptTooLong) return "发送前确认";
    if (charCount > 180) return "信息充分";
    if (charCount > 60) return "可生成";
    return "待完善";
  }, [charCount, promptTooLong]);

  const files = referenceFiles;
  const referenceLimitReached = referencesDisabled || files.length >= referenceLimit;
  const insertMention = (index) => {
    const mention = "@图" + (index + 1); const input = promptRef.current;
    const start = input?.selectionStart ?? prompt.length; const end = input?.selectionEnd ?? start;
    onPromptChange(prompt.slice(0, start) + mention + prompt.slice(end)); setMentionHint("已插入 " + mention);
    window.setTimeout(() => { input?.focus(); const cursor = start + mention.length; input?.setSelectionRange(cursor, cursor); setMentionHint(""); }, 0);
  };

  return (
    <div className="iw-editor surface rounded-lg p-4">
      <div className="iw-editor-head">
        <h2><PenLine size={18} aria-hidden="true"/>提示词编辑器
          {onBrowseExamples && <FeatureGuide name="inspiration" title="图像灵感" compact/>}
        </h2>
        {onBrowseExamples && <button type="button" className="iw-jump" onClick={onBrowseExamples}>灵感示例</button>}
        <span className="iw-quality" data-alert={promptTooLong} title={charCount ? "提示词状态" : presetCategory || "自定义"}>
          {charCount ? promptQuality : presetName || "自由创作"}
        </span>
      </div>
      {charCount > 0 && presetName && <div className="iw-preset">当前预设 · {presetName} {presetCategory}</div>}

      <ImageModelSelect mjSettings={mjSettings} onCompare={onCompare} model={imageModel} resolution={imageResolution} outputFormat={imageOutputFormat} referenceCount={imageReferenceCount} billingMode={billingMode} onModelChange={onImageModelChange} onOpenProvider={onOpenProvider} />

      <MidjourneyControls model={imageModel} settings={mjSettings} onChange={onMjSettingsChange}
        referenceCount={imageReferenceCount} billingMode={billingMode} />
      <div className="iw-text mb-4">
        <div className="iw-text-label mb-2 flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="prompt" className="text-sm font-medium text-text-secondary">
            {mode === "create" ? "正面提示词" : "提示词"}
          </label>
          <div className="flex items-center gap-2">
            {undoExample && <button type="button" className="iw-undo" onClick={undoExample}><Undo2 size={14}/>撤销示例</button>}
            <span id="prompt-character-count" className="text-xs tabular-nums text-text-muted" title="首尾空白不计入">{charCount} 字符</span>
            {(currentPrompt || prompt) && (
              <button
                type="button"
                onClick={onCopyPrompt}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border-subtle px-2.5 text-xs text-text-secondary transition hover:bg-bg-elevated hover:text-text-primary"
              >
                <Clipboard size={14} />
                复制
              </button>
            )}
          </div>
        </div>
        <textarea
          ref={promptRef}
          id="prompt"
          value={prompt}
          onChange={(event) => onPromptChange(event.target.value)}
          aria-describedby={`prompt-character-count${promptTooLong ? " prompt-length-warning" : ""}`}
          placeholder={mode === "iterative" && hasPreviousImage ? "描述想修改的部分，例如把背景换成雨后的街道…" : "描述主体、场景和风格，输入 @ 引用素材…"}
          rows={5}
          className="min-h-52 w-full resize-y rounded-lg border border-border-default bg-bg-primary/78 px-4 py-3 text-base leading-7 text-text-primary placeholder:text-text-muted transition focus:border-accent/65"
        />
        {mode==="create" && owner && <React.Suspense fallback={null}><NamedAssets key={owner} owner={owner} field={promptRef} prompt={prompt}
          files={files} disabled={preparingReferences} limits={{limit:referenceLimit,maxBytes:maxReferenceBytes,maxTotalBytes:maxTotalReferenceBytes}}
          onChange={onReferencesChange}/></React.Suspense>}
        {promptTooLong && <p id="prompt-length-warning" role="status" className="mt-2 text-xs leading-5 text-text-secondary">{deliveryNotice(extra)}</p>}
        {mode === "create" && <div className="iw-advanced">
          {recipes}
          <details className="group/negative">
            <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-sm text-text-secondary hover:text-accent [&::-webkit-details-marker]:hidden">
              <span className="transition-transform group-open/negative:rotate-90" aria-hidden="true">▸</span>
              负面提示词（可选）
              {negativePrompt.trim() && <span className="rounded bg-accent/10 px-1.5 py-0.5 text-xs text-accent">已填写</span>}
            </summary>
            <textarea value={negativePrompt} aria-label="负面提示词" rows={3}
              aria-describedby={negativeExtra ? "negative-length-warning" : undefined}
              onChange={e => onNegativePromptChange(e.target.value)}
              placeholder="希望画面中避免的内容，如行人、车辆"
              className="w-full resize-y rounded-lg border border-border-default bg-bg-primary/80 px-4 py-3 leading-6 text-text-primary placeholder:text-text-muted focus:border-accent/65" />
            {negativeExtra > 0 && <p id="negative-length-warning" role="status" className="text-xs text-text-secondary">负面提示词{deliveryNotice(negativeExtra)}</p>}
            <WebReference value={negativePrompt} onChange={onNegativePromptChange} plain/>
            {!negativeSupported && !negativePrompt.trim() && <p className="text-xs leading-5 text-text-muted">当前模型不支持负面提示词，本次仅使用正面提示词</p>}
          </details>
          {!negativeSupported && negativePrompt.trim() && <p role="status" className="text-xs leading-5 text-amber-300">当前模型不支持负面提示词，本次仅使用正面提示词</p>}
        </div>}
        <div className="iw-tools flex flex-wrap items-center gap-x-3 gap-y-1">
        <PromptAssistButton value={prompt} onApply={onPromptChange} purpose="image" fieldLabel={mode === "iterative" ? "图像修改提示词" : "图像生成提示词"} freePrompt
          onImage={!referencesDisabled && onReferenceAdd ? async file=>{
            if(!await onReferenceAdd([file]))throw new Error('未添加参考图，请检查是否重复或超过当前模型的素材限制。');
          } : undefined}
          imageDisabled={preparingReferences || referenceLimitReached}/>
        {prompt.trim() && <CommunityPublishButton draft={{kind:"prompt", prompt, model:imageModel, parameters:shareParameters, title:prompt.trim().slice(0,50)}}>分享提示词</CommunityPublishButton>}
        <ReversePromptButton files={files}/>
        </div>
      </div>

        <div className="iw-references mb-4" role="group" aria-label="参考图片管理">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-medium text-text-secondary"><Paperclip size={16} />参考素材</span>
            <ImageToolButton label="图片工具箱" source={files.length === 1 ? {file:files[0]} : null} />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted"><span className="tabular-nums">{referencesDisabled ? "当前模型仅支持文生图" : `${files.length}/${referenceLimit} 张`}</span><span>单张最多 {maxReferenceBytes / 1024 / 1024} MB{Number.isFinite(maxTotalReferenceBytes) && `，合计最多 ${maxTotalReferenceBytes / 1024 / 1024} MB`}</span></div>
          </div>
          {referenceUploads.map(item => <ReferenceUploadProgress key={item.requestId} progress={item} />)}
          {files.length > 0 && <div className="mb-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {files.map((file, index) => <div key={referenceFileKey(file)} className="relative min-w-0 rounded-md border border-border-subtle bg-bg-primary/60 p-1.5">
              <button type="button" disabled={referencesDisabled} onClick={() => insertMention(index)} aria-label={`插入 @图${index + 1}：${file.name}`} className="block w-full min-w-0 rounded text-left transition hover:bg-bg-elevated disabled:opacity-40">
                <div className="relative"><ReferenceThumbnail file={file} number={index + 1} /><span className="absolute left-1 top-1 rounded bg-black/75 px-1.5 py-0.5 text-[11px] font-semibold text-white">图{index + 1}</span></div>
                <p className="mt-1 truncate text-xs text-text-primary" title={file.name}>{file.name}</p><p className="truncate text-[11px] text-accent">点击插入 @图{index + 1}</p>
              </button>
              <button type="button" onClick={() => onReferenceRemove(index)} aria-label={`删除参考图${index + 1}：${file.name}`} title={`删除 ${file.name}`} className="absolute right-2 top-2 inline-flex min-h-9 min-w-9 items-center justify-center rounded-md border border-white/15 bg-bg-primary/90 text-text-secondary transition hover:border-error/50 hover:bg-error/15 hover:text-error"><X size={16} /></button>
            </div>)}
          </div>}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={preparingReferences || referenceLimitReached}
            className="iw-upload flex min-h-12 w-full items-center justify-center rounded-lg border border-dashed border-border-default bg-bg-tertiary/70 p-3 text-text-muted transition hover:border-accent/45 hover:bg-bg-elevated disabled:cursor-not-allowed disabled:opacity-55"
          >
            {referencesDisabled ? <span className="text-sm">当前模型不支持上传参考图</span> : files.length ? <span className="inline-flex items-center gap-2 text-sm"><Plus size={17} />{referenceLimitReached ? `已达 ${referenceLimit} 张上限` : "继续添加参考图"}</span> : (
              <div className="flex items-center gap-2 text-text-muted">
                <FileImage size={17} />
                <span className="text-sm">上传参考图片</span>
              </div>
            )}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept={REFERENCE_FILE_ACCEPT}
            aria-label="选择参考图片"
            className="hidden"
            multiple
            disabled={preparingReferences || referenceLimitReached}
            onChange={(event) => {
              const selected = Array.from(event.currentTarget.files || []);
              event.currentTarget.value = "";
              if (!referenceLimitReached && selected.length) onReferenceAdd(selected);
            }}
          />
          {(files.length > 0 || preparingReferences) && (
            <button
              type="button"
              onClick={() => {
                onReferenceClear();
                if (fileInputRef.current) fileInputRef.current.value = "";
              }}
              className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-xs text-text-muted transition hover:bg-bg-tertiary hover:text-error"
            >
              <Trash2 size={14} />
              清空全部参考图
            </button>
          )}
          {(referencesDisabled || files.length>0) && <p className="mt-1 text-xs leading-5 text-text-muted">{referencesDisabled ? "仅按文字生成。已选素材暂不参与本次生成，切回支持参考图的模型后可继续使用。" : "可分次添加，点击缩略图插入 @图1 等引用。"}</p>}
          {tooManyReferences && <p className="mt-1 text-xs text-gold" role="alert">当前模型最多支持 {referenceLimit} 张，请先删除多余参考图。</p>}
          {referenceFeedback?.text && <p className={`mt-2 break-words text-xs leading-5 ${referenceFeedback.warning ? "text-gold" : "text-text-muted"}`} role={referenceFeedback.warning ? "alert" : "status"}>{referenceFeedback.text}</p>}
          {mentionHint && <p className="mt-1 text-xs text-mint" role="status">{mentionHint}</p>}
        </div>

      {submitBar && createPortal(<>
      {!providerConfigured && (
        <p className="iw-setup mb-3 text-xs leading-5 text-text-muted" role="status">
          首次生成请选择平台积分，或配置自己的 API Key。
        </p>
      )}
      <button
        type="button"
        onClick={providerConfigured ? onGenerate : onOpenProvider}
        disabled={generationDisabled}
        className={`mobile-image-submit flex min-h-12 w-full items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition ${
          generationDisabled
            ? "cursor-not-allowed bg-bg-elevated text-text-muted"
            : "bg-accent text-white shadow-lg shadow-accent/20 hover:bg-accent-hover active:scale-[0.99]"
        }`}
      >
        {isGenerating ? <Loader2 size={18} className="animate-spin-soft" /> : <Sparkles size={18} />}
        {generationLimitReached ? "任务已满（3/3）" : isGenerating
          ? "正在生成"
          : !providerConfigured
            ? "配置服务并生成"
            : mode === "iterative" && hasPreviousImage
              ? "局部重绘当前图片"
              : mode === "iterative"
                ? "生成首张参考图"
                : activeTaskCount ? `继续生成（${activeTaskCount} 个进行中）` : "生成图片"}
        {price && !generationLimitReached && !isGenerating && <span className="shrink-0 text-xs font-medium">{price}</span>}
      </button>
      </>, submitBar)}
    </div>
  );
}
