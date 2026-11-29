import { useState } from "react";

function AnnouncementImage({ src, title, lazy }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return <div className="mt-3 flex flex-wrap items-center gap-x-3 rounded-md border border-border-subtle px-3 text-sm">
      <span role="status" className="text-text-muted">公告图片暂时无法加载。</span>
      <button type="button" className="min-h-11 text-accent hover:underline" onClick={() => setFailed(false)}>重新加载图片</button>
    </div>;
  }
  return <a href={src} target="_blank" rel="noopener noreferrer" aria-label={`查看「${title}」的原图（在新标签页打开）`}
    className="mt-3 block w-fit max-w-full cursor-zoom-in overflow-hidden rounded-md border border-border-subtle">
    <img src={src} alt={`${title}的公告配图`} loading={lazy ? "lazy" : "eager"} decoding="async"
      className="block h-auto max-w-full" onError={() => setFailed(true)} />
  </a>;
}

export default function AnnouncementBody({ announcement, lazyImage = false }) {
  const images = announcement.image_urls ?? (announcement.image_url ? [announcement.image_url] : []);
  return <>
    {announcement.content && <p className="mt-3 whitespace-pre-wrap wrap-anywhere text-sm leading-7 text-text-secondary">{announcement.content}</p>}
    {images.map((src, i) => <AnnouncementImage key={src} src={src} title={images.length > 1 ? `${announcement.title} · 图 ${i + 1}` : announcement.title} lazy={lazyImage || i > 0} />)}
  </>;
}
