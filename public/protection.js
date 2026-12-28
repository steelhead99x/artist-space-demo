// A code is a bearer credential. Never append it to a relay or page URL.
// The ID is public. The signing seed stays inside the host’s WASM instance.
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
  const material = sending ? { room, key: rind.random_key() } : parseCode(code);
  const { key } = material;
  let context, publicKey, listenerCode;
  try {
    if (material.room !== room) throw Error("Check the room and listener code.");
    context = sending ? new rind.Sender(key) : new rind.Receiver(key, material.publicKey);
    publicKey = sending ? context.public_key() : material.publicKey;
    if (sending) listenerCode = ["as1", room, encode(key), encode(publicKey)].join(".");
  } finally {
    key.fill(0);
  }
  const aad = new TextEncoder().encode(
    JSON.stringify(["spatial-demo", room, trackName, encode(publicKey)]),
  );
  let sequence = 0,
    closed = false;
  function close() {
    if (closed) return;
    closed = true;
    context.free();
  }
  if (sending)
    return {
      close,
      code: listenerCode,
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
        return context.seal(body, aad);
      },
    };
  return {
    close,
    open(wire) {
      if (closed || wire.length <= overhead || wire.length > 3840 + overhead)
        throw Error("Invalid audio frame.");
      const body = context.open(wire, aad);
      const next = new DataView(body.buffer, body.byteOffset, 4).getUint32(0);
      // Only ordered frames reach the decoder. A late join can start anywhere.
      if (next === 0) throw Error("Invalid audio sequence.");
      if (next <= sequence) return null;
      sequence = next;
      return body.subarray(4);
    },
  };
}

export const moqProRelay = "https://cdn.moq.pro/pn8r71xpkedys";
// Existing embeds can keep importing the original name.
export { moqProRelay as hikdRelay };
export function relayUrl(relay) {
  if (relay !== moqProRelay) throw Error("Use the Artist Space moq.pro relay.");
  return new URL(moqProRelay);
}

export function requireToken(token) {
  if (typeof token !== "string" || token.length > 8192 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token))
    throw Error("Enter a temporary moq.pro token for this room. Never enter a private key.");
}
