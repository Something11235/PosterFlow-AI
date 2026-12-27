import React, { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Maximize, Play, X } from "lucide-react";
import "./studio-promo.css";

const bilibili = "https://www.bilibili.com/video/BV1iDWk6rE3d/";
const movie = "/assets/zaohai-66c43b8f.mp4";
const poster = "/assets/zaohai-d841fdee.webp";

function PlayIcon() {
  return <span className="studio-promo-play" aria-hidden="true"><Play size={19} fill="currentColor" strokeWidth={1.5} /></span>;
}

function release(player) {
  if (!player.hasAttribute("src")) return;
  player.pause();
  player.removeAttribute("src");
  player.load();
}

export default function StudioPromo() {
  const dialog = useRef(null);
  const video = useRef(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const player = video.current;
    return () => release(player);
  }, []);

  function play() {
    setFailed(false);
    const player = video.current;
    if (!dialog.current.open) dialog.current.showModal();
    // Keep play() inside the user gesture. Opening the homepage never requests the MP4.
    player.src = movie;
    player.play().catch(error => {
      if (error.name === "NotSupportedError" && player.hasAttribute("src")) setFailed(true);
      // Autoplay restrictions leave the native play button available.
    });
  }

  return <div className="studio-films">
    <a className="studio-promo-video" href={bilibili} target="_blank" rel="noopener noreferrer"
      aria-label="观看宣传视频，在新标签页打开哔哩哔哩">
      <span className="studio-promo-kicker">BILIBILI <span>官方宣传片</span></span>
      <span className="studio-promo-main"><PlayIcon /><strong>观看宣传视频</strong></span>
      <span className="studio-promo-footer"><span>全能多媒体创作+顶尖AI应用</span><ArrowUpRight size={16} aria-hidden="true" /></span>
    </a>
    <button type="button" className="studio-promo-video studio-film-local" onClick={play} aria-haspopup="dialog"
      aria-label="站内播放宣传片《造海》，1 分 42 秒">
      <img src={poster} alt="" width="832" height="468" />
      <span className="studio-promo-kicker">POSTERFLOW <span>官方宣传片</span></span>
      <span className="studio-promo-main"><PlayIcon /><strong>站内播放</strong></span>
      <span className="studio-promo-footer"><span>《造海》 · 01:42</span><Maximize size={15} aria-hidden="true" /></span>
    </button>
    <dialog ref={dialog} className="studio-film-player" aria-labelledby="studio-film-title"
      onClose={() => release(video.current)}
      onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <div>
        <header>
          <h2 id="studio-film-title">《造海》<span>PosterFlow AI 宣传片</span></h2>
          <button type="button" onClick={() => dialog.current.close()} aria-label="关闭宣传片"><X size={20} /></button>
        </header>
        <video ref={video} controls playsInline preload="none" poster={poster} aria-label="《造海》宣传片"
          onError={event => { if (event.currentTarget.hasAttribute("src")) setFailed(true); }} />
        {failed && <div className="studio-film-error" role="alert">
          <span>视频加载失败</span>
          <button type="button" onClick={play}>重新播放</button>
          <a href={bilibili} target="_blank" rel="noopener noreferrer">去哔哩哔哩观看 <ArrowUpRight size={14} /></a>
        </div>}
      </div>
    </dialog>
  </div>;
}
