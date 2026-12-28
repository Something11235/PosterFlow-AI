export const GRID_LIMIT = 8;

// Shared integer boundaries keep all source pixels, even for uneven divisions.
export function evenStops(size, count = Math.min(3, size)) {
  if (!Number.isInteger(size) || !Number.isInteger(count) || count < 1 || count > Math.min(size, GRID_LIMIT)) {
    throw new Error('分割数量超出了图片可用尺寸。');
  }
  return Array.from({length: count + 1}, (_, index) => Math.round(index * size / count));
}

export function moveStop(stops, index, pixel) {
  if (index <= 0 || index >= stops.length - 1 || !Number.isInteger(index) || !Number.isFinite(pixel)) return stops;
  const position = Math.max(stops[index - 1] + 1, Math.min(stops[index + 1] - 1, Math.round(pixel)));
  if (stops[index] === position) return stops;
  const next = [...stops];
  next[index] = position;
  return next;
}

export function splitName(filename) {
  const base = String(filename || '').split(/[\\/]/).pop().replace(/\.[^.]+$/, '')
    .replace(/[<>:"|?*\p{Cc}]/gu, '-').trim().replace(/^[. ]+|[. ]+$/g, '');
  return [...base].slice(0, 56).join('') || '图片';
}

export function gridSlices(xs, ys, name) {
  const cells = [];
  for (let row = 1; row < ys.length; row++) {
    for (let col = 1; col < xs.length; col++) {
      const number = cells.length + 1;
      cells.push({
        x: xs[col - 1], y: ys[row - 1],
        width: xs[col] - xs[col - 1], height: ys[row] - ys[row - 1],
        number, filename: name + '-' + String(number).padStart(2, '0') + '.png',
      });
    }
  }
  return cells;
}

async function cropPng(bitmap, slice) {
  const {x, y, width, height, filename} = slice;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法创建切分画布，请关闭其他标签页后重试。');
    context.drawImage(bitmap, x, y, width, height, 0, 0, width, height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('切片生成失败，请缩小原图尺寸后再试。');
    return new File([blob], filename, {type:'image/png'});
  } finally {
    canvas.width = canvas.height = 0;
  }
}

// Encode one slice at a time. Store PNGs without another compression pass.
export async function exportSlices(bitmap, slices, {archive, signal, onProgress}) {
  const lib = archive && await import('@zip.js/zip.js/lib/zip-core-native.js');
  const zip = archive && new lib.ZipWriter(new lib.BlobWriter('application/zip'), {useWebWorkers:false, level:0});
  const files = [];
  for (const [index, slice] of slices.entries()) {
    signal.throwIfAborted();
    onProgress(index + 1, slices.length);
    const file = await cropPng(bitmap, slice);
    signal.throwIfAborted();
    if (zip) await zip.add(file.name, new lib.BlobReader(file), {signal});
    else files.push(file);
  }
  signal.throwIfAborted();
  return zip ? zip.close() : files;
}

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

export async function readGridImage(file) {
  let image;
  try { image = await readSource(file); }
  catch { throw new Error('图片无法读取，请换用完整的 PNG、JPEG 或 WebP 图片。'); }
  if (!image.width || !image.height || image.width * image.height > 40000000 || Math.max(image.width, image.height) > 16384) {
    image.close?.();
    throw new Error('图片尺寸超出本机切分范围，请使用不超过 4000 万像素、单边不超过 16384 像素的图片。');
  }
  return image;
}
