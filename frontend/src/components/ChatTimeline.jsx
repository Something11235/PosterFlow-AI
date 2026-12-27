import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, Bookmark, List, X } from "lucide-react";
import { atEnd } from "./useChatScroll";
import "./chat-timeline.css";

function questionLabel(turn, index) {
  const text = turn.text?.trim() || turn.files?.[0]?.name || (turn.imageCount ? "图片提问" : "第 " + (index + 1) + " 次提问");
  return text.slice(0, 120).replace(/\s+/g, " ") + (text.length > 120 ? "…" : "");
}

// Locate the question above the reading line without measuring every article.
function currentQuestion(node) {
  let low = 0, high = node.children.length - 1;
  if (atEnd(node)) return high;
  const top = node.getBoundingClientRect().top + 30;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (node.children[middle].getBoundingClientRect().top <= top) low = middle;
    else high = middle - 1;
  }
  return low;
}

export default function ChatTimeline({turns, log, onBookmark}) {
  const [cursor, setCursor] = useState(null);
  const [active, setActive] = useState(0);
  const [showLatest, setShowLatest] = useState(false);
  const [open, setOpen] = useState(false);
  const nav = useRef(null), list = useRef(null), toggle = useRef(null);
  const listId = useId();
  const first = turns[0]?.rid;
  useEffect(() => {
    const node = log.current;
    if (!node) return;
    function track() {
      if (!node.clientHeight) return;
      setActive(currentQuestion(node));
      setShowLatest(!atEnd(node));
    }
    const resize = new ResizeObserver(track);
    resize.observe(node);
    if (node.lastElementChild) resize.observe(node.lastElementChild);
    node.addEventListener("scroll", track, {passive:true});
    track();
    return () => {
      resize.disconnect();
      node.removeEventListener("scroll", track);
    };
  }, [log, first, turns.length]);

  useLayoutEffect(() => {
    const container = list.current;
    const row = container.children[active];
    if (!row || !container.clientHeight) return;
    if (row.offsetTop < container.scrollTop || row.offsetTop + row.offsetHeight > container.scrollTop + container.clientHeight) {
      container.scrollTop = row.offsetTop - (container.clientHeight - row.offsetHeight) / 2;
    }
  }, [active, first, open]);

  useEffect(() => {
    if (!open) return;
    function dismiss(event) {
      if (!nav.current.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);

  function jump(index) {
    const node = log.current;
    const article = node?.children[index];
    if (!article) return;
    node.scrollTop += article.getBoundingClientRect().top - node.getBoundingClientRect().top - 16;
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      article.firstElementChild?.animate([{boxShadow:"0 0 0 3px var(--color-accent)"}, {boxShadow:"0 0 0 3px transparent"}], {duration:900});
    }
    if (open) { setOpen(false); toggle.current.focus({preventScroll:true}); }
  }

  function navigate(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      if (open) toggle.current.focus({preventScroll:true});
      else event.target.blur();
      return;
    }
    const row = event.target.closest(".chat-position-row");
    if (!row) return;
    const targets = {ArrowUp:row.previousElementSibling, ArrowDown:row.nextElementSibling,
      Home:list.current.firstElementChild, End:list.current.lastElementChild};
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    targets[event.key]?.firstElementChild.focus();
  }

  return <>
    <nav className="chat-timeline" aria-label="对话定位" ref={nav} onKeyDown={navigate}>
      <button className="chat-position-toggle" type="button" ref={toggle} aria-label={open ? "收起对话定位" : "展开对话定位"}
        aria-controls={listId} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <X/> : <List/>}</button>
      <div className="chat-position-list" ref={list} id={listId} onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setCursor(null);
      }}>
        {turns.map((turn,index) => {
          const label = questionLabel(turn,index);
          const current = active === index;
          const saved = Boolean(turn.bookmarked);
          return <div key={turn.rid} className="chat-position-row" data-bookmarked={saved} onFocus={() => setCursor(index)}>
            <button type="button" className="chat-position-jump" aria-current={current ? "location" : undefined}
              aria-label={`定位第 ${index + 1} 次提问，${label}`} onClick={() => jump(index)} tabIndex={(cursor ?? active) === index ? 0 : -1}>
              <i aria-hidden="true"/><span>{label}</span>
            </button>
            <button type="button" className="chat-position-save" tabIndex={cursor === index ? 0 : -1} aria-pressed={saved} title={saved ? "移除书签" : "添加书签"}
              aria-label={`第 ${index + 1} 次提问书签`} onClick={() => onBookmark(index)}>
              <Bookmark fill={saved ? "currentColor" : "none"}/>
            </button>
          </div>;
        })}
      </div>
    </nav>
    {showLatest && <button type="button" className="chat-latest" onClick={() => {log.current.scrollTop = log.current.scrollHeight;}}
      aria-label="回到最新消息" title="回到最新消息"><ArrowDown/></button>}
  </>;
}
