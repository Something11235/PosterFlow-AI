import React, { useContext, useEffect, useRef, useState } from "react";
import { Camera, RotateCcw } from "lucide-react";
import { AccountContext } from "../lib/accountAvatar";
import { AccountAvatar } from "./AccountEntry";

const size = 256;
const initial = { x: 0, y: 0, zoom: 1 };
const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));

function crop(image, { x, y, zoom }) {
  const edge = Math.min(image.width, image.height) / zoom;
  const left = (image.width - edge) / 2;
  const top = (image.height - edge) / 2;
  return { edge, sx: left - clamp(x, left), sy: top - clamp(y, top) };
}

export default function AvatarEditor({ children }) {
  const { avatar } = useContext(AccountContext);
  const [image, setImage] = useState(null);
  const [view, setView] = useState(initial);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const input = useRef(null), canvas = useRef(null), drag = useRef(null);
  const disabled = reading || avatar.saving;
  useEffect(() => {
    if (!image) return;
    const ctx = canvas.current.getContext("2d");
    const { edge, sx, sy } = crop(image, view);
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(image, sx, sy, edge, edge, 0, 0, size, size);
  }, [image, view]);

  async function select(file) {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
      setError("请选择 10 MB 以内的 JPG、PNG 或 WebP 图片。");
      return;
    }
    setError(""); setReading(true);
    const url = URL.createObjectURL(file);
    try {
      const photo = new Image();
      photo.src = url;
      await photo.decode();
      setView(initial); setImage(photo);
    } catch { setError("图片无法读取，请换一张重试。"); }
    finally { URL.revokeObjectURL(url); setReading(false); }
  }

  function pan(base, dx, dy, zoom = base.zoom) {
    const edge = Math.min(image.width, image.height) / zoom;
    setView({ zoom, x: clamp(base.x + dx, (image.width - edge) / 2), y: clamp(base.y + dy, (image.height - edge) / 2) });
  }

  async function save() {
    setError(""); setReading(true);
    try {
      const blob = await new Promise(resolve => canvas.current.toBlob(resolve, "image/webp", 0.94));
      if (!blob) { setError("无法处理这张图片，请换一张重试。"); return; }
      if (await avatar.save(blob)) setImage(null);
    } finally { setReading(false); }
  }

  return <div className="pf-identity">
    <div className="pf-identity-row">
      <button type="button" className="pf-avatar-select" disabled={disabled} onClick={() => input.current.click()} aria-label="选择头像图片">
        <AccountAvatar/><span><Camera size={14}/></span>
      </button>
      <input hidden ref={input} type="file" accept="image/png,image/jpeg,image/webp" aria-label="上传头像"
        disabled={disabled} onChange={event => { void select(event.target.files[0]); event.target.value = ""; }} />
      <div className="min-w-0 flex-1">
        {children}
        <div className="pf-avatar-actions">
          <button type="button" disabled={disabled} onClick={() => input.current.click()}>{avatar.src || image ? "更换头像" : "上传头像"}</button>
          {avatar.src && !image && <button type="button" disabled={disabled} onClick={() => {setError(""); void avatar.save(null);}}><RotateCcw size={13}/>恢复默认头像</button>}
        </div>
      </div>
    </div>
    {image && <div className="pf-avatar-editor">
      <canvas width={size} height={size} tabIndex={0} aria-label="头像预览，拖动或按方向键调整位置" ref={canvas}
        onPointerDown={event => {
          if (disabled) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { view, x: event.clientX, y: event.clientY, scale: crop(image, view).edge / event.currentTarget.clientWidth };
        }}
        onLostPointerCapture={() => {drag.current = null;}}
        onPointerMove={event => {
          const d = drag.current;
          if (d && event.currentTarget.hasPointerCapture(event.pointerId)) pan(d.view, (event.clientX - d.x) * d.scale, (event.clientY - d.y) * d.scale);
        }}
        onKeyDown={event => {
          const dir = { ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1] }[event.key];
          if (!dir || disabled) return;
          event.preventDefault();
          const step = crop(image, view).edge / 30;
          pan(view, dir[0] * step, dir[1] * step);
        }}/>
      <div>
        <p>拖动图片调整头像位置</p>
        <input type="range" aria-label="缩放头像" min="1" max="4" step="0.01" value={view.zoom} disabled={disabled}
          onChange={event => pan(view, 0, 0, Number(event.target.value))}/>
        <div className="pf-avatar-actions">
          <button type="button" className="pf-avatar-save" disabled={disabled} onClick={save}>{disabled ? "正在保存…" : "保存头像"}</button>
          <button type="button" disabled={disabled} onClick={() => {setImage(null); setError("");}}>取消</button>
        </div>
      </div>
    </div>}
    {(error || avatar.error) && <div className="pf-avatar-error" role="alert">{error || avatar.error}
      {!error && !image && <button type="button" onClick={avatar.retry}>重新加载</button>}
    </div>}
  </div>;
}
