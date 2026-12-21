import { pack, unpack } from "./packet.js";
import { Clock, Connection, Origin, Path, Time } from "@moq/net";

// Relays can read the audio and announce the room path. A random address
// avoids accidental collisions. Access control belongs to the relay.
const trackName = "pcm-delta-v1-48000-stereo-20ms";
const legacyName = "pcm-s16le-48000-stereo-20ms";
const modules = new WeakMap();

function loadProcessors(context) {
  if (!modules.has(context)) {
    const url = new URL("./capture.js", import.meta.url);
    modules.set(
      context,
      context.audioWorklet.addModule(url).catch((error) => {
        modules.delete(context);
        throw error;
      }),
    );
  }
  return modules.get(context);
}

function relayUrl(relay) {
  let url;
  try {
    url = new URL(relay);
  } catch {
    throw Error("Enter the HTTPS address of a MoQ relay.");
  }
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

export function publish(options) {
  return start(options, true);
}

export function listen(options) {
  return start(options, false);
}

async function start(options, sending) {
  const { context, source, destination, relay, room, signal, onStatus, onEnd } =
    options;
  if (!Promise.withResolvers || !AbortSignal.any || !signal?.throwIfAborted) {
    throw Error(
      "This browser lacks the live relay APIs. Update your browser or iPadOS, then reopen the demo.",
    );
  }
  signal.throwIfAborted();
  if (!/^[a-f0-9]{32}$/.test(room)) throw Error("Check the room link.");
  if (context.sampleRate !== 48000 || !context.audioWorklet) {
    throw Error(
      "Live audio needs a 48 kHz AudioWorklet. Open the HTTPS site in a current browser.",
    );
  }
  const url = relayUrl(relay);
  const token = (options.token ?? "").trim();
  if (
    token &&
    (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token) ||
      token.length > 8192 ||
      /^\/anon(?:\/|$)/.test(url.pathname))
  ) {
    throw Error(
      "Use a temporary access token and your project relay. Never enter a signing key.",
    );
  }
  // Send the worklet's media directly to a dedicated worker. The page
  // handles control messages only, even when dragging or importing files.
  onStatus?.("Preparing stereo audio…");
  const worker = new Worker(import.meta.url, { type: "module" });
  return new Promise((resolve, reject) => {
    let node,
      ready = false,
      stopped = false;
    const timer = setTimeout(
      () => finish("Live setup timed out. Check the relay and room."),
      32000,
    );
    function stop() {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (node) {
        node.onprocessorerror = null;
        node.port.postMessage(null);
        node.port.close();
        if (sending)
          try {
            source.disconnect(node);
          } catch {}
        node.disconnect();
      }
      worker.postMessage(null);
      setTimeout(() => worker.terminate(), 1000);
    }
    function finish(reason) {
      if (stopped) return;
      stop();
      if (ready) onEnd?.(reason);
      else reject(signal.aborted ? signal.reason : Error(reason));
    }
    const abort = () => (ready ? stop() : finish("Cancelled"));
    signal.addEventListener("abort", abort, { once: true });
    worker.onerror = () =>
      finish("The live audio worker stopped. Reconnect to resume.");
    worker.onmessage = ({ data }) => {
      if (stopped) return;
      if (data.end) return finish(data.end);
      if (data.status) onStatus?.(data.status);
      if (data.ready) {
        clearTimeout(timer);
        if (sending) {
          source.connect(node);
          node.connect(context.destination);
        }
        ready = true;
        resolve(stop);
      }
    };
    loadProcessors(context)
      .then(() => {
        if (stopped) return;
        node = new AudioWorkletNode(
          context,
          sending ? "artsp-capture" : "artsp-playout",
          {
            numberOfInputs: sending ? 1 : 0,
            outputChannelCount: [2],
            channelCount: 2,
            channelCountMode: "explicit",
          },
        );
        node.onprocessorerror = () =>
          finish("Audio processing stopped. Reconnect to resume.");
        const { port1, port2 } = new MessageChannel();
        node.port.postMessage(port1, [port1]);
        if (!sending) node.connect(destination);
        worker.postMessage(
          { sending, room, url: url.href, token, port: port2 },
          [port2],
        );
      })
      .catch(() => finish("Couldn’t start the stereo processor."));
  });
}

