import { icon } from "./icons.js";
export function surface(canvas) {
  const { width: w, height: h } = canvas.getBoundingClientRect(),
    ratio = Math.min(devicePixelRatio || 1, 2);
  if (!w || !h) return null;
  const width = Math.round(w * ratio),
    height = Math.round(h * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const c = canvas.getContext("2d");
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  c.clearRect(0, 0, w, h);
  return { c, w, h };
}
export function stage(layers, seat, refresh) {
  const box = document.getElementById("map"),
    canvas = document.getElementById("space");
  const points = [...layers, seat];
  let pending;
  const insetX = 36,
    insetY = 27,
    labelSpace = 28;
  function scheduleMove() {
    if (pending) return;
    pending = requestAnimationFrame(() => {
      pending = 0;
      refresh();
    });
  }
  for (const p of points) {
    const el = (p.el = document.createElement("button"));
    el.className = "point";
    if (p === seat) el.id = "seat";
    el.style.setProperty("--c", p.color);
    const label = document.createElement("b");
    label.textContent = p.name;
    el.append(icon(p === seat ? "seat" : p.name), label);
    el.title = "Move " + p.name + " by dragging or using the arrow keys";
    document.getElementById("points").append(el);
    function move(x, y) {
      p.x = Math.min(0.92, Math.max(0.08, x));
      p.y = Math.min(0.88, Math.max(0.12, y));
      scheduleMove();
    }
    let drag;
    el.onpointerdown = (e) => {
      if (e.button !== 0 || drag) return;
      el.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, a: p.x, b: p.y };
    };
    el.onpointermove = (e) => {
      if (drag?.id === e.pointerId)
        move(
          drag.a +
            (e.clientX - drag.x) / Math.max(1, box.clientWidth - 2 * insetX),
          drag.b +
            (e.clientY - drag.y) /
              Math.max(1, box.clientHeight - 2 * insetY - labelSpace),
        );
    };
    el.onlostpointercapture = () => (drag = null);
    el.onkeydown = (e) => {
      const step = e.shiftKey ? 0.1 : 0.025;
      const dir = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      }[e.key];
      if (e.key === "Home") {
        e.preventDefault();
        move(...p.start);
      }
      if (dir) {
        e.preventDefault();
        move(p.x + dir[0], p.y + dir[1]);
      }
    };
  }
  function draw() {
    const view = surface(canvas);
    if (!view) return;
    const { c, w, h } = view;
    const pos = (p) => [
      insetX + p.x * (w - 2 * insetX),
      insetY + p.y * (h - 2 * insetY - labelSpace),
    ];
    const [x, y] = pos(seat);
    c.fillStyle = "#858e981f";
    for (let i = (w / 2) % 23; i < w; i += 23)
      for (let j = (h / 2) % 23; j < h; j += 23) c.fillRect(i, j, 1.2, 1.2);
    const unit = Math.min(w, h) * 0.215;
    c.lineWidth = 1;
    for (let k = 1; k < 9; k++) {
      c.beginPath();
      c.arc(x, y, unit * k, 0, Math.PI * 2);
      c.strokeStyle = "#bbb7b520";
      c.stroke();
    }
    c.setLineDash([3, 6]);
    c.beginPath();
    c.moveTo(x, 0);
    c.lineTo(x, h);
    c.moveTo(0, y);
    c.lineTo(w, y);
    c.stroke();
    c.setLineDash([]);
    for (const p of points) {
      const [a, b] = pos(p);
      p.el.style.left = a + "px";
      p.el.style.top = b + "px";
      p.el.setAttribute(
        "aria-label",
        p.name +
          " position, " +
          Math.round(p.x * 100) +
          "% across, " +
          Math.round(p.y * 100) +
          "% back",
      );
      if (p === seat || p.el.classList.contains("off")) continue;
      const angle = Math.atan2(b - y, a - x),
        dist = Math.hypot(a - x, b - y);
      const glow = c.createRadialGradient(a, b, 0, a, b, unit * 1.15);
      glow.addColorStop(0, p.color + "20");
      glow.addColorStop(1, p.color + "00");
      c.fillStyle = glow;
      c.fillRect(a - 2 * unit, b - 2 * unit, 4 * unit, 4 * unit);
      c.strokeStyle = p.color + "48";
      c.setLineDash([2, 5]);
      c.beginPath();
      c.moveTo(a, b);
      c.lineTo(x, y);
      c.stroke();
      c.setLineDash([]);
      c.strokeStyle = p.color + "a6";
      c.lineWidth = 2;
      for (let i = 0; i < 3; i++) {
        const r = 40 + i * 7;
        if (dist < r + 24) break;
        c.beginPath();
        c.arc(a, b, r, angle + Math.PI - 0.39, angle + Math.PI + 0.39);
        c.stroke();
      }
      c.lineWidth = 1;
    }
  }
  new ResizeObserver(draw).observe(box);
  return draw;
}
