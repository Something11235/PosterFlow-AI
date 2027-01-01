import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BookOpen, ChevronDown, CircleHelp, FolderOpen, GitBranch, Hand, List, Maximize, Minus, MousePointer2, Plus, Workflow, X } from "lucide-react";
import CreationCanvasCard from "./CreationCanvasCard";
import CreationCanvasNodeMenu from "./CreationCanvasNodeMenu";
import CanvasContextMenu, { CanvasNodeChoices } from "./CanvasContextMenu";
import { CANVAS_NODE_TYPES, NODE_HEIGHT, NODE_WIDTH, canvasNodeBox, canvasNodeAtPoint, placeCanvasNode, resizeCanvasNode, connectionPath, incomingNodes, isCanvasAudioNode, needsFrameUpdate, newCanvasNode } from "./creationCanvasLayout";
import "./creationCanvasDrag.css";
import { referenceLayout } from "../lib/canvasReferenceOrder.js";
import { ReferenceDialog } from "./CanvasReferenceOrder";

const scaleInRange = number => Math.max(0.32, Math.min(1.8, number));
const interactive = "button,textarea,input,video,audio,a,label,select,summary,[contenteditable=true],[role=dialog],.cc-menu";
const arrowDirections = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function frameView(nodes, width, height) {
  if (!nodes.length) return { x: 64, y: 72, k: 1 };
  const left = Math.min(...nodes.map(n => n.x)), top = Math.min(...nodes.map(n => n.y));
  const w = Math.max(...nodes.map(n => n.x + canvasNodeBox(n).width)) - left;
  const h = Math.max(...nodes.map(n => n.y + canvasNodeBox(n).height)) - top;
  const inset = width >= 800 ? 56 : 0;
  const k = scaleInRange(Math.min((width - 96 - inset) / w, (height - 125) / h, 1.15));
  return { x: (width + inset - w * k) / 2 - left * k, y: (height - h * k) / 2 - top * k - 8, k };
}

