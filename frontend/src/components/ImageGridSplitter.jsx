import {useEffect, useRef, useState} from 'react';
import {Archive, ArrowLeft, ChevronLeft, ChevronRight, Download, PanelsTopLeft, RotateCcw} from 'lucide-react';
import {saveBrowserFile} from '../lib/browserSave.js';
import {evenStops, exportSlices, GRID_LIMIT, gridSlices, moveStop, splitName} from '../lib/imageGridSplitter.js';
import './ImageGridSplitter.css';

const percent = (part, total) => (100 * part / total) + '%';
const sizeText = item => item.width + ' × ' + item.height;

async function readSource(file) {
  if (globalThis.createImageBitmap && file.type !== 'image/svg+xml') return createImageBitmap(file);
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function Preview({bitmap}) {
  const canvas = useRef(null);
  useEffect(() => {
    // Only the preview is scaled. Export always reads the original bitmap.
    const node = canvas.current;
    const scale = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height));
    node.width = Math.max(1, Math.round(bitmap.width * scale));
    node.height = Math.max(1, Math.round(bitmap.height * scale));
    node.getContext('2d').drawImage(bitmap, 0, 0, node.width, node.height);
    return () => { node.width = node.height = 0; };
  }, [bitmap]);
  return <canvas aria-hidden="true" ref={canvas} />;
}

