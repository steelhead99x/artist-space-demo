// A code is a bearer credential. Never append it to a relay or page URL.
// The ID is public. Only the host worker holds the signing seed.
export const trackName = "rind-v1-pcm-delta-48000-stereo-20ms";
export const overhead = 64 + 24 + 16 + 4; // signature, nonce, tag, sequence
const encode = (bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
function decode(value) {
  const bytes = Uint8Array.from(
    atob(value.replaceAll("-", "+").replaceAll("_", "/") + "="),
    (c) => c.charCodeAt(0),
  );
  if (bytes.length !== 32 || encode(bytes) !== value)
    throw Error("Invalid listener code.");
  return bytes;
}
export function parseCode(code) {
  const match = /^as1\.([a-f0-9]{32})\.([\w-]{43})\.([\w-]{43})$/.exec(code);
  if (!match) throw Error("Paste the full listener code from the host.");
  return { room: match[1], key: decode(match[2]), publicKey: decode(match[3]) };
}

export async function protect(room, sending, code) {
  const rind = await import("./rind.js");
  await rind.default();
  const seed = sending ? rind.random_key() : null;
  const material = sending
    ? { room, key: rind.random_key(), publicKey: rind.signing_public(seed) }
    : parseCode(code);
  if (material.room !== room) throw Error("Check the room and listener code.");
  const { key, publicKey } = material;
  const aad = new TextEncoder().encode(
    JSON.stringify(["spatial-demo", room, trackName, encode(publicKey)]),
  );
  let sequence = 0,
    closed = false;
  function close() {
    closed = true;
    key.fill(0);
    seed?.fill(0);
  }
  if (sending)
    return {
      close,
      code: ["as1", room, encode(key), encode(publicKey)].join("."),
      seal(payload) {
        if (
          closed ||
          sequence === 0xffffffff ||
          !payload.length ||
          payload.length > 3840
        )
          throw Error("Restart this broadcast.");
        const body = new Uint8Array(4 + payload.length);
        new DataView(body.buffer).setUint32(0, ++sequence);
        body.set(payload, 4);
        const sealed = rind.encrypt(key, body, aad);
        const wire = new Uint8Array(64 + sealed.length);
        wire.set(rind.sign(seed, sealed));
        wire.set(sealed, 64);
        return wire;
      },
    };
  return {
    close,
    open(wire) {
      if (closed || wire.length <= overhead || wire.length > 3840 + overhead)
        throw Error("Invalid audio frame.");
      const sealed = wire.subarray(64);
      if (!rind.verify(publicKey, sealed, wire.subarray(0, 64)))
        throw Error("Wrong broadcast.");
      const body = rind.decrypt(key, sealed, aad);
      const next = new DataView(body.buffer, body.byteOffset, 4).getUint32(0);
      // Only ordered frames reach the decoder. A late join can start anywhere.
      if (next <= sequence) return null;
      sequence = next;
      return body.subarray(4);
    },
  };
}

export function relayUrl(relay) {
  let url;
  try {
    url = new URL(relay);
    decodeURIComponent(url.href);
  } catch {
    throw Error("Enter the HTTPS address of a MoQ relay.");
  }
  if (/as1\.[a-f0-9]{32}\./i.test(decodeURIComponent(url.href)))
    throw Error(
      "Keep the listener code out of the relay address. Paste it under Listen.",
    );
  const local = (name) => ["localhost", "127.0.0.1", "[::1]"].includes(name);
  const loopback =
    url.protocol === "http:" && local(url.hostname) && local(location.hostname);
  if (
    (!loopback && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw Error(
      "Use an HTTPS relay address without credentials, query or fragment.",
    );
  }
  return url;
}
