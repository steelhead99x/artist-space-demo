import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import init, { Sender, Receiver, random_key } from "./pkg/rind.js";

const wasm = await readFile(new URL("./pkg/rind_bg.wasm", import.meta.url));
assert.doesNotMatch(wasm.toString("latin1"), /\/(?:home|Users)\/|[a-z]:\\Users\\/i);
await init({ module_or_path: wasm });
const key = random_key();
const sender = new Sender(key);
const other = new Sender(key);
const publisher = sender.public_key();
assert.equal(publisher.length, 32);
assert.notDeepEqual(publisher, other.public_key());
const receiver = new Receiver(key, publisher);
const wrongKey = new Receiver(random_key(), publisher);
const wrongSender = new Receiver(key, other.public_key());
const aad = new TextEncoder().encode("example room");
for (const length of [60, 3021, 3844, 60]) {
  const audio = crypto.getRandomValues(new Uint8Array(length));
  const packet = sender.seal(audio, aad);
  assert.equal(packet.length, length + 104);
  assert.notDeepEqual(packet, sender.seal(audio, aad));
  assert.deepEqual(receiver.open(packet, aad), audio);
  assert.throws(() => wrongKey.open(packet, aad));
  assert.throws(() => wrongSender.open(packet, aad));
  assert.throws(() => receiver.open(packet, aad.slice(1)));
  for (const index of [0, 64, 88, packet.length - 1]) {
    const bad = packet.slice();
    bad[index] ^= 1;
    assert.throws(() => receiver.open(bad, aad));
  }
}
assert.throws(() => new Sender(key.slice(1)));
assert.throws(() => new Receiver(key, publisher.slice(1)));
assert.throws(() => receiver.open(new Uint8Array(23), aad));
assert.throws(() => sender.seal(new Uint8Array(3845), aad));
for (const context of [receiver, wrongKey, wrongSender, sender, other]) context.free();
key.fill(0);
console.log("Rind audio encryption, signatures and rejected packets passed");
