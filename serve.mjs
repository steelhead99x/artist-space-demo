import { lstatSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname } from "node:path";
import { pathToFileURL } from "node:url";
import { siteFiles } from "./build.mjs";

const types = {
  ".wasm": "application/wasm",
  ".jpg": "image/jpeg",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};

// Load the exact build into memory. Requests never become filesystem paths.
export function createDemoServer({ testRelay = false } = {}) {
  const dist = new URL("./dist/", import.meta.url);
  if (!lstatSync(new URL("./dist", import.meta.url)).isDirectory())
    throw new Error("Run npm run build first");
  const read = (name) => {
    const url = new URL(name, dist);
    if (!lstatSync(url).isFile()) throw new Error("Invalid asset " + name);
    return readFileSync(url);
  };
  const files = new Map(siteFiles.map((name) => ["/" + name, read(name)]));
  const [rule, ...lines] = read("_headers").toString().trim().split(/\r?\n/);
  if (rule !== "/*") throw new Error("Expected one global header rule");
  const headers = Object.fromEntries(
    lines.map((line) => {
      const colon = line.indexOf(":");
      if (colon < 1) throw new Error("Invalid header");
      return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
    }),
  );
  // Only the isolated test server replaces the pinned origin. The deployed
  // worker and the ordinary local development server share the same policy.
  if (testRelay) {
    for (const name of ["/protection.js", "/index.html"]) {
      const src = files.get(name).toString();
      files.set(name, Buffer.from(src.replace("https://cdn.moq.pro/pn8r71xpkedys", "http://127.0.0.1:TEST_PORT/pn8r71xpkedys")));
    }
  }
  if (testRelay)
  headers["Content-Security-Policy"] = headers[
    "Content-Security-Policy"
  ].replace("connect-src ", "connect-src ws://127.0.0.1:* ws://localhost:* ");
  const server = createServer((req, res) => {
    if (!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(req.headers.host))
      return res.writeHead(403, headers).end();
    if (req.method !== "GET" && req.method !== "HEAD")
      return res.writeHead(405, { ...headers, Allow: "GET, HEAD" }).end();
    const [path] = req.url.split("?");
    const name = path === "/" ? "/index.html" : path;
    const body = files.get(name);
    if (!body) return res.writeHead(404, headers).end();
    res.writeHead(200, {
      ...headers,
      "Content-Type": types[extname(name)],
      "Content-Length": body.length,
    });
    res.end(req.method === "HEAD" ? undefined : body);
  });
  if (testRelay) server.once("listening", () => {
    for (const name of ["/protection.js", "/index.html"])
      files.set(name, Buffer.from(files.get(name).toString().replace("TEST_PORT", String(server.address().port))));
  });
  return server;
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const port = Number(process.env.PORT ?? 4179);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error("Invalid PORT");
  const server = createDemoServer();
  server.listen(port, "127.0.0.1", () =>
    console.log("Demo at http://127.0.0.1:" + server.address().port),
  );
}
