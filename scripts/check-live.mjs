// Compare the published site with this checkout's build. Read-only.
import { readFile } from "node:fs/promises";
import { siteFiles } from "../build.mjs";

const site = "https://artist-space.dev/";
const different = [];
for (const name of siteFiles) {
  const url = new URL(name === "index.html" ? "" : name, site);
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  const built = await readFile(new URL("../dist/" + name, import.meta.url));
  const live = Buffer.from(await response.arrayBuffer());
  if (!response.ok || !built.equals(live)) different.push(name);
}
if (different.length) {
  console.error("The live site differs from this build: " + different.join(", "));
  process.exitCode = 1;
} else {
  console.log("All " + siteFiles.length + " live files match this build.");
}
