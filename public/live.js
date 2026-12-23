import { pack, unpack } from "./packet.js";
import { Clock, Connection, Origin, Path, Time } from "@moq/net";

import { requireToken, relayUrl, parseCode, protect, trackName } from "./protection.js";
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

export function publish(options) {
  return start(options, true);
}

export function listen(options) {
  return start(options, false);
}

// Only display diagnostics written here. Network exceptions can include credentials.
class LiveSetupError extends Error {
  name = "LiveSetupError";
}

async function start(options, sending) {
  const { context, source, destination, relay, room, signal, onStatus, onEnd } =
    options;
  if (!Promise.withResolvers || !AbortSignal.any || !signal?.throwIfAborted) {
    throw new LiveSetupError(
      "This browser lacks the live relay APIs. Update your browser or iPadOS, then reopen the demo.",
    );
  }
  signal.throwIfAborted();
  if (!/^[a-f0-9]{32}$/.test(room)) throw new LiveSetupError("Check the listener code.");
  if (context.sampleRate !== 48000 || !context.audioWorklet) {
    throw new LiveSetupError(
      "Live audio needs a 48 kHz AudioWorklet. Open the HTTPS site in a current browser.",
    );
  }
  if (!sending && parseCode(options.code).room !== room)
    throw new LiveSetupError("Check the listener code.");
  const url = relayUrl(relay);
  const token = (options.token ?? "").trim();
  requireToken(token);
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
      else reject(signal.aborted ? signal.reason : new LiveSetupError(reason));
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
        if (sending) options.onCode?.(data.code);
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
          {
            sending,
            room,
            url: url.href,
            code: sending ? undefined : options.code,
            token,
            port: port2,
          },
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
async function stream(
  { sending, room, url: address, code, token, port },
  signal,
) {
  const url = relayUrl(address);
  requireToken(token);
  const path = Path.from("spatial-demo", room);
  const onStatus = (status) => self.postMessage({ status });
  const onEnd = (end) => self.postMessage({ end });
  const origin = new Origin.Producer();
  let cipher, connection, route, request, broadcast, reader, timer;
  let stopped = false;
  let ready = false;

  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
    cipher?.close();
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
    if (!ready) issue = reason;
    stop();
    if (ready) {
      onStatus?.(reason);
      onEnd?.(reason);
    }
  }

  signal.addEventListener("abort", stop, { once: true });
  let issue;
  try {
    issue =
      "Rind couldn’t start. Reload the demo and check that WebAssembly is enabled. No audio was sent.";
    onStatus?.("Preparing encrypted audio…");
    cipher = await protect(room, sending, code);
    if (signal.aborted) {
      cipher.close();
      signal.throwIfAborted();
    }
    issue = token
      ? "Couldn’t connect. Check the relay address, token expiry and room permissions."
      : "Couldn’t connect to the relay. Check its address and try again.";
    onStatus?.("Connecting to the relay…");
    connection = await Connection.connect({
      url,
      signal,
      // Older Lite versions can put credentials in the URL. Require a
      // SETUP token with no URL fallback and no automatic GOAWAY redial.
      tokens: [token], versions: ["moq-lite-07"],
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
      const track = route.broadcast.createTrack(trackName, {
        timescale: Time.Timescale.MILLI,
        maxAge: Clock.Duration.millis(250),
      });
      const wanted = track.demand().wanted;
      port.onmessage = ({ data: { buffer, end } }) => {
        if (stopped) return;
        try {
          if (!wanted.peek()) return;
          track.writeFrame({
            timestamp: Time.Timestamp.fromMillis(Math.floor(end / 48)),
            payload: cipher.seal(pack(buffer)),
          });
        } catch {
          ended("The stream stopped. Reconnect to resume.");
        } finally {
          if (!stopped) port.postMessage(buffer, [buffer]);
        }
      };
      route.announce();
      onStatus?.("Sharing Rind-encrypted stereo over " + transport + ".");
    } else {
      issue =
        "No audio found. Check the listener code and ask the host to start sharing.";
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
      const first = await reader.readFrame();
      if (!first || stopped) throw Error(issue);
      clearTimeout(timer);

      let lastFrame = performance.now();
      const checkAudio = () => {
        if (performance.now() - lastFrame >= 8000) {
          ended("Live audio stopped arriving. Try the listener code again.");
        } else {
          timer = setTimeout(checkAudio, 2000);
        }
      };
      timer = setTimeout(checkAudio, 2000);
      const deliver = ({ payload }) => {
        const clear = cipher.open(payload);
        if (!clear) return false;
        const buffer = unpack(clear);
        lastFrame = performance.now();
        port.postMessage(buffer, [buffer]);
        return true;
      };
      issue =
        "Couldn’t verify this broadcast. Ask the host for the latest listener code.";
      if (!deliver(first)) throw Error(issue);
      onStatus?.("Receiving Rind-encrypted stereo over " + transport + ".");
      const play = async () => {
        while (!stopped) {
          const frame = await reader.readFrame();
          if (!frame || stopped) break;
          deliver(frame);
        }
        ended("The host stopped sharing.");
      };
      play().catch(() =>
        ended(
          "Audio interrupted. Check the connection and ask the host for the latest code.",
        ),
      );
    }
    signal.throwIfAborted();
    ready = true;
    self.postMessage({ ready: true, code: cipher.code });
  } catch {
    stop();
    signal.throwIfAborted();
    throw Error(issue);
  }
}
