// Starts a Cloudflare quick tunnel to the API, then starts the dev servers with PUBLIC_BASE_URL set to the
// tunnel's URL (process env overrides .env), so Google Lens image search works without manual steps.
// If cloudflared is missing or the tunnel fails, the app still starts using PUBLIC_BASE_URL from .env.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const PORT = process.env.PORT || "4000";
const TIMEOUT_MS = 30000;
const candidates = [
  process.env.CLOUDFLARED_PATH,
  "C:/Program Files (x86)/cloudflared/cloudflared.exe",
  "C:/Program Files/cloudflared/cloudflared.exe",
].filter(Boolean);

function findCloudflared() {
  for (const p of candidates) if (existsSync(p)) return p;
  const probe = spawnSync(process.platform === "win32" ? "where" : "which", ["cloudflared"], { encoding: "utf8" });
  return probe.status === 0 ? probe.stdout.split(/\r?\n/)[0].trim() : null;
}

function startTunnel(bin) {
  return new Promise((resolve) => {
    const child = spawn(bin, ["tunnel", "--url", `http://localhost:${PORT}`, "--no-autoupdate"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let done = false;
    const finish = (url) => {
      if (done) return;
      done = true;
      resolve({ child, url });
    };
    const onData = (buf) => {
      // cloudflared also logs its own control endpoint (api.trycloudflare.com) - skip it.
      for (const m of String(buf).matchAll(/https:\/\/([a-z0-9-]+)\.trycloudflare\.com/g)) {
        if (m[1] !== "api") return finish(m[0]);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", () => finish(null));
    setTimeout(() => finish(null), TIMEOUT_MS);
  });
}

let tunnel = null;
const bin = findCloudflared();
const env = { ...process.env };
if (!bin) {
  console.warn("[tunnel] cloudflared not found - starting without a tunnel (using PUBLIC_BASE_URL from .env).");
} else {
  // Cloudflare's quick-tunnel API occasionally times out, so retry several times before giving up.
  for (let attempt = 1; attempt <= 6 && !tunnel; attempt++) {
    console.log(`[tunnel] starting Cloudflare tunnel (attempt ${attempt}/6)...`);
    const t = await startTunnel(bin);
    if (t.url) {
      tunnel = t.child;
      env.PUBLIC_BASE_URL = t.url;
      console.log(`[tunnel] PUBLIC_BASE_URL=${t.url}`);
    } else {
      t.child.kill();
    }
  }
  if (!tunnel) {
    console.warn("[tunnel] could not start a tunnel - image search will NOT work. Using PUBLIC_BASE_URL from .env.");
  }
}

const app = spawn("npm run dev:app", { stdio: "inherit", shell: true, env });
const stop = (code = 0) => {
  if (tunnel) tunnel.kill();
  if (process.platform === "win32" && app.pid) spawnSync("taskkill", ["/F", "/T", "/PID", String(app.pid)]);
  else app.kill();
  process.exit(code);
};
app.on("exit", (code) => stop(code ?? 0));
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
