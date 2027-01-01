const cachePrefix = "posterflow-offline-library-";
const cacheName = cachePrefix + "development";
const assets = /* build assets */[];
const libraryPath = "/local-works.html";
const libraryEntry = /* build entry */"";
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

let preparation;
async function previousCaches() {
  return (await caches.keys()).filter(name => name.startsWith(cachePrefix) && name !== cacheName).reverse();
}
async function cachedAsset(path, cacheNames) {
  for (const name of cacheNames) {
    const response = await caches.match(path, {cacheName: name});
    if (response) return response;
  }
}
async function saveLibrary() {
  const current = await caches.open(cacheName);
  if (await current.match(libraryPath)) return;
  const previous = await previousCaches();
  const html = await fetch(libraryPath, { cache: "reload", credentials: "omit" });
  if (!html.ok || !libraryEntry || !(await html.clone().text()).includes(libraryEntry)) return;
  await Promise.all(assets.filter(path => path !== libraryPath).map(async path => {
    if (await current.match(path)) return;
    const response = await cachedAsset(path, previous) || await fetch(path, { credentials: "omit" });
    if (!response.ok) throw new Error("Offline asset unavailable");
    await current.put(path, response);
  }));
  // Expose the new shell only after all of its assets are available offline.
  await current.put(libraryPath, html);
  await Promise.all(previous.slice(1).map(name => caches.delete(name)));
}
self.addEventListener("message", event => {
  if (event.data !== "prepare-offline-library") return;
  preparation ||= saveLibrary().catch(() => {}).finally(() => { preparation = null; });
  event.waitUntil(preparation);
});

// Retry only public page and build resources, never API requests or downloads.
async function openResource(request) {
  const { signal } = request;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal.aborted) throw signal.reason;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener("abort", cancel, { once: true });
    // Keep a slow body download alive once headers have arrived.
    const timer = setTimeout(cancel, attempt ? 9000 : 7000);
    try {
      const response = await fetch(request, { signal: controller.signal });
      if (attempt === 1 || ![502, 503, 504].includes(response.status) ||
          response.headers.has("Retry-After") || self.navigator.onLine === false) return response;
      response.body?.cancel().catch(() => {});
    } catch (error) {
      if (attempt === 1 || signal.aborted || self.navigator.onLine === false) throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === libraryPath || url.pathname === "/pwa/swift-32.png" || url.pathname === "/pwa/swift-180.png" || url.pathname.startsWith("/assets/") && !url.search) {
    event.respondWith((async () => {
      const code = /^\/assets\/[^/]+-[\w-]{8}\.(js|css)$/.test(url.pathname) && !request.headers.has("range");
      const online = await (code ? openResource(request) : fetch(request)).catch(() => null);
      if (online?.ok || online?.status === 304) return online;
      return await cachedAsset(url.pathname, [cacheName, ...await previousCaches()]) || online || Response.error();
    })());
    return;
  }
  if (request.mode !== "navigate" || url.pathname !== "/") return;

  const publicPage = !request.headers.has("range") && [...url.searchParams.keys()].every(key => key === "area");
  event.respondWith((publicPage ? openResource(request) : fetch(request)).catch(() => new Response(`<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#090d14">
<link rel="icon" type="image/png" sizes="32x32" href="/pwa/swift-32.png" />
<title>连接中断 · PosterFlow AI</title>
<style>
:root{color-scheme:dark;font:16px/1.6 system-ui,sans-serif;background:#090d14;color:#f1f5f9}body{min-height:95vh;display:grid;place-items:center;margin:0;padding:0 24px}main{max-width:26rem}small{color:#91b8ff}h1{font-size:1.55rem;margin:.55rem 0}p{color:#a8b8ce}a{display:inline-block;border-radius:8px;background:#335fa7;color:white;padding:10px 18px;text-decoration:none}
</style><main><small>PosterFlow AI</small><h1>工作台暂时无法连接</h1><p>已保存到本机的作品仍可打开。</p><a href="/local-works.html">打开本机作品库</a> <a href="">重新连接</a></main></html>`,
    { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
  )));
});
