import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium, webkit } from "playwright";
import { createDemoServer } from "../serve.mjs";

// Keep the tests independent of codecs, hardware and network access.
function tone(seconds) {
  const rate = 8000;
  const size = 2 * rate * seconds;
  const out = Buffer.alloc(44 + size);
  out.write("RIFF");
  out.writeUInt32LE(36 + size, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(size, 40);
  for (let i = 0; i < size / 2; i++)
    out.writeInt16LE(
      Math.round(2000 * Math.sin((2 * Math.PI * 400 * i) / rate)),
      44 + 2 * i,
    );
  return out;
}
const server = createDemoServer();
const browser = process.env.WEBKIT
  ? await webkit.launch({ executablePath: process.env.WEBKIT_PATH })
  : await chromium.launch();
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const page = await browser.newPage({ hasTouch: true });
  page.setDefaultTimeout(8000);
  const issues = [];
  page.on("pageerror", (e) => issues.push(e.message));
  await page.route("**/*", (route) => {
    const request = route.request();
    if (
      request.url().startsWith("blob:") ||
      (request.method() === "GET" && new URL(request.url()).origin === origin)
    )
      return route.continue();
    issues.push("unexpected network request");
    return route.abort();
  });
  await page.addInitScript(() => {
    window.captures = [];
    // A real, silent MediaStream. Never ask the computer for mic permission.
    const devices = {
      enumerateDevices: async () => [
        { kind: "audioinput", label: "Test stereo interface", deviceId: "usb" },
      ],
      getUserMedia: async (constraints) => {
        const ctx = new AudioContext();
        const audio = ctx.createMediaStreamDestination();
        const track = audio.stream.getAudioTracks()[0];
        window.captures.push({ ctx, constraints, track });
        if (window.hold)
          await new Promise((resolve) => {
            window.releaseRequest = resolve;
          });
        return audio.stream;
      },
    };
    Object.defineProperty(navigator, "mediaDevices", { value: devices });
  });
  await page.goto(origin);
  const $ = (selector) => page.locator(selector);
  assert.equal(await $(".brand img").getAttribute("alt"), "Artist Space");
  assert.ok(await $(".brand img").evaluate((img) => img.naturalWidth > 0));
  assert.equal(
    await $('meta[property="og:image"]').getAttribute("content"),
    "https://artist-space.dev/night-shift.jpg",
  );
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [768, 800],
    [1280, 720],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    const play = await $("#play").boundingBox();
    assert.ok(
      play.y + play.height <= height,
      "Play below viewport at " + width,
    );
    assert.ok(
      await page.getByRole("button", { name: "How to play" }).isVisible(),
    );
  }
  const checks = await page.evaluate(async () => {
    const { protect } = await import("/protection.js");
    const room = crypto.randomUUID().replaceAll("-", "");
    const sender = await protect(room, true);
    const receiver = await protect(room, false, sender.code);
    const data = crypto.getRandomValues(new Uint8Array(3840));
    const packet = sender.seal(data);
    const parts = sender.code.split(".");
    parts[2] = (parts[2][0] === "A" ? "B" : "A") + parts[2].slice(1);
    const wrong = await protect(room, false, parts.join("."));
    const bad = packet.slice();
    bad[100] ^= 1;
    function rejects(fn) {
      try {
        fn();
        return false;
      } catch {
        return true;
      }
    }
    const results = [
      rejects(() => receiver.open(data)),
      rejects(() => wrong.open(packet)),
      rejects(() => receiver.open(bad)),
      receiver.open(packet).every((n, i) => n === data[i]),
      receiver.open(packet) === null,
    ];
    sender.close();
    results.push(rejects(() => sender.seal(data)));
    return results;
  });
  assert(checks.every(Boolean));
  const levels = await page.evaluate(async () => {
    const { spatialLayer } = await import("/spatial.js");
    async function render(x, y, depth) {
      const ctx = new OfflineAudioContext(2, 9600, 48000);
      const tone = ctx.createOscillator();
      const input = tone.connect(ctx.createGain());
      spatialLayer(ctx, input, ctx.destination)(x, y, depth, 0.15);
      tone.start();
      const result = await ctx.startRendering();
      return [0, 1].map(
        (i) =>
          10 *
          Math.log10(
            result
              .getChannelData(i)
              .slice(2400)
              .reduce((s, v) => s + v * v, 0) / 7200,
          ),
      );
    }
    const results = [];
    for (const depth of ["off", "low", "medium", "high"]) {
      const [l, r] = await render(-0.38, 0, depth);
      const [a, b] = await render(0.38, 0, depth);
      const [near] = await render(0, 0.06, depth);
      const [far] = await render(0, 0.76, depth);
      results.push([l - r, b - a, near - far]);
    }
    return results;
  });
  console.log("Left, right and distance contrast (dB)", levels);
  for (const db of levels[0]) assert(Math.abs(db) < 0.05);
  for (let i = 1; i <= 3; i++) {
    assert(levels[i][0] > [0, 4, 8, 13][i]);
    assert(Math.abs(levels[i][1] - levels[i][0]) < 0.05);
    assert(levels[i][2] > levels[i - 1][2] + 1.5);
  }
  const drums = $(".patch").first();
  const fits = async (selector, width) => {
    const excess = await $(selector).evaluate(
      (el) => el.scrollWidth - el.clientWidth,
    );
    assert.ok(
      excess <= 1,
      selector + " overflow at " + width + "px by " + excess + "px",
    );
  };
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 360 ? 568 : 900 });
    await fits("html", width);
    for (const [opener, dialog] of [
      ["#help", "#intro"],
      [".patch", "#source"],
      ["#air", "#broadcast"],
    ]) {
      await $(opener).first().tap();
      await $(dialog).waitFor({ state: "visible" });
      await fits(dialog, width);
      await $(dialog + " .close").tap();
      await $(dialog).waitFor({ state: "hidden" });
    }
  }
  assert.equal(await page.evaluate(() => captures.length), 0);
  const seat = $("#seat");
  const position = () => seat.getAttribute("aria-label");
  const before = await position();
  const moved = () =>
    page.waitForFunction(
      (start) =>
        document.querySelector("#seat").getAttribute("aria-label") !== start,
      before,
    );
  const centered = () =>
    page.waitForFunction(
      (start) =>
        document.querySelector("#seat").getAttribute("aria-label") === start,
      before,
    );
  await seat.press("Shift+ArrowLeft");
  await moved();
  await seat.press("Home");
  await centered();
  const { x, y, width, height } = await seat.boundingBox();
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 + 65, y + height / 2, { steps: 20 });
  await page.mouse.up();
  await moved();
  await $("#center").click();
  await centered();
  await $("#play").click();
  await page.waitForFunction(
    () => document.querySelector("#position").valueAsNumber > 10,
  );
  const mute = $('[aria-label="Mute Drums"]');
  await mute.click();
  assert.equal(await mute.getAttribute("aria-pressed"), "true");
  await $('[aria-label="Solo Bass"]').click();
  assert.equal(await $(".off.point").count(), 3);
  for (const name of ["low", "medium", "high"]) {
    await $("#spatial").uncheck();
    const choice = $('[data-depth="' + name + '"]');
    await choice.click();
    assert.equal(await choice.getAttribute("aria-pressed"), "true");
    assert(await $("#spatial").isChecked());
  }
  await $("#spatial").uncheck();
  await $('[aria-label="Drums level"]').press("Home");
  assert.equal(await $(".level").first().textContent(), "0%");
  await $("#reset").click();
  assert.equal(await $(".level").first().textContent(), "84%");
  assert.equal(await $("#spatial").isChecked(), true);
  assert.equal(
    await $('[data-depth="medium"]').getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(await $(".off.point").count(), 0);
  await $("#sound").click();
  assert.equal(await $("#sound").getAttribute("aria-label"), "Unmute monitor");
  await $("#volume").press("ArrowUp");
  assert.equal(await $("#sound").getAttribute("aria-label"), "Mute monitor");
  await $("#play").click();
  await $("#position").press("Home");
  assert.equal(await $("#position").inputValue(), "0");
  await drums.click();
  const file = (buffer) =>
    $("#file").setInputFiles({
      name: "clip.wav",
      mimeType: "audio/wav",
      buffer,
    });
  await file(Buffer.from("invalid"));
  await page.getByText(/couldn’t be decoded/).waitFor();
  await file(tone(121));
  await page.getByText(/Choose a clip up to two minutes/).waitFor();
  const multi = tone(6);
  multi.writeUInt16LE(6, 22);
  multi.writeUInt32LE(96000, 28);
  multi.writeUInt16LE(12, 32);
  await file(multi);
  await page.getByText("Choose mono or stereo audio.").waitFor();
  await page.evaluate(() => {
    const decode = AudioContext.prototype.decodeAudioData;
    AudioContext.prototype.decodeAudioData = function (buffer, ...args) {
      window.bytesDecoded = buffer.byteLength;
      return decode.call(this, buffer, ...args);
    };
  });
  await file(tone(90));
  await $("#source").waitFor({ state: "hidden" });
  assert((await page.evaluate(() => bytesDecoded)) < 19 * 16000);
  await drums.click();
  await file(tone(1));
  await $("#source").waitFor({ state: "hidden" });
  assert.match(await drums.innerText(), /clip.wav/);
  await drums.click();
  await $("#devices").selectOption("usb");
  await $("#mic").click();
  await $("#source").waitFor({ state: "hidden" });
  assert.match(await drums.innerText(), /USB/);
  assert.equal(
    await page.evaluate(() => captures[0].constraints.audio.deviceId.exact),
    "usb",
  );
  assert.equal(await page.evaluate(() => captures[0].track.readyState), "live");
  await $(".patch").nth(1).click();
  assert.ok(await $("#mic").isDisabled());
  await $("#source .close").click();
  await $("#play").click();
  assert.equal(
    await page.evaluate(() => captures[0].track.readyState),
    "ended",
  );
  assert.ok(await $("#notice").isHidden());
  assert.match(await drums.innerText(), /clip.wav/);
  await drums.click();
  await $("#mic").click();
  await $("#source").waitFor({ state: "hidden" });
  await drums.click();
  await $("#release").click();
  assert.equal(
    await page.evaluate(() => captures[1].track.readyState),
    "ended",
  );
  assert.match(await drums.innerText(), /clip.wav/);
  await drums.click();
  await $("#original").click();
  assert.match(await drums.innerText(), /Loop/);
  await $("#play").click();
  await page.evaluate(() => {
    window.hold = true;
  });
  await drums.click();
  await $("#mic").click();
  await page.waitForFunction(() => !!window.releaseRequest);
  await $("#source .close").click();
  await page.evaluate(() => window.releaseRequest());
  await page.waitForFunction(() => captures[2].track.readyState === "ended");
  assert.equal(await $("#play").getAttribute("aria-label"), "Play mix");
  await page.evaluate(() =>
    Promise.all(captures.map(({ ctx }) => ctx.close())),
  );
  assert.deepEqual(issues, []);
  console.log(
    "Layout, mixer, transport, files and input cleanup passed in",
    browser.browserType().name(),
  );
} finally {
  await browser.close();
  server.close();
}
