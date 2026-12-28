import {useId, useLayoutEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import {CirclePlay, X} from "lucide-react";
import lessons from "./lessons.json";
import LessonPlayer from "./LessonPlayer.jsx";
import "./tutorialDialog.css";

export default function TutorialDialog({initial, onDismiss}) {
  const modal = useRef(null);
  const title = useId();
  const [id, select] = useState(initial);
  const [stepMode, changeMode] = useState(false);
  const [rate, changeRate] = useState(1);
  const lesson = lessons[id];
  const siblings = Object.entries(lessons).filter(([,item]) => item.group === lesson.group);

  useLayoutEffect(() => {
    const node = modal.current;
    node.showModal();
    return () => node.close();
  }, []);

  return createPortal(<dialog className="pf-lesson" aria-labelledby={title} ref={modal}
    onCancel={e => {e.preventDefault();onDismiss();}}
    onKeyDown={e => e.stopPropagation()}
    onClick={e => {
      e.stopPropagation();
      if (e.target === e.currentTarget) onDismiss();
    }}>
    <div className="pf-lesson-panel">
      <div className="pf-lesson-heading">
        <span><CirclePlay size={18} aria-hidden="true"/>{lesson.group} · 演示</span>
        <h2 id={title}>{lesson.title}</h2>
        <button aria-label="关闭演示" type="button" onClick={onDismiss}><X size={21}/></button>
      </div>
      <div className="pf-lesson-topics" role="group" aria-label="选择演示">
        {siblings.map(([key,item]) => <button type="button" key={key} aria-pressed={key===id}
          onClick={() => select(key)}>{item.tab}</button>)}
      </div>
      <LessonPlayer key={id} {...{id,lesson,stepMode,changeMode,rate,changeRate}}/>
      <div className="pf-lesson-footer">
        <p>{lesson.tip}</p>
        <button type="button" onClick={onDismiss}>返回操作</button>
      </div>
    </div>
  </dialog>, document.body);
}
