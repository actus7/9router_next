import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import type { NextConfig } from "next";

const projectRoot = dirname(fileURLToPath(import.meta.url));
const tracingRoot = process.env.NEXT_TRACING_ROOT_MODE === "workspace"
  ? join(projectRoot, "..")
  : projectRoot;
type ProxyClientMaxBodySize = NonNullable<NextConfig["experimental"]>["proxyClientMaxBodySize"];
const proxyClientMaxBodySize = (process.env.NINEROUTER_PROXY_CLIENT_MAX_BODY_SIZE || "128mb") as ProxyClientMaxBodySize;

const nextConfig: NextConfig = {
  // Next's dev server rejects cross-origin RSC/data requests by default; accessing
  // via a LAN IP (e.g. from another device) otherwise hangs on the initial data fetch.
  allowedDevOrigins: ["192.168.68.64", "192.168.68.0/24"],
  cacheComponents: true,
  // Next 16.4 asks for this explicitly. `false` keeps the prefetch behaviour
  // this app shipped with; turning it on is its own change, not a dep bump.
  partialPrefetching: false,
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // `standalone` is for the project's self-hosted runtime. Vercel already
  // consumes Next's output tracing and its build adapter expects the standard
  // tracing manifests rather than the standalone artifact layout.
  output: process.env.VERCEL ? undefined : "standalone",
  serverExternalPackages: [
    "better-sqlite3",
    // The Duck.ai VQD solver imports jsdom with a literal specifier; listing it
    // here keeps it out of the bundle while the output tracer still copies it
    // (and its deps) into `.next/standalone` and the deployed function.
    "jsdom",
    "open",
    "puppeteer",
    "puppeteer-core",
    // Native TLS client for the OpenCode free tier (services/opencodeTlsClient).
    "wreq-js",
    "@jitl/quickjs-singlefile-cjs-release-sync",
    "quickjs-emscripten-core",
  ],
  turbopack: {
    root: tracingRoot,
  },
  outputFileTracingRoot: tracingRoot,
  // The OpenCode TLS client imports wreq-js through a variable specifier so the
  // bundler skips it — which also hides it from the tracer, and the standalone
  // image shipped without it ("Cannot find package 'wreq-js'", every model 502).
  outputFileTracingIncludes: {
    "*": ["./node_modules/wreq-js/**/*", "./node_modules/@wreq-js/**/*"],
  },
  outputFileTracingExcludes: {
    "*": ["./gitbook/**/*"]
  },
  experimental: {
    // Lets `next build` hand a published security advisory to an agent-driven
    // upgrade instead of only printing it.
    agentUpgrade: "security",
    proxyClientMaxBodySize: proxyClientMaxBodySize,
    optimizePackageImports: ["@xyflow/react", "@dnd-kit/core", "@dnd-kit/sortable"],
  },
  async rewrites() {
    return [
      { source: "/v1/v1/:path*", destination: "/api/v1/:path*" },
      { source: "/v1/v1", destination: "/api/v1" },
      { source: "/codex/:path*", destination: "/api/v1/responses" },
      { source: "/responses", destination: "/api/v1/responses" },
      { source: "/v1beta/:path*", destination: "/api/v1beta/:path*" },
      { source: "/v1beta", destination: "/api/v1beta" },
      // Stateless MCP server for MCP clients (Claude Code, Cursor, ChatGPT connectors).
      { source: "/mcp", destination: "/api/mcp" },
      { source: "/v1/:path*", destination: "/api/v1/:path*" },
      { source: "/v1", destination: "/api/v1" }
    ];
  },
  async redirects() {
    return [
      // The Token Saver page split in two: per-key abilities on the Endpoint
      // page, per-conversation abilities in the chat's plugin settings.
      { source: "/dashboard/token-saver", destination: "/dashboard/endpoint", permanent: true },
    ];
  },
  async headers() {
    return [{
      source: "/(.*)",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    }];
  },
  poweredByHeader: false,
};

export default nextConfig;
