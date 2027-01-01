import { reviewPromptCopies } from "./reviewPromptCopies.js";
import { acceptPauseResponse, pausedModelMessage } from "../lib/modelBadges";
import { rememberGuestPrompt } from "../lib/promptHistory";
import { imageGenerationFetch, requestImageModel } from "../lib/apimartImages";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActiveSelection,
  FabricImage,
  FabricObject,
  Group,
  Ellipse,
  Line,
  Path,
  Point,
  Rect,
  Textbox,
  Triangle,
} from "fabric";
import { WorkspaceCanvas } from "../lib/fabricSelection";
import { apimartImageModel, imageRatioKeys, isMidjourney, MIDJOURNEY_V9, NANO_BANANA_3 } from "../lib/provider";
import { midjourneyFields } from "../lib/midjourney";
import { cleanupReferencePaths, uploadReferenceBlobs } from "../lib/referenceUpload";
import { prepareReferenceImage, REFERENCE_FILE_ACCEPT } from "../lib/referenceImage";
import ReferenceUploadProgress from "./ReferenceUploadProgress";
import { imageDiagnosticText } from "../lib/imageGenerationError";
import {
  ArrowUpRight,
  CheckCircle2,
  Circle,
  Download,
  Eye,
  FileImage,
  Focus,
  Hand,
  HardDrive,
  Images,
  Loader2,
  MousePointer2,
  Pencil,
  Redo2,
  RefreshCw,
  Sparkles,
  Square,
  SquareDashedMousePointer,
  Trash2,
  TriangleAlert,
  Type,
  Undo2,
  X,
} from "lucide-react";
import { fetchImageBlob, recoverGeneration } from "../lib/client";
import { workParameters } from "../lib/localWorkMedia";
import CanvasAiPanel from "./CanvasAiPanel";
import { imageResolutionSpec } from "../lib/provider.js";
import { canvasEditCapability, canvasReferenceError, canvasGenerationSize, canvasReferencePayload, exportCanvasEditMask, isMaskAnnotation, canvasSelectionRegions, interactiveEditInstructions } from "../lib/canvasImageEditing";

const CANVAS_DB_NAME = "posterflow-ai-fabric-canvas";
const CANVAS_DB_STORE = "scenes";
const CANVAS_DB_KEY = "main-v1";
const CANVAS_AI_DRAFT_KEY = "posterflow-ai.canvas-ai-drafts.v1";
const IMPORT_DISPLAY_MAX_WIDTH = 1090;
const IMPORT_DISPLAY_MAX_HEIGHT = 1000;
const REFERENCE_EXPORT_MAX_EDGE = 1600;
const CLEAN_REFERENCE_MAX_BYTES = 1.35 * 1024 * 1024;
const ANNOTATED_REFERENCE_MAX_BYTES = 1.05 * 1024 * 1024;
const ANNOTATION_COLOR = "#ef4444";
const ANNOTATION_COLORS = ["#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#a855f7", "#ffffff"];
const ANNOTATION_TYPES = new Set(["annotation-arrow", "annotation-text", "annotation-shape", "annotation-brush"]);

const CANVAS_FRAME_RATIOS = {
  square: { label: "1:1", width: 1024, height: 1024, displayWidth: 560, displayHeight: 560 },
  landscape_3_2: { label: "3:2", width: 1536, height: 1024, displayWidth: 720, displayHeight: 480 },
  portrait_2_3: { label: "2:3", width: 1024, height: 1536, displayWidth: 480, displayHeight: 720 },
  landscape_4_3: { label: "4:3", width: 1360, height: 1024, displayWidth: 680, displayHeight: 510 },
  portrait_3_4: { label: "3:4", width: 1024, height: 1360, displayWidth: 510, displayHeight: 680 },
  landscape_16_9: { label: "16:9", width: 1792, height: 1008, displayWidth: 800, displayHeight: 450 },
  portrait_9_16: { label: "9:16", width: 1008, height: 1792, displayWidth: 450, displayHeight: 800 },
};
const NANO3_FRAME_RATIOS = {
  ...CANVAS_FRAME_RATIOS,
  landscape_5_4: { label: "5:4", width: 1280, height: 1024, displayWidth: 640, displayHeight: 512 },
  portrait_4_5: { label: "4:5", width: 1024, height: 1280, displayWidth: 512, displayHeight: 640 },
  wide_21_9: { label: "21:9", width: 2016, height: 864, displayWidth: 756, displayHeight: 324 },
  landscape_4_1: { label: "4:1", width: 2048, height: 512, displayWidth: 800, displayHeight: 200 },
  portrait_1_4: { label: "1:4", width: 512, height: 2048, displayWidth: 200, displayHeight: 800 },
  landscape_8_1: { label: "8:1", width: 2048, height: 256, displayWidth: 800, displayHeight: 100 },
  portrait_1_8: { label: "1:8", width: 256, height: 2048, displayWidth: 100, displayHeight: 800 },
};

FabricObject.customProperties = ["posterflowId", "posterflowType", "posterflowMeta"];
const isSelectionTool = (tool) => tool === "select" || tool === "multi";

function uid(prefix = "object") {
  return prefix + "-" + (crypto.randomUUID?.() || Date.now() + "-" + Math.random().toString(36).slice(2));
}

function openCanvasDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(CANVAS_DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(CANVAS_DB_STORE)) {
        request.result.createObjectStore(CANVAS_DB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readStoredScene() {
  const db = await openCanvasDb();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(CANVAS_DB_STORE, "readonly").objectStore(CANVAS_DB_STORE).get(CANVAS_DB_KEY);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function writeStoredScene(scene) {
  const db = await openCanvasDb();
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(CANVAS_DB_STORE, "readwrite");
      transaction.objectStore(CANVAS_DB_STORE).put(scene, CANVAS_DB_KEY);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

function markObject(object, type, meta = {}) {
  object.posterflowId = object.posterflowId || uid(type);
  object.posterflowType = type;
  object.posterflowMeta = { ...(object.posterflowMeta || {}), ...meta };
  return object;
}

function objectBounds(object) {
  if (!object) return { x: 0, y: 0, w: 0, h: 0 };
  const bounds = typeof object.getBoundingRect === "function" ? object.getBoundingRect() : null;
  if (bounds) return { x: bounds.left, y: bounds.top, w: bounds.width, h: bounds.height };
  const points = typeof object.getCoords === "function" ? object.getCoords() : [];
  if (points?.length) {
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    const left = Math.min(...xs);
    const top = Math.min(...ys);
    return { x: left, y: top, w: Math.max(...xs) - left, h: Math.max(...ys) - top };
  }
  const width = Number(object.width) || 0;
  const height = Number(object.height) || 0;
  return { x: Number(object.left) || 0, y: Number(object.top) || 0, w: width, h: height };
}

function unionBounds(objects) {
  const bounds = objects.filter(Boolean).map(objectBounds);
  if (!bounds.length) return null;
  const minX = Math.min(...bounds.map((box) => box.x));
  const minY = Math.min(...bounds.map((box) => box.y));
  const maxX = Math.max(...bounds.map((box) => box.x + box.w));
  const maxY = Math.max(...bounds.map((box) => box.y + box.h));
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function boxesOverlap(a, b, gap = 12) {
  return !(
    a.x + a.w + gap <= b.x ||
    b.x + b.w + gap <= a.x ||
    a.y + a.h + gap <= b.y ||
    b.y + b.h + gap <= a.y
  );
}

function canvasCenter(canvas) {
  const transform = canvas.viewportTransform || [1, 0, 0, 1, 0, 0];
  const zoom = transform[0] || 1;
  return {
    x: (canvas.getWidth() / 2 - transform[4]) / zoom,
    y: (canvas.getHeight() / 2 - transform[5]) / zoom,
  };
}

function fitObjects(canvas, objects, padding = 90) {
  const bounds = unionBounds(objects);
  if (!bounds) return;
  const width = Math.max(1, canvas.getWidth());
  const height = Math.max(1, canvas.getHeight());
  const zoom = Math.max(0.08, Math.min(2.5, width / (bounds.w + padding * 2), height / (bounds.h + padding * 2)));
  const centerX = bounds.x + bounds.w / 2;
  const centerY = bounds.y + bounds.h / 2;
  canvas.setViewportTransform([zoom, 0, 0, zoom, width / 2 - centerX * zoom, height / 2 - centerY * zoom]);
  canvas.requestRenderAll();
}

function loadCanvasDrafts() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(CANVAS_AI_DRAFT_KEY));
    return { frame: String(saved?.frame || ""), redraw: String(saved?.redraw || "") };
  } catch {
    return { frame: "", redraw: "" };
  }
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error || new Error("图片读取失败"));
    reader.readAsDataURL(file);
  });
}

function dataUrlToBlob(dataUrl) {
  const [header, encoded] = dataUrl.split(",", 2);
  const type = /data:([^;]+)/.exec(header)?.[1] || "image/png";
  const bytes = atob(encoded);
  const output = new Uint8Array(bytes.length);
  for (let index = 0; index < bytes.length; index += 1) output[index] = bytes.charCodeAt(index);
  return new Blob([output], { type });
}

async function canvasImportFile(file) {
  try {
    // The local canvas can display full-size originals without uploading them.
    return await prepareReferenceImage(file, { maxBytes: Infinity });
  } catch (error) {
    if (error.code !== "REFERENCE_IMAGE_UNSUPPORTED") throw error;
    // The canvas also accepts formats the browser itself can render, such as SVG.
    return file;
  }
}

async function createImageObject(file, meta = {}) {
  const dataUrl = await fileToDataUrl(file);
  const image = await FabricImage.fromURL(dataUrl);
  if (!image.width || !image.height) throw new Error("无法解析图片尺寸：" + file.name);
  const scale = Math.min(1, IMPORT_DISPLAY_MAX_WIDTH / image.width, IMPORT_DISPLAY_MAX_HEIGHT / image.height);
  image.set({
    scaleX: scale,
    scaleY: scale,
    originX: "left",
    originY: "top",
    cornerColor: "#4f8cff",
    cornerStrokeColor: "#ffffff",
    borderColor: "#4f8cff",
    transparentCorners: false,
    cornerSize: 12,
  });
  return markObject(image, "image", { filename: file.name, mimeType: file.type || "image/png", ...meta });
}

function setObjectBounds(object, bounds) {
  const baseWidth = Math.max(1, Number(object.width) || 1);
  const baseHeight = Math.max(1, Number(object.height) || 1);
  object.set({ left: bounds.x, top: bounds.y, angle: bounds.angle || 0, scaleX: bounds.w / baseWidth, scaleY: bounds.h / baseHeight });
  object.setCoords();
}

