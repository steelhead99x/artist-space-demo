import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { signingArgs } from "../scripts/relay-token.mjs";

const script = fileURLToPath(
  new URL("../scripts/relay-token.mjs", import.meta.url),
);
const project = "pn8r71xpkedys";
const room = "0123456789abcdef0123456789abcdef";
const roles = ["publish", "subscribe"];

for (const role of roles) {
  assert.deepEqual(signingArgs([role, project, room]), [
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
  ]);
}
for (const ttl of ["1m", "90m", "240m", "1h", "4h"]) {
  assert.equal(signingArgs(["publish", project, room, ttl]).at(-1), ttl);
}
for (const ttl of ["", "0m", "241m", "5h", "1d", "10", "--unbounded"]) {
  assert.throws(() => signingArgs(["publish", project, room, ttl]));
}
for (const badProject of [
  "",
  ".",
  "..",
  "anon",
  "example-project",
  "-x",
  "a/b",
  "a?b",
  "https://example.org",
  "*",
]) {
  assert.throws(() => signingArgs(["publish", badProject, room]));
}
for (const badRoom of [
  "",
  "*",
  "../",
  room.toUpperCase(),
  room.slice(1),
  room + "/other",
]) {
  assert.throws(() => signingArgs(["subscribe", project, badRoom]));
}
assert.throws(() => signingArgs(["both", project, room]));
assert.throws(() => signingArgs(["publish", project, room, "1h", "extra"]));

const missing = spawnSync(
  process.execPath,
  [script, "publish", project, room],
  {
    input: "dummy input",
    env: { PATH: "" },
    encoding: "utf8",
  },
);
assert.equal(missing.status, 1);
assert.equal(missing.stdout, "");
assert.match(missing.stderr, /Install the official moq/);
assert.doesNotMatch(missing.stderr, /dummy input/);
console.log("Relay token arguments and missing CLI checks passed.");

// Optional offline integration. Only the disposable public key touches disk.
if (process.argv.includes("--interop")) {
  const dir = mkdtempSync(join(tmpdir(), "demo-moq-"));
  const publicKey = join(dir, "public.jwk");
  const run = (command, args, input) => {
    const result = spawnSync(command, args, { input, timeout: 20000 });
    assert.equal(result.status, 0, "Check the moq CLI version and PATH.");
    return result.stdout;
  };
  try {
    const key = run("moq", [
      "auth",
      "generate",
      "--algorithm",
      "ES384",
      "--out",
      "-",
      "--public",
      publicKey,
    ]);
    // Exercise both the CLI's base64url export and a raw JSON project JWK.
    const raw = Buffer.from(key.toString().trim(), "base64url");
    for (const role of roles) {
      const start = Math.floor(Date.now() / 1000);
      const signed = run(
        process.execPath,
        [script, role, project, room],
        role === "publish" ? key : raw,
      );
      const verified = run(
        "moq",
        ["auth", "verify", "--key", publicKey, "--in", "-"],
        signed,
      );
      const { exp, ...scope } = JSON.parse(verified);
      assert.deepEqual(scope, {
        root: project,
        [role]: [`spatial-demo/${room}/**`],
      });
      assert.ok(
        exp >= start + 600 && exp <= Math.floor(Date.now() / 1000) + 600,
      );
    }
    const invalid = spawnSync(
      process.execPath,
      [script, "publish", project, room],
      {
        input: "dummy input",
        encoding: "utf8",
        timeout: 20000,
      },
    );
    assert.equal(invalid.status, 1);
    assert.equal(invalid.stdout, "");
    assert.match(invalid.stderr, /Signing failed/);
    assert.doesNotMatch(invalid.stderr, /dummy input/);
    console.log("MoQ CLI verified both 10-minute, single-role grants offline.");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
