import { build } from "esbuild";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
export const siteFiles = [
  "index.html",
  "mark.svg",
  "artist-space.svg",
  "moq.svg",
  "night-shift.jpg",
  "sitemap.xml",
  "robots.txt",
  "style.css",
  "music.js",
  "app.js",
  "icons.js",
  "scene.js",
  "spatial.js",
  "clip.js",
  "import.js",
  "capture.js",
  "live.js",
  "protection.js",
  "rind.js",
  "rind_bg.wasm",
  "rind-notices.txt",
];

const read = (file) => readFileSync(root + file, "utf8");

// Use the actual bundle inputs so newly shipped dependencies require a license review.
function notices(inputs) {
  const libs = new Set();
  for (const file of Object.keys(inputs)) {
    if (file === "public/live.js" || file === "public/packet.js") continue;
    const name = file.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1];
    if (!name || file.includes("/node_modules/"))
      throw new Error("Review new bundle input " + file);
    libs.add(name);
  }
  const names = [...libs].sort();
  if (names.join() !== "@moq/clock,@moq/net,@moq/qmux,@moq/signals,pako")
    throw new Error("Review licenses for " + names.join(", "));
  const packageList = names
    .map((name) => {
      const meta = JSON.parse(read("node_modules/" + name + "/package.json"));
      return "- " + name + " " + meta.version;
    })
    .join("\n");

  // The four MoQ packages omit LICENSE-MIT in npm. Its grant matches the
  // local MIT grant verbatim at the upstream revision linked below.
  const moq = read("LICENSE-MIT")
    .replace(
      "Copyright (c) 2026 Artist Space contributors",
      "Copyright (c) 2023 Luke Curley",
    )
    .trim();
  const pako = read("node_modules/pako/LICENSE").trim();
  const map = JSON.parse(read("node_modules/pako/dist/pako.mjs.map"));
  const zlib = map.sourcesContent[
    map.sources.indexOf("../src/zlib/inflate.mjs")
  ]
    .split("\n\n")[0]
    .replace(/^\/\/ ?/gm, "");
  if (
    !moq.includes("2023 Luke Curley") ||
    !zlib.includes("from any source distribution.")
  )
    throw new Error("Check upstream license texts");
  return `# Third-party notices

The live audio bundle includes the following packages. Run \`node build.mjs --notices\` after reviewing dependency updates.

${packageList}

## MoQ

The four @moq packages are distributed here under the [MIT option](https://github.com/moq-dev/moq/blob/06a764c5f469265194e00efc8d130aa87641d614/LICENSE-MIT).

~~~text
${moq}
~~~

## pako

[pako](https://github.com/nodeca/pako) is bundled and minified along with its port of zlib.

~~~text
${pako}
~~~

### zlib

~~~text
${zlib}
~~~
`;
}

async function main() {
  const result = await build({
    absWorkingDir: root,
    entryPoints: ["public/live.js"],
    bundle: true,
    external: ["./protection.js"],
    platform: "browser",
    format: "esm",
    target: "es2022",
    minify: true,
    // The SDK's diagnostics include relay paths and peer-supplied errors.
    // Live UI feedback comes from the adapter's own status messages.
    drop: ["console"],
    legalComments: "eof",
    metafile: true,
    write: false,
  });
  const text = notices(result.metafile.inputs);
  if (process.argv[2] === "--notices") {
    writeFileSync(root + "THIRD_PARTY.md", text);
    return;
  }
  if (text !== read("THIRD_PARTY.md") || text.includes("*/"))
    throw new Error("Review licenses and run node build.mjs --notices");
  const assets = new Map();
  for (const file of [...siteFiles, "_headers"]) {
    const path =
      root +
      ({
        "rind.js": "rind/pkg/rind.js",
        "rind_bg.wasm": "rind/pkg/rind_bg.wasm",
        "rind-notices.txt": "rind/NOTICES.txt",
      }[file] ?? "public/" + file);
    if (!lstatSync(path).isFile())
      throw new Error("Expected a regular file for " + file);
    assets.set(
      file,
      file === "live.js"
        ? "/*!\n" + text + "*/\n" + result.outputFiles[0].text
        : readFileSync(path),
    );
  }
  const dist = root + "dist";
  rmSync(dist, { recursive: true, force: true });
  mkdirSync(dist);
  for (const [name, body] of assets) writeFileSync(dist + "/" + name, body);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await main();