function hexToRgba(hex, alpha) {
  const value = hex.replace("#", "");
  const normalized = value.length === 3 ? value.split("").map((part) => part + part).join("") : value;
  const number = Number.parseInt(normalized, 16);
  return `rgba(${number >> 16}, ${(number >> 8) & 255}, ${number & 255}, ${alpha})`;
}

function createArrow(start, end, color = ANNOTATION_COLOR) {
  const angle = (Math.atan2(end.y - start.y, end.x - start.x) * 180) / Math.PI + 90;
  const line = new Line([start.x, start.y, end.x, end.y], {
    stroke: color,
    strokeWidth: 8,
    strokeLineCap: "round",
    selectable: false,
    evented: false,
  });
  const head = new Triangle({
    left: end.x,
    top: end.y,
    width: 28,
    height: 34,
    fill: color,
    angle,
    originX: "center",
    originY: "center",
    selectable: false,
    evented: false,
  });
  const group = new Group([line, head], {
    subTargetCheck: false,
    objectCaching: false,
    cornerColor: color,
    borderColor: color,
    transparentCorners: false,
    cornerSize: 12,
  });
  return markObject(group, "annotation-arrow", { color });
}

function createAnnotationText(point, color = ANNOTATION_COLOR) {
  const text = new Textbox("修改说明", {
    left: point.x,
    top: point.y,
    width: 320,
    minWidth: 180,
    fontSize: 38,
    lineHeight: 1.25,
    fontWeight: 700,
    fontFamily: "Microsoft YaHei, Noto Sans SC, sans-serif",
    fill: color,
    stroke: undefined,
    strokeWidth: 0,
    paintFirst: "fill",
    padding: 10,
    cornerColor: color,
    borderColor: color,
    transparentCorners: false,
    cornerSize: 12,
  });
  return markObject(text, "annotation-text", { color });
}

function createAnnotationBrush(points, color = ANNOTATION_COLOR, width = 28) {
  if (points.length < 2) return null;
  const pathData = points.reduce(
    (commands, point, index) => commands + (index === 0 ? `M ${point.x} ${point.y}` : ` L ${point.x} ${point.y}`),
    "",
  );
  return markObject(
    new Path(pathData, {
      stroke: color,
      strokeWidth: width,
      strokeLineCap: "round",
      strokeLineJoin: "round",
      fill: "",
      selectable: true,
      evented: true,
      objectCaching: false,
    }),
    "annotation-brush",
    { shape: "freehand", color, width },
  );
}

function createAnnotationRect(start, end, color = ANNOTATION_COLOR) {
  const left = Math.min(start.x, end.x);
  const top = Math.min(start.y, end.y);
  return markObject(
    new Rect({
      left,
      top,
      originX: "left",
      originY: "top",
      width: Math.abs(end.x - start.x),
      height: Math.abs(end.y - start.y),
      fill: hexToRgba(color, 0.06),
      stroke: color,
      strokeWidth: 6,
      strokeUniform: true,
      cornerColor: color,
      borderColor: color,
      transparentCorners: false,
      cornerSize: 12,
    }),
    "annotation-shape",
    { shape: "rectangle", color },
  );
}

function createAnnotationEllipse(start, end, color = ANNOTATION_COLOR) {
  const width = Math.abs(end.x - start.x);
  const height = Math.abs(end.y - start.y);
  return markObject(
    new Ellipse({
      left: Math.min(start.x, end.x),
      top: Math.min(start.y, end.y),
      rx: width / 2,
      ry: height / 2,
      originX: "left",
      originY: "top",
      fill: hexToRgba(color, 0.06),
      stroke: color,
      strokeWidth: 6,
      strokeUniform: true,
      cornerColor: color,
      borderColor: color,
      transparentCorners: false,
      cornerSize: 12,
    }),
    "annotation-shape",
    { shape: "ellipse", color },
  );
}

function wrapObject(object) {
  if (!object) return null;
  const bounds = objectBounds(object);
  return {
    id: object.posterflowId,
    raw: object,
    meta: object.posterflowMeta || {},
    props: { w: bounds.w, h: bounds.h },
  };
}

function annotationText(object) {
  return object.posterflowType === "annotation-text" ? String(object.text || "").trim() : "";
}

function selectionSnapshot(canvas) {
  const selected = canvas?.getActiveObjects?.() || [];
  const holders = selected.filter((object) => object.posterflowType === "ai-frame");
  const images = selected.filter((object) => object.posterflowType === "image" || object.type === "image");
  const image = images.length ? images[0] : null;
  let annotations = image ? selected.filter((object) => object !== image && ANNOTATION_TYPES.has(object.posterflowType)) : [];
  let annotationSource = annotations.length ? "selected" : "none";
  if (image && !annotations.length) {
    const imageBounds = objectBounds(image);
    const margin = Math.max(90, Math.min(260, Math.min(imageBounds.w, imageBounds.h) * 0.2));
    const nearby = {
      x: imageBounds.x - margin,
      y: imageBounds.y - margin,
      w: imageBounds.w + margin * 2,
      h: imageBounds.h + margin * 2,
    };
    annotations = canvas
      .getObjects()
      .filter((object) => object !== image && ANNOTATION_TYPES.has(object.posterflowType))
      .filter((object) => boxesOverlap(nearby, objectBounds(object), 0));
    if (annotations.length) annotationSource = "nearby";
  }
  return {
    holder: holders.length === 1 ? wrapObject(holders[0]) : null,
    image: image ? wrapObject(image) : null,
    imageCount: images.length,
    annotationCount: annotations.length,
    annotationTexts: annotations.map(annotationText).filter(Boolean),
    annotationSource,
    images: images.map(wrapObject),
    objects: images.length ? [...images, ...annotations] : selected,
  };
}

async function compressReferenceBlob(blob, maxBytes, preservePng = false) {
  if (blob.size <= maxBytes) return blob;
  const bitmap = await createImageBitmap(blob);
  let scale = 1;
  let quality = 0.9;
  try {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("浏览器无法创建参考图压缩画布。");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const compressed = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (result) => (result ? resolve(result) : reject(new Error("参考图压缩失败。"))),
          preservePng ? "image/png" : "image/jpeg",
          quality,
        );
      });
      if (compressed.size <= maxBytes) return compressed;
      if (preservePng) scale *= 0.8;
      else if (quality > 0.65) quality -= 0.1;
      else {
        scale *= 0.8;
        quality = 0.82;
      }
    }
  } finally {
    bitmap.close();
  }
  throw new Error("参考图压缩后仍然过大，请缩小画布选区后重试。");
}

async function exportObjects(canvas, objects, padding = 0, maxEdge = null, maxBytes = CLEAN_REFERENCE_MAX_BYTES, preservePng = false) {
  const targets = objects.filter((object) => object && canvas.getObjects().includes(object));
  const bounds = unionBounds(targets);
  if (!bounds) throw new Error("没有可导出的画布内容");
  const previousTransform = [...canvas.viewportTransform];
  const previousBackground = canvas.backgroundColor;
  const previousSelection = canvas.getActiveObjects();
  const visibility = new Map(canvas.getObjects().map((object) => [object, object.visible]));
  const longestEdge = Math.max(1, bounds.w + padding * 2, bounds.h + padding * 2);
  const multiplier = maxEdge ? Math.min(2, maxEdge / longestEdge) : 2;
  try {
    canvas.discardActiveObject();
    canvas.getObjects().forEach((object) => object.set("visible", targets.includes(object)));
    canvas.backgroundColor = "#ffffff";
    canvas.setViewportTransform([1, 0, 0, 1, 0, 0]);
    canvas.requestRenderAll();
    const dataUrl = canvas.toDataURL({
      format: "png",
      left: bounds.x - padding,
      top: bounds.y - padding,
      width: bounds.w + padding * 2,
      height: bounds.h + padding * 2,
      multiplier,
    });
    const blob = dataUrlToBlob(dataUrl);
    return maxEdge ? compressReferenceBlob(blob, maxBytes, preservePng) : blob;
  } finally {
    visibility.forEach((visible, object) => object.set("visible", visible));
    canvas.backgroundColor = previousBackground;
    canvas.setViewportTransform(previousTransform);
    if (previousSelection.length === 1) canvas.setActiveObject(previousSelection[0]);
    else if (previousSelection.length > 1) canvas.setActiveObject(new ActiveSelection(previousSelection, { canvas }));
    canvas.requestRenderAll();
  }
}


function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function imageFilename(filename, contentType) {
  if (/\.[a-z0-9]+$/i.test(filename)) return filename;
  if (contentType === "image/jpeg") return filename + ".jpg";
  if (contentType === "image/webp") return filename + ".webp";
  return filename + ".png";
}

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

function apiError(data, fallback) {
  return {
    message: String(data?.error || data?.message || fallback),
    detail: String(data?.detail || "请检查图片服务、提示词与参考图后重试。"),
  };
}


