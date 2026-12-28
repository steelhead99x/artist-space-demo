// The relay runs only on the loopback interface. This exercises actual MoQ
// sessions, WebSocket fallback, the audio render thread and stereo samples.
import assert from "node:assert/strict";
import { trackName, overhead, relayUrl, moqProRelay, hikdRelay, requireToken } from "../public/protection.js";
import { createDemoServer } from "../serve.mjs";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { Connection, Origin, Time, Clock } from "@moq/net";
import { Session, selectSubprotocol } from "@moq/qmux";
import { chromium, webkit } from "playwright";
import { WebSocketServer } from "ws";

assert.equal(hikdRelay, moqProRelay);
assert.equal(relayUrl(moqProRelay).href,"https://cdn.moq.pro/pn8r71xpkedys");
for (const invalid of ["https://cdn.moq.pro/anon","https://cdn.moq.pro",moqProRelay+"?jwt=bad", "https://relay.invalid/pn8r71xpkedys"]) assert.throws(()=>relayUrl(invalid));
assert.throws(()=>requireToken(""));
const http = createDemoServer({testRelay:true});
const sockets = new WebSocketServer({
  server: http,
  handleProtocols: (offered) =>
    selectSubprotocol([...offered], {
      protocols: ["moq-lite-07"],
      versions: { "moq-lite-07": null },
      requireProtocol: true,
    }),
});
const hub = new Origin.Producer();
let announcements = hub.announced();
const upstream = new Origin.Producer();
const failures = [];
const browser = process.env.WEBKIT
  ? await webkit.launch({ executablePath: process.env.WEBKIT_PATH })
  : await chromium.launch({
      args: ["--autoplay-policy=no-user-gesture-required"],
    });
