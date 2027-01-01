import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

// Bundle the frame's own copy of Three.js. No CDN, host access or module
// requests are needed inside a sandbox or a downloaded HTML file.
function threeFrame() {
  const entry = fileURLToPath(new URL("./src/lib/spatial/threeFrame.js", import.meta.url));
  const notice = fileURLToPath(new URL("./public/licenses/three.txt", import.meta.url));
  const id = "virtual:posterflow-three-frame";
  return {
    name: "posterflow-three-frame",
    resolveId(source) { if (source === id) return "\0" + id; },
    async load(moduleId) {
      if (moduleId !== "\0" + id) return;
      this.addWatchFile(entry);
      this.addWatchFile(notice);
      // The downloaded standalone HTML also redistributes this runtime.
      const license = await readFile(notice, "utf8");
      const bundle = await rolldown({ input: entry });
      try {
        const { output } = await bundle.generate({ format: "iife", minify: true });
        return "export default " + JSON.stringify("/*!\n" + license + "\n*/\n" + output[0].code);
      } finally { await bundle.close(); }
    },
  };
}

// Keep the browser and API on the exact same compressed vocabulary without
// exposing an independent binary download. Vite splits this dynamic import.
function deepSeekVocabulary() {
  const source = fileURLToPath(new URL("../backend/token_data/deepseek-v4.1.bin", import.meta.url));
  const id = "virtual:posterflow-deepseek-vocabulary";
  return {
    name: "posterflow-deepseek-vocabulary",
    resolveId(request) { if (request === id) return "\0" + id; },
    async load(moduleId) {
      if (moduleId !== "\0" + id) return;
      this.addWatchFile(source);
      return "export default " + JSON.stringify(await readFile(source, "base64"));
    },
  };
}

// A single lost request can prevent the entry module from starting. Group
// static imports only, keeping the standalone pages and lazy editors separate.
const startupGroups = new Map();
function startupGraph() {
  return {
    name: "posterflow-startup-graph",
    apply: "build",
    buildEnd(error) {
      startupGroups.clear();
      if (error) return;
      for (const id of this.getModuleIds()) {
        const entry = id.match(/[\\/]src[\\/](main|offlineLocalWorks|legal)\.jsx$/)?.[1];
        if (!entry) continue;
        const flag = { main: 1, offlineLocalWorks: 2, legal: 4 }[entry];
        const queue = [id];
        while (queue.length) {
          const current = queue.pop();
          const mask = startupGroups.get(current) || 0;
          if (mask & flag) continue;
          startupGroups.set(current, mask | flag);
          queue.push(...(this.getModuleInfo(current)?.importedIds || []));
        }
      }
    },
  };
}

function offlineLibrary() {
  return {
    name: "posterflow-offline-library",
    apply: "build",
    async writeBundle(output, bundle) {
      const entry = Object.values(bundle).find(item => item.isEntry && item.name === "localWorks");
      if (!entry) throw new Error("Missing offline library entry");
      const paths = new Set(["/local-works.html", "/pwa/swift-32.png", "/pwa/swift-180.png"]);
      function collect(file) {
        if (paths.has("/" + file)) return;
        paths.add("/" + file);
        const chunk = bundle[file];
        if (chunk?.type !== "chunk") return;
        for (const asset of [...chunk.imports, ...chunk.dynamicImports, ...chunk.viteMetadata.importedCss, ...chunk.viteMetadata.importedAssets]) collect(asset);
      }
      collect(entry.fileName);
      const template = await readFile(new URL("./public/sw.js", import.meta.url), "utf8");
      const assets = JSON.stringify([...paths].sort());
      const hash = createHash("sha256").update(assets + template).digest("hex").slice(0, 16);
      await writeFile(resolve(output.dir, "sw.js"), template
        .replace('"development"', JSON.stringify(hash))
        .replace("/* build assets */[]", assets)
        .replace('/* build entry */""', JSON.stringify("/" + entry.fileName)));
    },
  };
}

const localBackendPort = process.env.POSTERFLOW_LOCAL_OWN_KEY === '1'
  ? Number(process.env.POSTERFLOW_LOCAL_BACKEND_PORT || 5001) : 5001;
if (!Number.isInteger(localBackendPort) || localBackendPort < 1024 || localBackendPort > 65535) {
  throw new Error('POSTERFLOW_LOCAL_BACKEND_PORT must be between 1024 and 65535.');
}

export default defineConfig({
  ...(process.env.POSTERFLOW_LOCAL_OWN_KEY === "1" ? {
    envDir: false,
    define: {
      "import.meta.env.VITE_SUPABASE_URL": '""',
      "import.meta.env.VITE_SUPABASE_ANON_KEY": '""',
      "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": '""',
    },
  } : {}),
  plugins: [react(), tailwindcss(), startupGraph(), offlineLibrary(), threeFrame(), deepSeekVocabulary()],
  worker: {format:"es", plugins: () => [deepSeekVocabulary()]},
  server: {
    fs: {allow:[fileURLToPath(new URL(".", import.meta.url)),fileURLToPath(new URL("../backend/token_data", import.meta.url)),
      fileURLToPath(new URL("../backend/image_reverse_prompt.json", import.meta.url)),
      fileURLToPath(new URL("../backend/seed_tts_languages.json", import.meta.url)),
      fileURLToPath(new URL("../backend/video_reserve_tiers.json", import.meta.url)),
      fileURLToPath(new URL("../backend/agent_catalog.json", import.meta.url))]},
    port: 3001,
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${localBackendPort}`,
        changeOrigin: true,
      },
    },
  },
  build: {
    rolldownOptions: {
      input: { main: "index.html", localWorks: "local-works.html", legal: "legal/index.html" },
      output: {
        // Shared Lucide symbols otherwise become dozens of tiny HTTP requests per visit.
        codeSplitting: {
          groups: [
            {
              name(id) {
                const mask = startupGroups.get(id);
                if (!(mask & 1) || !/\.[cm]?(?:[jt]sx?|css|json|svg|png)$/.test(id) || /[\\/]src[\\/](?:main|App)\.jsx$/.test(id)) return;
                if (/[\\/]lib[\\/]supabase\.js$/.test(id)) return;
                if (/[\\/]node_modules[\\/]/.test(id)) return mask === 1 ? undefined : "vendor-" + mask;
                return "startup-" + mask;
              },
              includeDependenciesRecursively: false,
            },
            { name: "icons", test: /[\\/]lucide-react[\\/]/, includeDependenciesRecursively: false },
          ],
        },
      },
    },
    outDir: "dist",
    sourcemap: false,
  },
});