async function readApiResponse(response) {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    const requestTooLarge = response.status === 413 || /request (entity|body) too large/i.test(text);
    return {
      error: requestTooLarge ? "重绘参考图超过在线传输限制" : "图片服务返回了无法识别的响应",
      code: requestTooLarge ? "REQUEST_TOO_LARGE" : "INVALID_RESPONSE",
      detail: requestTooLarge
        ? "参考图经过编码后仍超过 Vercel 请求体限制，请重新检查参考图后再生成。"
        : "接口返回的不是 JSON 数据。HTTP " + response.status + "。",
    };
  }
}
function ReferencePreview({ preview, closeButtonRef, onClose }) {
  const referenceItems = preview.referenceItems?.length
    ? preview.referenceItems
    : preview.cleanUrl
      ? [{ url: preview.cleanUrl, bytes: preview.cleanBytes, label: "主要画面" }]
      : [];
  const annotationNumber = referenceItems.length + 1;

  return (
    <div
      className="absolute inset-0 z-[650] flex items-center justify-center bg-black/65 p-3 backdrop-blur-sm sm:p-6"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        className="flex max-h-full w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-border-default bg-bg-secondary shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="redraw-reference-preview-title"
      >
        <div className="flex min-h-16 items-center justify-between border-b border-border-subtle px-4 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md border border-accent/35 bg-accent/12 text-accent">
              <Eye size={17} />
            </div>
            <div className="min-w-0">
              <h2 id="redraw-reference-preview-title" className="text-sm font-semibold text-text-primary">
                生成前检查
              </h2>
              <p className="truncate text-xs text-text-muted">
                将提交 {referenceItems.length} 张 @参考图
                {preview.annotationUrl ? "，另附 1 张标注说明图" : "，未附标注说明图"}
              </p>
            </div>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-md text-text-muted transition hover:bg-bg-elevated hover:text-text-primary"
            aria-label="关闭生成前检查"
            title="关闭"
          >
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {referenceItems.map((item, index) => (
              <figure key={item.url} className="min-w-0">
                <div className="flex min-h-[260px] items-center justify-center overflow-hidden rounded-md border border-border-subtle bg-bg-primary">
                  <img
                    src={item.url}
                    alt={`提交给模型的 @图${index + 1} 参考图片`}
                    className="max-h-[52vh] w-full object-contain"
                  />
                </div>
                <figcaption className="mt-2 flex items-center justify-between gap-3 text-xs">
                  <span className="font-medium text-text-secondary">
                    图 {index + 1} · @图{index + 1}（{index === 0 ? "主要画面" : "参考素材"}）
                  </span>
                  <span className="tabular-nums text-text-muted">{formatBytes(item.bytes)}</span>
                </figcaption>
              </figure>
            ))}
            <figure className="min-w-0">
              <div className="flex min-h-[260px] items-center justify-center overflow-hidden rounded-md border border-border-subtle bg-bg-primary">
                {preview.annotationUrl ? (
                  <img
                    src={preview.annotationUrl}
                    alt="提交给模型的箭头文字标注图"
                    className="max-h-[52vh] w-full object-contain"
                  />
                ) : (
                  <div className="px-6 text-center">
                    <TriangleAlert size={24} className="mx-auto text-gold" />
                    <p className="mt-3 text-sm font-medium text-text-secondary">没有可提交的标注</p>
                    <p className="mt-1 text-xs leading-5 text-text-muted">在原图内或附近添加箭头和文字后重新检查。</p>
                  </div>
                )}
              </div>
              <figcaption className="mt-2 flex items-center justify-between gap-3 text-xs">
                <span className="font-medium text-text-secondary">
                  图 {annotationNumber} · 标注说明图（不参与 @引用）
                </span>
                <span className="tabular-nums text-text-muted">
                  {preview.annotationUrl ? formatBytes(preview.annotationBytes) : "未生成"}
                </span>
              </figcaption>
            </figure>
          </div>
          <p className="mt-4 text-xs leading-5 text-text-muted">
            上面的 @图编号就是实际发送给模型的素材顺序；标注说明图只帮助模型定位修改区域，不会被当成 @图素材。
          </p>
          {preview.annotationTexts.length > 0 && (
            <div className="mt-5 border-t border-border-subtle pt-4">
              <p className="text-xs font-medium text-mint">模型将同时收到以下文字要求</p>
              <ol className="mt-2 grid gap-2 text-sm leading-6 text-text-secondary sm:grid-cols-2">
                {preview.annotationTexts.map((text, index) => (
                  <li key={index + "-" + text} className="min-w-0 break-words">
                    <span className="mr-2 tabular-nums text-text-muted">{index + 1}.</span>
                    {text}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

import {remapNumbers,numberProblem} from "../lib/namedReferences.js";
import {fileLink} from "../lib/personalAssets.js";
export default function FabricCanvasWorkspace({
  owner,
  galleryImages,
  pendingImport,
  onImportHandled,
  onNotice,
  providerConfigured,
  providerName,
  authHeaders,
  providerHeaders,
  referenceUploadHeaders,
  billingMode = "own_key",
  platformModel,
  imageModel,
  onImageModelChange,
  imageResolution = "1K",
  onImageResolutionChange,
  authenticated = false,
  onAuthRequired,
  onAccountRefresh,
  onOpenProvider,
  onOpenRecharge,
  onCanvasGenerated,
}) {
  const modelReferenceLimit = canvasEditCapability(imageModel).referenceLimit;
  const [canvas, setCanvas] = useState(null);
  const [canvasReady, setCanvasReady] = useState(false);
  const [status, setStatus] = useState({ type: "saved", message: "正在读取本机画布" });
  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [importingGenerated, setImportingGenerated] = useState(false);
  const [failedImports, setFailedImports] = useState([]);
  const generatedImportLockRef = useRef(false);
  const generatedImportVersionRef = useRef(0);
  const [referencePreview, setReferencePreview] = useState(null);
  const [aiPanelOpen, setAiPanelOpen] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  const [workflow, setWorkflow] = useState("frame");
  const [mjSettings, setMjSettings] = useState({ mj_speed: "relax", mj_action: "edits" });
  const [selectedFrameRatio, setRatioKey] = useState("landscape_16_9");
  const frameRatios = imageModel === MIDJOURNEY_V9 && mjSettings.mj_hd
    ? Object.fromEntries(Object.entries(NANO3_FRAME_RATIOS).filter(([key]) => key === "square" || imageRatioKeys(imageModel, undefined, mjSettings).includes(key)))
    : imageModel === NANO_BANANA_3 || isMidjourney(imageModel) ? NANO3_FRAME_RATIOS : CANVAS_FRAME_RATIOS;
  const ratioKey = Object.hasOwn(frameRatios, selectedFrameRatio) ? selectedFrameRatio : "landscape_16_9";
  const [drafts, setDrafts] = useState(loadCanvasDrafts);
  const [aiError, setAiError] = useState(null);
  const [selection, setSelection] = useState(() => selectionSnapshot(null));
  const [tool, setTool] = useState("select");
  const [annotationColor, setAnnotationColor] = useState(ANNOTATION_COLOR);
  const [brushWidth, setBrushWidth] = useState(4);
  const annotationColorRef = useRef(ANNOTATION_COLOR);
  const brushWidthRef = useRef(4);
  const [zoom, setZoom] = useState(100);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const canvasElementRef = useRef(null);
  const canvasHostRef = useRef(null);
  const fileInputRef = useRef(null);
  const handledImportsRef = useRef(new Set());
  const previewCloseButtonRef = useRef(null);
  const previewReturnFocusRef = useRef(null);
  const toolRef = useRef("select");
  const batchRef = useRef(false);
  const restoringRef = useRef(false);
  const commitRef = useRef(() => {});
  const persistRef = useRef(() => {});
  const undoRef = useRef(() => {});
  const redoRef = useRef(() => {});
  const isBusy = busy || aiBusy || previewBusy || importingGenerated;

  useEffect(() => {
    generatedImportVersionRef.current += 1;
    setFailedImports([]);
    return () => { generatedImportVersionRef.current += 1; };
  }, [authHeaders, authenticated, canvas]);

  useEffect(() => { annotationColorRef.current = annotationColor; }, [annotationColor]);
  useEffect(() => { brushWidthRef.current = brushWidth; }, [brushWidth]);

  useEffect(() => {
    window.localStorage.setItem(CANVAS_AI_DRAFT_KEY, JSON.stringify(drafts));
  }, [drafts]);

  useEffect(() => {
    if (!referencePreview) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") setReferencePreview(null);
      if (event.key === "Tab") {
        event.preventDefault();
        previewCloseButtonRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    previewCloseButtonRef.current?.focus();
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
       const urls = referencePreview.referenceItems?.map((item) => item.url) || [referencePreview.cleanUrl];
       urls.filter(Boolean).forEach((url) => URL.revokeObjectURL(url));
       if (referencePreview.annotationUrl) URL.revokeObjectURL(referencePreview.annotationUrl);
      previewReturnFocusRef.current?.focus();
    };
  }, [referencePreview]);

  useEffect(() => {
    if (!canvasElementRef.current || !canvasHostRef.current) return undefined;
    const host = canvasHostRef.current;
    const restoreController = new AbortController();
    let disposed = false;
    const editor = new WorkspaceCanvas(canvasElementRef.current, {
      width: Math.max(320, host.clientWidth),
      height: Math.max(420, host.clientHeight),
      backgroundColor: "",
      preserveObjectStacking: true,
      selection: true,
      stopContextMenu: true,
      fireRightClick: true,
    });
    const history = [];
    let historyIndex = -1;
    let commitTimer = 0;
    let persistTimer = 0;
    let panState = null;
    let arrowState = null;
    let shapeState = null;
    let brushState = null;

    const snapshot = () => ({
      canvas: editor.toJSON(["posterflowId", "posterflowType", "posterflowMeta"]),
      viewportTransform: [...editor.viewportTransform],
      updatedAt: Date.now(),
    });
    const updateHistoryState = () => {
      setCanUndo(historyIndex > 0);
      setCanRedo(historyIndex >= 0 && historyIndex < history.length - 1);
    };
    const persist = (scene = snapshot()) => {
      window.clearTimeout(persistTimer);
      persistTimer = window.setTimeout(() => {
        writeStoredScene(scene)
          .then(() =>
            setStatus((current) =>
              current.type === "loading" ? current : { type: "saved", message: "已保存到当前浏览器" },
            ),
          )
          .catch((error) => {
            console.error("Failed to persist Fabric canvas", error);
            setStatus({ type: "error", message: "本机画布保存失败" });
          });
      }, 250);
    };
    const commit = () => {
      if (restoringRef.current || batchRef.current) return;
      window.clearTimeout(commitTimer);
      commitTimer = window.setTimeout(() => {
        const scene = snapshot();
        const serialized = JSON.stringify(scene.canvas);
        const previous = history[historyIndex];
        if (previous?.serialized === serialized) {
          persist(scene);
          return;
        }
        history.splice(historyIndex + 1);
        history.push({ scene, serialized });
        if (history.length > 50) history.shift();
        historyIndex = history.length - 1;
        updateHistoryState();
        persist(scene);
      }, 180);
    };
    // Older local scenes stored the editor's solid background as if it were artwork.
    const restoreDrawing = async (drawing, options) => {
      await editor.loadFromJSON(drawing, undefined, options);
      if (editor.backgroundColor === "#111821") editor.backgroundColor = "";
    };

    const restoreScene = async (entry) => {
      if (!entry) return;
      restoringRef.current = true;
      editor.discardActiveObject();
      await restoreDrawing(entry.scene.canvas);
      if (entry.scene.viewportTransform?.length === 6) {
        editor.setViewportTransform(entry.scene.viewportTransform);
      }
      editor.requestRenderAll();
      restoringRef.current = false;
      setSelection(selectionSnapshot(editor));
      setZoom(Math.round(editor.getZoom() * 100));
      persist(entry.scene);
    };

    commitRef.current = () => {
      window.clearTimeout(commitTimer);
      const scene = snapshot();
      const serialized = JSON.stringify(scene.canvas);
      history.splice(historyIndex + 1);
      history.push({ scene, serialized });
      if (history.length > 50) history.shift();
      historyIndex = history.length - 1;
      updateHistoryState();
      persist(scene);
    };
    persistRef.current = () => persist(snapshot());
    undoRef.current = async () => {
      if (historyIndex <= 0) return;
      historyIndex -= 1;
      await restoreScene(history[historyIndex]);
      updateHistoryState();
      setStatus({ type: "saved", message: "已撤销" });
    };
    redoRef.current = async () => {
      if (historyIndex >= history.length - 1) return;
      historyIndex += 1;
      await restoreScene(history[historyIndex]);
      updateHistoryState();
      setStatus({ type: "saved", message: "已重做" });
    };

    const syncSelection = () => setSelection(selectionSnapshot(editor));
    const syncZoom = () => setZoom(Math.round(editor.getZoom() * 100));
    const commitObjectChange = () => {
      syncSelection();
      commit();
    };
    const handleSelectionChange = () => syncSelection();
    const handleMouseWheel = (options) => {
      const event = options.e;
      event.preventDefault();
      event.stopPropagation();
      let nextZoom = editor.getZoom() * Math.pow(0.999, event.deltaY);
      nextZoom = Math.max(0.08, Math.min(4, nextZoom));
      editor.zoomToPoint(new Point(event.offsetX, event.offsetY), nextZoom);
      syncZoom();
      persist();
    };
    const handleMouseDown = (options) => {
      const event = options.e;
      const panRequested = toolRef.current === "hand" || event.button === 1 || event.altKey;
      if (panRequested) {
        panState = {
          x: event.clientX,
          y: event.clientY,
          transform: [...editor.viewportTransform],
        };
        editor.selection = false;
        editor.defaultCursor = "grabbing";
        editor.setCursor("grabbing");
        return;
      }
      if (toolRef.current === "arrow" && event.button === 0) {
        const point = editor.getScenePoint(event);
        const preview = new Line([point.x, point.y, point.x, point.y], {
          stroke: annotationColorRef.current,
          strokeWidth: 8,
          strokeLineCap: "round",
          selectable: false,
          evented: false,
          excludeFromExport: true,
        });
        arrowState = { start: point, preview };
        batchRef.current = true;
        editor.add(preview);
        editor.requestRenderAll();
        return;
      }
      if ((toolRef.current === "rect" || toolRef.current === "ellipse") && event.button === 0) {
        const point = editor.getScenePoint(event);
        const preview =
          toolRef.current === "rect"
            ? new Rect({ left: point.x, top: point.y, originX: "left", originY: "top", width: 1, height: 1 })
            : new Ellipse({ left: point.x, top: point.y, rx: 0.5, ry: 0.5, originX: "left", originY: "top" });
        preview.set({
          fill: hexToRgba(annotationColorRef.current, 0.06),
          stroke: annotationColorRef.current,
          strokeWidth: 6,
          strokeUniform: true,
          selectable: false,
          evented: false,
          excludeFromExport: true,
        });
        shapeState = { start: point, preview, type: toolRef.current };
        batchRef.current = true;
        editor.add(preview);
        editor.requestRenderAll();
        return;
      }
      if (toolRef.current === "text" && event.button === 0) {
        const point = editor.getScenePoint(event);
        const textObject = createAnnotationText(point, annotationColorRef.current);
        batchRef.current = true;
        editor.add(textObject);
        batchRef.current = false;
        editor.setActiveObject(textObject);
        textObject.enterEditing();
        textObject.selectAll();
        editor.requestRenderAll();
        commitRef.current();
      }
    };
    const handleMouseMove = (options) => {
      const event = options.e;
      if (panState) {
        const transform = [...panState.transform];
        transform[4] += event.clientX - panState.x;
        transform[5] += event.clientY - panState.y;
        editor.setViewportTransform(transform);
        editor.requestRenderAll();
        return;
      }
      if (arrowState) {
        const point = editor.getScenePoint(event);
        arrowState.preview.set({ x2: point.x, y2: point.y });
        arrowState.preview.setCoords();
        editor.requestRenderAll();
      }
      if (shapeState) {
        const point = editor.getScenePoint(event);
        const { start, preview, type } = shapeState;
        const left = Math.min(start.x, point.x);
        const top = Math.min(start.y, point.y);
        const width = Math.max(1, Math.abs(point.x - start.x));
        const height = Math.max(1, Math.abs(point.y - start.y));
        if (type === "rect") preview.set({ left, top, width, height });
        else preview.set({ left, top, rx: width / 2, ry: height / 2 });
        preview.setCoords();
        editor.requestRenderAll();
      }
    };
    const handleMouseUp = (options) => {
      const event = options?.e || options;
      if (panState) {
        panState = null;
        editor.selection = isSelectionTool(toolRef.current);
        editor.defaultCursor =
          toolRef.current === "hand" ? "grab" : ["arrow", "rect", "ellipse", "brush", "text"].includes(toolRef.current) ? "crosshair" : "default";
        editor.setCursor(editor.defaultCursor);
        persist();
        return;
      }
      if (shapeState) {
        const point = editor.getScenePoint(event);
        const { start, preview, type } = shapeState;
        shapeState = null;
        editor.remove(preview);
        const width = Math.abs(point.x - start.x);
        const height = Math.abs(point.y - start.y);
        if (width >= 12 && height >= 12) {
          const shape = type === "rect" ? createAnnotationRect(start, point, annotationColorRef.current) : createAnnotationEllipse(start, point, annotationColorRef.current);
          editor.add(shape);
          editor.setActiveObject(shape);
        }
        batchRef.current = false;
        editor.requestRenderAll();
        commitRef.current();
        return;
      }
      if (!arrowState) return;
      const point = editor.getScenePoint(event);
      const { start, preview } = arrowState;
      arrowState = null;
      editor.remove(preview);
      const distance = Math.hypot(point.x - start.x, point.y - start.y);
      if (distance >= 12) {
        const arrow = createArrow(start, point, annotationColorRef.current);
        editor.add(arrow);
        editor.setActiveObject(arrow);
      }
      batchRef.current = false;
      editor.requestRenderAll();
      commitRef.current();
    };
    const handleKeyDown = (event) => {
      const target = event.target;
      if (target?.closest?.("dialog[open]")) return;
      const isEditing =
        target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target?.isContentEditable;
      if ((event.ctrlKey || event.metaKey) && !isEditing && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redoRef.current();
        else undoRef.current();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !isEditing && event.key.toLowerCase() === "y") {
        event.preventDefault();
        redoRef.current();
        return;
      }
      if (event.key === "Escape") {
        editor.discardActiveObject();
        setTool("select");
        toolRef.current = "select";
        editor.multiSelect = false;
        editor.selection = true;
        editor.skipTargetFind = false;
        editor.defaultCursor = "default";
        editor.requestRenderAll();
      }
      if (!isEditing && (event.key === "Delete" || event.key === "Backspace")) {
        const active = editor.getActiveObjects();
        if (!active.length) return;
        event.preventDefault();
        editor.discardActiveObject();
        editor.remove(...active);
        editor.requestRenderAll();
        commitRef.current();
      }
    };
    const resizeObserver = new ResizeObserver(() => {
      const width = Math.max(320, host.clientWidth);
      const height = Math.max(420, host.clientHeight);
      if (width === editor.getWidth() && height === editor.getHeight()) return;
      editor.setDimensions({ width, height });
      editor.requestRenderAll();
    });

    editor.on("selection:created", handleSelectionChange);
    editor.on("selection:updated", handleSelectionChange);
    editor.on("selection:cleared", handleSelectionChange);
    editor.on("object:added", commitObjectChange);
    editor.on("object:modified", commitObjectChange);
    editor.on("object:removed", commitObjectChange);
    editor.on("text:changed", commitObjectChange);
    editor.on("mouse:wheel", handleMouseWheel);
    editor.on("mouse:down", handleMouseDown);
    editor.on("mouse:move", handleMouseMove);
    const updateBrushPreview = (event) => {
      if (!brushState || toolRef.current !== "brush") return;
      const point = editor.getScenePoint(event);
      const previous = brushState.points[brushState.points.length - 1];
      if (previous && Math.hypot(point.x - previous.x, point.y - previous.y) < 1) return;
      brushState.points.push(point);
      if (brushState.preview) editor.remove(brushState.preview);
      brushState.preview = createAnnotationBrush(brushState.points, brushState.color, brushState.width);
      if (brushState.preview) {
        brushState.preview.set({ selectable: false, evented: false, excludeFromExport: true });
        editor.add(brushState.preview);
      }
      editor.requestRenderAll();
    };
    const finishBrush = (event) => {
      if (!brushState) return;
      const point = event ? editor.getScenePoint(event) : brushState.points[brushState.points.length - 1];
      const { points, preview, color, width } = brushState;
      brushState = null;
      if (preview) editor.remove(preview);
      if (points.length > 1) {
        const last = points[points.length - 1];
        if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= 1) points.push(point);
        const brush = createAnnotationBrush(points, color, width);
        if (brush) {
          editor.add(brush);
          editor.setActiveObject(brush);
        }
      }
      batchRef.current = false;
      editor.requestRenderAll();
      commitRef.current();
    };
    const handleBrushPointerDown = (event) => {
      if (toolRef.current !== "brush" || event.button !== 0) return;
      event.preventDefault();
      editor.upperCanvasEl.setPointerCapture?.(event.pointerId);
      brushState = {
        points: [editor.getScenePoint(event)],
        preview: null,
        color: annotationColorRef.current,
        width: brushWidthRef.current,
      };
      batchRef.current = true;
      editor.requestRenderAll();
    };
    const handleBrushPointerMove = (event) => {
      if (!brushState || toolRef.current !== "brush" || (event.buttons & 1) !== 1) return;
      event.preventDefault();
      updateBrushPreview(event);
    };
    const handleBrushPointerUp = (event) => {
      if (!brushState) return;
      event.preventDefault();
      editor.upperCanvasEl.releasePointerCapture?.(event.pointerId);
      finishBrush(event);
    };

    editor.on("mouse:up", handleMouseUp);
    editor.upperCanvasEl.addEventListener("pointerdown", handleBrushPointerDown);
    editor.upperCanvasEl.addEventListener("pointermove", handleBrushPointerMove);
    editor.upperCanvasEl.addEventListener("pointerup", handleBrushPointerUp);
    editor.upperCanvasEl.addEventListener("pointercancel", handleBrushPointerUp);
    window.addEventListener("mouseup", handleMouseUp);
    window.addEventListener("keydown", handleKeyDown);
    resizeObserver.observe(host);
    setCanvas(editor);

    readStoredScene()
      .then(async (stored) => {
        if (disposed) return;
        if (stored?.canvas) {
          restoringRef.current = true;
          await restoreDrawing(stored.canvas, { signal: restoreController.signal });
          if (disposed) return;
          if (stored.viewportTransform?.length === 6) editor.setViewportTransform(stored.viewportTransform);
          restoringRef.current = false;
          editor.requestRenderAll();
        }
        const scene = snapshot();
        history.push({ scene, serialized: JSON.stringify(scene.canvas) });
        historyIndex = 0;
        updateHistoryState();
        syncSelection();
        syncZoom();
        setCanvasReady(true);
        setStatus({ type: "saved", message: "已保存到当前浏览器" });
      })
      .catch((error) => {
        if (disposed || restoreController.signal.aborted) return;
        console.error("Failed to restore Fabric canvas", error);
        restoringRef.current = false;
        const scene = snapshot();
        history.push({ scene, serialized: JSON.stringify(scene.canvas) });
        historyIndex = 0;
        updateHistoryState();
        setCanvasReady(true);
        setStatus({ type: "error", message: "旧画布读取失败，已创建新画布" });
      });

    return () => {
      disposed = true;
      restoreController.abort();
      window.clearTimeout(commitTimer);
      window.clearTimeout(persistTimer);
      resizeObserver.disconnect();
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("mouseup", handleMouseUp);
      editor.upperCanvasEl.removeEventListener("pointerdown", handleBrushPointerDown);
      editor.upperCanvasEl.removeEventListener("pointermove", handleBrushPointerMove);
      editor.upperCanvasEl.removeEventListener("pointerup", handleBrushPointerUp);
      editor.upperCanvasEl.removeEventListener("pointercancel", handleBrushPointerUp);
      editor.dispose();
    };
  }, []);

  const activateTool = useCallback(
    (requestedTool) => {
      if (!canvas || isBusy) return;
      const nextTool = requestedTool === "multi" && toolRef.current === "multi" ? "select" : requestedTool;
      const keepSelection = isSelectionTool(toolRef.current) && isSelectionTool(nextTool);
      toolRef.current = nextTool;
      setTool(nextTool);
      if (!keepSelection) canvas.discardActiveObject();
      canvas.multiSelect = nextTool === "multi";
      canvas.selection = isSelectionTool(nextTool);
      canvas.skipTargetFind = !canvas.selection;
      canvas.defaultCursor =
        nextTool === "hand" ? "grab" : ["arrow", "rect", "ellipse", "brush", "text"].includes(nextTool) ? "crosshair" : "default";
      canvas.setCursor(canvas.defaultCursor);
      canvas.requestRenderAll();
    },
    [canvas, isBusy],
  );

  const setPrimaryImage = (image) => {
    if (!canvas || isBusy) return;
    const before=selectionSnapshot(canvas).images.map(i=>i.raw);
    canvas.setPrimaryImage(image.raw);
    const after=selectionSnapshot(canvas).images.map(i=>i.raw);
    setDrafts(prev=>({...prev,[workflow]:remapNumbers(prev[workflow]||"",before,after)}));
    setAiError(null);
  };

  const addFiles = useCallback(
    async (files, point, columns, appendReference = false) => {
      if (!canvas || !files.length) return [];
      setBusy(true);
      setStatus({ type: "loading", message: "正在解析并渲染图片" });
      let objects = [];
      try {
        // Keep only one phone photo decoder active at a time.
        for (const file of files) {
          const image = await canvasImportFile(file);
          const object=await createImageObject(image,{source:"local"});
          if(fileLink(file))object.posterflowAsset=fileLink(file);
          objects.push(object);
        }
        if (canvas.disposed || canvas.destroyed) return [];
        // A web reference joins the selection after the main image and any earlier references.
        const prior = appendReference && selectionSnapshot(canvas).image ? canvas.getActiveObjects() : [];
        const center = point || canvasCenter(canvas);
        if (prior.length) {
          const group = unionBounds(prior);
          const box = {x:group.x + group.w + 40, y:group.y, w:objects[0].getScaledWidth(), h:objects[0].getScaledHeight()};
          for (const occupied of canvas.getObjects().map(objectBounds).sort((a,b)=>a.x-b.x)) {
            if (boxesOverlap(box, occupied)) box.x = occupied.x + occupied.w + 40;
          }
          center.x = box.x + box.w / 2;
          center.y = box.y + box.h / 2;
        }
        const grid = Number.isInteger(columns) && columns > 0 && columns <= objects.length;
        const cols = grid ? columns : objects.length;
        const widths = Array(cols).fill(0);
        const heights = Array(Math.ceil(objects.length / cols)).fill(0);
        objects.forEach((object, index) => {
          const col = index % cols, row = Math.floor(index / cols);
          widths[col] = Math.max(widths[col], grid ? object.width : object.getScaledWidth());
          heights[row] = Math.max(heights[row], grid ? object.height : object.getScaledHeight());
        });
        // Give every tile the same scale so custom cut lines align. Keep even
        // large grids inside the zoom range on small screens.
        const sum = sizes => sizes.reduce((total, size) => total + size, 0);
        const fullWidth = sum(widths), fullHeight = sum(heights);
        const scale = grid ? Math.min(
          ...objects.map(object => object.scaleX),
          canvas.getWidth() * 4 / fullWidth,
          canvas.getHeight() * 4 / fullHeight,
        ) : 1;
        const gap = grid ? Math.min(36, Math.max(2, Math.min(fullWidth / cols, fullHeight / heights.length) * scale * 0.05)) : 36;
        function centers(sizes, midpoint) {
          let cursor = midpoint - (sum(sizes) * scale + gap * (sizes.length - 1)) / 2;
          return sizes.map(size => {
            const position = cursor + size * scale / 2;
            cursor += size * scale + gap;
            return position;
          });
        }
        const xs = centers(widths, center.x), ys = centers(heights, center.y);
        batchRef.current = true;
        objects.forEach((object, index) => {
          if (grid) object.set({ scaleX: scale, scaleY: scale });
          object.set({
            left: xs[index % cols] - object.getScaledWidth() / 2,
            top: ys[Math.floor(index / cols)] - object.getScaledHeight() / 2,
          });
          object.setCoords();
        });
        canvas.add(...objects);
        batchRef.current = false;
        const selected = [...prior, ...objects];
        if (prior.length) canvas.discardActiveObject();
        if (selected.length === 1) canvas.setActiveObject(selected[0]);
        else canvas.setActiveObject(new ActiveSelection(selected, { canvas }));
        canvas.requestRenderAll();
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const rendered = objects.every(
          (object) =>
            object.canvas === canvas &&
            canvas.getObjects().includes(object) &&
            object.getElement()?.naturalWidth > 0 &&
            object.getElement()?.naturalHeight > 0,
        );
        if (!rendered) throw new Error("图片对象已创建，但浏览器没有完成像素渲染");
        if (grid) {
          // The floating AI panel and drawing tools would cover the outer
          // columns if we fitted to the entire canvas.
          setAiPanelOpen(false);
          const tools = canvasHostRef.current?.nextElementSibling;
          const left = tools ? tools.offsetLeft + tools.offsetWidth : 0;
          const width = canvas.getWidth(), height = canvas.getHeight();
          const bounds = unionBounds(objects);
          const zoom = Math.max(0.08, Math.min(2.5, (width - left - 40) / bounds.w, (height - 120) / bounds.h));
          canvas.setViewportTransform([
            zoom, 0, 0, zoom,
            (width + left) / 2 - (bounds.x + bounds.w / 2) * zoom,
            height / 2 - (bounds.y + bounds.h / 2) * zoom,
          ]);
          setZoom(Math.round(zoom * 100));
          canvas.requestRenderAll();
        } else fitObjects(canvas, selected);
        commitRef.current();
        setSelection(selectionSnapshot(canvas));
        setStatus({ type: "saved", message: "已加入 " + objects.length + " 张图片" });
        onNotice?.("已加入画布：" + objects.length + " 张图片");
        return objects;
      } catch (error) {
        // Do not leave newly inserted objects behind if pixel rendering failed:
        // retrying this batch must not duplicate them or remove prior content.
        batchRef.current = true;
        if (!canvas.disposed && !canvas.destroyed) {
          const inserted = objects.filter(object => canvas.getObjects().includes(object));
          if (inserted.length) canvas.remove(...inserted);
          canvas.requestRenderAll();
          setSelection(selectionSnapshot(canvas));
        }
        batchRef.current = false;
        console.error("Failed to add Fabric canvas files", error);
        setStatus({ type: "error", message: "图片导入失败" });
        onNotice?.("图片导入失败：" + (error.message || "无法读取本地文件"));
        return [];
      } finally {
        setBusy(false);
      }
    },
    [canvas, onNotice],
  );

  const fetchGeneratedFile = useCallback(async (filename, { forceRefresh = false } = {}) => {
    const blob = await fetchImageBlob(filename, { authenticated, headers: authHeaders, forceRefresh });
    return new File([blob], imageFilename(filename, blob.type), { type: blob.type || "image/png" });
  }, [authHeaders, authenticated]);

  const addGeneratedImages = useCallback(
    async (filenames, { forceRefresh = false } = {}) => {
      if (!canvas || !filenames.length || generatedImportLockRef.current) return [];
      const names = [...new Set(filenames)];
      const requested = new Set(names);
      const version = generatedImportVersionRef.current;
      generatedImportLockRef.current = true;
      setImportingGenerated(true);
      setStatus({ type: "loading", message: "正在读取生成图片" });
      try {
        const results = await Promise.allSettled(names.map(name => fetchGeneratedFile(name, { forceRefresh })));
        if (version !== generatedImportVersionRef.current || canvas.disposed || canvas.destroyed) return [];
        const failures = results.flatMap((result, index) => result.status === "rejected"
          ? [{ filename: names[index], reason: result.reason?.message || "原图暂时无法读取，请重试。" }] : []);
        const readable = results.flatMap((result, index) => result.status === "fulfilled"
          ? [{ filename: names[index], file: result.value }] : []);
        const objects = readable.length ? await addFiles(readable.map(item => item.file)) : [];
        if (version !== generatedImportVersionRef.current) return objects;
        if (objects.length !== readable.length) {
          failures.push(...readable.map(item => ({ filename: item.filename, reason: "图片未完成解码或渲染，请重试导入。" })));
        }
        setFailedImports(previous => [...previous.filter(item => !requested.has(item.filename)), ...failures].slice(-100));
        if (failures.length) {
          setStatus({ type: "error", message: `${failures.length} 张图片未加入画布，可重试` });
          onNotice?.(objects.length ? `已加入 ${objects.length} 张图片，另有 ${failures.length} 张可重试` : "原图读取失败，可在画布上方重试，不会重新生图或扣积分。");
        }
        return objects;
      } finally {
        generatedImportLockRef.current = false;
        setImportingGenerated(false);
      }
    },
    [addFiles, canvas, fetchGeneratedFile, onNotice],
  );

  useEffect(() => {
    if (!canvasReady || isBusy || generatedImportLockRef.current || !pendingImport?.id || handledImportsRef.current.has(pendingImport.id)) return;
    handledImportsRef.current.add(pendingImport.id);
    const importing = pendingImport.files?.length ? addFiles(pendingImport.files, undefined, pendingImport.columns) : addGeneratedImages(pendingImport.filenames || []);
    importing.then(objects => {
      if (pendingImport.redraw && objects?.length) {
        setWorkflow("redraw");
        setAiError(null);
        setAiPanelOpen(true);
      }
    }).finally(() => onImportHandled?.(pendingImport.id));
  }, [addFiles, addGeneratedImages, canvasReady, isBusy, onImportHandled, pendingImport]);

  const handleFileChange = async (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    await addFiles(files);
  };

  const handleExport = async () => {
    if (!canvas) return;
    const selected = canvas.getActiveObjects();
    const objects = selected.length ? selected : canvas.getObjects().filter((object) => !object.excludeFromExport);
    if (!objects.length) {
      setStatus({ type: "error", message: "画布中没有可导出的内容" });
      return;
    }
    setBusy(true);
    setStatus({ type: "loading", message: "正在导出 PNG" });
    try {
      const blob = await exportObjects(canvas, objects, 0);
      downloadBlob(blob, selected.length ? "posterflow-selection.png" : "posterflow-canvas.png");
      setStatus({ type: "saved", message: selected.length ? "选区已导出" : "画布已导出" });
    } catch (error) {
      console.error("Failed to export Fabric canvas", error);
      setStatus({ type: "error", message: "画布导出失败" });
    } finally {
      setBusy(false);
    }
  };

  const handleClear = () => {
    if (!canvas || !canvas.getObjects().length) return;
    if (!window.confirm("确定清空当前画布吗？清空后仍可立即使用撤销恢复。")) return;
    batchRef.current = true;
    canvas.discardActiveObject();
    canvas.remove(...canvas.getObjects());
    batchRef.current = false;
    canvas.requestRenderAll();
    commitRef.current();
    setSelection(selectionSnapshot(canvas));
    setStatus({ type: "saved", message: "画布已清空" });
  };

  const createAiFrame = () => {
    if (!canvas || isBusy) return;
    const ratio = frameRatios[ratioKey];
    const center = canvasCenter(canvas);
    const frame = new Rect({
      left: center.x - ratio.displayWidth / 2,
      top: center.y - ratio.displayHeight / 2,
      width: ratio.displayWidth,
      height: ratio.displayHeight,
      fill: "rgba(79,140,255,0.08)",
      stroke: "#4f8cff",
      strokeWidth: 3,
      strokeDashArray: [14, 10],
      cornerColor: "#4f8cff",
      cornerStrokeColor: "#ffffff",
      borderColor: "#4f8cff",
      transparentCorners: false,
      cornerSize: 12,
    });
    markObject(frame, "ai-frame", {
      posterflowRatioKey: ratioKey,
      posterflowRatioLabel: ratio.label,
      posterflowTargetWidth: ratio.width,
      posterflowTargetHeight: ratio.height,
    });
    canvas.add(frame);
    canvas.setActiveObject(frame);
    fitObjects(canvas, [frame], 120);
    commitRef.current();
    setWorkflow("frame");
    setAiPanelOpen(true);
    setAiError(null);
    setSelection(selectionSnapshot(canvas));
    setStatus({ type: "saved", message: "已新建 " + ratio.label + " AI 图片框" });
  };

  const placeGeneratedImages = useCallback(
    async (results, target, targetWorkflow) => {
      if (!canvas) throw new Error("画布尚未就绪");
      // Prepare the entire batch before replacing the holder, so a failed read can be retried safely.
      const images = await Promise.all(results.map(async ({ filename }) =>
        createImageObject(await fetchGeneratedFile(filename), { generated: true })));
      const source = target.raw;
      if (!source || !canvas.getObjects().includes(source)) throw new Error("目标对象已不在画布中");
      const sourceBounds = objectBounds(source);
      const frame = targetWorkflow === "frame";
      const occupied = canvas.getObjects().filter(object => object !== source).map(objectBounds);
      images.forEach((image, index) => {
        const x = sourceBounds.x + ((frame ? 0 : 1) + index % 2) * (sourceBounds.w + 40);
        const y = sourceBounds.y + Math.floor(index / 2) * (sourceBounds.h + 40);
        const box = { ...sourceBounds, x, y };
        if (!frame || index > 0) {
          for (const bounds of occupied.sort((a, b) => a.x - b.x)) {
            if (boxesOverlap(box, bounds)) box.x = bounds.x + bounds.w + 40;
          }
        }
        if (images.length > 1) {
          const scale = Math.min(box.w / image.width, box.h / image.height);
          box.x += (box.w - image.width * scale) / 2;
          box.y += (box.h - image.height * scale) / 2;
          box.w = image.width * scale;
          box.h = image.height * scale;
        }
        occupied.push(box);
        setObjectBounds(image, box);
        image.posterflowMeta = {
          ...image.posterflowMeta,
          ...(frame ? { posterflowGeneratedForAiImageHolder: target.id } :
            { posterflowGeneratedFromCanvasEdit: true, posterflowCanvasSourceShapeId: target.id }),
        };
      });
      batchRef.current = true;
      try {
        canvas.add(...images);
        if (frame) canvas.remove(source);
      } finally {
        batchRef.current = false;
      }
      canvas.setActiveObject(images[0]);
      canvas.requestRenderAll();
      fitObjects(canvas, frame ? images : [source, ...images], 90);
      commitRef.current();
      setSelection(selectionSnapshot(canvas));
    },
    [canvas, fetchGeneratedFile],
  );

  // Preview and submit use the same export policy and reference capacity.
  const prepareRedrawReferences = async (currentSelection) => {
    const problem = canvasReferenceError(imageModel, currentSelection.imageCount, currentSelection.annotationCount, currentSelection.objects);
    if (problem) throw new Error(problem);
    const target = currentSelection.image;
    const selectedImages = [target, ...currentSelection.images.filter(item => item.raw !== target.raw)];
    const annotations = currentSelection.objects.filter(object => ANNOTATION_TYPES.has(object.posterflowType));
    const needsMask = canvasEditCapability(imageModel).mask && annotations.some(isMaskAnnotation);
    const cleanReferences = [];
    // Export temporarily changes Fabric visibility/selection. Serialize exports
    // so one image cannot restore another export's temporary scene state.
    for (const [index, item] of selectedImages.entries()) {
      cleanReferences.push(await exportObjects(canvas, [item.raw], 0, REFERENCE_EXPORT_MAX_EDGE,
        CLEAN_REFERENCE_MAX_BYTES, needsMask && index === 0));
    }
    const regionEdit = canvasEditCapability(imageModel).kind === "region";
    const selectionRegions = regionEdit ? canvasSelectionRegions(target.raw, annotations) : null;
    const annotationReference = currentSelection.annotationCount && !regionEdit
      ? await exportObjects(canvas, currentSelection.objects, 24, REFERENCE_EXPORT_MAX_EDGE, ANNOTATED_REFERENCE_MAX_BYTES)
      : null;
    const maskBlob = needsMask ? await exportCanvasEditMask(target.raw, annotations, cleanReferences[0]) : null;
    return { selectedImages, cleanReferences, annotationReference, maskBlob, selectionRegions };
  };

  const handleAiGenerate = async () => {
    const pause = pausedModelMessage(imageModel, billingMode);
    if (pause) { onNotice?.(pause); return; }
    if (billingMode === "platform" && !authenticated) {
      onAuthRequired?.();
      return;
    }
    if (!canvas || !providerConfigured || aiBusy) return;
    if (canvasEditCapability(imageModel).kind === "disabled") {
      setAiError({ message: "当前模型未开放无限画布", detail: "请切换支持局部编辑的模型，画布内容已保留。" });
      return;
    }
    const currentSelection = selectionSnapshot(canvas);
    const referenceProblem = workflow !== "frame" && canvasReferenceError(imageModel, currentSelection.imageCount, currentSelection.annotationCount, currentSelection.objects);
    if (referenceProblem) {
      setAiError({ message: "当前选择无法用于重绘", detail: referenceProblem });
      return;
    }
    const manualPrompt = drafts[workflow].trim();
    const hasAnnotationInstructions = currentSelection.annotationTexts.length > 0;
    let prompt = manualPrompt || (hasAnnotationInstructions ? "按照画布标注逐项修改" : "");
    if (!prompt) {
      setAiError({
        message: workflow === "frame" ? "请输入生成提示词" : "缺少有效修改要求",
        detail: workflow === "frame" ? "请描述需要生成的完整画面。" : "请输入修改要求，或同时选择带文字的画布标注。",
      });
      return;
    }
    const target = workflow === "frame" ? currentSelection.holder : currentSelection.image;
    if (!target) {
      setAiError({
        message: workflow === "frame" ? "请选择一个 AI 图片框" : "请选择一张画布图片",
        detail: workflow === "frame" ? "可以先新建图框，再输入提示词生成。" : "可同时选择多张图片，按选择顺序作为 @图1、@图2……参考素材。",
      });
      return;
    }

    const frameKey = target.meta?.posterflowRatioKey;
    const extendedFrame = Object.hasOwn(NANO3_FRAME_RATIOS, frameKey) && !Object.hasOwn(CANVAS_FRAME_RATIOS, frameKey);
    if (workflow === "frame" && extendedFrame && apimartImageModel(imageModel) && !imageRatioKeys(imageModel, undefined, mjSettings).includes(frameKey)) {
      setAiError({ message: "当前模型无法使用这个图框比例", detail: imageModel === MIDJOURNEY_V9 ? "请关闭高清，或新建 1:4 至 4:1 范围内的图框。" : "请按当前模型可选的比例新建图框，或切换回 Nano Banana 3。" });
      return;
    }
    setAiBusy(true);
    setAiError(null);
    setStatus({ type: "loading", message: workflow === "frame" ? "正在生成图框内容" : "正在生成重绘版本" });
    let temporaryReferencePaths = [];
    let requestId = "";
    let generationRequestStarted = false;
    let resultMetadata;
    try {
      let endpoint = "/api/generate";
      let body;
      if (workflow === "frame") {
        const copies = await reviewPromptCopies([{key:"prompt", label:"图框提示词", value:prompt}]);
        if (!copies || canvas.disposed || canvas.destroyed) {setStatus({type:"saved", message:"已取消发送，保留原稿"}); return;}
        prompt = copies.prompt ?? prompt;
        const ratio =
          NANO3_FRAME_RATIOS[target.meta?.posterflowRatioKey] ||
          { width: target.props.w, height: target.props.h };
        body = {
          prompt,
          canvas_workflow: "frame",
          ...canvasGenerationSize(imageModel, Number(target.meta?.posterflowTargetWidth) || ratio.width,
            Number(target.meta?.posterflowTargetHeight) || ratio.height, target.meta?.posterflowRatioKey),
          quality: "auto",
          ...(billingMode === "platform" ? { platform_model: platformModel } : {}),
          count: 1,
        };
      } else {
        endpoint = "/api/modify";
        const problem=numberProblem(drafts[workflow],currentSelection.imageCount);
        if(problem)throw new Error(problem);
        const { selectedImages, cleanReferences, annotationReference, maskBlob, selectionRegions } = await prepareRedrawReferences(currentSelection);
        const referenceEntries = cleanReferences.map((blob, index) => ({
          blob,
          name: `canvas-reference-${index + 1}.png`,
          preservePixels: Boolean(maskBlob) && index === 0,
        }));
        if (annotationReference) referenceEntries.push({ blob: annotationReference, name: "canvas-annotation.png" });
        const annotationList = currentSelection.annotationTexts
          .map((textValue, index) => String(index + 1) + ". " + textValue)
          .join("\n");
        const editPrompt = isMidjourney(imageModel) && (imageModel === MIDJOURNEY_V9 || mjSettings.mj_action==="imagine") ? [
          "参考输入图的主体与构图，按以下要求创作新的画面。",
          manualPrompt, annotationList,
          annotationReference && "最后一张图是标注说明，勿将标记和说明文字画入画面。",
        ].filter(Boolean).join("\n") : [
          "执行局部图片编辑，不要重新创作一张不同风格的图片。",
          ...(apimartImageModel(imageModel)?.interactiveEdit ? ["主图待编辑区域的归一化坐标（0–1000）：" + (interactiveEditInstructions(target.raw, currentSelection.objects) || "以最后一张标注说明图及用户文字为准。") ] : []),
          "前" + selectedImages.length + "张输入图按顺序对应用户提示词中的 @图1 至 @图" + selectedImages.length + "；如果存在最后一张标注说明图，它只用于理解修改位置，不参与 @引用。请综合这些参考图完成合成与编辑。",
          "输入图1是主要目标图，严格保留它的画风、人物身份、脸部、姿势、构图、背景、光影、配色和宽高比例。",
          annotationReference
            ? "最后一张输入图是标注说明图，只用于定位和理解箭头、框线、画笔与文字。它不参与 @图引用；请根据标注准确定位修改目标，不要把标注痕迹画进结果。"
            : "仅根据用户要求修改必要区域，不要改变无关内容。",
          manualPrompt ? "用户补充要求：" + manualPrompt : "用户没有补充文字要求，以标注文字清单为准。",
          annotationList ? "必须逐条执行以下标注文字：\n" + annotationList : "没有可提取的标注文字，请结合标注图和用户补充要求判断修改位置。",
          "请根据用户要求自行判断需要修改的范围。未被要求修改的区域尽量保持原始构图、风格、主体身份和背景关系。",
          "输出一张与输入图1同画风、同构图的干净成图，不要输出对比图、说明文字、箭头、边框或编辑器界面。",
        ].join("\n");
        const copies = await reviewPromptCopies([{key:"prompt", label:"重绘提示词（含标注与编辑要求）", value:editPrompt}]);
        if (!copies || canvas.disposed || canvas.destroyed) {setStatus({type:"saved", message:"已取消发送，保留原稿"}); return;}
        if (copies.prompt) {
          const issue = numberProblem(copies.prompt, currentSelection.imageCount);
          if (issue) throw new Error(issue);
          prompt = copies.prompt;
        }
        setStatus({ type: "loading", message: "正在上传画布参考图" });
        const onUploadProgress = upload => setStatus({ type: "loading", message: upload.label, upload });
        temporaryReferencePaths = await uploadReferenceBlobs(referenceEntries, {
          model: imageModel,
          headers: referenceUploadHeaders,
          onUploadProgress,
        });
        const imageReferencePaths = [...temporaryReferencePaths];
        let maskStoragePath = null;
        if (maskBlob) {
          const maskPaths = await uploadReferenceBlobs(
            [{ blob: maskBlob, name: "canvas-mask.png", preservePixels: true }],
            { headers: referenceUploadHeaders, onUploadProgress },
          );
          maskStoragePath = maskPaths[0] || null;
          if (maskStoragePath) temporaryReferencePaths.push(maskStoragePath);
        }
        setStatus({ type: "loading", message: "素材已上传，正在提交重绘" });
        body = {
          prompt: copies.prompt ?? editPrompt,
          canvas_workflow: "redraw",
          ...canvasReferencePayload(imageReferencePaths, maskStoragePath),
          ...(selectionRegions ? { operation: "region_edit", selection_regions: selectionRegions } : {}),
          ...canvasGenerationSize(imageModel, target.props.w, target.props.h),
          quality: "auto",
          ...(billingMode === "platform" ? { platform_model: platformModel } : {}),
        };
      }

      if (isMidjourney(imageModel)) {
        delete body.quality;
        Object.assign(body, midjourneyFields(imageModel, workflow === "frame" ? { ...mjSettings, mj_action: "imagine" } : mjSettings,
          body.reference_storage_paths?.length || 0));
      }
      requestId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      body.request_id = requestId;
      generationRequestStarted = true;
      if (!authenticated) rememberGuestPrompt(body.prompt, requestId);
      const spec = imageResolutionSpec(requestImageModel(body, providerHeaders));
      const imageGenerationVersion = generatedImportVersionRef.current;
      if (spec && !spec.automaticResolution) body.resolution = spec.resolutions.includes(imageResolution) ? imageResolution : spec.resolutions[0];
      resultMetadata = {requestId, model: imageModel, billingMode, parameters: workParameters(body), createdAt: Date.now()};
      const response = await imageGenerationFetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Request-Id": requestId, ...providerHeaders },
        body: JSON.stringify(body),
      });
      const data = await readApiResponse(response);
      if (spec && imageGenerationVersion !== generatedImportVersionRef.current) return;
      if (!response.ok || data.error) {
        acceptPauseResponse(imageModel, billingMode, data);
        setAiError(apiError(data, workflow === "frame" ? "图框生成失败" : "画布重绘失败"));
        setStatus({ type: "error", message: workflow === "frame" ? "图框生成失败" : "画布重绘失败" });
        await onAccountRefresh?.();
        return;
      }
      if (!data.images?.[0]?.filename) throw new Error("生成响应没有返回图片");
      onCanvasGenerated?.({ ...resultMetadata, image: data.images[0], images: data.images, prompt });
      await placeGeneratedImages(data.images, target, workflow);
      setStatus({ type: "saved", message: workflow === "frame" ? "图框内容已生成" : "重绘版本已放到原图右侧" });
      onNotice?.(workflow === "frame" ? "AI 图片框已替换为生成结果" : "重绘版本已生成并保留原图");
      await onAccountRefresh?.();
    } catch (error) {
      let finalError = error;
      if (generationRequestStarted && billingMode === "platform") {
        const recovered = await recoverGeneration(requestId, { headers: authHeaders });
        const recoveredImage = recovered?.images?.[0];
        if (recoveredImage?.filename) {
          try {
            onCanvasGenerated?.({ ...resultMetadata, image: recoveredImage, images: recovered.images, prompt });
            await placeGeneratedImages(recovered.images, target, workflow);
            setStatus({ type: "saved", message: workflow === "frame" ? "图框内容已恢复" : "重绘版本已恢复并放到原图右侧" });
            onNotice?.("生成已完成，结果已恢复到画布");
            await onAccountRefresh?.();
            return;
          } catch (recoveryError) {
            finalError = recoveryError;
          }
        }
      }
      const referenceFailure = !generationRequestStarted &&
        (finalError?.phase === "reference_upload" || finalError?.code?.startsWith("REFERENCE_"));
      const message = referenceFailure ? "画布参考图上传未完成，尚未提交生图" : "画布 AI 生成失败";
      const explanation = finalError?.detail || finalError?.message || "浏览器未能完成服务请求或结果插入。";
      const detail = referenceFailure ? [explanation, imageDiagnosticText(finalError.diagnostic)].filter(Boolean).join(" ") : explanation;
      if (!referenceFailure) console.error("Fabric canvas AI generation failed", finalError);
      setAiError({ message, detail });
      setStatus({ type: "error", message });
      if (billingMode === "platform" && generationRequestStarted) await onAccountRefresh?.();
    } finally {
      await cleanupReferencePaths(temporaryReferencePaths, referenceUploadHeaders);
      setAiBusy(false);
    }
  };

  const handlePreviewReferences = async () => {
    if (!canvas || previewBusy || aiBusy) return;
    const currentSelection = selectionSnapshot(canvas);
    if (!currentSelection.image) {
      setAiError({ message: "请选择画布图片", detail: "可同时选择多张图片，按选择顺序作为参考素材。" });
      return;
    }
    setPreviewBusy(true);
    setAiError(null);
    previewReturnFocusRef.current = document.activeElement;
    setStatus({ type: "loading", message: "正在准备重绘检查" });
    try {
      const { cleanReferences, annotationReference: annotationBlob } = await prepareRedrawReferences(currentSelection);
      setReferencePreview({
        referenceItems: cleanReferences.map((blob, index) => ({
          url: URL.createObjectURL(blob),
          bytes: blob.size,
          label: index === 0 ? "主要画面" : "参考素材",
        })),
        annotationUrl: annotationBlob ? URL.createObjectURL(annotationBlob) : "",
        annotationBytes: annotationBlob?.size || 0,
        annotationCount: currentSelection.annotationCount,
        annotationTexts: currentSelection.annotationTexts,
        annotationSource: currentSelection.annotationSource,
      });
      setStatus({ type: "saved", message: "重绘参考图已准备" });
    } catch (error) {
      console.error("Failed to preview Fabric redraw references", error);
      setAiError({ message: "参考图检查失败", detail: error.message || "浏览器无法导出当前画布选区。" });
      setStatus({ type: "error", message: "参考图检查失败" });
    } finally {
      setPreviewBusy(false);
    }
  };

  const statusIcon =
    status.type === "loading" ? (
      <Loader2 size={14} className="animate-spin-soft text-accent" />
    ) : status.type === "error" ? (
      <TriangleAlert size={14} className="text-error" />
    ) : (
      <CheckCircle2 size={14} className="text-mint" />
    );

  const toolButtons = [
    { id: "select", label: "选择", icon: MousePointer2 },
    { id: "multi", label: "多选", icon: SquareDashedMousePointer },
    { id: "hand", label: "平移", icon: Hand },
    { id: "arrow", label: "红色箭头", icon: ArrowUpRight },
    { id: "rect", label: "矩形框", icon: Square },
    { id: "ellipse", label: "圆形框", icon: Circle },
    { id: "brush", label: "画笔选区", icon: Pencil },
    { id: "text", label: "红色文字", icon: Type },
  ];

  return (
    <section className="flex h-[680px] min-w-0 flex-col bg-bg-primary lg:h-full lg:min-h-0" aria-label="PosterFlow 无限画布">
      <div className="flex min-h-16 flex-shrink-0 items-center gap-3 overflow-x-auto border-b border-border-subtle bg-bg-secondary px-3 py-2 lg:px-4">
        <div className="hidden min-w-0 items-center gap-2 pr-2 sm:flex">
          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md border border-accent/30 bg-accent/12 text-accent">
            <Images size={17} />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-text-primary">默认画布</p>
            <div className="flex items-center gap-1.5 text-xs text-text-muted">
              <HardDrive size={12} />
              本机项目
            </div>
          </div>
        </div>

        <div className="ml-auto flex flex-shrink-0 items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept={REFERENCE_FILE_ACCEPT + ",image/svg+xml,.svg"}
            multiple
            className="hidden"
            onChange={handleFileChange}
          />
          <button
            type="button"
            onClick={() => setAiPanelOpen((open) => !open)}
            disabled={!canvasReady}
            aria-pressed={aiPanelOpen}
            className={
              "inline-flex min-h-11 items-center justify-center gap-2 rounded-md border px-3 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-45 " +
              (aiPanelOpen
                ? "border-accent/45 bg-accent/12 text-accent"
                : "border-border-subtle bg-bg-tertiary text-text-secondary hover:border-border-default hover:bg-bg-elevated hover:text-text-primary")
            }
            title="画布 AI"
          >
            <Sparkles size={16} />
            <span className="hidden sm:inline">画布 AI</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={!canvasReady || isBusy}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-border-subtle bg-bg-tertiary px-3 text-sm text-text-secondary transition hover:border-border-default hover:bg-bg-elevated hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-45"
            title="导入本地图片"
          >
            <FileImage size={16} />
            <span className="hidden md:inline">本地图片</span>
          </button>
          <button
            type="button"
            onClick={() => addGeneratedImages((galleryImages || []).map((image) => image.filename))}
            disabled={!canvasReady || isBusy || !galleryImages?.length}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-border-subtle bg-bg-tertiary px-3 text-sm text-text-secondary transition hover:border-border-default hover:bg-bg-elevated hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-45"
            title="把当前生成结果加入画布"
          >
            <Images size={16} />
            <span className="hidden md:inline">当前结果</span>
            {!!galleryImages?.length && <span className="text-xs text-text-muted">{galleryImages.length}</span>}
          </button>
          <button
            type="button"
            onClick={() => canvas && fitObjects(canvas, canvas.getObjects())}
            disabled={!canvasReady || isBusy || !canvas?.getObjects().length}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border-subtle bg-bg-tertiary text-text-secondary transition hover:border-border-default hover:bg-bg-elevated hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-45"
            aria-label="适应画布内容"
            title="适应画布内容"
          >
            <Focus size={16} />
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={!canvasReady || isBusy}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-accent px-3 text-sm font-medium text-white transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
            title="导出选区或整页 PNG"
          >
            <Download size={16} />
            <span className="hidden sm:inline">导出 PNG</span>
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={!canvasReady || isBusy}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border-subtle bg-bg-tertiary text-text-muted transition hover:border-error/35 hover:bg-error/10 hover:text-error disabled:cursor-not-allowed disabled:opacity-45"
            aria-label="清空画布"
            title="清空画布"
          >
            <Trash2 size={16} />
          </button>
        </div>
      </div>

      {!!failedImports.length && (
        <div role="alert" aria-label="图片导入失败" className="shrink-0 border-b border-gold/30 bg-gold/8 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium text-text-primary">{failedImports.length} 张图片未加入画布</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={!canvasReady || isBusy}
                onClick={() => addGeneratedImages(failedImports.map(item => item.filename), { forceRefresh: true })}
                className="inline-flex min-h-10 items-center gap-2 rounded-md border border-accent/40 bg-accent/10 px-3 text-sm text-accent disabled:cursor-wait disabled:opacity-55">
                {importingGenerated ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}重试导入失败图片
              </button>
              <button type="button" disabled={importingGenerated} onClick={() => setFailedImports([])} className="min-h-10 rounded-md px-2 text-xs text-text-muted disabled:opacity-55">清除提示</button>
            </div>
          </div>
          <p className="mt-1 text-xs leading-5 text-text-muted">成功导入的图片会保留。重试只读取失败图片，不重新生成，不扣积分。</p>
          <ul className="mt-1 max-h-20 space-y-1 overflow-y-auto text-xs leading-5 text-gold">
            {failedImports.map((item, index) => <li key={item.filename} className="break-words" title={item.filename}>图片 {index + 1}：{item.reason}</li>)}
          </ul>
        </div>
      )}

      <div className="iw-infinite-grid relative min-h-0 flex-1 overflow-hidden">
        <div ref={canvasHostRef} className="absolute inset-0 overflow-hidden">
          <canvas ref={canvasElementRef} aria-label="可编辑无限画布" />
        </div>

        <div className="absolute left-3 top-3 z-20 flex max-h-[calc(100%-4rem)] flex-col gap-1 overflow-y-auto rounded-md border border-border-default bg-bg-secondary/95 p-1.5 shadow-xl backdrop-blur [scrollbar-width:thin] [&>*]:shrink-0 max-sm:gap-0.5 max-sm:[&>button]:h-10">
          {toolButtons.map((item) => {
            const Icon = item.icon;
            const active = tool === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => activateTool(item.id)}
                disabled={!canvasReady || isBusy}
                aria-label={item.label}
                aria-pressed={active}
                title={item.id === "multi" ? "多选 · 依次点击添加，再点取消" : item.label}
                className={
                  "flex h-11 w-11 items-center justify-center rounded-md transition disabled:cursor-not-allowed disabled:opacity-45 " +
                  (active ? "bg-accent text-white" : "text-text-secondary hover:bg-bg-elevated hover:text-text-primary")
                }
              >
                <Icon size={19} />
              </button>
            );
          })}
          {(tool === "arrow" || tool === "rect" || tool === "ellipse" || tool === "brush" || tool === "text") && (
            <div className="mt-2 w-36 max-w-[calc(100vw-5rem)] rounded-md border border-border-subtle bg-bg-tertiary p-2">
              <div className="mb-1 text-[10px] font-medium text-text-muted">颜色</div>
              <div className="flex flex-wrap gap-2">
                {ANNOTATION_COLORS.map((color) => <button key={color} type="button" onClick={() => setAnnotationColor(color)} className={`h-5 w-5 rounded-full border ${annotationColor === color ? "ring-2 ring-accent ring-offset-1 ring-offset-bg-tertiary" : "border-white/25"}`} style={{ backgroundColor: color }} aria-label={`选择${color}标注颜色`} />)}
              </div>
              {tool === "brush" && <label className="mt-2 block text-[10px] text-text-muted"><span className="flex items-center justify-between"><span>画笔粗细</span><strong className="font-medium text-text-secondary">{brushWidth}px</strong></span><input type="range" min="4" max="64" step="2" value={brushWidth} onChange={(event) => setBrushWidth(Number(event.target.value))} className="mt-1 w-full accent-accent" aria-label="画笔粗细" /></label>}
            </div>
          )}
          <div className="my-1 h-px bg-border-subtle" />
          <button
            type="button"
            onClick={() => undoRef.current()}
            disabled={!canvasReady || isBusy || !canUndo}
            aria-label="撤销"
            title="撤销"
            className="flex h-11 w-11 items-center justify-center rounded-md text-text-secondary transition hover:bg-bg-elevated hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Undo2 size={19} />
          </button>
          <button
            type="button"
            onClick={() => redoRef.current()}
            disabled={!canvasReady || isBusy || !canRedo}
            aria-label="重做"
            title="重做"
            className="flex h-11 w-11 items-center justify-center rounded-md text-text-secondary transition hover:bg-bg-elevated hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Redo2 size={19} />
          </button>
        </div>

        <div className="pointer-events-none absolute bottom-3 left-3 z-20 rounded-md border border-border-subtle bg-bg-secondary/92 px-3 py-2 text-xs tabular-nums text-text-muted shadow-lg backdrop-blur">
          {zoom}%
        </div>

        {!canvasReady && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-bg-primary/80 backdrop-blur-sm">
            <div className="flex items-center gap-3 text-sm text-text-muted">
              <Loader2 size={18} className="animate-spin-soft text-accent" />
              正在恢复本机画布
            </div>
          </div>
        )}

        {aiPanelOpen && (
          <CanvasAiPanel owner={owner}
            onWebImage={async file => {
              if (!canvasReady || isBusy) throw new Error("请等待画布准备完成。");
              const current = selectionSnapshot(canvas);
              if (current.imageCount + Number(Boolean(current.annotationCount)) >= modelReferenceLimit) {
                throw new Error("参考图片已达当前模型上限，请先移除部分选择。");
              }
              const [added]=await addFiles([file],undefined,undefined,true);
              const index=selectionSnapshot(canvas).images.findIndex(i=>i.raw===added);
              if(!added || index<0)throw new Error("参考图片未能加入画布选区。");
              return index;
            }}
            imageModel={imageModel}
            mjSettings={mjSettings}
            onMjSettingsChange={setMjSettings}
            resolution={imageResolution}
            onResolutionChange={onImageResolutionChange}
            referenceLimit={modelReferenceLimit}
            onImageModelChange={model => {
              if (model !== imageModel && [imageModel, model].includes(MIDJOURNEY_V9)) setMjSettings({ mj_speed: "relax", mj_action: "edits" });
              onImageModelChange(model);
            }}
            billingMode={billingMode}
            workflow={workflow}
            onWorkflowChange={(nextWorkflow) => {
              setWorkflow(nextWorkflow);
              setAiError(null);
            }}
            onClose={() => setAiPanelOpen(false)}
            ratios={frameRatios}
            ratioKey={ratioKey}
            onRatioChange={setRatioKey}
            onCreateFrame={createAiFrame}
            selection={selection}
            multiSelect={tool === "multi"}
            onSetPrimaryImage={setPrimaryImage}
            prompt={drafts[workflow]}
            onPromptChange={(value) => setDrafts((current) => ({ ...current, [workflow]: value }))}
            onInsertMention={(mention, start, end) =>
              setDrafts((current) => {
                const value = current[workflow] || "";
                return { ...current, [workflow]: value.slice(0, start) + mention + value.slice(end) };
              })
            }
            onPreviewReferences={handlePreviewReferences}
            previewBusy={previewBusy}
            onGenerate={handleAiGenerate}
            busy={aiBusy}
            error={aiError}
            providerConfigured={providerConfigured}
            providerName={providerName}
            onOpenProvider={onOpenProvider}
            onOpenRecharge={onOpenRecharge}
          />
        )}

        {referencePreview && (
          <ReferencePreview
            preview={referencePreview}
            closeButtonRef={previewCloseButtonRef}
            onClose={() => setReferencePreview(null)}
          />
        )}

        <div className="pointer-events-none absolute bottom-3 right-3 z-20 flex min-h-9 items-center gap-2 rounded-md border border-border-subtle bg-bg-secondary/92 px-3 text-xs text-text-muted shadow-lg backdrop-blur">
          {status.upload ? <div className="max-w-64 pb-2"><ReferenceUploadProgress progress={status.upload} /></div> : <>{statusIcon}<span>{status.message}</span></>}
        </div>
      </div>
    </section>
  );
}
