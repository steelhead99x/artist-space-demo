import { relayUrl, parseCode } from "./protection.js";
import { readLoop } from "./import.js";
let reading;
import { spatialLayer } from "./spatial.js";
import { icon } from "./icons.js";
import { stage, surface } from "./scene.js";
import { makeLoops, bpm } from "./music.js";

const $ = (id) => document.getElementById(id);
for (const node of document.querySelectorAll("[data-icon]"))
  node.replaceChildren(icon(node.dataset.icon));
for (const close of document.querySelectorAll(".close,.closeHelp"))
  close.onclick = () => close.closest("dialog").close();
$("help").setAttribute("aria-label", "How to play");
$("help").onclick = () => $("intro").showModal();
const length = (32 * 60) / bpm;
let context,
  master,
  monitor,
  playing = false,
  offset = 0,
  anchor = 0,
  active,
  session,
  mode = "send",
  currentMic;
let requestId = 0,
  frame = 0,
  scrubbing = false,
  booting = false;
const seat = { name: "You", color: "#f7f5ef", start: [0.5, 0.64] };
const layers = [
  ["Drums", "#ff9559", 0.18, 0.43, 84],
  ["Bass", "#b1e571", 0.39, 0.17, 79],
  ["Keys", "#63d5fa", 0.68, 0.27, 68],
  ["Echo", "#dfa4ff", 0.85, 0.66, 66],
].map(([name, color, x, y, level], i) => ({
  name,
  color,
  start: [x, y],
  level,
  initial: level,
  index: i,
  solo: false,
  mute: false,
}));
const points = [...layers, seat];
for (const p of points) [p.x, p.y] = p.start;
function message(s = "") {
  $("notice").textContent = s;
  $("notice").hidden = !s;
}
function button(title, cb) {
  const b = document.createElement("button");
  b.textContent = title;
  b.onclick = cb;
  return b;
}
function progress(input) {
  input.style.setProperty("--progress", (input.value / input.max) * 100 + "%");
}
for (const t of layers) {
  const row = document.createElement("div");
  row.className = "track";
  row.style.setProperty("--c", t.color);
  const top = document.createElement("div");
  top.className = "tracktop";
  const label = button("", () => inputDialog(t));
  label.className = "patch";
  label.title = "Change " + t.name + " input";
  const mark = document.createElement("span");
  mark.append(icon(t.name));
  const name = document.createElement("span");
  const title = document.createElement("b");
  title.textContent = t.name;
  t.input = document.createElement("small");
  name.append(title, t.input);
  label.append(mark, name);
  t.patch = label;
  top.append(label);
  for (const prop of ["mute", "solo"]) {
    const word = prop === "mute" ? "Mute" : "Solo";
    const b = button(word, () => {
      t[prop] = !t[prop];
      refresh();
    });
    b.setAttribute("aria-label", word + " " + t.name);
    t[prop + "Button"] = b;
    top.append(b);
  }
  const controls = document.createElement("div");
  controls.className = "row";
  const volume = (t.volume = document.createElement("input"));
  volume.type = "range";
  volume.max = 100;
  volume.setAttribute("aria-label", t.name + " level");
  volume.oninput = () => {
    t.level = Number(volume.value);
    refresh();
  };
  t.output = document.createElement("output");
  t.output.className = "level";
  controls.append(volume, t.output);
  row.append(top, controls);
  $("tracks").append(row);
}
const draw = stage(layers, seat, refresh);
let depth = "medium";
const depthChoices = document.querySelectorAll("[data-depth]");
for (const button of depthChoices)
  button.onclick = () => {
    depth = button.dataset.depth;
    $("spatial").checked = true;
    refresh();
  };
