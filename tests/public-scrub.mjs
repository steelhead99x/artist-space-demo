// Local, read-only release check. Never print a matching value or upload files.
// Inspect source before installing packages with --source-only. A release also
// needs the default run after building, plus human review of changes and history.
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const sourceOnly = process.argv.includes("--source-only");
const assets = [
  "_headers",
  "app.js",
  "capture.js",
  "icons.js",
  "index.html",
  "live.js",
  "mark.svg",
  "music.js",
  "scene.js",
  "style.css",
];
const manifests = [
  ".gitignore",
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
];
const allowed = new Set([
  ...manifests,
  "README.md",
  "SECURITY.md",
  "CONTRIBUTING.md",
  "tests/music.mjs",
  "tests/token.mjs",
  "tests/live.mjs",
  "tests/interface.mjs",
  ...assets.flatMap((name) => ["public/" + name, "dist/" + name]),
]);
// Includes the SVG namespace and a placeholder. The relay is supplied at runtime.
const publicLinks = new Set([
  "http://www.w3.org/2000/svg",
  "https://github.com/steelhead99x/artist-space-demo",
  "https://github.com/steelhead99x/artist-space-demo/blob/main/RELAY.md",
  "https://moq.dev/",
  "https://cdn.moq.pro/your-project",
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
        path === "node_modules" ||
        (sourceOnly && path === "dist")
      )
        continue;
      if (["public", "scripts", "tests", "dist"].includes(path)) {
        scan(path);
        continue;
      }
    }
    if (!stat.isFile() || !allowed.has(path))
      reject(dir || "root", "unreviewed file, directory or symlink");
    if (stat.size > 2_000_000) reject(path, "unexpected size");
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