if (typeof document === "undefined" && typeof self !== "undefined") {
  const control = new AbortController();
  self.onmessage = ({ data }) => {
    if (!data) {
      control.abort();
      return;
    }
    stream(data, control.signal).catch((error) =>
      self.postMessage({ end: error.message }),
    );
  };
}
async function stream({ sending, room, url: address, token, port }, signal) {
  const url = relayUrl(address);
  const path = Path.from("spatial-demo", room);
  const onStatus = (status) => self.postMessage({ status });
  const onEnd = (end) => self.postMessage({ end });
  const origin = new Origin.Producer();
  let connection, route, request, broadcast, reader, timer;
  let stopped = false;
  let ready = false;

  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
    port.close();
    reader?.close();
    broadcast?.close();
    request?.close();
    route?.close();
    origin.close();
    // The capture tap is already gone. Withdraw the route cleanly and
    // let MoQ drain the in-flight transport for at most one second.
    if (connection) void connection.close().catch(() => connection.abort());
  }

  function ended(reason) {
    if (stopped) return;
    stop();
    if (ready) {
      onStatus?.(reason);
      onEnd?.(reason);
    }
  }

  signal.addEventListener("abort", stop, { once: true });
  let issue;
  try {
    issue = token
      ? "Couldn’t connect. Check the relay address, token expiry and room permissions."
      : "Couldn’t connect to the relay. Check its address and try again.";
    onStatus?.("Connecting to the relay…");
    connection = await Connection.connect({
      url,
      signal,
      // Older Lite versions can put credentials in the URL. Require a
      // SETUP token with no URL fallback and no automatic GOAWAY redial.
      ...(token && { tokens: [token], versions: ["moq-lite-07"] }),
      timeout: Clock.Duration.secs(12),
      webtransport: { enabled: url.protocol === "https:" },
      ...(sending ? { publish: origin.consume() } : { consume: origin }),
    });
    if (stopped) {
      connection.abort();
      signal.throwIfAborted();
    }
    const transport =
      connection.transport === "webtransport" ? "WebTransport" : "WebSocket";
    const lostConnection = token
      ? "Relay disconnected. If your token expired, get a new " +
        (sending ? "publish" : "subscribe") +
        " token before reconnecting."
      : "Relay disconnected. Reconnect to resume.";
    connection.closed.then(() => ended(lostConnection));
    connection.draining.then(() =>
      ended("The relay is restarting. Reconnect to resume."),
    );
    if (sending) {
      route = origin.route(path, { hidden: true });
      const outputs = [trackName, legacyName].map((name) => {
        const track = route.broadcast.createTrack(name, {
          timescale: Time.Timescale.MILLI,
          maxAge: Clock.Duration.millis(250),
        });
        return { track, wanted: track.demand().wanted, name };
      });
      port.onmessage = ({ data: { buffer, end } }) => {
        if (stopped) return;
        port.postMessage(1);
        try {
          for (const { track, wanted, name } of outputs) {
            if (!wanted.peek()) continue;
            track.writeFrame({
              timestamp: Time.Timestamp.fromMillis(Math.floor(end / 48)),
              payload:
                name === trackName ? pack(buffer) : new Uint8Array(buffer),
            });
          }
        } catch {
          ended("The stream stopped. Reconnect to resume.");
        }
      };
      route.announce();
      onStatus?.("Sharing live stereo over " + transport + ".");
    } else {
      issue =
        "No audio found. Check the room link and ask the host to start sharing.";
      onStatus?.("Waiting for the host’s audio…");
      timer = setTimeout(() => ended(issue), 12000);
      // The publisher and listener can arrive at a relay concurrently.
      // Follow through an initial empty announcement table until the deadline.
      if (origin.discovery.peek() === false) {
        request = origin.request(path);
        broadcast = await request.broadcast();
      } else {
        request = origin.follow(path);
        broadcast =
          request.active.peek() ??
          (await Promise.race([
            request.active.changed(),
            request.closed.then(() => undefined),
          ]));
      }
      if (!broadcast || stopped) throw Error(issue);
      request.active.changed(() => ended("The host stopped sharing."));
      const subscribe = (name) =>
        broadcast
          .track(name)
          .subscribe({
            ranges: [
              {
                start: {
                  live: {
                    min: Clock.Duration.millis(100),
                    max: Clock.Duration.millis(240),
                  },
                },
              },
            ],
          })
          .ordered();
      reader = subscribe(trackName);
      let first = await reader.readFrame().catch(() => undefined);
      if (!first && !stopped) {
        reader.close();
        reader = subscribe(legacyName);
        first = await reader.readFrame();
      }
      if (!first || stopped) throw Error(issue);
      clearTimeout(timer);

      let lastFrame = performance.now();
      const checkAudio = () => {
        if (performance.now() - lastFrame >= 8000) {
          ended("Live audio stopped arriving. Try the room link again.");
        } else {
          timer = setTimeout(checkAudio, 2000);
        }
      };
      timer = setTimeout(checkAudio, 2000);
      const deliver = ({ payload }) => {
        const buffer = unpack(payload);
        lastFrame = performance.now();
        port.postMessage(buffer, [buffer]);
      };
      deliver(first);
      onStatus?.("Receiving live stereo over " + transport + ".");
      const play = async () => {
        while (!stopped) {
          const frame = await reader.readFrame();
          if (!frame || stopped) break;
          deliver(frame);
        }
        ended("The host stopped sharing.");
      };
      play().catch(() =>
        ended("Live audio disconnected. Try the room link again."),
      );
    }
    signal.throwIfAborted();
    ready = true;
    self.postMessage({ ready: true });
  } catch {
    stop();
    signal.throwIfAborted();
    throw Error(issue);
  }
}
