import { fileURLToPath, URL } from "node:url";

import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const inPackages = (names: string) => new RegExp(`[\\\\/]node_modules[\\\\/](?:${names})[\\\\/]`);

/** Every page loads the TanStack runtime, so one chunk avoids dozens of tiny shared files. */
const clientVendorChunks = [
  { name: "vendor-react", test: inPackages("react|react-dom|scheduler"), priority: 30 },
  {
    name: "vendor-tanstack",
    test: inPackages(
      "@tanstack[\\\\/](?:history|store|query-core|router-core|router-ssr-query-core|start-client-core|react-(?:query|router|router-ssr-query|start|start-client|store))",
    ),
    priority: 25,
  },
  { name: "vendor-auth", test: inPackages("better-auth"), priority: 20 },
  { name: "vendor-zod", test: inPackages("zod"), priority: 20 },
];

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            codeSplitting: { groups: clientVendorChunks },
          },
        },
      },
    },
  },
  plugins: [
    tailwindcss(),
    cloudflare({
      configPath: "./wrangler.jsonc",
      remoteBindings: false,
      auxiliaryWorkers: [
        {
          configPath: "../server/wrangler.jsonc",
        },
      ],
      inspectorPort: 9229,
      viteEnvironment: { name: "ssr" },
    }),
    tanstackStart(),
    react(),
  ],
  server: {
    port: 5173,
    strictPort: true,
  },
});