export default function CreationCanvasGraph({ extracting = {}, taskFocus, workspaceActions, onTour, onLibrary, project, owner, downloadScope, quote, onRun, onCancel, onUpload, onExtract, onNextShot, onOrderChange, onOpenAudio, onVideoAudio, onText, onAssist, onMove, onEdit, onConnect, onError, onModelChange, onParamChange }) {
  const board = useRef(null);
  const stage = useRef(null);
  const viewRef = useRef({ x: 50, y: 85, k: 1 });
  const [view, setView] = useState(viewRef.current);
  const [list, setList] = useState(false);
  const [panMode, setPanMode] = useState(false);
  const [menu, setMenu] = useState("");
  const menuAnchor = useRef(null);
  const [selected, setSelected] = useState(null);
  const [source, setSource] = useState(null);
  const [order, setOrder] = useState(null);
  const [highlight, setHighlight] = useState(null);
  const [floating, setFloating] = useState(null);
  const [dragging, setDragging] = useState(null);
  const [help, setHelp] = useState(false);
  const gesture = useRef(null);
  const touchMovedCanvas = useRef(false);
  const pickerTap = useRef(null);
  const tappedNode = useRef(null);
  const firstView = useRef(false);
  const compactView = useRef(null);
  const projectRef = useRef(project);
  projectRef.current = project;
  const updateView = useCallback(v => { viewRef.current = v; setView(v); }, []);
  const closeNodeMenu = useCallback(() => setMenu(""), []);
  function toggleNodeMenu(id) {
    menuAnchor.current = board.current?.querySelector(`[data-node-id="${CSS.escape(id)}"] .cc-more`);
    setSelected(id);
    setMenu(current => current === id ? "" : id);
    setHelp(false);
  }

  function fit(save = true) {
    const el = board.current;
    if (!el || gesture.current) return;
    const v = frameView(projectRef.current.nodes, el.clientWidth, el.clientHeight);
    updateView(v);
    if (save) void onEdit(p => ({ ...p, viewport: v }));
  }

  useLayoutEffect(() => {
    if (list || !board.current) return;
    const el = board.current;
    const apply = () => {
      if (!el.clientWidth || !el.clientHeight || gesture.current) return;
      const compact=el.clientWidth<550;
      if (firstView.current && compactView.current===compact) return;
      compactView.current=compact;
      firstView.current = true;
      const saved = projectRef.current.viewport;
      if (saved && [saved.x, saved.y, saved.k].every(Number.isFinite)) {
        updateView({ ...saved, k: scaleInRange(saved.k) });
        return;
      }
      const nodes = projectRef.current.nodes, first = nodes[0];
      if (first && el.clientWidth < 550) {
        const k = Math.min(1, (el.clientWidth - 36) / canvasNodeBox(first).width);
        updateView({ x: 18 - first.x * k, y: 22 - first.y * k, k });
      } else updateView(frameView(nodes, el.clientWidth, el.clientHeight));
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => observer.disconnect();
  }, [list, updateView]);

  useLayoutEffect(() => {
    if (!taskFocus) return;
    const node = projectRef.current.nodes.find(item => item.id === taskFocus.nodeId);
    const el = board.current;
    if (!node || !el) return;
    setSelected(node.id);
    setMenu("");
    const card = el.querySelector(`[data-node-id="${CSS.escape(node.id)}"]`);
    if (el.classList.contains("cc-list-view")) card?.scrollIntoView({ block: "center" });
    else {
      updateView(frameView([node], el.clientWidth, el.clientHeight));
      card?.querySelector("[data-node-handle]")?.focus({ preventScroll: true });
    }
  }, [taskFocus, updateView]);

  function zoom(multiplier, origin) {
    const el = board.current;
    if (!el || gesture.current) return;
    closeMenus();
    const v = viewRef.current, k = scaleInRange(v.k * multiplier);
    const center = origin || { x: el.clientWidth / 2, y: el.clientHeight / 2 };
    const next = { x: center.x - (center.x - v.x) * k / v.k, y: center.y - (center.y - v.y) * k / v.k, k };
    updateView(next);
    void onEdit(p => ({ ...p, viewport: next }));
  }

  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  useEffect(() => {
    const el = board.current;
    if (list || !el) return;
    const wheel = e => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const xy = el.getBoundingClientRect();
      zoomRef.current(e.deltaY < 0 ? 1.08 : 1 / 1.08, { x: e.clientX - xy.left, y: e.clientY - xy.top });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [list]);

  function closeMenus() { setMenu(""); setHelp(false); }
  const cancelGesture = useRef(null);
  cancelGesture.current = () => {
    const active = gesture.current;
    if (active && board.current) {
      const pointerId = active.kind === "pinch" ? active.points.keys().next().value : active.pointerId;
      finishDrag({ pointerId, currentTarget: board.current }, true);
    }
  };
  useEffect(() => {
    const handle = e => {
      if (e.key === "Escape") { cancelGesture.current(); setMenu(""); setSource(null); setFloating(null); setHelp(false); }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, []);
  function getPoint(e) {
    const rect = board.current.getBoundingClientRect(), v = viewRef.current;
    return { x: (e.clientX - rect.left - v.x) / v.k, y: (e.clientY - rect.top - v.y) / v.k };
  }
  function onContextMenu(e) {
    if (list || !board.current.contains(e.target) || e.target.closest(interactive + ",[data-node-id]")) return;
    e.preventDefault();
    if (gesture.current) return;
    setSelected(null);
    setSource(null);
    setFloating(null);
    setHelp(false);
    setMenu({clientX:e.clientX,clientY:e.clientY,point:getPoint(e)});
  }
  function onDown(e) {
    if (list || e.button !== 0) return;
    const target = e.target;
    if (!board.current.contains(target)) return;
    tappedNode.current = null;
    pickerTap.current = null;
    if (touchMovedCanvas.current && e.pointerType === "touch" && e.isPrimary && target.matches("select:enabled")) {
      pickerTap.current = { select: target, x: e.clientX, y: e.clientY };
    }
    touchMovedCanvas.current = false;
    const active = gesture.current;
    if (active) {
      if (active.pointerType !== "touch" || e.pointerType !== "touch" || e.pointerId === active.pointerId ||
          !["node", "pan"].includes(active.kind) || target.closest(interactive)) return;
      const a = { x: active.lastX ?? active.clientX, y: active.lastY ?? active.clientY };
      const b = { x: e.clientX, y: e.clientY };
      const rect = board.current.getBoundingClientRect();
      const v = viewRef.current;
      gesture.current = {
        kind: "pinch", points: new Map([[active.pointerId, a], [e.pointerId, b]]), start: v,
        distance: Math.max(1, Math.hypot(a.x-b.x, a.y-b.y)),
        anchorX: ((a.x+b.x)/2 - rect.left - v.x)/v.k, anchorY: ((a.y+b.y)/2 - rect.top - v.y)/v.k,
      };
      setDragging(null);
      e.currentTarget.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    if (!e.isPrimary) return;
    const output = target.closest("[data-output-port]");
    const card = target.closest("[data-node-id]");
    let next;
    if (output) {
      const id = output.dataset.outputPort;
      next = { kind: "line", id, was: source };
      setSource(id); setMenu("");
    } else if (target.closest(interactive)) return;
    else if (!panMode && card) {
      const node = project.nodes.find(n => n.id === card.dataset.nodeId);
      const edge = target.dataset.resize;
      next = { kind: edge ? "resize" : "node", id: node.id, node, edge, scale: viewRef.current.k };
      if (edge) { setSource(null); setFloating(null); }
      if (e.pointerType !== "touch") card.querySelector("[data-node-handle]")?.focus({ preventScroll: true });
      closeMenus(); setSelected(node.id);
    } else {
      const v = viewRef.current;
      next = { kind: "pan", x: v.x, y: v.y }; closeMenus();
    }
    gesture.current = { ...next, pointerType: e.pointerType, pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY };
    if (next.kind === "line") output.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    if (e.pointerType !== "touch") e.preventDefault();
  }
  function saveSize(id, edge, dx, dy) {
    const viewport = viewRef.current;
    return onEdit(p => ({
      ...p, viewport,
      nodes: p.nodes.map(n => n.id === id ? { ...n, ...resizeCanvasNode(n, edge, dx, dy) } : n),
    }));
  }
  function onDrag(e) {
    const tap = pickerTap.current;
    if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 8) pickerTap.current = null;
    const drag = gesture.current;
    if (drag?.kind === "pinch" && drag.points.has(e.pointerId)) {
      drag.points.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const [a, b] = drag.points.values();
      const k = scaleInRange(drag.start.k * Math.hypot(a.x-b.x, a.y-b.y) / drag.distance);
      const rect = board.current.getBoundingClientRect();
      updateView({ x: (a.x+b.x)/2 - rect.left - drag.anchorX*k, y: (a.y+b.y)/2 - rect.top - drag.anchorY*k, k });
      return;
    }
    if (!drag || drag.pointerId !== e.pointerId) return;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    const dx = e.clientX - drag.clientX, dy = e.clientY - drag.clientY;
    if (Math.abs(dx) + Math.abs(dy) < 4 && !drag.moved) return;
    drag.moved = true;
    if (drag.kind === "line") { setFloating(getPoint(e)); return; }
    if (drag.kind === "pan") { updateView({ ...viewRef.current, x: drag.x + dx, y: drag.y + dy }); return; }
    const box = drag.edge ? resizeCanvasNode(drag.node, drag.edge, dx / drag.scale, dy / drag.scale)
      : { x: drag.node.x + dx / drag.scale, y: drag.node.y + dy / drag.scale };
    setDragging({ id: drag.id, ...box });
  }
  function finishDrag(e, cancelled = false) {
    const drag = gesture.current;
    if (drag?.kind === "pinch" && drag.points.has(e.pointerId)) {
      gesture.current = null;
      touchMovedCanvas.current = !cancelled;
      if (cancelled) updateView(drag.start);
      else { const v = viewRef.current; void onEdit(p => ({ ...p, viewport: v })); }
      for (const pointer of drag.points.keys()) {
        if (e.currentTarget.hasPointerCapture(pointer)) e.currentTarget.releasePointerCapture(pointer);
      }
      return;
    }
    if (!drag || drag.pointerId !== e.pointerId) return;
    gesture.current = null;
    touchMovedCanvas.current = !cancelled && drag.pointerType === "touch" && drag.moved && drag.kind !== "line";
    if (drag.kind === "line") {
      const destination = !cancelled && drag.moved ? document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-input-port],[data-reference-port]") : null;
      if (destination?.dataset.referencePort) assignPicture(destination.dataset.referencePort, Number(destination.dataset.order), drag.id);
      else if (destination) { onConnect(drag.id, destination.dataset.inputPort); setSource(null); }
      else if (cancelled || (!drag.moved && drag.was === drag.id)) setSource(null);
      setFloating(null);
    } else if (drag.kind === "node" || drag.kind === "resize") {
      if (!cancelled && drag.moved) {
        const dx = Math.round((e.clientX - drag.clientX) / drag.scale);
        const dy = Math.round((e.clientY - drag.clientY) / drag.scale);
        const box = drag.edge ? resizeCanvasNode(drag.node, drag.edge, dx, dy) : { x: drag.node.x + dx, y: drag.node.y + dy };
        const last = { id: drag.id, ...box };
        setDragging(last);
        const save = drag.edge ? saveSize(drag.id, drag.edge, dx, dy) : onMove(drag.id, dx, dy, viewRef.current);
        void save.finally(() => setDragging(current => current === last ? null : current));
      } else {
        setDragging(null);
        if (!cancelled && !drag.edge && drag.pointerType === "touch" && window.matchMedia("(max-width: 767px)").matches) {
          tappedNode.current = drag.id;
        }
      }
    } else if (cancelled) updateView({ ...viewRef.current, x: drag.x, y: drag.y });
    else if (drag.moved) { const v = viewRef.current; void onEdit(p => ({ ...p, viewport: v })); }
    else { setSelected(null); setSource(null); }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  }
  function onTouchEnd(e) {
    const tap = pickerTap.current;
    pickerTap.current = null;
    // Chromium can suppress the compatibility click immediately following a drag.
    // Open the native select for that single tap, leaving all other gestures to the browser.
    if (!tap || e.touches.length || e.target !== tap.select || typeof tap.select.showPicker !== "function") return;
    try {
      tap.select.focus({ preventScroll: true });
      tap.select.showPicker();
      e.preventDefault();
    } catch { /* Browsers without a native picker implementation use their normal click. */ }
  }
  function onBoardKey(e) {
    if (e.key === "ArrowDown" && e.target.matches(".cc-more")) {
      e.preventDefault();
      toggleNodeMenu(e.target.closest("[data-node-id]").dataset.nodeId);
      return;
    }
    if (list || gesture.current || e.metaKey || e.ctrlKey || !e.target.matches("[data-node-handle]")) return;
    const direction = arrowDirections[e.key];
    if (!direction) return;
    e.preventDefault();
    const id = e.target.dataset.nodeHandle, step = e.shiftKey ? 40 : 8;
    setSelected(id);
    if (e.altKey) return void saveSize(id, "se", direction[0] * step, direction[1] * step);
    void onMove(id, direction[0] * step, direction[1] * step, viewRef.current);
  }
  function endConnection(id) {
    if (!source) { onError("先点源节点右侧的输出端口，再选目标节点的输入。"); return; }
    onConnect(source, id); setSource(null); setFloating(null);
  }
  function reveal(node) {
    const el = board.current;
    if (!el) return;
    if (list) {
      requestAnimationFrame(() => el.querySelector('[data-node-id="'+CSS.escape(node.id)+'"]')?.scrollIntoView({block:"nearest"}));
      return;
    }
    const {width,height} = canvasNodeBox(node);
    const v = viewRef.current;
    const shift = (start,extent,available) => start < 16 ? 16-start : Math.min(0,available-16-start-extent);
    const x = v.x + shift(v.x+node.x*v.k,width*v.k,el.clientWidth);
    const y = v.y + shift(v.y+node.y*v.k,height*v.k,el.clientHeight-26);
    if (x !== v.x || y !== v.y) {
      const next = {...v,x,y};
      updateView(next);
      return next;
    }
  }
  async function branch(node, kind) {
    const saved = await onNextShot(node,kind);
    if (!saved || saved.id !== projectRef.current.id) return;
    const next = saved.nodes.at(-1);
    setSelected(next.id);
    const viewport = reveal(next);
    if (viewport) void onEdit(p => ({...p,viewport}));
  }
  function add(type, point) {
    const el = board.current;
    const v = viewRef.current;
    let x = el ? (el.clientWidth / 2 - v.x) / v.k - NODE_WIDTH / 2 : 0;
    let y = el ? (el.clientHeight / 2 - v.y) / v.k - NODE_HEIGHT / 2 : 0;
    if (point && el) {
      ({x,y}=canvasNodeAtPoint(type,point,v,el.clientWidth,el.clientHeight));
    }
    const seed = newCanvasNode(type, Math.round(x), Math.round(y));
    const node = point || !el ? seed : placeCanvasNode(project.nodes,seed,v,el.clientWidth,el.clientHeight);
    const viewport = reveal(node);
    void onEdit(p => ({ ...p, nodes: [...p.nodes, node], ...(viewport && {viewport}) }));
    if (isCanvasAudioNode(node)) onOpenAudio(node.id);
    setSelected(node.id); setMenu(""); setHelp(false);
  }
  function removeNode(node) {
    void onEdit(p => ({ ...p, nodes: p.nodes.filter(n => n.id !== node.id), edges: p.edges.filter(e => e.from !== node.id && e.to !== node.id) }));
    if (source === node.id) setSource(null);
    setMenu(""); setSelected(null);
  }
  const position = n => dragging?.id === n.id ? { ...canvasNodeBox(n), ...dragging } : canvasNodeBox(n);
  const ports = new Map(project.nodes.map(n => [n.id, position(n)]));
  const from = id => { const n = ports.get(id); return n && { x: n.x + n.width, y: n.y + n.height / 2 }; };
  const to = id => { const n = ports.get(id); return n && { x: n.x, y: n.y + n.height / 2 }; };
  const currentMenuNode = project.nodes.find(n => n.id === menu);
  const frameStatus = new Map(project.nodes.filter(n => n.type === "frame").map(n =>
    [n.id, extracting[n.id] ? "正在提取尾帧…" : needsFrameUpdate(project, n) ? "请重新提取尾帧" : n.assetId || n.url ? "" : "等待提取尾帧"]));
  const scope = {nodes:project.nodes, owner, projectId:project.id, frameStatus};
  const orderTarget = order?.projectId === project.id && project.nodes.find(n => n.id === order.id && n.run?.status !== "pending");
  const layoutFor = node => referenceLayout(quote(node),incomingNodes(project,node.id));
  const dialogLayout = orderTarget && layoutFor(orderTarget);
  function assignPicture(target, index, sourceId = source) {
    const node = project.nodes.find(n => n.id === target);
    const layout = node && layoutFor(node);
    setSource(null); setFloating(null); setHighlight(null);
    if (layout) void onOrderChange(target, {action:"assign",sourceId,index,stamp:layout.stamp}).catch(onError);
  }
  const receiving = project.nodes.find(n => n.id === selected && ["image","video"].includes(n.type));
  const labels = new Map(receiving ? layoutFor(receiving)?.items.map(({node,label})=>[node.id,label]) : []);
  const hints = new Map();
  if (project.agentDraft) for (const shot of project.storyboard?.shots || []) {
    if (project.edges.some(e => e.from === shot.imagePromptNodeId && e.to === shot.imageNodeId))
      hints.set(shot.imagePromptNodeId, shot.description);
    if (project.edges.some(e => e.from === shot.videoPromptNodeId && e.to === shot.videoNodeId))
      hints.set(shot.videoPromptNodeId, [shot.description, shot.camera].filter(Boolean).join(" · "));
  }
  const cards = project.nodes.map(node => <CreationCanvasCard key={node.id} node={node} shotHint={hints.get(node.id)} owner={owner} projectId={project.id}
    position={ports.get(node.id)} selected={selected === node.id} connectSource={source} list={list} staleFrame={needsFrameUpdate(project,node)}
    extracting={!!extracting[node.id]} frameStatus={frameStatus}
    scope={scope} referenceLabel={labels.get(node.id)} highlighted={highlight === node.id} onHighlight={setHighlight} onAssign={assignPicture}
    onOrder={initial => { setSource(null); setHighlight(null); setOrder({projectId:project.id,id:node.id,initial}); }}
    onOrderChange={change => onOrderChange(node.id,change).catch(onError)}
    inputs={incomingNodes(project, node.id)} outgoing={project.edges.filter(e => e.from === node.id).length}
    quote={["image","video"].includes(node.type) ? quote(node) : null}
    onSelect={setSelected} onMenu={toggleNodeMenu} menuOpen={menu === node.id} onParamChange={onParamChange} onEdit={onEdit}
    onConnectStart={id => setSource(s => s === id ? null : id)} onConnectEnd={endConnection}
    onRun={onRun} onCancel={onCancel} onUpload={onUpload} onExtract={onExtract} onNextShot={branch} onOpenAudio={onOpenAudio} onVideoAudio={onVideoAudio} onText={onText} onAssist={onAssist} onModelChange={onModelChange} />);
  return <div className="cc-graph" data-layout={list ? "list" : "canvas"}>
    {dialogLayout && <ReferenceDialog key={orderTarget.id} scope={scope} target={orderTarget} layout={dialogLayout}
      initial={order.initial} onClose={() => setOrder(null)} onChange={(change,file)=>onOrderChange(orderTarget.id,change,file)}/>}
    <div className="cc-toolbar">
      <div className="cc-toolbar-set"><button className="cc-add" title="添加节点" aria-label="添加节点" aria-expanded={menu === "add"} onClick={() => { setMenu(menu === "add" ? "" : "add"); setHelp(false); }}><Plus size={16} /><span>添加节点</span><ChevronDown size={13} /></button>
        {!list && <div className="cc-dock">
          <button type="button" aria-label="选择节点" aria-pressed={!panMode} title="选择节点" onClick={() => setPanMode(false)}><MousePointer2 size={17}/></button>
          <button type="button" aria-label="平移画布" aria-pressed={panMode} title="平移画布" onClick={() => setPanMode(true)}><Hand size={17}/></button>
          <button type="button" aria-label="打开项目素材库" title="打开项目素材库" onClick={onLibrary}><FolderOpen size={17}/></button>
        </div>}
        <span className="cc-count">{project.nodes.length} 个节点<span> / </span>{project.edges.length} 条连接</span></div>
      <div className="cc-toolbar-set cc-view-buttons"><button aria-pressed={!list} onClick={() => { setList(false); closeMenus(); }} title="画布视图"><Workflow size={15}/><span>画布</span></button>
        <button aria-pressed={list} onClick={() => { setList(true); closeMenus(); }} title="列表视图"><List size={15}/><span>列表</span></button></div>
      {menu === "add" && <div className="cc-menu cc-add-menu" role="group" aria-label="添加节点类型"><CanvasNodeChoices onAdd={add}/></div>}
    </div>
    <div ref={board} className={`cc-board ${list ? "cc-list-view" : ""} ${panMode ? "cc-hand-mode" : ""}`} data-moving-node={dragging ? "" : undefined}
      onContextMenu={onContextMenu} onPointerDown={onDown} onPointerMove={onDrag} onPointerUp={e => finishDrag(e)} onPointerCancel={e => finishDrag(e, true)}
      onLostPointerCapture={e => { if (e.target === e.currentTarget) finishDrag(e, true); }}
      onTouchEnd={onTouchEnd} onTouchCancel={() => { pickerTap.current = null; }} onKeyDown={onBoardKey}
      onClick={() => {
        const id = tappedNode.current;
        tappedNode.current = null;
        if (id) board.current?.querySelector(`[data-node-id="${CSS.escape(id)}"] .cc-param-more`)?.click();
      }}>
      {list ? <div className="cc-card-list">{cards}</div> : <div className="cc-scene" ref={stage} style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.k})` }}>
        <svg className="cc-wires" aria-hidden="true"><g>{project.edges.map(edge => {
          const a = from(edge.from), b = to(edge.to);
          if (!a || !b) return null;
          const active = edge.from === selected || edge.to === selected;
          const shade = CANVAS_NODE_TYPES[project.nodes.find(n => n.id === edge.from)?.type]?.color;
          return <path key={edge.id} d={connectionPath(a,b)} stroke={shade} opacity={active ? 0.95 : 0.62} />;
        })}{source && floating && from(source) && <path d={connectionPath(from(source), floating)} stroke="#a5c5fd" strokeDasharray="5 4" />}</g></svg>
        {cards}
      </div>}
      {!project.nodes.length && <div className="cc-empty"><Workflow size={28} /><h3>画布里还没有节点</h3><button className="cc-primary" onClick={() => add("prompt")}>添加提示词</button></div>}
      {currentMenuNode && <CreationCanvasNodeMenu key={currentMenuNode.id} node={currentMenuNode} project={project} downloadScope={downloadScope}
        anchor={menuAnchor.current} board={board.current} view={view} onClose={closeNodeMenu} onRemove={removeNode}
        onDisconnect={id => void onEdit(p => ({ ...p, edges: p.edges.filter(e => e.id !== id) }))} />}
    </div>
    {menu?.point && <CanvasContextMenu anchor={menu} onClose={closeNodeMenu} onAdd={type=>add(type,menu.point)}
      groups={[
        ["项目与工作台", workspaceActions],
        ["画布操作", [
          [MousePointer2,"选择节点",()=>setPanMode(false),!panMode],
          [Hand,"平移画布",()=>setPanMode(true),panMode],
          [Minus,"缩小画布",()=>zoom(1/1.2)],
          [Plus,"放大画布",()=>zoom(1.2)],
          [Maximize,"适应全部节点",()=>fit()],
          [List,"列表视图",()=>setList(true)],
          [CircleHelp,"操作说明",()=>setHelp(true)],
          [BookOpen,"新手指引",onTour],
        ]],
      ]}/>}
    <div className="cc-board-bottom">
      {source ? <div className="cc-connect-hint"><GitBranch size={15}/><span>选择目标节点的输入端</span><button onClick={() => setSource(null)} aria-label="取消连线"><X size={14}/></button></div>
      : <button className="cc-help" aria-expanded={help} onClick={() => { setHelp(!help); setMenu(""); }}><CircleHelp size={15}/>操作说明</button>}
      {!list && <div className="cc-navigation"><button aria-label="缩小画布" onClick={() => zoom(1 / 1.2)}><Minus size={14}/></button><span>{Math.round(view.k*100)}%</span><button aria-label="放大画布" onClick={() => zoom(1.2)}><Plus size={14}/></button>
        <i /><button aria-label="适应全部节点" title="适应全部节点" onClick={() => fit()}><Maximize size={15}/></button></div>}
      {help && <div className="cc-menu cc-help-text">右键点击画布空白处可添加节点或打开工作台。拖动卡片标题或空白处移动节点，拖动画布背景平移。拖动节点边缘或四角调整大小，Esc 取消。聚焦标题后用方向键移动，Alt + 方向键调整大小。双指捏合或按住 Ctrl / ⌘ 滚动可缩放。点选或拖动输出端到目标节点的输入端即可连线。</div>}
    </div>
  </div>;
}
