/* PulseBridge Desktop dashboard © 2026 by mijkeeee: BLE scan/select, live BPM, overlay design,
 * OBS link and Wi-Fi push helpers. Server persists settings and the sensor. */
(() => {
  "use strict";

  const MIN_BPM = 25;
  const MAX_BPM = 250;
  const MUTED_COLOR = "#8b98ad";
  const DEFAULT_SETTINGS = Object.freeze({
    showGraph: true,
    showZone: true,
    showLabel: true,
    label: "PulseBridge",
    scale: 1,
    maxHr: 190,
  });
  const ZONES = Object.freeze([
    Object.freeze({ code: "Z1", name: "Rest", color: "#38bdf8", min: 0 }),
    Object.freeze({ code: "Z2", name: "Easy", color: "#22c55e", min: 0.6 }),
    Object.freeze({ code: "Z3", name: "Aerobic", color: "#facc15", min: 0.7 }),
    Object.freeze({ code: "Z4", name: "Threshold", color: "#fb923c", min: 0.8 }),
    Object.freeze({ code: "Z5", name: "Maximum", color: "#f43f5e", min: 0.9 }),
  ]);
  const BLE_CHIPS = Object.freeze({
    idle: ["chip--muted", "Не выбран"],
    connecting: ["chip--warn", "Подключение…"],
    connected: ["chip--ok", "Подключено"],
    disconnected: ["chip--warn", "Переподключение…"],
    error: ["chip--err", "Ошибка"],
  });

  const $ = (id) => document.getElementById(id);
  const els = {
    wsBadge: $("ws-badge"),
    wsBadgeText: $("ws-badge-text"),
    appVersion: $("app-version"),
    bleStatusChip: $("ble-status-chip"),
    pulseCard: $("pulse-card"),
    bpmValue: $("bpm-value"),
    zoneLabel: $("zone-label"),
    currentDeviceName: $("current-device-name"),
    currentDeviceAddress: $("current-device-address"),
    disconnectBtn: $("disconnect-btn"),
    bleStatusText: $("ble-status-text"),
    scanBtn: $("scan-btn"),
    scanNote: $("scan-note"),
    scanEmpty: $("scan-empty"),
    deviceList: $("device-list"),
    overlayPreview: $("overlay-preview"),
    overlayUrl: $("overlay-url"),
    copyOverlay: $("copy-overlay"),
    resetSettings: $("reset-settings"),
    showGraph: $("showGraph"),
    showZone: $("showZone"),
    showLabel: $("showLabel"),
    labelText: $("labelText"),
    labelCount: $("label-count"),
    scale: $("scale"),
    scaleValue: $("scale-value"),
    maxHr: $("maxHr"),
    maxHrValue: $("maxHr-value"),
    pushUrls: $("push-urls"),
    pushExampleUrl: $("push-example-url"),
    pushBpm: $("push-bpm"),
    pushTestBtn: $("push-test-btn"),
    pushResult: $("push-result"),
  };

  const state = {
    room: "default",
    settings: { ...DEFAULT_SETTINGS },
    liveBpm: null,
    bpmTimer: 0,
    ws: null,
    wsReady: false,
    wsDelay: 1000,
    wsTimer: 0,
    settingsSendTimer: 0,
    controlsTouched: false,
    ble: {
      status: "idle",
      connected: false,
      device_address: "",
      device_name: "",
      error: "",
      scanning: false,
    },
    devices: [],
    scanning: false,
    pushUrls: [],
    pushLocalUrl: "",
  };

  /* ------------------------------- Utilities ------------------------------ */

  function clampNumber(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function normalizeSettings(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const flag = (key) => (typeof src[key] === "boolean" ? src[key] : DEFAULT_SETTINGS[key]);
    const label = typeof src.label === "string" ? src.label.trim().slice(0, 24) : DEFAULT_SETTINGS.label;
    return {
      showGraph: flag("showGraph"),
      showZone: flag("showZone"),
      showLabel: flag("showLabel"),
      label,
      scale: Math.round(clampNumber(src.scale, 0.6, 1.6, DEFAULT_SETTINGS.scale) * 100) / 100,
      maxHr: Math.round(clampNumber(src.maxHr, 120, 220, DEFAULT_SETTINGS.maxHr)),
    };
  }

  function validBpm(value) {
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

  function makeEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /* ----------------------------- Server socket ---------------------------- */

  function setWsBadge(kind, text) {
    els.wsBadge.className = `badge badge--${kind}`;
    els.wsBadgeText.textContent = text;
  }

  function wsSend(payload) {
    const ws = state.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch (_err) {
      return false;
    }
  }

  function scheduleWsReconnect() {
    if (state.wsTimer) return;
    const delay = state.wsDelay;
    state.wsDelay = Math.min(10000, Math.round(state.wsDelay * 1.7));
    state.wsTimer = window.setTimeout(() => {
      state.wsTimer = 0;
      connectWS();
    }, delay);
  }

  function connectWS() {
    if (state.wsTimer) {
      window.clearTimeout(state.wsTimer);
      state.wsTimer = 0;
    }
    const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${scheme}//${window.location.host}/ws/${encodeURIComponent(state.room)}?role=source`;
    let ws;
    try {
      ws = new WebSocket(url);
    } catch (_err) {
      scheduleWsReconnect();
      return;
    }
    state.ws = ws;

    ws.onopen = () => {
      if (state.ws !== ws) return;
      state.wsReady = true;
      state.wsDelay = 1000;
      setWsBadge("ok", "Сервер на связи");
    };

    ws.onmessage = (event) => {
      if (state.ws !== ws) return;
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch (_err) {
        return;
      }
      handleServerMessage(msg);
    };

    ws.onclose = () => {
      if (state.ws !== ws) return;
      state.ws = null;
      state.wsReady = false;
      setWsBadge("warn", "Переподключение к серверу…");
      scheduleWsReconnect();
    };

    ws.onerror = () => {
      try {
        ws.close();
      } catch (_err) {
        /* ignore */
      }
    };
  }

  function handleServerMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    switch (msg.type) {
      case "state":
        applyBle(msg.ble);
        setLiveBpm(msg.sensorConnected === true && validBpm(msg.bpm) ? msg.bpm : null);
        if (state.controlsTouched) {
          state.controlsTouched = false;
          queueSettingsSend();
        } else {
          applyRemoteSettings(msg.settings);
        }
        break;
      case "bpm":
        setLiveBpm(validBpm(msg.bpm) ? msg.bpm : null);
        break;
      case "status":
        if (msg.sensorConnected === false || msg.bpm === null) setLiveBpm(null);
        break;
      case "settings":
        applyRemoteSettings(msg.settings);
        break;
      case "ble":
        applyBle(msg.ble);
        break;
      default:
        break;
    }
  }

  /* ----------------------------- Pulse display ---------------------------- */

  function renderPulse() {
    if (validBpm(state.liveBpm)) {
      const zone = ZONES[zoneIndexFor(state.liveBpm, state.settings.maxHr)];
      els.pulseCard.dataset.state = "live";
      els.bpmValue.textContent = String(state.liveBpm);
      els.zoneLabel.textContent = `${zone.code} · ${zone.name}`;
      els.pulseCard.style.setProperty("--pulse-color", zone.color);
      els.pulseCard.style.setProperty("--bpm", String(state.liveBpm));
    } else {
      els.pulseCard.dataset.state = "idle";
      els.bpmValue.textContent = "--";
      els.zoneLabel.textContent = "Нет сигнала";
      els.pulseCard.style.setProperty("--pulse-color", MUTED_COLOR);
      els.pulseCard.style.removeProperty("--bpm");
    }
  }

  function setLiveBpm(bpm) {
    if (state.bpmTimer) {
      window.clearTimeout(state.bpmTimer);
      state.bpmTimer = 0;
    }
    if (validBpm(bpm)) {
      state.liveBpm = bpm;
      // Backup for the server-side stale sweep (which runs after ~12 s).
      state.bpmTimer = window.setTimeout(() => {
        state.bpmTimer = 0;
        state.liveBpm = null;
        renderPulse();
      }, 10000);
    } else {
      state.liveBpm = null;
    }
    renderPulse();
  }

  /* ------------------------ Overlay design settings ----------------------- */

  function syncControls() {
    const s = state.settings;
    els.showGraph.checked = s.showGraph;
    els.showZone.checked = s.showZone;
    els.showLabel.checked = s.showLabel;
    els.labelText.value = s.label;
    els.scale.value = String(s.scale);
    els.maxHr.value = String(s.maxHr);
    updateSettingMeta();
  }

  function readControls() {
    return normalizeSettings({
      showGraph: els.showGraph.checked,
      showZone: els.showZone.checked,
      showLabel: els.showLabel.checked,
      label: els.labelText.value,
      scale: els.scale.value,
      maxHr: els.maxHr.value,
    });
  }

  function updateSettingMeta() {
    const s = readControls();
    els.labelText.disabled = !els.showLabel.checked;
    els.labelCount.textContent = `${els.labelText.value.length}/24`;
    els.scaleValue.textContent = `${s.scale.toFixed(2)}×`;
    els.maxHrValue.textContent = String(s.maxHr);
  }

  function queueSettingsSend() {
    if (state.settingsSendTimer) window.clearTimeout(state.settingsSendTimer);
    state.settingsSendTimer = window.setTimeout(() => {
      state.settingsSendTimer = 0;
      wsSend({ type: "settings", settings: state.settings });
    }, 40);
  }

  function onControlsChanged() {
    state.controlsTouched = true;
    state.settings = readControls();
    updateSettingMeta();
    renderPulse();
    queueSettingsSend();
  }

  function applyRemoteSettings(raw) {
    const next = normalizeSettings(raw);
    if (JSON.stringify(next) === JSON.stringify(state.settings)) return;
    state.settings = next;
    syncControls();
    renderPulse();
  }

  function resetSettings() {
    state.controlsTouched = true;
    state.settings = normalizeSettings(DEFAULT_SETTINGS);
    syncControls();
    renderPulse();
    queueSettingsSend();
  }

  /* ------------------------------ BLE status ------------------------------ */

  function applyBle(ble) {
    if (!ble || typeof ble !== "object") return;
    state.ble = { ...state.ble, ...ble };
    const status = BLE_CHIPS[state.ble.status] ? state.ble.status : "idle";
    els.bleStatusChip.className = `chip ${BLE_CHIPS[status][0]}`;
    els.bleStatusChip.textContent = BLE_CHIPS[status][1];

    const address = state.ble.device_address || "";
    const name = state.ble.device_name || "";
    els.currentDeviceName.textContent = address ? name || "BLE-датчик" : "Не выбран";
    els.currentDeviceAddress.textContent = address || "—";
    els.disconnectBtn.disabled = !address;

    let text;
    let isError = false;
    switch (status) {
      case "connecting":
        text = `Подключение к ${name || "датчику"}… Системное спаривание не требуется.`;
        break;
      case "connected":
        text = `Датчик ${name || "BLE"} подключён. Пульс передаётся в оверлей; при обрыве связи подключение восстановится автоматически.`;
        break;
      case "disconnected":
        text = `Связь с ${name || "датчиком"} потеряна. Автоматическое переподключение…`;
        break;
      case "error":
        text = `Ошибка подключения: ${state.ble.error || "неизвестная ошибка"}. Повторная попытка произойдёт автоматически.`;
        isError = true;
        break;
      default:
        text = "Выберите датчик из списка ниже — PulseBridge сам подключится и будет переподключаться при обрывах связи.";
    }
    els.bleStatusText.textContent = text;
    els.bleStatusText.classList.toggle("is-error", isError);

    if (state.devices.length > 0) renderDevices();
  }

  /* ------------------------------ BLE scan UI ----------------------------- */

  function setScanUi(scanning) {
    els.scanBtn.disabled = scanning;
    els.scanBtn.textContent = scanning ? "Сканирование…" : "Сканировать";
  }

  function showScanNote(message, kind) {
    if (!message) {
      els.scanNote.hidden = true;
      return;
    }
    els.scanNote.hidden = false;
    els.scanNote.className = `notice notice--${kind || "warn"}`;
    els.scanNote.textContent = message;
  }

  function signalLevel(rssi) {
    if (typeof rssi !== "number" || !Number.isFinite(rssi) || rssi <= -900) return 0;
    if (rssi >= -55) return 4;
    if (rssi >= -67) return 3;
    if (rssi >= -78) return 2;
    return 1;
  }

  function configureDeviceButton(button, device) {
    const current = state.ble.device_address === device.address;
    const status = state.ble.status;
    button.className = "btn btn--sm";
    if (current && (status === "connected" || status === "connecting")) {
      button.textContent = "Выбрано";
      button.disabled = true;
      button.classList.add("btn--ghost");
    } else if (current && (status === "disconnected" || status === "error")) {
      button.textContent = "Повторить";
      button.disabled = false;
      button.classList.add("btn--ghost");
    } else {
      button.textContent = "Подключить";
      button.disabled = false;
      button.classList.add("btn--primary");
    }
  }

  function renderDevices() {
    els.deviceList.replaceChildren();
    for (const device of state.devices) {
      const current = state.ble.device_address === device.address;
      const li = makeEl("li", "device-row");
      li.dataset.address = device.address;
      if (device.has_heart_rate) li.classList.add("is-hr");
      if (current) li.classList.add("is-current");

      const main = makeEl("div", "device-main");
      const title = makeEl("div", "device-title");
      title.append(makeEl("strong", "", device.name || "Без названия"));
      const hrBadge = makeEl("span", `hr-badge${device.has_heart_rate ? " is-hr" : ""}`, device.has_heart_rate ? "0x180D" : "без 0x180D");
      title.append(hrBadge);
      main.append(title);
      main.append(makeEl("span", "mono", device.address || "—"));

      const level = signalLevel(device.rssi);
      const signal = makeEl("div", "device-signal");
      const rssiText = level > 0 ? `${device.rssi} dBm` : "RSSI н/д";
      signal.append(makeEl("span", "rssi", rssiText));
      const bars = makeEl("span", `signal-bars${level === 1 ? " is-weak" : ""}`);
      bars.setAttribute("aria-hidden", "true");
      for (let i = 0; i < 4; i += 1) {
        const bar = document.createElement("i");
        if (i < level) bar.classList.add("on");
        bars.append(bar);
      }
      signal.append(bars);

      const button = makeEl("button", "btn btn--sm", "Подключить");
      button.type = "button";
      configureDeviceButton(button, device);
      button.addEventListener("click", () => selectDevice(device, button));

      li.append(main, signal, button);
      els.deviceList.append(li);
    }
  }

  async function scanDevices() {
    if (state.scanning) return;
    state.scanning = true;
    setScanUi(true);
    showScanNote("Идёт поиск BLE-устройств… Это занимает около 6 секунд.", "warn");
    try {
      const res = await fetch("/api/ble/scan?timeout=6", { cache: "no-store" });
      let data = null;
      try {
        data = await res.json();
      } catch (_err) {
        data = null;
      }
      if (!res.ok || !data || !data.ok) {
        throw new Error((data && data.error) || `HTTP ${res.status}`);
      }
      state.devices = Array.isArray(data.devices) ? data.devices : [];
      renderDevices();

      if (state.devices.length === 0) {
        els.scanEmpty.hidden = false;
        els.scanEmpty.textContent = "BLE-устройства не найдены. Убедитесь, что Bluetooth-адаптер включён, датчик активен, и повторите сканирование.";
        showScanNote("Поиск завершён: рядом не найдено ни одного BLE-устройства.", "warn");
      } else {
        els.scanEmpty.hidden = true;
        const hrCount = state.devices.filter((d) => d.has_heart_rate).length;
        showScanNote(`Найдено устройств: ${state.devices.length}, с Heart Rate Service (0x180D): ${hrCount}. Выберите датчик в списке.`, "ok");
      }
    } catch (err) {
      showScanNote(`Сканирование не удалось: ${(err && err.message) || err}`, "err");
      if (state.devices.length === 0) els.scanEmpty.hidden = false;
    } finally {
      state.scanning = false;
      setScanUi(false);
    }
  }

  async function selectDevice(device, button) {
    if (button) {
      button.disabled = true;
      button.textContent = "Подключение…";
    }
    showScanNote(`Выбрано устройство «${device.name || device.address}». Подключаемся…`, "ok");
    try {
      const res = await fetch("/api/ble/select", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: device.address, name: device.name || "" }),
      });
      let data = null;
      try {
        data = await res.json();
      } catch (_err) {
        data = null;
      }
      if (!res.ok || !data || !data.ok) {
        throw new Error((data && data.error) || `HTTP ${res.status}`);
      }
      // Optimistic update; the server also broadcasts a "ble" event.
      applyBle({
        ...state.ble,
        device_address: data.device.address,
        device_name: data.device.name,
        status: "connecting",
        connected: false,
        error: "",
      });
    } catch (err) {
      showScanNote(`Не удалось выбрать устройство: ${(err && err.message) || err}`, "err");
      renderDevices();
    }
  }

  async function forgetDevice() {
    if (!state.ble.device_address) return;
    if (!window.confirm("Забыть выбранный датчик? PulseBridge отключится от него и не будет переподключаться.")) return;
    try {
      const res = await fetch("/api/ble/disconnect", { method: "POST" });
      let data = null;
      try {
        data = await res.json();
      } catch (_err) {
        data = null;
      }
      if (!res.ok || !data || !data.ok) {
        throw new Error((data && data.error) || `HTTP ${res.status}`);
      }
      applyBle({
        ...state.ble,
        device_address: "",
        device_name: "",
        status: "idle",
        connected: false,
        error: "",
      });
      showScanNote("Датчик удалён из settings.json. Можно выбрать другой.", "ok");
    } catch (err) {
      showScanNote(`Не удалось отключить датчик: ${(err && err.message) || err}`, "err");
    }
  }

  /* ------------------------------ Copy / OBS ------------------------------ */

  async function copyText(text, button) {
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch (_err) {
      try {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        copied = document.execCommand("copy");
        area.remove();
      } catch (_err2) {
        copied = false;
      }
    }
    const original = button.dataset.originalLabel || button.textContent;
    button.dataset.originalLabel = original;
    button.textContent = copied ? "Скопировано ✓" : "Не удалось";
    const previous = Number(button.dataset.copyTimer || "0");
    if (previous) window.clearTimeout(previous);
    button.dataset.copyTimer = String(
      window.setTimeout(() => {
        button.textContent = original;
        button.dataset.copyTimer = "0";
      }, 1600)
    );
  }

  function copyOverlayLink() {
    copyText(els.overlayUrl.value, els.copyOverlay);
  }

  /* ------------------------------- Push UI -------------------------------- */

  function renderPushUrls(urls) {
    els.pushUrls.replaceChildren();
    state.pushUrls = Array.isArray(urls.push_urls) ? urls.push_urls : [];
    const local = urls.push_local_url || "";
    const example = state.pushUrls[0] || local || "http://127.0.0.1:8765/api/push";
    els.pushExampleUrl.textContent = example;

    if (state.pushUrls.length === 0) {
      const message = urls.lan_enabled
        ? "Не удалось определить LAN-адрес компьютера. Используйте адрес вручную: http://<IP-компьютера>:<порт>/api/push."
        : "Приём по локальной сети отключён: сервер слушает только 127.0.0.1. Запустите приложение без «--host 127.0.0.1», чтобы открыть /api/push для Wi-Fi.";
      els.pushUrls.append(makeEl("div", "push-url-empty", message));
      return;
    }

    for (const url of state.pushUrls) {
      const row = makeEl("div", "push-url");
      row.append(makeEl("code", "", url));
      const button = makeEl("button", "link-btn", "Копировать");
      button.type = "button";
      button.addEventListener("click", () => copyText(url, button));
      row.append(button);
      els.pushUrls.append(row);
    }
  }

  async function sendTestPush() {
    const raw = els.pushBpm.value.trim();
    const bpm = Number(raw);
    if (!raw || !Number.isFinite(bpm) || bpm < MIN_BPM || bpm > MAX_BPM) {
      els.pushResult.textContent = "Введите число от 25 до 250.";
      els.pushResult.style.color = "#fecaca";
      return;
    }
    els.pushTestBtn.disabled = true;
    els.pushResult.textContent = "Отправляем…";
    els.pushResult.style.color = "";
    try {
      const res = await fetch("/api/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bpm: Math.round(bpm) }),
      });
      let data = null;
      try {
        data = await res.json();
      } catch (_err) {
        data = null;
      }
      if (!res.ok || !data || !data.ok) {
        throw new Error((data && data.error) || `HTTP ${res.status}`);
      }
      els.pushResult.textContent = `Отправлено ${data.bpm} BPM. Пульс появится в оверлее и превью.`;
      els.pushResult.style.color = "#a7f3d0";
    } catch (err) {
      els.pushResult.textContent = `Ошибка отправки: ${(err && err.message) || err}`;
      els.pushResult.style.color = "#fecaca";
    } finally {
      els.pushTestBtn.disabled = false;
    }
  }

  /* --------------------------------- Boot --------------------------------- */

  async function loadStatus() {
    try {
      const res = await fetch("/api/status", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(`HTTP ${res.status}`);
      state.room = data.room || "default";
      if (data.version) els.appVersion.textContent = String(data.version);

      const urls = data.urls || {};
      state.pushLocalUrl = urls.push_local_url || "";
      renderPushUrls(urls);
      const overlayUrl = urls.overlay_url || `${window.location.origin}/overlay/${encodeURIComponent(state.room)}`;
      els.overlayUrl.value = overlayUrl;
      els.overlayPreview.src = overlayUrl;

      if (data.snapshot && data.snapshot.settings) applyRemoteSettings(data.snapshot.settings);
      applyBle(data.ble || {});
      if (data.snapshot && data.snapshot.sensorConnected === true && validBpm(data.snapshot.bpm)) {
        setLiveBpm(data.snapshot.bpm);
      }
    } catch (err) {
      state.room = "default";
      const fallback = `${window.location.origin}/overlay/${encodeURIComponent(state.room)}`;
      els.overlayUrl.value = fallback;
      els.overlayPreview.src = fallback;
      els.pushUrls.replaceChildren();
      els.pushUrls.append(makeEl("div", "push-url-empty", "Сервер ещё не ответил. Обновите страницу после восстановления соединения."));
      els.pushExampleUrl.textContent = "http://127.0.0.1:8765/api/push";
      console.warn("PulseBridge status request failed:", err);
    }
  }

  function bindEvents() {
    els.scanBtn.addEventListener("click", scanDevices);
    els.disconnectBtn.addEventListener("click", forgetDevice);
    els.copyOverlay.addEventListener("click", copyOverlayLink);
    els.pushTestBtn.addEventListener("click", sendTestPush);
    els.resetSettings.addEventListener("click", resetSettings);
    els.showGraph.addEventListener("change", onControlsChanged);
    els.showZone.addEventListener("change", onControlsChanged);
    els.showLabel.addEventListener("change", onControlsChanged);
    els.labelText.addEventListener("input", onControlsChanged);
    els.scale.addEventListener("input", onControlsChanged);
    els.maxHr.addEventListener("input", onControlsChanged);
    els.pushBpm.addEventListener("keydown", (event) => {
      if (event.key === "Enter") sendTestPush();
    });
  }

  async function init() {
    bindEvents();
    syncControls();
    renderPulse();
    setWsBadge("warn", "Подключение к серверу…");
    await loadStatus();
    connectWS();
    if (!state.ble.device_address) {
      window.setTimeout(() => {
        if (!state.scanning) scanDevices();
      }, 450);
    }
  }

  init();
})();
