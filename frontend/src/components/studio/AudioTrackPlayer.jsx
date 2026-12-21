import React, { useEffect, useRef, useState } from "react";
import { LoaderCircle, Pause, Play, RotateCcw, Volume2, VolumeX } from "lucide-react";
import "./audio-track-player.css";

function audioTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "--:--";
  const padded = n => String(Math.floor(n) % 60).padStart(2, "0");
  const minutes = seconds < 3600 ? Math.floor(seconds / 60) : Math.floor(seconds / 3600) + ":" + padded(seconds / 60);
  return minutes + ":" + padded(seconds);
}

function Track({ src, label, onError }) {
  const audio = useRef(null);
  const [status, setStatus] = useState("paused");
  const [message, setMessage] = useState("");
  const [duration, setDuration] = useState(0);
  const [position, setPosition] = useState(0);
  const [muted, setMuted] = useState(false);
  const waiting = status === "waiting";
  const active = status === "playing" || waiting;
  const playLabel = active ? "暂停" : message ? "重试播放" : "播放";
  const Icon = waiting ? LoaderCircle : active ? Pause : message ? RotateCcw : Play;

  useEffect(() => {
    const media = audio.current;
    return () => media.pause();
  }, []);

  function syncDuration({ currentTarget: media }) {
    setDuration(Number.isFinite(media.duration) && media.duration > 0 ? media.duration : 0);
  }

  async function toggle() {
    const media = audio.current;
    if (!media.paused && !media.error) return media.pause();
    setMessage("");
    try {
      if (media.error) media.load();
      await media.play();
    } catch (error) {
      // A pause during buffering rejects play(). Media failures also emit
      // their own error event and should reach the parent only once.
      if (media !== audio.current || media.error || error.name === "AbortError") return;
      setStatus("paused");
      setMessage("播放未能开始，请重试或下载音频。");
      onError?.(error);
    }
  }

  function seek(value) {
    const next = Math.max(0, Math.min(duration, value));
    audio.current.currentTime = next;
    setPosition(next);
  }

  function seekKey(event) {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      seek(position + (event.key === "ArrowRight" ? 5 : -5));
    } else if (event.key === " ") {
      event.preventDefault();
      if (!event.repeat) void toggle();
    }
  }

  const elapsed = audioTime(position);
  const total = audioTime(duration || NaN);
  return <section className="audio-track-player" role="group" aria-label={label || "音频播放器"}>
    <audio ref={audio} hidden src={src || undefined} preload="metadata"
      onLoadedMetadata={syncDuration} onDurationChange={syncDuration}
      onTimeUpdate={event => setPosition(event.currentTarget.currentTime)}
      onPlay={() => setStatus("waiting")} onPlaying={() => setStatus("playing")}
      onWaiting={event => { if (!event.currentTarget.paused) setStatus("waiting"); }}
      onPause={() => setStatus("paused")} onEnded={() => setStatus("paused")}
      onVolumeChange={event => setMuted(event.currentTarget.muted)}
      onError={event => {
        setStatus("paused");
        setMessage("音频加载失败，请重试或下载。");
        onError?.(event.currentTarget.error);
      }}/>
    <div className="atp-controls">
      <button className="atp-play" type="button" disabled={!src} aria-label={playLabel}
        title={waiting ? "正在加载，点击暂停" : playLabel} onClick={toggle}>
        <Icon className={waiting ? "motion-safe:animate-spin" : undefined} size={17}
          fill={waiting || message ? "none" : "currentColor"} aria-hidden="true"/>
      </button>
      <input type="range" className="atp-seek" min="0" max={duration || 1} step="any"
        value={position} disabled={!duration || !!message} aria-label="播放进度"
        aria-valuetext={elapsed + " / " + total} title="左右方向键快退或快进 5 秒，空格播放或暂停"
        style={{ "--played": (duration ? Math.min(100, position * 100 / duration) : 0) + "%" }}
        onChange={event => seek(event.target.valueAsNumber)} onKeyDown={seekKey}/>
      <span className="atp-time"><span>{elapsed}</span><span>{total}</span></span>
      <button className="atp-mute" type="button" disabled={!src} aria-label={muted ? "取消静音" : "静音"}
        title={muted ? "取消静音" : "静音"} onClick={() => { audio.current.muted = !muted; }}>
        {muted ? <VolumeX size={18}/> : <Volume2 size={18}/>}
      </button>
    </div>
    {message && <div className="atp-error" role="status">{message}</div>}
  </section>;
}

export default function AudioTrackPlayer(props) {
  return <Track key={props.src} {...props}/>;
}