function refresh() {
  const spatial = $("spatial").checked;
  for (const button of depthChoices) {
    button.setAttribute(
      "aria-pressed",
      spatial && button.dataset.depth === depth,
    );
  }
  const solo = layers.some((t) => t.solo);
  for (const t of layers) {
    const muted = t.mute || (solo && !t.solo);
    t.muteButton.setAttribute("aria-pressed", t.mute);
    t.soloButton.setAttribute("aria-pressed", t.solo);
    t.el.classList.toggle("off", muted || t.level === 0);
    t.volume.value = t.level;
    t.output.value = t.level + "%";
    progress(t.volume);
    const label = t.stream ? "USB / mic" : t.filename || "Loop";
    t.input.textContent = label + "  ▾";
    t.patch.setAttribute("aria-label", "Change " + t.name + " input, " + label);
    if (!context) continue;
    t.position(
      t.x - seat.x,
      t.y - seat.y,
      spatial ? depth : "off",
      muted ? 0 : t.level / 100,
    );
  }
  draw();
  $("hint").textContent = spatial
    ? {
        low: "A gentle spread. Drag a layer to place it.",
        medium: "Drag a layer closer to hear it more clearly.",
        high: "Solo a layer and drag it from left to right.",
      }[depth]
    : "Spatial audio is off. Positions are saved.";
}
$("spatial").onchange = refresh;
$("reset").onclick = () => {
  for (const t of layers) {
    t.level = t.initial;
    t.solo = t.mute = false;
  }
  for (const p of points) [p.x, p.y] = p.start;
  depth = "medium";
  $("spatial").checked = true;
  refresh();
};
$("center").onclick = () => {
  [seat.x, seat.y] = seat.start;
  refresh();
};
let mute = false;
function level() {
  progress($("volume"));
  if (monitor)
    monitor.gain.setTargetAtTime(
      mute ? 0 : Number($("volume").value) / 100,
      context.currentTime,
      0.02,
    );
  $("sound").replaceChildren(icon(mute ? "silent" : "sound"));
  $("sound").setAttribute(
    "aria-label",
    mute ? "Unmute monitor" : "Mute monitor",
  );
}
$("volume").oninput = () => {
  mute = false;
  level();
};
$("sound").onclick = () => {
  mute = !mute;
  level();
};
async function ready() {
  if (!context) {
    const ctx = new AudioContext({
      sampleRate: 48000,
      latencyHint: "playback",
    });
    const resume = ctx.resume();
    context = ctx;
    master = ctx.createDynamicsCompressor();
    master.threshold.value = -5;
    master.ratio.value = 12;
    master.knee.value = 4;
    monitor = ctx.createGain();
    master.connect(monitor);
    monitor.connect(ctx.destination);
    const buffers = makeLoops(ctx);
    for (const t of layers) {
      t.original = t.buffer = buffers[t.index];
      t.gain = ctx.createGain();
      t.gain.gain.value = 0;
      t.position = spatialLayer(ctx, t.gain, master);
    }
    level();
    refresh();
    waveform();
    await resume;
  } else if (context.state !== "running") await context.resume();
}
function time() {
  return playing
    ? (offset + Math.max(0, context.currentTime - anchor)) % length
    : offset;
}
function detach(t) {
  if (!t.node) return;
  const node = t.node;
  t.node = null;
  if (node.stop) node.stop();
  node.disconnect();
}
function run(t, at, position) {
  detach(t);
  if (t.stream) {
    t.node = context.createMediaStreamSource(t.stream);
    t.node.connect(t.gain);
    return;
  }
  const node = (t.node = context.createBufferSource());
  node.buffer = t.buffer;
  node.loop = true;
  node.connect(t.gain);
  node.start(at, position % t.buffer.duration);
}
function replace(t, buffer, name = "") {
  detach(t);
  stopInput(t);
  t.buffer = buffer;
  t.filename = name;
  if (playing) run(t, context.currentTime, time());
  refresh();
  waveform();
}
function stopInput(t) {
  if (!t?.stream) return;
  const s = t.stream;
  t.stream = null;
  currentMic = null;
  message();
  s.getTracks().forEach((track) => track.stop());
}
function updatePlayer() {
  const live = session?.kind === "receive";
  $("play").setAttribute(
    "aria-label",
    live ? "Stop listening" : playing ? "Pause mix" : "Play mix",
  );
  $("play").replaceChildren(icon(live || playing ? "pause" : "play"));
  $("playState").textContent = live
    ? "Listening"
    : playing
      ? "Playing"
      : "Play mix";
  $("loopMode").textContent = live ? "Live stereo" : "Loop on";
  $("position").disabled = live;
  $("elapsed").hidden = $("duration").hidden = live;
  $("map").style.opacity = live ? ".45" : "";
  $("tracks").inert = live;
  $("points").inert = live;
  for (const el of [$("reset"), $("center"), $("spatial")]) el.disabled = live;
  for (const button of depthChoices) button.disabled = live;
  if (live)
    $("hint").textContent =
      "Listening to a stereo broadcast. Local layers are paused.";
  else refresh();
}
function begin() {
  if (playing) return;
  anchor = context.currentTime + 0.03;
  for (const t of layers) run(t, anchor, offset);
  playing = true;
  updatePlayer();
  paint();
}
function pause() {
  offset = time();
  playing = false;
  for (const t of layers) {
    detach(t);
    stopInput(t);
  }
  updatePlayer();
  paint();
}
$("play").onclick = async () => {
  if (session?.kind === "receive") {
    disconnect();
    return;
  }
  if (playing) {
    if (session) disconnect();
    pause();
    return;
  }
  if (booting) return;
  booting = true;
  message();
  try {
    await ready();
    begin();
  } catch {
    message("Audio did not start. Try Play in an up-to-date browser.");
  } finally {
    booting = false;
  }
};
function seek(value) {
  offset = value >= length ? 0 : value;
  if (playing) {
    anchor = context.currentTime;
    for (const t of layers) if (!t.stream) run(t, anchor, offset);
  }
  paint();
}
let bars = [];
function waveform() {
  // Use actual buffer peaks once the audio context has been activated.
  const channels = layers.map((t) => t.buffer?.getChannelData(0));
  bars = Array.from({ length: 192 }, (_, i) => {
    if (!channels[0])
      return (
        0.19 +
        0.47 * Math.abs(Math.sin(i * 0.67) * Math.sin(i * 0.186)) +
        (i % 6 === 0 ? 0.28 : 0)
      );
    let value = 0;
    for (const channel of channels) {
      let peak = 0;
      for (let j = 0; j < 100; j++) {
        const n = Math.floor(
          ((i + j / 100) / 192) * length * context.sampleRate,
        );
        peak = Math.max(peak, Math.abs(channel[n % channel.length]));
      }
      value += peak;
    }
    return Math.min(0.96, 0.12 + value * 1.35);
  });
  paint();
}
let last = 0;
function paint(stamp = 0) {
  cancelAnimationFrame(frame);
  if (playing && !document.hidden) frame = requestAnimationFrame(paint);
  if (stamp && stamp - last < 45) return;
  last = stamp;
  const value = scrubbing
    ? Number($("position").value) / 1000
    : time() / length;
  if (!scrubbing) $("position").value = Math.round(value * 1000);
  const seconds = Math.floor(value * length);
  $("elapsed").textContent = "0:" + String(seconds).padStart(2, "0");
  $("position").setAttribute("aria-valuetext", seconds + " seconds");
  const view = surface($("wave"));
  if (!view) return;
  const { w, h, c } = view;
  const count = Math.min(192, Math.floor(w / 4));
  for (let i = 0; i < count; i++) {
    const height = h * bars[Math.floor((i * bars.length) / count)];
    c.fillStyle = i / count <= value ? "#ff9559" : "#777a7e";
    c.fillRect(
      (w * i) / count,
      (h - height) / 2,
      Math.max(2, w / count - 2),
      height,
    );
  }
  c.fillStyle = "#ff9559";
  c.fillRect(Math.floor(w * value), 0, 2, h);
}
$("position").oninput = () => {
  scrubbing = true;
  paint();
};
$("position").onchange = () => {
  scrubbing = false;
  seek((Number($("position").value) / 1000) * length);
};
$("position").onpointercancel = () => {
  scrubbing = false;
  paint();
};
new ResizeObserver(() => paint()).observe($("rail"));
document.addEventListener("visibilitychange", () => paint());
for (const b of document.querySelectorAll("dialog"))
  b.addEventListener("click", (e) => {
    if (e.target === b) {
      const r = b.getBoundingClientRect();
      if (
        e.clientX < r.left ||
        e.clientY < r.top ||
        e.clientX > r.right ||
        e.clientY > r.bottom
      )
        b.close();
    }
  });
