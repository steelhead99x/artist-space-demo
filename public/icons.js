// Strokes for the interface and layer markers. No third-party assets.
const lines = {
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4.4 2.65Q12 12.4 12 14M12 17v.2",
  stage: "m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5",
  mix: "M3 6h5m4 0h9M3 12h12m4 0h2M3 18h3m4 0h11M8 4v4h4V4zM15 10v4h4v-4zM6 16v4h4v-4z",
  undo: "M3 4v6h6M3 10a9 9 0 1 1 2 8",
  air: "M4.5 4.5a10.7 10.7 0 0 0 0 15M8 8a5.7 5.7 0 0 0 0 8M19.5 4.5a10.7 10.7 0 0 1 0 15M16 8a5.7 5.7 0 0 1 0 8M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
  center:
    "M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 1v5m0 12v5M1 12h5m12 0h5M13 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0",
  seat: "M3 15v-3a9 9 0 0 1 18 0v3M3 14h5v7H6q-3 0-3-3zM21 14h-5v7h2q3 0 3-3z",
  Drums:
    "M3 11c0-4 18-4 18 0v7c0 4-18 4-18 0zM3 11c0 4 18 4 18 0M4 2l8 8 8-8M5 13l4 7 3-6 3 6 4-7",
  Bass: "M2 12h5l3-9 4 18 3-9h5",
  Keys: "M2.5 5h19v14h-19zM9 5v14m6-14v14M7 5h3v7H7zm7 0h3v7h-3z",
  Echo: "M3 11v2M7 7v10M12 3v18M17 7v10m4-6v2",
  play: "M6 3l15 9-15 9Z",
  pause: "M6 4h4v16H6zM15 4h4v16h-4z",
  sound: "M3 9h4l5-5v16l-5-5H3zM16 8q3 4 0 8M19 5q6 7 0 14",
  silent: "M3 9h4l5-5v16l-5-5H3zM16 9l6 6m0-6-6 6",
  arrow: "M5 19 19 5M7 5h12v12",
  close: "M5 5l14 14M19 5 5 19",
  file: "M5 2h10l4 4v16H5zM15 12h-5v5M10 17a2 1.4 0 1 1-4 0 2 1.4 0 1 1 4 0",
  mic: "M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v4",
  copy: "M8 8h12v13H8zM4 16V3h12",
};
export function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({
    viewBox: "0 0 24 24",
    fill: ["play", "pause"].includes(name) ? "currentColor" : "none",
    stroke: "currentColor",
    "stroke-width": 1.7,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": true,
  }))
    svg.setAttribute(k, v);
  const p = document.createElementNS(ns, "path");
  p.setAttribute("d", lines[name]);
  svg.append(p);
  return svg;
}
