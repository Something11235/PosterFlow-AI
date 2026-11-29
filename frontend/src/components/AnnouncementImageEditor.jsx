import React, { useEffect, useRef, useState } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { announcementImageAccept, announcementImageError } from "../lib/announcementImage";

function PicturePreview({ file, id, url, authHeaders }) {
  const [preview, setPreview] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl;
    setPreview(""); setFailed(false);
    async function load() {
      let blob = file;
      if (!blob) {
        const path = new URL(url, window.location.origin);
        if (path.origin !== window.location.origin || path.pathname !== `/api/admin/announcements/${id}/image`) throw new Error();
        const response = await fetch(path.pathname + path.search, { headers: authHeaders, credentials: "include", signal: controller.signal, redirect: "error" });
        if (!response.ok) throw new Error();
        blob = await response.blob();
      }
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setPreview(objectUrl);
    }
    load().catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [file, id, url, authHeaders, attempt]);

  if (failed) return <p role="alert" className="p-3 text-xs text-text-muted">图片预览加载失败。<button type="button" className="text-accent underline" onClick={() => setAttempt(n => n + 1)}>重新加载</button></p>;
  if (!preview) return <p role="status" className="p-3 text-xs text-text-muted">正在读取图片…</p>;
  return <img src={preview} alt="公告配图预览" onError={() => setFailed(true)} className="block max-h-44 w-full object-contain" />;
}

export default function AnnouncementImageEditor({ id, images, onChange, authHeaders }) {
  const input = useRef(null);
  const [error, setError] = useState("");
  function add(files) {
    const selected = Array.from(files);
    const invalid = selected.map(announcementImageError).find(Boolean);
    if (invalid || images.length + selected.length > 12) {
      setError(invalid || "每条公告最多添加 12 张图片。");
      return;
    }
    setError("");
    onChange([...images, ...selected]);
  }
  return <div className="mt-3">
    <p className="text-xs text-text-secondary">公告配图（{images.length}/12）</p>
    <ol className="mt-2 grid grid-cols-2 gap-2">
      {images.map((item, index) => <li key={typeof item === "string" ? item : index} className="overflow-hidden rounded-md border border-border-default">
        <PicturePreview file={typeof item === "string" ? null : item} id={id} url={typeof item === "string" ? item : null} authHeaders={authHeaders} />
        <div className="flex items-center justify-between px-2 text-xs text-text-muted">
          <span>图 {index + 1}</span>
          <button type="button" aria-label={`移除第 ${index + 1} 张图片`} onClick={() => {setError(""); onChange(images.filter((_, i) => i !== index));}} className="min-h-10 px-2 hover:text-red-300"><Trash2 size={15}/></button>
        </div>
      </li>)}
    </ol>
    <button type="button" disabled={images.length >= 12} onClick={() => input.current?.click()} className="mt-2 inline-flex min-h-10 items-center gap-2 rounded-md border border-border-default px-3 text-sm text-accent disabled:opacity-50"><ImagePlus size={16}/>添加图片</button>
    <input ref={input} type="file" hidden multiple aria-label="选择公告图片" accept={announcementImageAccept} onChange={event => {add(event.target.files); event.target.value = "";}} />
    <p className="mt-1 text-xs text-text-muted">可多选或分次添加，按添加顺序展示。支持 JPG、PNG、WebP 静态图片，单张最大 4 MiB、1600 万像素。</p>
    {error && <p role="alert" className="mt-1 text-xs text-red-300">{error}</p>}
  </div>;
}
