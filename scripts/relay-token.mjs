// Local only. The official signer reads the key directly from stdin.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export function signingArgs([role, project, room, ...extra]) {
  if (extra.length || !["publish", "subscribe"].includes(role)) {
    throw Error(
      "Choose publish or subscribe, followed by the project and room ID.",
    );
  }
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(project ?? "") ||
    project === "anon"
  ) {
    throw Error("Use the project path segment from your relay URL.");
  }
  if (!/^[a-f0-9]{32}$/.test(room ?? "")) {
    throw Error("Copy the 32-character room ID from Live audio.");
  }
  return [
    "auth",
    "sign",
    "--key",
    "-",
    "--root",
    project,
    `--${role}`,
    `spatial-demo/${room}`,
    "--ttl",
    "10m",
  ];
}

function main() {
  const args = signingArgs(process.argv.slice(2));
  if (process.stdin.isTTY)
    throw Error("Redirect the local key file to stdin. See RELAY.md.");
  const result = spawnSync("moq", args, {
    stdio: ["inherit", "pipe", "ignore"],
    encoding: "utf8",
    timeout: 15000,
    maxBuffer: 16384,
  });
  if (result.error?.code === "ENOENT") {
    throw Error(
      "Install the official moq CLI and put it on PATH. See RELAY.md.",
    );
  }
  const token = result.stdout?.trim() ?? "";
  if (
    result.status !== 0 ||
    token.length > 8192 ||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
  ) {
    throw Error(
      "Signing failed. Check your private key, project scope and moq version.",
    );
  }
  process.stdout.write(token + "\n");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
