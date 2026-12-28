import {useEffect, useRef, useState} from "react";
import {ChevronLeft, ChevronRight, Maximize, Minimize, Pause, Play, RotateCcw} from "lucide-react";

const files = import.meta.glob("./clips/*.mp4", {eager:true, query:"?url", import:"default"});
const clock = seconds => Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");

function Control({label, children, ...props}) {
  return <button type="button" title={label} aria-label={label} {...props}>{children}</button>;
}

export default function LessonPlayer({id, lesson, stepMode, changeMode, rate, changeRate}) {
  const video = useRef(null);
  const stage = useRef(null);
  const list = useRef(null);
  const stopAt = useRef(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [ended, setEnded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [full, setFull] = useState(false);
  const {steps, seconds} = lesson;
  const current = Math.max(0, steps.findLastIndex(step => step.at <= time));
  const start = () => {
    const media = video.current;
    media.play().catch(() => {
      // Autoplay may be blocked by the device. Keep the play button usable.
      if (media.paused) setPlaying(false);
    });
  };
  useEffect(() => {
    const media = video.current;
    media.src = files["./clips/" + id + ".mp4"];
    media.muted = true;
    start();
    return () => {
      media.pause();
      media.removeAttribute("src");
      media.load();
    };
  }, [id, attempt]);
  useEffect(() => { video.current.playbackRate = rate; }, [rate, attempt]);
  useEffect(() => {
    const update = () => setFull(document.fullscreenElement === stage.current);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  useEffect(() => {
    const box = list.current;
    const row = box.children[current];
    const top = row.offsetTop - box.scrollTop;
    if (top < 0 || top + row.offsetHeight > box.clientHeight) {
      box.scrollTop = row.offsetTop - (box.clientHeight - row.offsetHeight) / 2;
    }
  }, [current]);
  // Stop before the recorded pointer moves on. Native timeupdate can be several
  // frames late, particularly when a viewer chooses a faster playback rate.
  useEffect(() => {
    if (!playing || !stepMode) return;
    const media = video.current;
    let frame;
    function tick() {
      const end = stopAt.current;
      if (end != null && media.currentTime >= end - .055) {
        media.pause();
        media.currentTime = end - .065;
        setTime(media.currentTime);
        setStopped(true);
        return;
      }
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, stepMode]);

  function setBoundary(at) {
    stopAt.current = steps.find(step => step.at > at)?.at;
  }
  function seek(at, run = false) {
    setTime(at);
    setEnded(false);
    setStopped(false);
    setBoundary(at);
    if (failed) return;
    video.current.currentTime = at;
    if (run) start();
  }
  function toggle() {
    if (playing) video.current.pause();
    else if (ended) seek(0, true);
    else if (stopped) seek(steps[current+1]?.at ?? 0, true);
    else start();
  }
  async function fullscreen() {
    try {
      if (full) await document.exitFullscreen();
      else if (stage.current.requestFullscreen) await stage.current.requestFullscreen();
      else video.current.webkitEnterFullscreen?.();
    } catch { video.current.webkitEnterFullscreen?.(); }
  }
  const action = ended ? "重新播放" : stopped ? "继续下一步" : playing ? "暂停演示" : "播放演示";
  const ActionIcon = ended ? RotateCcw : playing ? Pause : Play;
  const previous = () => seek(steps[current-1].at, !failed);
  const next = () => seek(steps[current+1].at, !failed);
  return <div className="pf-lesson-body">
    <div className="pf-lesson-media" ref={stage}>
      <div className="pf-lesson-screen">
        <video ref={video} aria-label={lesson.title + "，无声字幕演示"} playsInline muted
          onLoadedMetadata={e => {e.currentTarget.playbackRate = rate;}}
          onPlay={e => {setBoundary(e.currentTarget.currentTime);setPlaying(true);}}
          onPause={() => setPlaying(false)}
          onEnded={() => {setEnded(true);setTime(seconds);}}
          onTimeUpdate={e => setTime(e.currentTarget.currentTime)}
          onError={e => {if (e.currentTarget.hasAttribute("src")) setFailed(true);}}/>
        {failed ? <div className="pf-lesson-error" role="status">
          <p>暂时无法播放，仍可按步骤阅读。</p>
          <button type="button" onClick={() => {
            seek(0);setFailed(false);setAttempt(attempt+1);
          }}><RotateCcw size={16}/>重新加载视频</button>
        </div> : <button className="pf-lesson-overlay" type="button" onClick={toggle} tabIndex={-1}
          aria-hidden="true">{!playing && <span><ActionIcon size={24}/>{stopped ? "下一步" : ended ? "重播" : ""}</span>}</button>}
      </div>
      <div className="pf-lesson-controls">
        <Control label="上一步" disabled={!current} onClick={previous}><ChevronLeft size={19}/></Control>
        <Control label={action} disabled={failed} onClick={toggle}><ActionIcon size={18}/></Control>
        <Control label="下一步" disabled={current === steps.length-1} onClick={next}><ChevronRight size={19}/></Control>
        <input type="range" min="0" max={seconds} step=".01" value={Math.min(time,seconds)}
          aria-label="演示进度" aria-valuetext={clock(time) + " / " + clock(seconds)}
          disabled={failed} onChange={e => seek(Number(e.target.value))}/>
        <span>{clock(Math.min(time,seconds))} / {clock(seconds)}</span>
        <select aria-label="播放速度" value={rate} disabled={failed} onChange={e => changeRate(Number(e.target.value))}>
          {[.5, .75, 1, 1.25, 1.5, 2].map(x => <option key={x} value={x}>{x}×</option>)}
        </select>
        <Control label={full ? "退出全屏" : "全屏观看"} disabled={failed} onClick={fullscreen}>
          {full ? <Minimize size={17}/> : <Maximize size={17}/>}
        </Control>
      </div>
    </div>
    <section className="pf-lesson-steps" aria-label="操作步骤">
      <div className="pf-lesson-progress">
        <strong>操作步骤 <span>{current+1} / {steps.length}</span></strong>
        <label title="每步结束自动暂停，点下一步继续">
          <input type="checkbox" checked={stepMode} disabled={failed} onChange={e => {
            setBoundary(time);setStopped(false);changeMode(e.target.checked);
          }}/>分步看{stepMode && " · 每步暂停"}
        </label>
      </div>
      <ol ref={list}>
        {steps.map((step,i) => <li key={step.at}>
          <button type="button" aria-current={i === current ? "step" : undefined}
            onClick={() => seek(step.at, !failed)}>
            <span>{i+1}</span>
            <strong>{step.title}</strong><time>{clock(step.at)}</time>
            <span>{step.text}</span>
          </button>
        </li>)}
      </ol>
    </section>
  </div>;
}
