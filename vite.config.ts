import { defineConfig } from "vite";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";

const apiProxyTarget = process.env.VITE_API_PROXY_TARGET || "http://localhost:3001";
const vitePort = Number(process.env.VITE_PORT || 5173);

function marketingDirectoryIndex(): Plugin {
  const rewriteDirectoryUrl = (url: string | undefined): string | undefined => {
    if (!url) return url;
    const queryIndex = url.indexOf("?");
    const pathname = queryIndex === -1 ? url : url.slice(0, queryIndex);
    const query = queryIndex === -1 ? "" : url.slice(queryIndex);
    const params = new URLSearchParams(query);
    if (pathname === "/" && ["invite", "activate", "reset"].some((key) => params.has(key))) {
      return `/index.html${query}`;
    }
    if (pathname === "/") return `/MetaMinds/index.html${query}`;
    if (
      pathname === "/employee" || pathname.startsWith("/employee/")
      || pathname === "/admin" || pathname.startsWith("/admin/")
    ) {
      return `/index.html${query}`;
    }
    if (pathname !== "/MetaMinds" && pathname !== "/MetaMinds/") return url;
    return `/MetaMinds/index.html${query}`;
  };

  return {
    name: "metaminds-marketing-directory-index",
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        request.url = rewriteDirectoryUrl(request.url);
        next();
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((request, _response, next) => {
        request.url = rewriteDirectoryUrl(request.url);
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), marketingDirectoryIndex()],
  server: {
    host: true,
    port: vitePort,
    open: process.env.METAMINDS_OPEN_SITE === "1" ? "/" : false,
    ...(process.env.VITE_PORT ? { strictPort: true } : {}),
    proxy: {
      "/api": apiProxyTarget,
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/node_modules/recharts/") || id.includes("/node_modules/d3-")) return "charts";
          if (id.includes("/node_modules/react/") || id.includes("/node_modules/react-dom/") || id.includes("/node_modules/scheduler/")) return "react-vendor";
        },
      },
    },
  },
});
