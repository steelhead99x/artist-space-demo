# Use your own MoQ Pro project

The mixer works offline once loaded. Live audio sends your mix, including any active input, to the relay. Rind encrypts and signs the mix in the browser. The relay sees room IDs and traffic patterns. Use a trusted relay and check its usage limits before broadcasting.

## Prepare a room

1. In [MoQ Pro](https://moq.pro/), confirm the HTTPS relay address and signing key for your project. This example assumes a single project path, such as `https://cdn.moq.pro/your-project`. Use the address your project specifies. The dashboard URL and the public `/anon` route won't work for this setup.
2. Keep the private JWK **outside the repository and any served folder** on a trusted computer. Never paste it into the demo, an online token generator or a chat. Only the person issuing tokens needs the key.
3. Install the [official MoQ CLI](https://doc.moq.dev/setup/install) and Node.js 22 or later. The helper was tested with `moq` 0.22.5. Open **Go live → Broadcast**, enter the project relay address and copy **Room ID**.

## Issue two short-lived tokens

Run these commands from the checkout in a private terminal. Replace the project, room and key path. The room ID is exactly 32 lowercase hexadecimal characters.

```sh
PROJECT='your-project'
ROOM='paste-the-room-id-here'
KEY="$HOME/.config/moq/project.jwk"

node scripts/relay-token.mjs publish "$PROJECT" "$ROOM" < "$KEY"
```

Paste the output into **Temporary relay token** on the broadcasting device and choose **Start broadcast**. Keep the publish token to yourself.

```sh
node scripts/relay-token.mjs subscribe "$PROJECT" "$ROOM" < "$KEY"
```

After **Start broadcast**, choose **Copy listener code**. Give the listener the relay address, private listener code and **subscribe** token over a trusted channel. The code includes the room ID, the decryption key and the host’s public verification key. Keep it out of the relay URL and never use it as a token. On the other device, choose **Go live → Listen** and enter those three values. Each token is a bearer credential. Anyone with a copy can use it until expiry. Keep tokens out of URLs, logs, screenshots and source control.

## Scope and troubleshooting

The helper forwards the key on standard input to [`moq auth sign`](https://doc.moq.dev/bin/cli#auth). Each token grants one role for the [prefix](https://doc.moq.dev/bin/relay/auth#tokens) `spatial-demo/<room-id>` and its descendants under the project root. Tokens expire after ten minutes. To continue, issue fresh tokens and reconnect. Changing the room ID requires new tokens. Every restart also requires a fresh listener code, even when the room ID stays the same. The host’s private signing seed stays inside the broadcast worker.

Authenticated connections require a relay that accepts [MoQ Lite 07 SETUP tokens](https://doc.moq.dev/lib/js/net). The demo disables URL fallback for tokens. If a connection fails, check the relay address, matching project and room, role, expiry and relay version. Confirm the relay actually enforces authorization before sending private material.

To verify the helper locally, run `node tests/token.mjs --interop`. It uses a disposable signing key and checks both roles with the CLI. It never connects to a relay or tests your project account.
