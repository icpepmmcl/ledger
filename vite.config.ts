import { defineConfig, loadEnv, type Plugin } from "vite";

// Limits what the published page may load and contact, so injected code could not run or send data elsewhere.
// GitHub Pages cannot send security headers, so the policy is written into the page. Development is left alone
// because Vite's live reload needs inline code.
function contentSecurityPolicy(supabaseUrl: string | undefined): Plugin {
  let backend = "https://*.supabase.co wss://*.supabase.co";
  if (supabaseUrl?.trim()) {
    const { origin } = new URL(supabaseUrl.trim());
    backend = `${origin} ${origin.replace(/^http/, "ws")}`;
  }
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    // Progress bars and menus set their size with style attributes.
    "style-src 'self' 'unsafe-inline'",
    // Receipts are shown from memory.
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    `connect-src 'self' ${backend}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; ");
  return {
    name: "content-security-policy",
    apply: "build",
    transformIndexHtml: () => [
      { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: policy }, injectTo: "head-prepend" },
    ],
  };
}

export default defineConfig(({ mode }) => ({
  base: "/ledger/",
  plugins: [contentSecurityPolicy(loadEnv(mode, process.cwd(), "VITE_").VITE_SUPABASE_URL)],
}));
