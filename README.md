# Artist Space · Night Shift

[**Play Night Shift**](https://artist-space.dev/) · [Use the moq.pro relay](RELAY.md) · [Behind the mix](https://hikd.ai/posts/artist-space-dev/) · [Artist Space rooms](https://beta.artist-space.com/community)

Night Shift is an open-source spatial audio mixer that runs in your browser. Put on headphones, press **Play mix** and drag the drums from left to right. Then leave the drums in place and move your seat.

[![Artist Space’s Night Shift mixer with drums, bass, keys and echo arranged around the listener](public/night-shift.jpg)](https://artist-space.dev/)

## Try it with your band

1. Put on headphones and press **Play mix**. Each band member can try the controls on their own device.
2. Choose a layer and load a recording. Drag the instruments apart, then move the listener to hear the mix from a different seat.
3. For a live stereo broadcast, ask your host for a temporary [moq.pro relay token](RELAY.md). For a rehearsal where everyone plays and talks, use [Artist Space rooms](https://beta.artist-space.com/community).

Your browser synthesizes all four parts of an eight-bar dub house loop at 108 BPM. You can remix it without an account or a relay.

- **Hear the room.** Solo **Drums**, choose **High** under Depth and pull the drums closer. Switch spatial audio off to compare.
- **Bring your own sound.** Select a layer to replace it with a clip, microphone or USB instrument. Your audio stays on your device until you start a broadcast.
- **Go live.** Send an encrypted stereo mix through the [moq.pro relay](RELAY.md). Share the listener code privately. For live video, visit [Artist Space rooms](https://beta.artist-space.com/community).

## Run locally

Use Node.js 22 or later and Rust via rustup. The [Rind adapter](rind/README.md) builds locally with the pinned Rust and WebAssembly toolchain. Install the matching CLI once.

```sh
cargo install --locked wasm-bindgen-cli --version 0.2.130
npm ci
npm run build
npm start
```

Open [the local demo](http://127.0.0.1:4179/) and press **Play mix**. The server listens on this computer only. After editing the source, rebuild and restart the server.

- **Move a layer** by dragging its marker. With a keyboard, use Tab and the arrow keys. Shift moves farther and Home restores the marker.
- **Change a sound** by selecting its name under Layers. Choose a mono or stereo clip up to two minutes and 20 MB. The first eight bars at 108 BPM play on repeat. Shorter clips repeat to fill the loop. Long compressed files prepare in real time for about 18 seconds. Close the input dialog to cancel. Support depends on the browser’s audio decoder.
- **Use an interface** by connecting it before opening the input picker. Choose the USB input or system default, wear headphones and select **Connect input and play**. Some browsers only reveal device names after permission. One input can be open at a time. Pause releases it.
- **Reset mix** restores positions and layer controls. To undo an input change, choose **Restore original loop** on that layer.

## Send a stereo mix over MoQ

Local playback needs no relay or account. To broadcast, use a temporary moq.pro token. Hosts can follow the [moq.pro setup guide](RELAY.md). Keep the signing key on your computer. Paste only temporary tokens into the demo.

1. Open **Go live → Broadcast**, supply a publish token. Review the active inputs and choose **Start broadcast**.
2. Choose **Copy listener code**. Send the code privately with a separate subscribe token. On the other device, choose **Go live → Listen** and paste those values. Listening pauses the local mixer.
3. On the host, the layer controls affect the stream. Monitor mute and volume only change local playback. To finish, open **On air → Stop broadcast**.

Rind encrypts and signs the mix, including any active microphone or USB input, in the host’s browser. Listeners check the signature before decrypting. The moq.pro relay can see the room ID, size and timing of packets. The listener code carries the listening key and the host’s public verification key. Anyone with the code and relay access can listen or record, so share it through a trusted channel. A restart generates new keys. Previous codes can still open captured packets from their original broadcast. Protect the code as you would a password.

Both devices need the updated demo with WebAssembly enabled. There’s no fallback to unencrypted audio. Local playback still works without Rind. For live video, use [the full Artist Space rooms](https://beta.artist-space.com/community).

The two ends use the same custom MoQ track, with 20 ms packets of 48 kHz stereo PCM16. Use this demo on both ends. The demo compresses each packet losslessly. The synthesized unity mix duplicated to stereo measured about 391 MB per listener-hour before protection. The counter, signature, nonce and authentication tag add 108 bytes per packet, about 19.4 MB/hour. Budget up to 711 MB/hour per stream plus transport overhead. The mix and relay determine actual traffic. Check relay limits and costs first. WebTransport is preferred where available. Use a relay with secure WebSocket support for browsers without WebTransport.

## Test and review

```sh
npx playwright install chromium webkit
npm test
WEBKIT=1 node tests/interface.mjs
WEBKIT=1 node tests/live.mjs
```

The live test uses two browser clients and an in-memory loopback relay. The input tests use generated audio and a synthetic media stream. Neither test requires a project key or access to physical audio hardware.

Run `node tests/public-scrub.mjs --source-only` before installing packages for a source check. The full test command rebuilds the demo and checks the source, static assets, package origins and third-party notices. Review the actual diff and Git history before publishing.

## Deploy

artist-space.dev is the `artist-space-demo` Cloudflare Worker, configured in `wrangler.jsonc`. Merge to `main`, then deploy that checkout so the site and the repository stay the same.

```sh
git switch main && git pull --ff-only
npm ci
npm run deploy
```

The command rebuilds, runs the release check and uploads `dist/`. It needs a Cloudflare sign-in with access to the Worker. Run `npm test` first.

After deploying, `npm run check:live` compares the site with your build. The `Live site` workflow runs the same check against `main` once a day and fails if they differ.

For hosting elsewhere, serve only `dist/` over HTTPS and apply the headers in `dist/_headers`. Keep signing keys and temporary tokens outside the website, build inputs and repository.

## License

Choose either the [MIT License](LICENSE-MIT) or [Apache License 2.0](LICENSE-APACHE) for the original code and synthesized music. The bundled dependencies retain their [third-party notices](THIRD_PARTY.md) and [Rind adapter notices](rind/NOTICES.txt).

The Artist Space name and artwork identify the project. The code and music licenses do not grant trademark rights.

The [MoQ wordmark](https://moq.dev/home/logo.svg) is reproduced unchanged from the official project to identify the protocol.
