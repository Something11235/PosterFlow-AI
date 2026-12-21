// Extract links from a prompt without turning ordinary typing into a network request.
function referencePositions(value) {
  const links = new Map();
  for (const match of String(value ?? '').matchAll(/https?:\/\/[^\s<>"'\x60，。！？；、：“”【】（）《》]+/gi)) {
    let link = match[0].replace(/[.,!?;:]+$/u, '').replace(/\]+$/, '');
    if (link.length > 2048) continue;
    const extra = link.split(')').length - link.split('(').length;
    if (extra>0) link=link.replace(/\)+$/,ending=>ending.slice(extra));
    try {
      const parsed = new URL(link);
      if (!parsed.username && !parsed.password && !links.has(link)) links.set(link,match.index);
    } catch { continue; }
    if (links.size === 8) break;
  }
  return links;
}

export function referenceLinks(value) {
  return [...referencePositions(value).keys()];
}

export function publicLink(value) {
  let url;
  try { url = new URL(value.trim()); } catch { throw new Error('请填写完整的网址，例如 https://example.org/。'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 2048)
    throw new Error('请使用不含账户或密码的公开 HTTPS 网址。');
  return url.href;
}

export function excerpt(text, length) {
  const part = text.slice(0, Math.max(0, length));
  return /[\uD800-\uDBFF]$/.test(part) ? part.slice(0,-1) : part;
}

// Keep original instructions and replace just the selected pasted link.
// Never include tracking parameters or signed URLs in the attribution.
export function prepareInsertion({value, link, page, plain, text, maxLength}) {
  const original = String(value ?? '');
  const url = new URL(page.url);
  const title = page.title?.trim().replace(/\s+/g, ' ');
  const attribution = plain ? '' : '【网页参考 · ' + url.hostname + (title ? ' · ' + excerpt(title,90) : '') + '】\n';
  const suffix = plain ? '' : '\n【网页参考结束】';
  const index = referencePositions(original).get(link) ?? -1;
  const prefix = index < 0 ? original : original.slice(0,index) + original.slice(index+link.length);
  const joiner = prefix.trim() ? prefix.trimEnd() + '\n\n' : '';
  const start = joiner + attribution;
  return {next: start + text.trim() + suffix, room: (maxLength ?? Infinity) - start.length - suffix.length};
}

export async function readWebReference(url, headers, signal, image = false) {
  const response = await fetch('/api/web-reference', {
    method:'POST', headers:{...headers, 'Content-Type':'application/json'},
    body:JSON.stringify({url:publicLink(url), ...(image ? {image:true} : {})}),
    signal, redirect:'error', cache:'no-store',
  });
  const data = await response.json().catch(()=>null);
  if (response.status === 401) throw new Error('登录已过期，请重新登录。');
  if (!response.ok) throw new Error(data?.message || (response.status===429?'操作较频繁，请稍后重试。':'网页暂时无法读取，请检查网址。'));
  if (image) {
    if (!data?.image?.startsWith('data:image/jpeg;base64,')) throw new Error('图片读取失败。');
    return data.image;
  }
  if (!data || typeof data.text!=='string' || !Array.isArray(data.images)) throw new Error('没有读到网页内容。');
  return {...data,url:publicLink(data.url)};
}

export function referenceFile(image, index) {
  const bytes = Uint8Array.from(atob(image.split(',')[1]), c=>c.charCodeAt(0));
  return new File([bytes], '网页图片-'+(index+1)+'.jpg', {type:'image/jpeg'});
}
