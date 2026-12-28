import { useState } from "react";
import { ArrowLeft, AudioLines, Box, Clapperboard, Sparkles, Gamepad2, Check, Copy, Download, FolderHeart, PencilLine, Presentation, Workflow } from "lucide-react";
import { categories, statusFor } from "../lib/myWorks";
import HistoryImagePreviews from "./HistoryImagePreviews";
import { WorkPreview, sizeLabel } from "./LocalWorksPanel";

const labels = {
  size:"画幅", resolution:"分辨率", count:"数量", seed:"随机种子", reference_count:"参考素材", quality:"质量",
  custom_width:"宽度", custom_height:"高度", duration:"时长（秒）", aspect_ratio:"宽高比", generation_type: "图片用途", output_format:"格式",
  generate_audio:"生成声音", return_last_frame:"返回尾帧", watermark:"水印", draft:"草稿", task:"任务类型",
  version:"模型版本", style:"风格", audio_format:"音频格式", custom:"自定义", instrumental:"纯音乐", length:"长度",
  negative_tags:"排除风格", operation:"创作方式", bpm:"BPM", strength:"强度", auto_lyrics:"自动歌词",
  audio:"音频", web_search:"联网搜索", vocal_gender:"人声", style_weight:"风格权重", audio_weight:"音频权重",
};
const clock = new Intl.DateTimeFormat("zh-CN", { dateStyle:"medium", timeStyle:"short", timeZone:"Asia/Shanghai", hour12:false });
function format(name, value) {
  if (typeof value === "boolean") return value ? "是" : "否";
  if (name === "size") return String(value).replace(/^\w+?_(\d+)_(\d+)$/, "$1:$2");
  return String(value);
}
function WorkFields({ row }) {
  const [copied, setCopied] = useState("");
  const copy = async () => {
    try { await navigator.clipboard.writeText(row.prompt); setCopied("ok"); }
    catch { setCopied("failed"); }
  };
  const fields = Object.entries(row.parameters || {}).filter(([key, value]) =>
    Object.hasOwn(labels, key) && value !== "" && ["number","boolean","string"].includes(typeof value));
  return <div className="mw-fields">
    <div><h4>提示词</h4>{row.prompt && <button onClick={copy}>
      {copied === "ok" ? <Check size={14}/> : <Copy size={14}/>}{copied === "ok" ? "已复制" : "复制提示词"}
    </button>}</div>
    {copied === "failed" && <p role="alert">复制失败，请选中提示词手动复制。</p>}
    <p>{row.prompt || "这件作品没有保存提示词。"}</p>
    <h4>生成参数</h4>
    <dl>
      {row.model && <div><dt>模型</dt><dd>{row.model}</dd></div>}
      {fields.map(([k,v]) => <div key={k}><dt>{labels[k]}</dt><dd>{format(k, v)}</dd></div>)}
      {row.local && <div><dt>文件</dt><dd>{row.local.filename} · {sizeLabel(row.local.size)}</dd></div>}
    </dl>
    {!fields.length && !row.model && <p>未记录模型和参数。</p>}
  </div>;
}

export default function WorkDetails({ row, now, owner, modalRoot, authHeaders, onUsePrompt, onOpenProject, busy, onRemove, onDownload, onBack }) {
  const { draft, local, history, time, title, type, expires } = row;
  const [readError, setReadError] = useState(false);
  const state = readError ? {tone:"urgent",text:"本机原件不可用"} : statusFor(row, now);
  const Icon = { motion:Clapperboard, agent:Sparkles, canvas:Workflow, ppt:Presentation, "3d":Box, game:Gamepad2, audio:AudioLines }[type];
  return <article className="mw-detail" aria-label="作品详情">
    <div className="mw-detail-scroll">
      <button className="mw-back" onClick={onBack}><ArrowLeft size={17}/>返回列表</button>
      <div className="mw-kind"><span>{categories[type]}</span><span data-tone={state.tone}>{state.text}</span>
        {time > 0 && <time dateTime={new Date(time).toISOString()}>{clock.format(time)}</time>}</div>
      <h3 title={title}>{title}</h3>
      {row.unavailable ? <div className="mw-draft">
        <FolderHeart size={46} strokeWidth={1.4}/>
        <strong>已同步收藏标记</strong>
        <p>当前设备没有找到对应作品。请在原设备上查看原件或草稿，也可以加载更早的历史记录。</p>
        <p>取消收藏不会删除原文件。</p>
      </div> : row.audio ? <div className="mw-draft">
        <Icon size={50} strokeWidth={1.4}/>
        <strong>{row.model || title}</strong>
        <p>打开音频创作可试听和下载。链接过期后，可在原任务中刷新。</p>
      </div> : draft ? <div className="mw-draft">
        <Icon size={50} strokeWidth={1.4}/>
        <strong>{type === "ppt" ? (draft.pageCount ? draft.pageCount + " 页演示稿" : "演示稿草稿") : draft.format || "画布项目"}</strong>
        <p>草稿保存在当前浏览器。打开项目可继续编辑，作品备份不包含项目草稿。</p>
        {draft.pending && <p>生成结果待确认，可打开项目查询原任务。</p>}
        {draft.prompt && <p>{draft.prompt}</p>}
      </div> : local ? <WorkPreview owner={owner} work={local} busy={busy} onRemove={onRemove} onReadError={setReadError}>
        {readError && history?.preview_count && Date.parse(history.preview_expires_at) > now &&
          <HistoryImagePreviews modalRoot={modalRoot} entryId={history.id} authHeaders={authHeaders}
            count={history.preview_count} expiresAt={history.preview_expires_at}/>}
        <WorkFields row={row}/>
      </WorkPreview> :
      <>
        {expires > now ? <>
          <p className="mw-hint">预览于 {clock.format(expires)} 到期，请及时下载原图。收藏不会延长保留时间。</p>
          <HistoryImagePreviews modalRoot={modalRoot} entryId={history.id} authHeaders={authHeaders}
            count={history.preview_count} outputIndex={row.outputIndex} expiresAt={history.preview_expires_at}/>
        </> : <p className="mw-hint">{row.expired ? "图片预览已过期。" : "这条记录仅包含创作信息。"}提示词保留 7 天，收藏不延长保留时间。</p>}
        <WorkFields row={row}/>
      </>}
    </div>
    <footer>
      {local && <button className="mw-btn" disabled={busy} onClick={onDownload}><Download size={16}/>下载原件</button>}
      {row.audio ? <button className="mw-btn mw-primary" onClick={() => onOpenProject("audio", row.audio.id, row.audio.billing)}>
        <AudioLines size={16}/>试听与下载</button>
        : draft ? <button className="mw-btn mw-primary" onClick={() => onOpenProject(type, draft.id)}><Icon size={16}/>打开项目</button>
        : (type === "image" || onOpenProject) && row.prompt && <button className="mw-btn mw-primary"
            disabled={busy} onClick={() => onUsePrompt(row.prompt, local ? { ...local, model:row.model, parameters:row.parameters, localWork:true } : history)}>
            <PencilLine size={16}/>再次创作</button>}
    </footer>
  </article>;
}