function Divider({axis, index, stops, setStops, crossStops, setCrossStops, disabled}) {
  const drag = useRef(null);
  const vertical = axis === 'x';
  const coordinate = vertical ? 'clientX' : 'clientY';
  const min = stops[index - 1] + 1, max = stops[index + 1] - 1;
  const value = stops[index], size = stops.at(-1);
  function move(pixel) { setStops(previous => moveStop(previous, index, pixel)); }
  function start(event) {
    if (disabled || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    const node = event.currentTarget;
    node.focus({preventScroll:true});
    node.setPointerCapture(event.pointerId);
    const rect = node.parentElement.getBoundingClientRect();
    const other = vertical ? 'clientY' : 'clientX';
    const scale = crossStops.at(-1) / (vertical ? rect.height : rect.width);
    const position = (event[other] - (vertical ? rect.top : rect.left)) * scale;
    const neighbor = crossStops.findIndex((v, i) => i > 0 && i < crossStops.length-1 && Math.abs(v-position) <= 11*scale);
    const main = {value, move, coordinate, origin:event[coordinate], scale:size / (vertical ? rect.width : rect.height)};
    const cross = neighbor < 0 ? null : {
      value:crossStops[neighbor], coordinate:other, origin:event[other], scale,
      move:pixel => setCrossStops(previous => moveStop(previous, neighbor, pixel)),
    };
    drag.current = {id:event.pointerId, main, cross, target:cross ? null : main};
  }
  function update(event) {
    const active = drag.current;
    if (disabled || active?.id !== event.pointerId) return;
    const distance = line => event[line.coordinate] - line.origin;
    // A phone touch can cover both lines. Lock to the first deliberate direction.
    if (!active.target) {
      const a = Math.abs(distance(active.main)), b = Math.abs(distance(active.cross));
      if (Math.max(a,b) < 2) return;
      active.target = a >= b ? active.main : active.cross;
    }
    const line = active.target;
    line.move(line.value + distance(line) * line.scale);
  }
  function restore() {
    const line = drag.current?.target;
    line?.move(line.value);
  }
  function keyDown(event) {
    if (disabled) return;
    if (event.key === 'Escape' && drag.current) {
      event.preventDefault();
      event.stopPropagation();
      restore();
      event.currentTarget.releasePointerCapture(drag.current.id);
      drag.current = null;
      return;
    }
    const step = event.shiftKey ? 10 : 1;
    const delta = {ArrowLeft:-step, ArrowUp:-step, ArrowRight:step, ArrowDown:step, Home:min-value, End:max-value}[event.key];
    if (delta != null) {
      event.preventDefault();
      move(value + delta);
    }
  }
  return <div role="slider" tabIndex={disabled ? -1 : 0} aria-disabled={disabled}
    aria-label={'第 ' + index + ' 条' + (vertical ? '竖' : '横') + '分割线'}
    aria-orientation={vertical ? 'horizontal' : 'vertical'}
    aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={value + ' 像素'}
    className={'igs-divider igs-' + axis} style={{[vertical ? 'left' : 'top']:percent(value,size)}}
    onKeyDown={keyDown} onPointerDown={start} onPointerMove={update} onPointerUp={update}
    onPointerCancel={event => { if (drag.current?.id === event.pointerId) restore(); }}
    onLostPointerCapture={() => { drag.current = null; }}>
    <span>{value} px</span>
  </div>;
}

function Dimension({label, stops, setStops}) {
  const size = stops.at(-1);
  return <label>{label}
    <select value={stops.length - 1} onChange={event => setStops(evenStops(size, Number(event.target.value)))}>
      {Array.from({length:Math.min(size, GRID_LIMIT)}, (_, i) => <option key={i+1} value={i+1}>{i+1}</option>)}
    </select>
  </label>;
}

function SplitEditor({bitmap, file, onSendToCanvas}) {
  const {width, height} = bitmap;
  const [xs, setXs] = useState(() => evenStops(width));
  const [ys, setYs] = useState(() => evenStops(height));
  const [selected, setSelected] = useState(0);
  const [progress, setProgress] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const task = useRef(null);
  useEffect(() => () => {
    task.current?.abort();
    task.current = null;
  }, []);
  const name = splitName(file.name);
  const slices = gridSlices(xs, ys, name);
  const current = slices[Math.min(selected, slices.length - 1)];
  const busy = Boolean(progress);

  function reset() {
    setXs(evenStops(width, xs.length - 1));
    setYs(evenStops(height, ys.length - 1));
  }

  async function run(action) {
    if (task.current) return;
    const controller = new AbortController();
    task.current = controller;
    const {signal} = controller;
    const single = action === 'one';
    const prepare = async () => {
      const output = await exportSlices(bitmap, single ? [current] : slices, {
        archive:action === 'zip', signal,
        onProgress:(index, total) => setProgress('正在切分 ' + index + ' / ' + total),
      });
      signal.throwIfAborted();
      setProgress(action === 'canvas' ? '正在送入画布…' : '正在保存…');
      return single ? output[0] : output;
    };
    setError('');
    setMessage('');
    setProgress('正在准备…');
    try {
      if (action === 'canvas') {
        const files = await prepare();
        await onSendToCanvas(files, {columns:xs.length - 1});
        if (!signal.aborted) setMessage('已送入画布。');
      } else {
        const status = await saveBrowserFile(single ? current.filename : name + '-切分.zip', prepare);
        if (!signal.aborted && status !== 'cancelled') setMessage(status === 'saved' ? '已保存到本机。' : '已请求浏览器下载。');
      }
    } catch (failure) {
      if (!signal.aborted) setError(failure.message || '处理失败，请重试。');
    } finally {
      if (task.current === controller) {
        task.current = null;
        setProgress('');
      }
    }
  }

  return <div className="igs-editor">
    <fieldset className="igs-settings" disabled={busy}>
      <Dimension label="行数" stops={ys} setStops={setYs} />
      <Dimension label="列数" stops={xs} setStops={setXs} />
      <button type="button" onClick={reset} aria-label="重置分割线" title="重置分割线"><RotateCcw size={15} />重置</button>
    </fieldset>
    <div className="igs-stage">
      <div className="igs-image" style={{'--ratio':width/height}}>
        <Preview bitmap={bitmap} />
        {slices.map(cell => <button type="button" key={cell.number} className="igs-cell"
          aria-pressed={current.number === cell.number} aria-label={'选择第 ' + cell.number + ' 张'}
          disabled={busy} onClick={() => setSelected(cell.number - 1)}
          style={{left:percent(cell.x,width), top:percent(cell.y,height), width:percent(cell.width,width), height:percent(cell.height,height)}}>
          <span>{cell.number}</span>
        </button>)}
        {xs.slice(1,-1).map((_, i) => <Divider key={'x'+i} axis="x" index={i+1} stops={xs} setStops={setXs} crossStops={ys} setCrossStops={setYs} disabled={busy} />)}
        {ys.slice(1,-1).map((_, i) => <Divider key={'y'+i} axis="y" index={i+1} stops={ys} setStops={setYs} crossStops={xs} setCrossStops={setXs} disabled={busy} />)}
      </div>
    </div>
    <p className="igs-hint">拖动蓝线调整切分位置，选中分割线后可用方向键微调。</p>
    <div className="igs-actions">
      <div className="igs-selection">
        <div aria-live="polite"><strong>第 {current.number} / {slices.length} 张</strong><small>{sizeText(current)} px</small></div>
        <button type="button" aria-label="上一张" disabled={busy || current.number === 1} onClick={() => setSelected(current.number - 2)}><ChevronLeft size={17}/></button>
        <button type="button" aria-label="下一张" disabled={busy || current.number === slices.length} onClick={() => setSelected(current.number)}><ChevronRight size={17}/></button>
      </div>
      <button type="button" disabled={busy} onClick={() => run('one')}><Download size={16}/>下载第 {current.number} 张</button>
      <button type="button" className="igs-primary" disabled={busy} onClick={() => run('zip')}><Archive size={16}/>全部下载 ZIP</button>
      {onSendToCanvas && <button type="button" disabled={busy} onClick={() => run('canvas')}><PanelsTopLeft size={16}/>全部送入画布</button>}
      <p role="status">{progress || message}</p>
      {progress.startsWith('正在切分') && <button type="button" onClick={() => task.current?.abort()}>取消切分</button>}
      {error && <p role="alert">{error}</p>}
    </div>
  </div>;
}

export default function ImageGridSplitter({file, onSendToCanvas, onBack}) {
  const [source, setSource] = useState(null);
  useEffect(() => {
    let disposed = false, bitmap;
    readSource(file).then(image => {
      if (disposed) { image.close?.(); return; }
      bitmap = image;
      if (!image.width || !image.height || image.width * image.height > 40000000 || Math.max(image.width, image.height) > 16384) {
        image.close?.();
        setSource({file, error:'图片尺寸超出本机切分范围，请使用不超过 4000 万像素、单边不超过 16384 像素的图片。'});
      } else setSource({file, bitmap});
    }).catch(() => {
      if (!disposed) setSource({file, error:'图片无法读取，请换用完整的 PNG、JPEG 或 WebP 图片。'});
    });
    return () => { disposed = true; bitmap?.close?.(); };
  }, [file]);
  const loaded = source && source.file === file;
  return <section aria-label="图片切分" className="igs">
    <div className="igs-head">
      <button type="button" onClick={onBack}><ArrowLeft size={16} />返回工具箱</button>
      <small>{loaded && source.bitmap && <span>原图 {sizeText(source.bitmap)} px</span>}本机切分，不扣积分</small>
    </div>
    {!loaded ? <p role="status">正在读取图片…</p> : source.error ? <p role="alert">{source.error}</p> :
      <SplitEditor file={file} bitmap={source.bitmap} onSendToCanvas={onSendToCanvas} />}
  </section>;
}
