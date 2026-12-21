# Artist Space demo

[Play the demo](https://artist-space.dev/) · [Use your own MoQ relay](RELAY.md)

**Night Shift** is an eight-bar dub house loop you can take apart and remix in a browser. The drums, bass, keys and echo are synthesized on your device. Play with headphones to hear the effect of moving a layer from left to right or toward your seat.

## Run locally

Use Node.js 22 or later. From the project folder, run the following commands.

```sh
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

Local playback needs no relay or account. To broadcast, provide a trusted HTTPS relay that supports both your browser’s transport and the MoQ protocol. For your own project, follow the [MoQ Pro setup guide](RELAY.md). Keep the signing key on your computer. Paste only temporary tokens into the demo.

1. Open **Go live → Broadcast**, enter your relay and supply a publish token if required. Review the active inputs and choose **Start broadcast**.
2. Give the second device the same relay address and room ID, plus its own subscribe token when required. Choose **Go live → Listen** there. Listening pauses the local mixer.
3. On the host, the layer controls affect the stream. Monitor mute and volume only change local playback. To finish, open **On air → Stop broadcast**.

The relay receives the audible mix, including any active microphone or USB input. Room IDs alone do not provide access control. The relay can read the stream and other users may discover it. There is no end-to-end encryption. Source files stay in the browser.

The two ends use the same custom MoQ track, with 20 ms packets of 48 kHz stereo PCM16. Use this demo on both ends. The demo compresses each packet losslessly. The synthesized unity mix duplicated to stereo measured about 391 MB per listener-hour. Budget up to 1.536 Mbps (691 MB/hour) for noise or legacy PCM, plus transport overhead. The mix and relay determine actual traffic. Check relay limits and costs first. WebTransport is preferred where available. Use a relay with secure WebSocket support for browsers without WebTransport.

## Test and review

```sh
npx playwright install chromium webkit
npm test
WEBKIT=1 node tests/interface.mjs
WEBKIT=1 node tests/live.mjs
```

The live test uses two browser clients and an in-memory loopback relay. The input tests use generated audio and a synthetic media stream. Neither test requires a project key or access to physical audio hardware.

Run `node tests/public-scrub.mjs --source-only` before installing packages for a source check. The full test command rebuilds the demo and checks the source, static assets, package origins and third-party notices. Review the actual diff and Git history before publishing.

For hosting, serve only `dist/` over HTTPS and apply the headers in `dist/_headers`. Keep signing keys and temporary tokens outside the website, build inputs and repository.

## License

Choose either the [MIT License](LICENSE-MIT) or [Apache License 2.0](LICENSE-APACHE) for the original code and synthesized music. The bundled dependencies retain their [third-party notices](THIRD_PARTY.md).

The [MoQ wordmark](https://moq.dev/home/logo.svg) is reproduced unchanged from the official project to identify the protocol. The project license does not grant rights to third-party trademarks.