async function inputDialog(t) {
  if (session) {
    message(
      "Disconnect before changing a source. Levels and positions can still be mixed live.",
    );
    return;
  }
  active = t;
  message();
  $("inputTitle").textContent = t.name + " input";
  $("current").textContent = t.stream
    ? t.stream.getAudioTracks()[0].label || "Live input"
    : t.filename || "Original " + t.name.toLowerCase() + " loop";
  $("inputError").textContent = "";
  $("browse").disabled = false;
  $("release").hidden = !t.stream;
  $("devices").replaceChildren(new Option("System default", ""));
  $("mic").disabled =
    Boolean(currentMic && currentMic !== t) ||
    !navigator.mediaDevices?.getUserMedia;
  if (currentMic && currentMic !== t)
    $("inputError").textContent =
      "Disconnect the input on " + currentMic.name + " first.";
  else if (!navigator.mediaDevices?.getUserMedia)
    $("inputError").textContent = "USB and microphone access need HTTPS.";
  $("source").showModal();
  try {
    const devices = await navigator.mediaDevices?.enumerateDevices();
    if (t !== active || !devices) return;
    for (const device of devices)
      if (
        device.kind === "audioinput" &&
        device.label &&
        device.deviceId &&
        device.deviceId !== "default"
      )
        $("devices").add(new Option(device.label, device.deviceId));
  } catch {}
}
$("source").onclose = () => {
  active = null;
  reading?.abort();
  requestId++;
  $("file").value = "";
};
$("release").onclick = () => {
  const t = active;
  if (t.stream) replace(t, t.buffer, t.filename);
  $("source").close();
};
$("original").onclick = () => {
  const t = active;
  if (context) replace(t, t.original);
  $("source").close();
};
$("browse").onclick = () => $("file").click();
// Inspect duration before decodeAudioData expands a compressed file into RAM.
async function durationOf(file) {
  const url = URL.createObjectURL(file);
  const probe = new Audio();
  let timeout;
  try {
    return await new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(Error()), 8000);
      probe.onloadedmetadata = () => resolve(probe.duration);
      probe.onerror = () => reject(Error());
      probe.preload = "metadata";
      probe.src = url;
    });
  } finally {
    clearTimeout(timeout);
    probe.onloadedmetadata = probe.onerror = null;
    probe.removeAttribute("src");
    probe.load();
    URL.revokeObjectURL(url);
  }
}
$("file").onchange = async () => {
  const f = $("file").files[0];
  if (!f) return;
  $("file").value = "";
  if (!f.size || f.size > 20 * 1024 * 1024) {
    $("inputError").textContent = "Choose a nonempty audio file up to 20 MB.";
    return;
  }
  const t = active,
    id = ++requestId;
  $("inputError").textContent = "Reading audio…";
  $("browse").disabled = $("mic").disabled = true;
  try {
    await ready();
    const duration = await durationOf(f);
    if (id !== requestId || active !== t || !$("source").open) return;
    if (!(duration > 0 && duration <= 120)) {
      $("inputError").textContent = "Choose a clip up to two minutes long.";
      return;
    }
    reading = new AbortController();
    const clip = await readLoop(
      context,
      f,
      length,
      duration,
      reading.signal,
      (seconds) => {
        if (id === requestId)
          $("inputError").textContent = seconds
            ? "Preparing eight bars · " + seconds + "s left. Close to cancel."
            : "Finishing the loop…";
      },
    );
    if (id !== requestId || active !== t || !$("source").open) return;
    if (clip.numberOfChannels > 2) throw RangeError();
    if (!clip.length || clip.duration > 120) throw Error();
    const n = Math.round(context.sampleRate * length),
      buf = context.createBuffer(clip.numberOfChannels, n, context.sampleRate);
    for (let i = 0; i < buf.numberOfChannels; i++) {
      const out = buf.getChannelData(i),
        data = clip.getChannelData(i);
      for (let k = 0; k < n; k += data.length)
        out.set(data.subarray(0, Math.min(n - k, data.length)), k);
      for (let j = 0; j < 240; j++) {
        out[j] *= j / 240;
        out[n - 1 - j] *= j / 240;
      }
    }
    replace(t, buf, f.name);
    $("source").close();
  } catch (error) {
    if (id === requestId)
      $("inputError").textContent =
        error instanceof RangeError
          ? "Choose mono or stereo audio."
          : "This file couldn’t be decoded. Try a short stereo WAV or MP3.";
  } finally {
    if (id === requestId) {
      $("browse").disabled = false;
      $("mic").disabled =
        Boolean(currentMic && currentMic !== t) ||
        !navigator.mediaDevices?.getUserMedia;
    }
  }
};
$("mic").onclick = async () => {
  const t = active,
    id = ++requestId;
  const device = $("devices").value;
  $("mic").disabled = $("browse").disabled = true;
  $("inputError").textContent = "Waiting for permission…";
  let stream;
  try {
    await ready();
    if (id !== requestId || !$("source").open) return;
    stream = await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: {
        ...(device && { deviceId: { exact: device } }),
        channelCount: { ideal: 2 },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    if (id !== requestId || active !== t || !$("source").open || session) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    detach(t);
    stopInput(t);
    t.stream = stream;
    currentMic = t;
    const track = stream.getAudioTracks()[0];
    track.onended = () => {
      if (t.stream !== stream) return;
      if (session) disconnect();
      pause();
      message("Input disconnected. Playback and broadcasting stopped.");
    };
    if (playing) run(t, context.currentTime, time());
    else begin();
    refresh();
    $("source").close();
    message(
      "Monitoring " +
        (track.label || "system audio input") +
        " on " +
        t.name +
        ". Pause to release it.",
    );
  } catch {
    stream?.getTracks().forEach((track) => track.stop());
    if (t.stream === stream && stream) stopInput(t);
    if (id === requestId)
      $("inputError").textContent =
        "No input opened. Check the USB route and microphone permission, then retry.";
  } finally {
    if (id === requestId) $("mic").disabled = $("browse").disabled = false;
  }
};
const roomId = () => crypto.randomUUID().replaceAll("-", "");
const ownRoom = roomId();
function setMode(next) {
  mode = next;
  $("code").value = "";
  const send = next === "send";
  $("send").setAttribute("aria-pressed", send);
  $("receive").setAttribute("aria-pressed", !send);
  $("room").value = ownRoom;
  $("room").readOnly = true;
  $("hostRoom").hidden = !send;
  $("listener").hidden = send;
  $("token").value = "";
  $("castError").textContent = $("copyState").textContent = "";
  $("connect").textContent = send ? "Start broadcast" : "Start listening";
  $("disclosure").textContent =
    (send
      ? "Rind encrypts your mix" +
        (currentMic ? ", including your connected input" : "") +
        ". Share the listener code after you start. Monitor mute only affects you."
      : "Rind checks and opens the host’s mix here. Listening pauses your loops and releases your microphone.") +
    " Allow up to 711 MB per hour plus transport overhead.";
}
$("send").onclick = () => setMode("send");
$("receive").onclick = () => setMode("receive");
$("air").onclick = () => {
  if (!session) setMode(mode);
  $("broadcast").showModal();
};
$("broadcast").onclose = () => {
  $("token").value = "";
  $("copyState").textContent = $("code").value = $("manualCode").value = "";
  $("manualCopy").hidden = true;
};
async function copy(code = false) {
  const current = session;
  const value = code ? current?.listenerCode : ownRoom;
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    if (session === current)
      $("copyState").textContent = code
        ? "Listener code copied. Share it privately."
        : "Room ID copied.";
  } catch {
    if (session !== current || !$("broadcast").open) return;
    if (code) {
      $("manualCopy").hidden = false;
      $("manualCode").value = value;
      $("manualCode").select();
    } else $("room").select();
    $("copyState").textContent = "Copy the selected text manually.";
  }
}
document.querySelector(".copy").onclick = () => copy();
$("copyRoom").onclick = () => copy(true);
function disconnect(reason = "") {
  const s = session;
  session = null;
  if (s) s.listenerCode = "";
  $("manualCopy").hidden = $("shareTip").hidden = true;
  $("manualCode").value = $("code").value = "";
  s?.controller.abort();
  s?.stop?.();
  document.body.classList.remove("onAir");
  $("airText").textContent = "Go live";
  $("status").textContent = "Local session";
  $("connected").hidden = true;
  $("setup").hidden = false;
  $("copyState").textContent = "";
  $("castError").textContent = reason;
  if (s?.kind === "send" && currentMic) pause();
  if (reason && !$("broadcast").open) message(reason);
  updatePlayer();
}
$("disconnect").onclick = () => disconnect();
$("connect").onclick = async () => {
  if (session) return;
  const sending = mode === "send";
  const relay = $("relay").value.trim(),
    token = $("token").value.trim(),
    code = $("code").value.trim();
  $("token").value = "";
  $("castError").textContent = $("copyState").textContent = "";
  let room = ownRoom;
  if (!sending) {
    try {
      room = parseCode(code).room;
    } catch {
      $("castError").textContent =
        "Paste the full private listener code. A room ID alone won’t work.";
      return;
    }
  }
  let url;
  try {
    url = relayUrl(relay);
  } catch (error) {
    $("castError").textContent = error.message;
    $("relay").value = "";
    return;
  }
  if (
    token &&
    (token.length > 8192 ||
      /^\/anon(?:\/|$)/.test(url.pathname) ||
      !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token))
  ) {
    $("castError").textContent =
      "Use a short-lived token. Never enter your private key.";
    return;
  }
  $("code").value = "";
  message();
  const s = (session = { controller: new AbortController(), kind: mode });
  $("setup").hidden = true;
  $("connected").hidden = false;
  $("endpoint").textContent = url.host + " · " + room;
  $("liveStatus").textContent = "Starting…";
  $("disconnect").textContent = "Cancel connection";
  $("airText").textContent = "Connecting";
  $("status").textContent = "Connecting";
  $("shareTip").hidden = true;
  try {
    if (!sending) pause();
    await ready();
    if (session !== s) return;
    if (sending && !playing) begin();
    updatePlayer();
    const api = await import("./live.js");
    if (session !== s) return;
    const report = (text) => {
      if (session === s) $("liveStatus").textContent = text;
    };
    const stop = await api[sending ? "publish" : "listen"]({
      context,
      source: master,
      destination: monitor,
      relay,
      room,
      token,
      code,
      onCode: (value) => {
        if (session === s) {
          s.listenerCode = value;
          $("shareTip").hidden = false;
        }
      },
      signal: s.controller.signal,
      onStatus: report,
      onEnd: (reason) => {
        if (session === s) disconnect(reason);
      },
    });
    if (session !== s) {
      stop();
      return;
    }
    s.stop = stop;
    document.body.classList.add("onAir");
    $("status").textContent = sending ? "Broadcasting" : "Listening live";
    $("airText").textContent = sending ? "On air" : "Listening";
    $("disconnect").textContent = sending ? "Stop broadcast" : "Stop listening";
    updatePlayer();
  } catch (error) {
    if (session === s)
      disconnect(
        /^(Rind couldn’t|Couldn’t verify this broadcast)/.test(error.message)
          ? error.message
          : "Couldn’t start live audio. Check the relay, listener code and temporary token. On iPad the relay must support WebSocket.",
      );
  }
};
window.addEventListener("pagehide", () => {
  reading?.abort();
  requestId++;
  disconnect();
  pause();
});
refresh();
level();
waveform();
