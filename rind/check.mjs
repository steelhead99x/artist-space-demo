import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import init, {
  encrypt,
  decrypt,
  random_key,
  sign,
  signing_public,
  verify,
} from "./pkg/rind.js";

const wasm = await readFile(new URL("./pkg/rind_bg.wasm", import.meta.url));
assert.doesNotMatch(wasm.toString("latin1"), /\/(?:home|Users)\/|[a-z]:\\Users\\/i);
await init({ module_or_path: wasm });
const listeningKey = random_key();
const seed = random_key();
const publisher = signing_public(seed);
for (const key of [listeningKey, seed, publisher]) assert.equal(key.length, 32);
assert.notDeepEqual(seed, listeningKey);

const aad = new TextEncoder().encode("example room");
for (const length of [60, 3021, 3840]) {
  const audio = crypto.getRandomValues(new Uint8Array(length));
  const packet = encrypt(listeningKey, audio, aad);
  assert.equal(packet.length, length + 40);
  assert.notDeepEqual(packet, encrypt(listeningKey, audio, aad));
  const signature = sign(seed, packet);
  assert.equal(signature.length, 64);
  assert(verify(publisher, packet, signature));
  assert(!verify(signing_public(random_key()), packet, signature));
  assert.deepEqual(decrypt(listeningKey, packet, aad), audio);
  assert.throws(() => decrypt(random_key(), packet, aad));
  assert.throws(() => decrypt(listeningKey, packet, aad.slice(1)));
  packet[30] ^= 1;
  assert(!verify(publisher, packet, signature));
  assert.throws(() => decrypt(listeningKey, packet, aad));
}
assert.throws(() => encrypt(listeningKey.slice(1), aad, aad));
assert.throws(() => decrypt(listeningKey, new Uint8Array(23), aad));
assert.throws(() => signing_public(seed.slice(1)));
console.log("Rind audio encryption, signatures and rejected packets passed");
