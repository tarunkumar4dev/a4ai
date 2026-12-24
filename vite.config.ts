import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import type { Plugin, UserConfig } from "vite";

// /s/<token> (student upload link) has its own light page, s.html. Vercel rewrites it (vercel.json); this does
// the same for `vite` and `vite preview`.
const LINK_PAGE = /^\/s\/[^/?#]+\/?(?:[?#].*)?$/;
const linkPage = (): Plugin => ({
  name: "a4-link-page",
  configureServer(server) {
    server.middlewares.use((req, _res, next) => { if (req.url && LINK_PAGE.test(req.url)) req.url = "/s.html";
      if (req.url?.startsWith("/p/")) req.url = "/p.html";
      next(); });
  },
  configurePreviewServer(server) {
    server.middlewares.use((req, _res, next) => { if (req.url && LINK_PAGE.test(req.url)) req.url = "/s.html";
      if (req.url?.startsWith("/p/")) req.url = "/p.html";
      next(); });
  },
});

// D6 (src/lib/buildVersion.ts): every build knows its id and publishes it as /version.json, so a tab opened before a
// deploy notices — before it makes a PDF — that a newer build is live. The commit on Vercel; a timestamp elsewhere.
const BUILD_ID = (process.env.VERCEL_GIT_COMMIT_SHA || "").slice(0, 12) || `local-${Date.now().toString(36)}`;
const buildVersion = (): Plugin => ({
  name: "a4-build-version",
  apply: "build",
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ build: BUILD_ID }) });
  },
});

// https://vitejs.dev/config/
export default defineConfig(({ mode, command }): UserConfig => {
  const env = loadEnv(mode, process.cwd(), ["VITE_"]);

  return {
    server: {
      host: "::",        // ok (IPv6 + localhost). If needed, use "localhost" or "0.0.0.0"
      port: 8080,        // keep login + callback on this origin
      strictPort: false,  // 👈 allow auto-switch to another port if 8080 is busy
      cors: true,        // fine in dev
      // Optional: uncomment if you access via LAN/IP and HMR has issues
      // hmr: { host: "localhost", protocol: "ws", port: 8080 },
    },
    preview: {
      port: 8080,        // 👈 preview build also same origin
      strictPort: false, // allow auto-switch if port is busy
    },
    plugins: [
      react(),
      linkPage(),
      buildVersion(),
      mode === "development" && componentTagger(),
    ].filter(Boolean),
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
      // One React for every package. A second copy in the dev deps cache made react-dropzone (Modules
      // tab → ModuleCreator) throw "Invalid hook call … reading 'useMemo'" and blanked the dashboard.
      dedupe: ["react", "react-dom"],
    },
    optimizeDeps: {
      // Pre-bundle at server start, together with React. Found late (only when the Modules tab first
      // opens), Vite re-bundles mid-session and the open page ends up mixing old and new React chunks.
      include: ["react", "react-dom", "react-dropzone"],
    },
    build: {
      target: "es2020",
      sourcemap: mode === "development",
      minify: mode === "production" ? "esbuild" : false,
      chunkSizeWarningLimit: 2000,
      rollupOptions: {
        input: { parent: path.resolve(__dirname, "p.html"), main: path.resolve(__dirname, "index.html"), link: path.resolve(__dirname, "s.html") },
        output: {
          manualChunks(id) {
            if (!id.includes("node_modules")) return undefined;
            if (id.includes("react-dom") || id.includes("react-router") || /[\\/]react[\\/]/.test(id)) {
              return "vendor-react";
            }
            if (id.includes("@supabase")) return "vendor-supabase";
            if (id.includes("@tanstack/react-query")) return "vendor-query";
            if (id.includes("framer-motion")) return "vendor-motion";
            if (id.includes("lucide-react")) return "vendor-icons";
            if (id.includes("@radix-ui")) return "vendor-radix";
            return undefined;
          },
        },
      },
    },
    define: {
      __APP_ENV__: JSON.stringify(env.APP_ENV ?? "dev"),
      // "dev" under `vite` (no check while developing); the real id in a build
      __A4AI_BUILD_ID__: JSON.stringify(command === "build" ? BUILD_ID : "dev"),
    },
    css: {
      devSourcemap: true,
    },
  };
});