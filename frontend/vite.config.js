import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

function offlineLibrary() {
  return {
    name: "posterflow-offline-library",
    apply: "build",
    async writeBundle(output, bundle) {
      const entry = Object.values(bundle).find(item => item.isEntry && item.name === "localWorks");
      if (!entry) throw new Error("Missing offline library entry");
      const paths = new Set(["/local-works.html"]);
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
  plugins: [react(), tailwindcss(), offlineLibrary()],
  server: {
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
            { name: "icons", test: /[\\/]lucide-react[\\/]/, includeDependenciesRecursively: false },
          ],
        },
      },
    },
    outDir: "dist",
    sourcemap: false,
  },
});
