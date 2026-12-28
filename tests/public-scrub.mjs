// Local, read-only release check. Never print a matching value or upload files.
// Inspect source before installing packages with --source-only. A release also
// needs the default run after building, plus human review of changes and history.
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const sourceOnly = process.argv.includes("--source-only");
const assets = [
  "_headers",
  "app.js",
  "protection.js",
  "capture.js",
  "icons.js",
  "index.html",
  "live.js",
  "mark.svg",
  "artist-space.svg",
  "moq.svg",
  "night-shift.jpg",
  "sitemap.xml",
  "robots.txt",
  "music.js",
  "scene.js",
  "spatial.js",
  "clip.js",
  "import.js",
  "style.css",
];
const manifests = [
  ".gitignore",
  ".github/workflows/demo.yml",
  "wrangler.jsonc",
  "scripts/check-live.mjs",
  ".github/workflows/live.yml",
  "LICENSE-MIT",
  "LICENSE-APACHE",
  "THIRD_PARTY.md",
  "package.json",
  "package-lock.json",
  "build.mjs",
  "serve.mjs",
  "RELAY.md",
  "scripts/relay-token.mjs",
  "tests/public-scrub.mjs",
  "rind/.gitignore",
  "rind/Cargo.toml",
  "rind/Cargo.lock",
  "rind/build.sh",
  "rind/check.mjs",
  "rind/README.md",
  "rind/NOTICES.txt",
  "rind/rust-toolchain.toml",
  "rind/src/lib.rs",
];
// Rebuild from the pinned Rust toolchain and review any changed output.
const reviewed = new Map([
  [
    "dist/rind.js",
    "8118f47c29a55653b3595430f48e1776b5661b53a2cc8e8b0c530a50d3061b44",
  ],
  [
    "dist/rind_bg.wasm",
    "c2f55606e393036478dc31c3d427d0c4cda3341023b9d5f3aa41c505de827b88",
  ],
  [
    "dist/rind-notices.txt",
    "0507059ffe7b7f2f6dd4c6c1d8c3f789f9587b4ea6a348029a7e377d1a6297be",
  ],
]);
const allowed = new Set([
  ...reviewed.keys(),
  ...manifests,
  "README.md",
  "SECURITY.md",
  "CONTRIBUTING.md",
  "public/packet.js",
  "tests/music.mjs",
  "tests/import.mjs",
  "tests/token.mjs",
  "tests/live.mjs",
  "tests/interface.mjs",
  ...assets.flatMap((name) => ["public/" + name, "dist/" + name]),
]);
// Only the pinned moq.pro relay and reviewed public links are permitted.
const publicLinks = new Set([
  "http://www.w3.org/2000/svg",
  "http://www.w3.org/1999/xlink",
  "http://www.sitemaps.org/schemas/sitemap/0.9",
  "https://artist-space.dev/",
  "https://artist-space.dev/sitemap.xml",
  "https://artist-space.dev/night-shift.jpg",
  "https://beta.artist-space.com/community",
  "https://schema.org",
  "https://github.com/steelhead99x/artist-space-demo",
  "https://github.com/steelhead99x/artist-space-demo/blob/main/RELAY.md",
  "https://moq.dev/",
  "https://rind.kixel.ai/",
  "https://hikd.ai/posts/artist-space-dev/",
  "https://cdn.moq.pro/pn8r71xpkedys",
  "https://cdn.moq.pro",
  "wss://cdn.moq.pro;",
]);
const checks = [
  ["private key", /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/],
  ["signed token", /\beyJ[\w-]{5,}\.[\w-]{8,}\.[\w-]{10,}/],
  [
    "access credential",
    /\b(?:gh[pours]_|github_pat_|npm_|xox[baprs]-|sk-(?:proj-)?)[\w-]{20,}/,
  ],
  [
    "credential value",
    /(?:password|api[_-]?key|access[_-]?token|client[_-]?secret|authorization)["']?\s*[:=]\s*["'][^"'\r\n]{16,}["']/i,
  ],
  [
    "credential in URL",
    /(?:https?|wss?):\/\/[^/\s"'<>]+:[^/\s"'<>]+@|[?&](?:token|key|invite|signature|access_token)=[\w.-]{20,}/i,
  ],
  ["local path", /\/(?:home|Users)\/[^/\s]+\/|[a-z]:\\+Users\\+[^\\]+\\/i],
  ["source map", /[#@]\s*sourceMappingURL\s*=/],
];

function reject(path, reason) {
  throw Error("Public scrub failed in " + path + " (" + reason + ")");
}

function privateJwk(text) {
  return (
    /"kty"\s*:\s*"(?:EC|OKP|RSA|oct)"/.test(text) &&
    /"(?:d|k)"\s*:\s*"[\w-]{16,}"/.test(text)
  );
}

const files = new Map();
function scan(dir = "") {
  for (const name of readdirSync(join(root, dir))) {
    const path = dir ? dir + "/" + name : name;
    const stat = lstatSync(join(root, path));
    if (stat.isDirectory()) {
      if (
        path === ".git" ||
        path === "rind/pkg" ||
        path === "rind/target" ||
        path === "node_modules" ||
        path === ".wrangler" ||
        (sourceOnly && path === "dist")
      )
        continue;
      if (
        [".github", ".github/workflows", "public", "scripts", "tests", "dist", "rind", "rind/src"].includes(
          path,
        )
      ) {
        scan(path);
        continue;
      }
    }
    if (!stat.isFile() || !allowed.has(path))
      reject(dir || "root", "unreviewed file, directory or symlink");
    if (stat.size > 2_000_000) reject(path, "unexpected size");
    if (reviewed.has(path)) {
      const hash = createHash("sha256")
        .update(readFileSync(join(root, path)))
        .digest("hex");
      if (hash !== reviewed.get(path))
        reject(path, "Rind asset differs from reviewed build");
      files.set(path, hash);
      continue;
    }
    if (name === "night-shift.jpg" || name === "moq.svg") {
      const digest = createHash("sha256")
        .update(readFileSync(join(root, path)))
        .digest("hex");
      const approved =
        name === "moq.svg"
          ? "c4182d4d628dd693d441869e24494a6fa23faf09dbc196713c30267cb0ac037e"
          : "27662ab737d0020058b86ee8c42761485d338c81b26d4475fa62e76969beeca7";
      if (digest !== approved) reject(path, "unreviewed artwork");
      files.set(path, digest);
      continue;
    }
    const text = readFileSync(join(root, path), "utf8");
    if (/[\x00\uFFFD]/.test(text)) reject(path, "binary or invalid UTF-8");
    for (const [reason, pattern] of checks)
      if (pattern.test(text)) reject(path, reason);
    if (privateJwk(text)) reject(path, "private JWK");
    for (const [value] of text.matchAll(/\bey[A-Za-z0-9+/_-]{36,8192}/g))
      if (privateJwk(Buffer.from(value, "base64url").toString()))
        reject(path, "encoded private JWK");
    if (/^(public|dist)\//.test(path)) {
      // The bundle's notice contains upstream license URLs, checked separately.
      const code =
        path === "dist/live.js" ? text.slice(text.indexOf("*/") + 2) : text;
      for (const [url] of code.matchAll(/(?:https?|wss?):\/\/[^\s"'<>\x60]+/gi))
        if (!publicLinks.has(url)) reject(path, "unreviewed link or endpoint");
      if (
        /\b(?:localStorage|sessionStorage|indexedDB|sendBeacon)\b|document\.cookie/.test(
          text,
        )
      )
        reject(path, "new persistence or telemetry");
      if (
        /\b(?:src|action)\s*=\s*["'](?:\/\/|https?:|data:)|(?:@import|url\()\s*["']?(?:\/\/|https?:)/i.test(
          text,
        )
      )
        reject(path, "external asset or form");
      if (
        path.startsWith("public/") &&
        /\b(?:fetch|XMLHttpRequest|WebSocket|WebTransport)\s*\(/.test(text)
      )
        reject(path, "network operation outside the relay library");
    }
    files.set(path, text);
  }
}
scan();
for (const name of [...manifests, ...assets.map((f) => "public/" + f)])
  if (!files.has(name)) reject(name, "missing source");
let lock;
try {
  lock = JSON.parse(files.get("package-lock.json"));
} catch {
  reject("package-lock.json", "invalid JSON");
}
for (const [key, entry] of Object.entries(lock.packages)) {
  if (
    key &&
    (!/^https:\/\/registry\.npmjs\.org\/[\w@./-]+\.tgz$/.test(entry.resolved) ||
      !/^sha512-[a-zA-Z0-9+/]{86}==$/.test(entry.integrity))
  )
    reject("package-lock.json", "check package origin and integrity");
}
if (!sourceOnly) {
  for (const path of reviewed.keys())
    if (!files.has(path)) reject(path, "missing Rind asset");
  for (const name of assets) {
    const out = files.get("dist/" + name);
    if (name === "live.js") {
      if (!out?.startsWith("/*!\n" + files.get("THIRD_PARTY.md") + "*/"))
        reject("dist/live.js", "missing dependency notices");
    } else if (out !== files.get("public/" + name))
      reject("dist/" + name, "missing or stale build");
  }
}
console.log(
  "Public scrub passed for",
  files.size,
  sourceOnly ? "source files" : "source and built files",
);
