import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

test("audio tracks start idle with accessible controls, without preloading entire output files", async t => {
  const vite = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)), configFile: false, logLevel: "error",
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] }, appType: "custom",
  });
  t.after(() => vite.close());
  const { default: Player } = await vite.ssrLoadModule("/src/components/studio/AudioTrackPlayer.jsx");
  const html = renderToStaticMarkup(createElement(Player, { src: "blob:preview", label: "配音一" }));
  assert.match(html, /role="group" aria-label="配音一"/);
  assert.match(html, /<audio[^>]+hidden[^>]+src="blob:preview"[^>]+preload="metadata"/);
  assert.doesNotMatch(html, /<audio[^>]+(?:autoplay|controls)/i);
  assert.match(html, /<button[^>]+aria-label="播放"/);
  assert.match(html, /<input[^>]+type="range"[^>]+disabled[^>]+aria-label="播放进度"[^>]+aria-valuetext="0:00 \/ --:--"/);
  assert.match(html, /<button[^>]+aria-label="静音"/);
  const pending = renderToStaticMarkup(createElement(Player));
  assert.doesNotMatch(pending, /<audio[^>]+src=/);
  assert.match(pending, /<button[^>]+disabled[^>]+aria-label="播放"/);
});
