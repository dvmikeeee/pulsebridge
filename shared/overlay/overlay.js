/*
 * PulseBridge overlay © 2026 by mijkeeee — shared by the web app and the desktop app.
 * Connects to /ws/<room_id>?role=overlay, renders BPM, pulse zones, and an
 * optional 60-second canvas graph. Shows "--" when the sensor is offline or
 * silent for longer than STALE_MS.
 */
(() => {
  "use strict";

  const STALE_MS = 8000;
  const GRAPH_WINDOW_MS = 60000;
  const GRAPH_MIN_SPAN_MS = 5000;
  const MIN_BPM = 25;
  const MAX_BPM = 250;
  const MUTED_COLOR = "#94a3b8";
  const GRAPH_MIN_RANGE = 50;
  const GRAPH_MAX_DPR = 3;

  // Zones are fractions of max heart rate. Color is chosen automatically.
  const ZONES = Object.freeze([
    Object.freeze({ code: "Z1", key: "rest", color: "#38bdf8", min: 0.0 }),
    Object.freeze({ code: "Z2", key: "easy", color: "#22c55e", min: 0.6 }),
    Object.freeze({ code: "Z3", key: "aerobic", color: "#facc15", min: 0.7 }),
    Object.freeze({ code: "Z4", key: "threshold", color: "#fb923c", min: 0.8 }),
    Object.freeze({ code: "Z5", key: "maximum", color: "#f43f5e", min: 0.9 }),
  ]);

  const ZONE_NAMES = Object.freeze({
    ru: Object.freeze({ rest: "Отдых", easy: "Легко", aerobic: "Аэробная", threshold: "Порог", maximum: "Максимум" }),
    en: Object.freeze({ rest: "Rest", easy: "Easy", aerobic: "Aerobic", threshold: "Threshold", maximum: "Maximum" }),
  });

  const NO_SIGNAL = Object.freeze({ ru: "Нет сигнала", en: "No signal" });

  const SKINS = Object.freeze(["pulse", "glass", "monitor", "minimal", "terminal", "ribbon", "orbit", "arcade"]);

  const DEFAULT_SETTINGS = Object.freeze({
    showGraph: true,
    showZone: true,
    showLabel: true,
    label: "PulseBridge",
    scale: 1,
    maxHr: 190,
    lang: "ru",
    skin: "pulse",
  });

  const $ = (id) => document.getElementById(id);
  const els = {
    widget: $("widget"),
    label: $("label"),
    value: $("bpm"),
    zone: $("zone"),
    zoneText: $("zone-text"),
    graphWrap: $("graph-wrap"),
    canvas: $("pulse-graph"),
  };

  const clampNumber = (value, min, max, fallback) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };

  function normalizeSettings(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const label = typeof src.label === "string" ? src.label.trim().slice(0, 24) : DEFAULT_SETTINGS.label;
    return {
      showGraph: src.showGraph === undefined ? DEFAULT_SETTINGS.showGraph : Boolean(src.showGraph),
      showZone: src.showZone === undefined ? DEFAULT_SETTINGS.showZone : Boolean(src.showZone),
      showLabel: src.showLabel === undefined ? DEFAULT_SETTINGS.showLabel : Boolean(src.showLabel),
      label,
      scale: Math.round(clampNumber(src.scale, 0.6, 1.6, DEFAULT_SETTINGS.scale) * 100) / 100,
      maxHr: Math.round(clampNumber(src.maxHr, 120, 220, DEFAULT_SETTINGS.maxHr)),
      lang: src.lang === "en" ? "en" : src.lang === "ru" ? "ru" : DEFAULT_SETTINGS.lang,
      skin: SKINS.includes(src.skin) ? src.skin : DEFAULT_SETTINGS.skin,
    };
  }

  function overlayLang() {
    return state.settings.lang === "en" ? "en" : "ru";
  }

  function zoneName(zone) {
    return ZONE_NAMES[overlayLang()][zone.key] || ZONE_NAMES.en[zone.key];
  }

  function isValidBpm(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= MIN_BPM && value <= MAX_BPM;
  }

  function zoneIndexFor(bpm, maxHr) {
    const ratio = bpm / maxHr;
    let idx = 0;
    for (let i = 1; i < ZONES.length; i += 1) {
      if (ratio >= ZONES[i].min) idx = i;
    }
    return idx;
  }

  function roomIdFromLocation() {
    const match = window.location.pathname.match(/\/overlay\/([^/]+)\/?$/);
    if (!match) return "default";
    try {
      return decodeURIComponent(match[1]);
    } catch (_err) {
      return match[1];
    }
  }

  function buildWsUrl() {
    const params = new URLSearchParams(window.location.search);
    const custom = params.get("ws");
    if (custom) return custom;
    const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
    const room = encodeURIComponent(roomIdFromLocation());
    return `${scheme}//${window.location.host}/ws/${room}?role=overlay`;
  }

  const state = {
    settings: normalizeSettings(DEFAULT_SETTINGS),
    live: false,
    bpm: null,
    staleTimer: 0,
    samples: [],
    ws: null,
    reconnectTimer: 0,
    reconnectDelay: 1000,
    pingTimer: 0,
  };

  function setZoneColor(color) {
    els.widget.style.setProperty("--zone-color", color);
  }

  function renderZone() {
    if (!state.settings.showZone) {
      els.zone.hidden = true;
      return;
    }
    els.zone.hidden = false;
    if (state.live && state.bpm !== null) {
      const zone = ZONES[zoneIndexFor(state.bpm, state.settings.maxHr)];
      els.zoneText.textContent = `${zone.code} · ${zoneName(zone)}`;
    } else {
      els.zoneText.textContent = NO_SIGNAL[overlayLang()];
    }
  }

  function applyLiveZone() {
    if (!state.live || state.bpm === null) return;
    const idx = zoneIndexFor(state.bpm, state.settings.maxHr);
    els.widget.dataset.zone = String(idx + 1);
    setZoneColor(ZONES[idx].color);
  }

  function applySettings() {
    const s = state.settings;
    els.widget.dataset.skin = s.skin;
    els.widget.style.setProperty("--scale", String(s.scale));
    els.graphWrap.hidden = !s.showGraph;
    const hasLabel = s.showLabel && s.label.length > 0;
    els.label.hidden = !hasLabel;
    if (hasLabel) els.label.textContent = s.label;
    if (state.live) applyLiveZone();
    renderZone();
  }

  function updateSettings(raw) {
    state.settings = normalizeSettings({ ...state.settings, ...(raw && typeof raw === "object" ? raw : {}) });
    applySettings();
  }

  function pruneSamples(now) {
    const cutoff = now - GRAPH_WINDOW_MS;
    while (state.samples.length > 0 && state.samples[0].t < cutoff) state.samples.shift();
  }

  function markStale(options) {
    const clearHistory = !options || options.clearHistory !== false;
    if (state.staleTimer) {
      window.clearTimeout(state.staleTimer);
      state.staleTimer = 0;
    }
    state.live = false;
    state.bpm = null;
    if (clearHistory) state.samples = [];
    els.widget.classList.add("is-stale");
    els.widget.dataset.state = "stale";
    els.widget.dataset.zone = "0";
    els.widget.style.removeProperty("--bpm");
    setZoneColor(MUTED_COLOR);
    els.value.textContent = "--";
    renderZone();
  }

  function markLive(bpm) {
    if (!isValidBpm(bpm)) return;
    const wasStale = !state.live;
    state.live = true;
    state.bpm = bpm;
    if (wasStale) state.samples = [];

    els.widget.classList.remove("is-stale");
    els.widget.dataset.state = "live";
    els.widget.style.setProperty("--bpm", String(bpm));
    applyLiveZone();
    els.value.textContent = String(bpm);
    renderZone();

    const now = performance.now();
    const last = state.samples[state.samples.length - 1];
    if (!last || now - last.t >= 200) {
      state.samples.push({ t: now, bpm });
    } else {
      last.bpm = bpm;
    }
    pruneSamples(now);

    if (state.staleTimer) window.clearTimeout(state.staleTimer);
    state.staleTimer = window.setTimeout(() => markStale(), STALE_MS);
  }

  function handleMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    switch (msg.type) {
      case "state":
        updateSettings(msg.settings);
        if (msg.sensorConnected === true && isValidBpm(msg.bpm)) markLive(msg.bpm);
        else markStale();
        break;
      case "bpm":
        if (isValidBpm(msg.bpm)) markLive(msg.bpm);
        else markStale();
        break;
      case "status":
        if (msg.sensorConnected === false || msg.bpm === null) markStale();
        break;
      case "settings":
        updateSettings(msg.settings);
        break;
      default:
        break;
    }
  }

  function wsSend(payload) {
    const ws = state.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch (_err) {
      /* the close handler will reconnect */
    }
  }

  function stopPing() {
    if (state.pingTimer) {
      window.clearInterval(state.pingTimer);
      state.pingTimer = 0;
    }
  }

  function startPing() {
    stopPing();
    state.pingTimer = window.setInterval(() => wsSend({ type: "ping" }), 20000);
  }

  function scheduleReconnect() {
    if (state.reconnectTimer) return;
    const delay = state.reconnectDelay;
    state.reconnectDelay = Math.min(10000, Math.round(state.reconnectDelay * 1.7));
    state.reconnectTimer = window.setTimeout(() => {
      state.reconnectTimer = 0;
      connect();
    }, delay);
  }

  function connect() {
    const url = buildWsUrl();
    let ws;
    try {
      ws = new WebSocket(url);
    } catch (_err) {
      markStale();
      scheduleReconnect();
      return;
    }
    state.ws = ws;

    ws.onopen = () => {
      if (state.ws !== ws) return;
      state.reconnectDelay = 1000;
      startPing();
      wsSend({ type: "ping" });
    };

    ws.onmessage = (event) => {
      if (state.ws !== ws) return;
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch (_err) {
        return;
      }
      handleMessage(msg);
    };

    ws.onclose = () => {
      if (state.ws !== ws) return;
      state.ws = null;
      stopPing();
      // Never keep showing the last reading after the transport is gone.
      markStale();
      scheduleReconnect();
    };

    ws.onerror = () => {
      try {
        ws.close();
      } catch (_err) {
        /* ignore */
      }
    };
  }

  /* ----------------------------- Canvas graph ----------------------------- */

  function hexToRgba(hex, alpha) {
    const clean = hex.replace("#", "");
    const num = parseInt(clean.length === 3 ? clean.replace(/(.)/g, "$1$1") : clean, 16);
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function graphColor() {
    if (!state.live || state.bpm === null) return MUTED_COLOR;
    return ZONES[zoneIndexFor(state.bpm, state.settings.maxHr)].color;
  }

  function traceLine(ctx, points, xOf, yOf) {
    ctx.beginPath();
    ctx.moveTo(xOf(points[0].t), yOf(points[0].bpm));
    for (let i = 1; i < points.length; i += 1) {
      const prev = points[i - 1];
      const cur = points[i];
      const mx = (xOf(prev.t) + xOf(cur.t)) / 2;
      const my = (yOf(prev.bpm) + yOf(cur.bpm)) / 2;
      ctx.quadraticCurveTo(xOf(prev.t), yOf(prev.bpm), mx, my);
    }
    const last = points[points.length - 1];
    ctx.lineTo(xOf(last.t), yOf(last.bpm));
  }

  function drawGraph() {
    const canvas = els.canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;

    const dpr = Math.min(window.devicePixelRatio || 1, GRAPH_MAX_DPR);
    const pixelW = Math.max(1, Math.round(rect.width * dpr));
    const pixelH = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }
    const w = rect.width;
    const h = rect.height;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const now = performance.now();
    pruneSamples(now);

    // Subtle baseline readable on both dark and bright game scenes.
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
    ctx.beginPath();
    ctx.moveTo(0, h - 1.5);
    ctx.lineTo(w, h - 1.5);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
    ctx.beginPath();
    ctx.moveTo(0, h - 0.5);
    ctx.lineTo(w, h - 0.5);
    ctx.stroke();

    const points = state.samples;
    if (points.length === 0) return;

    let lo = Infinity;
    let hi = -Infinity;
    for (const p of points) {
      if (p.bpm < lo) lo = p.bpm;
      if (p.bpm > hi) hi = p.bpm;
    }
    lo -= 8;
    hi += 8;
    if (hi - lo < GRAPH_MIN_RANGE) {
      const mid = (hi + lo) / 2;
      lo = mid - GRAPH_MIN_RANGE / 2;
      hi = mid + GRAPH_MIN_RANGE / 2;
    }

    // The x-axis fits the history collected so far (at least 5 s), grows up to
    // 60 s, and from then on scrolls as a classic 60-second window.
    const oldest = points[0].t;
    const elapsed = Math.max(0, now - oldest);
    const span = Math.min(GRAPH_WINDOW_MS, Math.max(GRAPH_MIN_SPAN_MS, elapsed));
    const start = elapsed < GRAPH_MIN_SPAN_MS ? oldest : now - span;
    const padX = 4;
    const innerW = Math.max(1, w - padX * 2);
    const xOf = (t) => padX + Math.max(0, Math.min(1, (t - start) / span)) * innerW;
    const yOf = (bpm) => h - 4 - ((bpm - lo) / (hi - lo)) * (h - 8);
    const color = graphColor();

    if (points.length >= 2) {
      // Area fill under the smoothed line.
      const last = points[points.length - 1];
      traceLine(ctx, points, xOf, yOf);
      ctx.lineTo(xOf(last.t), h);
      ctx.lineTo(xOf(points[0].t), h);
      ctx.closePath();
      const fill = ctx.createLinearGradient(0, 0, 0, h);
      fill.addColorStop(0, hexToRgba(color, 0.34));
      fill.addColorStop(1, hexToRgba(color, 0.0));
      ctx.fillStyle = fill;
      ctx.fill();

      // Dark under-stroke for contrast, then the colored line.
      traceLine(ctx, points, xOf, yOf);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.strokeStyle = "rgba(0, 0, 0, 0.55)";
      ctx.lineWidth = 5;
      ctx.stroke();

      traceLine(ctx, points, xOf, yOf);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }

    const last = points[points.length - 1];
    const lx = xOf(last.t);
    const ly = yOf(last.bpm);
    ctx.beginPath();
    ctx.arc(lx, ly, 4.6, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(lx, ly, 3, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  let lastFrame = 0;
  function frame(timestamp) {
    if (state.settings.showGraph && timestamp - lastFrame >= 45) {
      lastFrame = timestamp;
      drawGraph();
    }
    window.requestAnimationFrame(frame);
  }

  /* -------------------------------- Boot ---------------------------------- */

  applySettings();
  markStale();
  window.requestAnimationFrame(frame);
  connect();

  // Tiny diagnostic hook for automated checks; not used by the UI.
  window.PulseBridgeOverlay = Object.freeze({
    get state() {
      return {
        live: state.live,
        bpm: state.bpm,
        settings: { ...state.settings },
        samples: state.samples.length,
      };
    },
    handleMessage,
  });
})();
