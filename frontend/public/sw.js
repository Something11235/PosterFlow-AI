const cachePrefix = "posterflow-offline-library-";
const cacheName = cachePrefix + "development";
const assets = /* build assets */[];
self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(assets.map(path => new Request(path, { cache: "reload", credentials: "omit" })));
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith(cachePrefix) && name !== cacheName) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (assets.includes(url.pathname)) {
    event.respondWith(caches.open(cacheName).then(async cache => (await cache.match(url.pathname)) || fetch(request)));
    return;
  }
  if (request.mode !== "navigate" || url.pathname !== "/") return;

  event.respondWith(fetch(request).catch(() => new Response(`<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#090d14">
<title>连接中断 · PosterFlow AI</title>
<style>
:root{color-scheme:dark;font:16px/1.6 system-ui,sans-serif;background:#090d14;color:#f1f5f9}body{min-height:95vh;display:grid;place-items:center;margin:0;padding:0 24px}main{max-width:26rem}small{color:#91b8ff}h1{font-size:1.55rem;margin:.55rem 0}p{color:#a8b8ce}a{display:inline-block;border-radius:8px;background:#335fa7;color:white;padding:10px 18px;text-decoration:none}
</style><main><small>PosterFlow AI</small><h1>工作台暂时无法连接</h1><p>已保存到本机的作品仍可打开。</p><a href="/local-works.html">打开本机作品库</a> <a href="">重新连接</a></main></html>`,
    { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
  )));
});
