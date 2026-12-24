# Live audio protection

This adapter builds [Rind](https://rind.kixel.ai/) for the browser.
The host creates two independent random values. One is a listening key
shared with guests. The other is the signing seed, generated inside WebAssembly and cleared as soon as the
host’s signing key is initialized. Each broadcast reuses one signing key and
one cipher. Closing the broadcast releases both. Guests need the host’s public verification key along with the
listening key. Treat the invitation as private. Anyone who gets a copy
can listen.

Rind’s `RandomizedNonceKey` encrypts each audio packet with
XChaCha20-Poly1305. It generates the 24-byte nonce and appends a 16-byte
authentication tag. The host uses Ed25519 to sign the sealed packet.
Listeners check the signature against the key from the invitation before
opening the packet. This checks that it came from the holder of the
signing seed. Room identity, packet order and key sharing are handled
by the caller.

## Build

Install Rust with rustup, Node.js 22 or newer and the exact CLI below.
From this directory, rustup reads the pinned toolchain and WebAssembly
target from `rust-toolchain.toml`.

```sh
cargo install --locked wasm-bindgen-cli --version 0.2.130
bash build.sh
```

The build also accepts a path to the same CLI in `WASM_BINDGEN`.
It uses the dependency versions in `Cargo.lock`, writes `pkg/rind.js` and
`pkg/rind_bg.wasm`, then runs `node check.mjs` against those files.
The checks cover packet sizes, round trips, incorrect keys, mismatched
room data, altered packets and invalid inputs. Neither build output nor
generated keys belong in Git.

Serve both generated files together on the same origin. Serve the Wasm
file as `application/wasm` and include `'wasm-unsafe-eval'` in the
page’s `script-src` policy. Keep the [dependency notices](NOTICES.txt)
with the release.
