import React, { useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Check, Moon, Palette, Sun, Waves } from "lucide-react";
import { currentTheme, setTheme, subscribeTheme } from "../lib/theme";
import "./themeMenu.css";

const themes = [
  {value: "dark", label: "深色主题", Icon: Moon},
  {value: "light", label: "浅色主题", Icon: Sun},
  {value: "aurora", label: "极光主题", Icon: Waves},
];

export default function ThemeButton() {
  const selected = useSyncExternalStore(subscribeTheme, currentTheme);
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  const menu = useRef(null);
  const id = useId();

  // The sidebar scrolls independently and can be narrower than the menu.
  useLayoutEffect(() => {
    if (!open) return;
    const button = trigger.current, popup = menu.current;
    function place() {
      const box = (button.closest(".studio-nav-divider") || button).getBoundingClientRect();
      if (!box.width || box.bottom <= 0 || box.top >= innerHeight) return setOpen(false);
      const x = (box.left + box.right - popup.offsetWidth) / 2;
      const y = box.bottom + 8 + popup.offsetHeight <= innerHeight ? box.bottom + 8 : box.top - popup.offsetHeight - 8;
      popup.style.left = Math.max(8, Math.min(x, innerWidth - popup.offsetWidth - 8)) + "px";
      popup.style.top = Math.max(8, y) + "px";
    }
    function closeOutside(event) {
      if (!button.contains(event.target) && !popup.contains(event.target)) setOpen(false);
    }
    place();
    popup.querySelector('[aria-checked="true"]').focus({preventScroll: true});
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    document.addEventListener("pointerdown", closeOutside, true);
    document.addEventListener("focusin", closeOutside);
    return () => {
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
      document.removeEventListener("pointerdown", closeOutside, true);
      document.removeEventListener("focusin", closeOutside);
    };
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current.focus({preventScroll: true});
  }
  function navigate(event) {
    if (event.key === "Tab") return close();
    const items = Array.from(menu.current.children);
    const i = items.indexOf(event.target);
    const next = {ArrowDown: (i + 1) % items.length, ArrowUp: (i + items.length - 1) % items.length,
      Home: 0, End: items.length - 1}[event.key];
    if (next === undefined && event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") close();
    else items[next].focus();
  }

  return <>
    <button type="button" ref={trigger} className="pf-theme-button" aria-label="切换主题"
      title={"切换主题 · " + themes.find(t => t.value === selected).label}
      aria-haspopup="menu" aria-controls={open ? id : undefined} aria-expanded={open}
      onClick={() => setOpen(!open)}
      onKeyDown={event => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          setOpen(true);
        }
      }}>
      <Palette size={19} strokeWidth={1.8} aria-hidden="true"/><span>主题</span>
    </button>
    {open && createPortal(
      <div id={id} ref={menu} className="pf-theme-menu" role="menu" aria-label="切换主题" onKeyDown={navigate}>
        {themes.map(({value, label, Icon}) =>
          <button key={value} type="button" role="menuitemradio" tabIndex={-1} aria-checked={value === selected}
            onClick={() => { setTheme(value); close(); }}>
            <span data-swatch={value}><Icon size={17} aria-hidden="true"/></span>
            {label}
            {value === selected && <Check size={17} aria-hidden="true"/>}
          </button>)}
      </div>, document.body)}
  </>;
}