try {
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = "http://127.0.0.1:" + http.address().port;
  // Only the built site is available. Never expose setup files to a browser.
  for (const path of [
    "/.env",
    "/.git/config",
    "/package.json",
    "/_headers",
    "/public/app.js",
    "/%2e%2e%2f.env",
  ]) {
    assert.equal((await fetch(address + path)).status, 404, path);
  }
  assert.equal((await fetch(address, { method: "POST" })).status, 405);
  const bundle = await fetch(address + "/live.js");
  assert.equal(bundle.status, 200);
  assert.match(
    bundle.headers.get("content-security-policy"),
    /script-src 'self'/,
  );
  assert.doesNotMatch(await bundle.text(), /console\.\w+\(/);
  let index = 0;
  let nextIsHost = true;
  const tokenPresent = [];
  sockets.on("connection", (socket, req) => {
    // Detect a dummy credential on the negotiated transport, keeping
    // neither the payload nor the request around after this check.
    const peer = index++;
    tokenPresent.push(false);
    socket.on("message", (message) => {
      if (Buffer.from(message).includes("demo.test.token"))
        tokenPresent[peer] = true;
    });
    if (req.url !== "/pn8r71xpkedys")
      failures.push(Error("Unexpected relay path or query string"));
    Connection.accept({
      transport: Session.accept(socket),
      url: new URL(address + "/pn8r71xpkedys"),
      ...(nextIsHost ? { consume: hub } : { publish: upstream.consume() }),
    }).catch((error) => failures.push(error));
    nextIsHost = false;
  });
  const room = crypto.randomUUID().replaceAll("-", "");
  async function client() {
    const page = await browser.newPage();
    page.on("console", (msg) => {
      if (msg.text().includes("demo.test.token"))
        failures.push(Error("Credential in console"));
    });
    page.on("pageerror", (error) => failures.push(error));
    await page.addInitScript(() => {
      addEventListener("securitypolicyviolation", () => {
        throw Error("Blocked by demo content security policy");
      });
    });
    await page.route("**/*", (route) => {
      if (new URL(route.request().url()).origin === address)
        return route.continue();
      failures.push(Error("Unexpected network request"));
      return route.abort();
    });
    await page.goto(address);
    await page.evaluate(async (room) => {
      window.live = await import("/live.js");
      window.events = [];
      window.ends = [];
      window.control = new AbortController();
      document.getElementById("play").onclick = () => {
        const context = new AudioContext({ sampleRate: 48000 });
        window.options = {
          context,
          room,
          relay: location.origin + "/pn8r71xpkedys",
          token: "demo.test.token",
          signal: control.signal,
          onStatus: (message) => events.push(message),
          onEnd: (message) => ends.push(message),
        };
        void context.resume();
      };
    }, room);
    await page.click("#play");
    await page.waitForFunction(() => options.context.state === "running");
    return page;
  }
  const host = await client();
  const guest = await client();
  const rejected = await host.evaluate(async () => {
    const cases = [
      { room: "not-a-room" },
      { token: '{"kty":"example"}' },
      { relay: location.origin + "/?token=demo.test.token" },
      { relay: location.origin + "/anon" },
      { signal: AbortSignal.abort() },
    ];
    return Promise.all(
      cases.map(async (change) => {
        try {
          await live.listen({ ...options, ...change });
          return false;
        } catch (error) {
          return !error.message.includes(options.token);
        }
      }),
    );
  });
  assert(rejected.every(Boolean));
  assert.equal(sockets.clients.size, 0);
  await host.evaluate(async () => {
    const { context } = options;
    const source = context.createChannelMerger(2);
    for (const [channel, frequency] of [440, 880].entries()) {
      const tone = context.createOscillator();
      const gain = context.createGain();
      tone.frequency.value = frequency;
      gain.gain.value = 0.2;
      tone.connect(gain).connect(source, 0, channel);
      tone.start();
    }
    window.stopSending = await live.publish({
      ...options,
      source,
      onCode: (code) => (window.invite = code),
    });
  });
  // Resolve the announced path and proxy frames through a fresh route.
  // Give this a deadline in case the host failed before announcing.
  let frames = 0,
    bytes = 0;
  async function forward(room) {
    const { prefix } = await Promise.race([
      announcements.next(),
      wait(5000, null, { ref: false }).then(() => {
        throw Error("Publisher did not announce");
      }),
    ]);
    assert.equal(prefix, "spatial-demo/" + room);
    const upstreamRequest = hub.request(prefix);
    const from = await upstreamRequest.broadcast();
    const route = upstream.route(prefix, { hidden: true });
    const name = trackName;
    const sink = route.broadcast.createTrack(name, {
      timescale: Time.Timescale.MILLI,
      maxAge: Clock.Duration.millis(250),
    });
    const reader = from
      .track(name)
      .subscribe({
        ranges: [
          {
            start: {
              live: {
                min: Clock.Duration.ZERO,
                max: Clock.Duration.millis(250),
              },
            },
          },
        ],
      })
      .ordered();
    route.announce();
    let delivered = 0;
    const forwarding = (async () => {
      try {
        for (;;) {
          const frame = await reader.readFrame();
          if (!frame) break;
          assert(
            frame.payload.byteLength > overhead &&
              frame.payload.byteLength <= 3840 + overhead,
          );
          sink.writeFrame(frame);
          delivered++;
          frames++;
          bytes += frame.payload.byteLength;
        }
      } catch (error) {
        if (!delivered || error instanceof assert.AssertionError)
          failures.push(error);
      } finally {
        reader.close();
        upstreamRequest.close();
        route.close();
      }
    })();

    return async () => {
      await forwarding;
      assert(delivered >= 6);
    };
  }
  const code = await host.evaluate(() => window.invite);
  assert(code.startsWith("as1." + room + "."));
  await guest.evaluate((value) => (options.code = value), code);
  const finish = await forward(room);
  await guest.evaluate(async () => {
    const { context } = options;
    const destination = context.createChannelSplitter(2);
    const silent = context.createGain();
    silent.gain.value = 0;
    silent.connect(context.destination);
    const meters = [0, 1].map((channel) => {
      const meter = context.createAnalyser();
      meter.fftSize = 4096;
      destination.connect(meter, channel).connect(silent);
      return meter;
    });
    window.measure = () =>
      meters.map((meter) => {
        const samples = new Float32Array(meter.fftSize);
        meter.getFloatTimeDomainData(samples);
        return [440, 880].map((hz) => {
          let re = 0,
            im = 0;
          for (let i = 0; i < samples.length; i++) {
            const angle = (2 * Math.PI * i * hz) / 48000;
            re += Math.cos(angle) * samples[i];
            im += Math.sin(angle) * samples[i];
          }
          return (2 * Math.hypot(re, im)) / samples.length;
        });
      });
    window.stopListening = await live.listen({ ...options, destination });
  });
  await guest.waitForFunction(
    () => {
      const [[left, bleedL], [bleedR, right]] = measure();
      return left > 0.15 && right > 0.15 && bleedL < 0.015 && bleedR < 0.015;
    },
    null,
    { timeout: 9000 },
  );
  assert.equal(sockets.clients.size, 2);
  for (const page of [host, guest]) {
    assert.match(await page.evaluate(() => events.at(-1)), /WebSocket/);
  }
  const start = frames;
  const busy = Promise.all(
    [host, guest].map((p) =>
      p.evaluate(() => {
        const end = performance.now() + 550;
        while (performance.now() < end) {}
      }),
    ),
  );
  await wait(440);
  console.log("Stereo packets while both pages busy:", frames - start);
  const during = frames - start;
  await busy;
  // WebKit can suspend socket callbacks during a synchronous page stall.
  // Check the decoded signal recovers as well as normal UI responsiveness.
  if (!process.env.WEBKIT) assert(during >= 10);
  assert(bytes < frames * 3840);
  const recovered = frames;
  await Promise.all(
    [host, guest].map((p) =>
      p.evaluate(async () => {
        for (let i = 0; i < 35; i++) {
          document.querySelectorAll("[data-depth]")[i % 3].click();
          await new Promise((resolve) => setTimeout(resolve, 16));
        }
      }),
    ),
  );
  assert(frames - recovered >= 12);
  await guest.waitForFunction(
    () => measure()[0][0] > 0.15 && measure()[1][1] > 0.15,
    null,
    { timeout: 4000 },
  );
  await host.evaluate(() => {
    control.abort();
    stopSending();
  });
  await guest.waitForFunction(() => ends.length === 1, null, { timeout: 5000 });
  await guest.evaluate(() => stopListening());
  for (let tries = 0; tries < 50 && sockets.clients.size; tries++)
    await wait(40);
  assert.equal(sockets.clients.size, 0);
  assert.equal(await host.evaluate(() => ends.length), 0);
  assert.equal(await guest.evaluate(() => ends.length), 1);
  await finish();

  // Cancelling a listener before the host appears must release the socket
  // without firing an unexpected-disconnect callback.
  const aborted = await guest.evaluate(async () => {
    const cancel = new AbortController();
    try {
      await live.listen({
        ...options,
        signal: cancel.signal,
        destination: options.context.destination,
        onStatus: (message) => {
          if (message.includes("Waiting")) setTimeout(() => cancel.abort(), 10);
        },
      });
      return false;
    } catch (error) {
      return error.name === "AbortError" && ends.length === 1;
    }
  });
  assert(aborted);
  for (let tries = 0; tries < 50 && sockets.clients.size; tries++)
    await wait(40);
  assert.equal(sockets.clients.size, 0);
  assert.equal(index, 3);
  assert.deepEqual(tokenPresent, [true, true, true]);
  // Run the actual UI on a fresh page over the same loopback relay. This
  // covers the mode-to-adapter mapping as well as automatic listener exit.
  announcements.close();
  announcements = hub.announced();
  nextIsHost = true;
  for (const page of [host, guest]) {
    await page.reload();
    await page.click("#air");
    assert.equal(await page.inputValue("#relay"), address + "/pn8r71xpkedys");
    assert(await page.locator("#relay").evaluate(el => el.readOnly));
  }
  const uiRoom = await host.inputValue("#room");
  assert.match(uiRoom, /^[a-f0-9]{32}$/);
  await guest.click("#receive");
  await guest.fill("#code", uiRoom);
  await guest.click("#connect");
  assert.match(await guest.textContent("#castError"), /listener code/);
  assert.equal(sockets.clients.size, 0);
  await host.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (value) => (window.copied = value) },
    }),
  );
  async function connect(page, status) {
    await page.fill("#token", "demo.test.token");
    await page.click("#connect");
    await page.waitForFunction(
      (value) =>
        document.querySelector("#status").textContent === value ||
        document.querySelector("#castError").textContent,
      status,
      { timeout: 10000 },
    );
    assert.equal(await page.textContent("#castError"), "");
    assert.equal(await page.textContent("#status"), status);
    assert.equal(await page.inputValue("#token"), "");
    assert.equal(page.url(), address + "/");
  }
  await connect(host, "Broadcasting");
  await host.click("#copyRoom");
  const listenerCode = await host.evaluate(() => window.copied);
  assert(listenerCode.startsWith("as1." + uiRoom + "."));
  await guest.fill("#code", listenerCode);
  await guest.click("#connect");
  assert.match(await guest.textContent("#castError"), /temporary moq\.pro token/);
  const finishUI = await forward(uiRoom);
  await connect(guest, "Listening live");
  assert.equal(await guest.inputValue("#code"), "");
  assert(await guest.isHidden("#copyRoom"));
  assert.match(await guest.textContent("#liveStatus"), /Rind-encrypted/);
  assert.equal(await guest.isDisabled("#position"), true);
  await wait(350);
  await host.click("#disconnect");
  await guest.waitForFunction(
    () => document.querySelector("#status").textContent === "Local session",
    null,
    { timeout: 5000 },
  );
  assert.equal(await guest.isDisabled("#position"), false);
  assert.equal(await host.inputValue("#room"), uiRoom);
  await finishUI();
  for (let tries = 0; tries < 50 && sockets.clients.size; tries++)
    await wait(40);
  assert.equal(sockets.clients.size, 0);
  assert.deepEqual(tokenPresent, [true, true, true, true, true]);

  // A relay can close a healthy session when a grant expires. The app
  // cannot determine the cause, so give role-specific recovery advice.
  nextIsHost = true;
  await connect(host, "Broadcasting");
  assert.equal(sockets.clients.size, 1);
  await host.click("#copyRoom");
  assert((await host.evaluate(() => window.copied)) !== listenerCode);
  await host.evaluate(() => {
    navigator.clipboard.writeText = async () => {
      throw Error("Unavailable");
    };
  });
  await host.click("#copyRoom");
  await host.waitForSelector("#manualCode:visible");
  assert(
    await host.evaluate(
      () => document.querySelector("#manualCode").value === window.copied,
    ),
  );
  for (const socket of sockets.clients) socket.close();
  await host.waitForFunction(
    () => document.querySelector("#status").textContent === "Local session",
    null,
    { timeout: 5000 },
  );
  assert.match(await host.textContent("#castError"), /new publish token/);
  assert.equal(await host.inputValue("#room"), uiRoom);
  assert.equal(await host.inputValue("#token"), "");
  assert.equal(await host.inputValue("#manualCode"), "");
  // Fail the worker's module request at the origin, including in WebKit.
  let missing = false;
  http.prependListener("request", (req) => {
    if (req.url === "/rind_bg.wasm") {
      missing = true;
      req.url = "/missing.wasm";
    }
  });
  const blocked = await browser.newPage();
  await blocked.goto(address);
  await blocked.click("#air");
  await blocked.fill("#token","demo.test.token");
  await blocked.click("#connect");
  await blocked.waitForFunction(
    () =>
      document
        .querySelector("#castError")
        .textContent.includes("Rind couldn’t start"),
    null,
    { timeout: 9000 },
  );
  assert.equal(sockets.clients.size, 0);
  assert(missing);
  assert.equal(await blocked.textContent("#status"), "Local session");
  assert.deepEqual(failures, []);
  console.log(
    "Local MoQ stereo, live controls, disconnect and abort cleanup passed",
  );
} finally {
  await browser.close();
  announcements.close();
  upstream.close();
  hub.close();
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  http.close();
}
