/* PulseBridge web dashboard © 2026 by mijkeeee: Web Bluetooth (Heart Rate 0x180D / 0x2A37),
 * room WebSocket publishing, overlay settings and OBS link generation. */
(() => {
  "use strict";

  const MIN_BPM = 25;
  const MAX_BPM = 250;
  const STALE_MS = 8000;
  const STORAGE_ROOM = "pulsebridge.roomId";
  const STORAGE_SETTINGS = "pulsebridge.settings";
  const ROOM_RE = /^[A-Za-z0-9_-]{3,64}$/;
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

  const $ = (id) => document.getElementById(id);
  const els = {
    wsBadge: $("ws-badge"),
    wsBadgeText: $("ws-badge-text"),
    securePill: $("secure-pill"),
    btWarning: $("bt-warning"),
    pulseCard: $("pulse-card"),
    bpmValue: $("bpm-value"),
    zoneLabel: $("zone-label"),
    connectBtn: $("connect-btn"),
    connectBtnText: $("connect-btn-text"),
    deviceName: $("device-name"),
    btStatus: $("bt-status"),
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
    preview: $("overlay-preview"),
    overlayUrl: $("overlay-url"),
    copyUrl: $("copy-url"),
    roomId: $("room-id"),
    openOverlay: $("open-overlay"),
  };

  const state = {
    roomId: "",
    settings: { ...DEFAULT_SETTINGS },
    ws: null,
    wsReady: false,
    wsDelay: 1000,
    wsTimer: 0,
    settingsSendTimer: 0,
    copyTimer: 0,
    bpm: null,
    sensorConnected: false,
    lastReadingAt: 0,
    readingTimer: 0,
    device: null,
    characteristic: null,
    btActive: false,
    btAvailable: false,
    btUiMode: "idle",
    btSession: 0,
    btRetryTimer: 0,
    btRetryDelay: 1000,
  };

  /* ------------------------------- Utilities ------------------------------ */

  const clampNumber = (value, min, max, fallback) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };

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

  function storageGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (_err) {
      return null;
    }
  }

  function storageSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (_err) {
      /* private mode / disabled storage: keep working in memory */
    }
  }

  function generateRoomId() {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    const bytes = new Uint8Array(12);
    if (window.crypto && typeof window.crypto.getRandomValues === "function") {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    let id = "";
    for (const byte of bytes) id += alphabet[byte % alphabet.length];
    return id;
  }

  function loadRoomId() {
    const saved = storageGet(STORAGE_ROOM);
    if (saved && ROOM_RE.test(saved)) return saved;
    const fresh = generateRoomId();
    storageSet(STORAGE_ROOM, fresh);
    return fresh;
  }

  function loadSettings() {
    const raw = storageGet(STORAGE_SETTINGS);
    if (!raw) return normalizeSettings(DEFAULT_SETTINGS);
    try {
      return normalizeSettings(JSON.parse(raw));
    } catch (_err) {
      return normalizeSettings(DEFAULT_SETTINGS);
    }
  }

  function saveSettings() {
    storageSet(STORAGE_SETTINGS, JSON.stringify(state.settings));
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
    const url = `${scheme}//${window.location.host}/ws/${encodeURIComponent(state.roomId)}?role=source`;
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
      // Local settings are the source of truth for this browser.
      wsSend({ type: "settings", settings: state.settings });
      if (state.sensorConnected && isValidBpm(state.bpm) && Date.now() - state.lastReadingAt < STALE_MS) {
        wsSend({ type: "bpm", bpm: state.bpm, ts: Date.now() });
      }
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
        if (msg.sensorConnected === true && isValidBpm(msg.bpm)) {
          acceptRemoteReading(msg.bpm);
        } else if (!(state.sensorConnected && Date.now() - state.lastReadingAt < 1500)) {
          clearReading(false);
        }
        break;
      case "bpm":
        if (isValidBpm(msg.bpm)) acceptRemoteReading(msg.bpm);
        else clearReading(false);
        break;
      case "status":
        if (msg.sensorConnected === false || msg.bpm === null) clearReading(false);
        break;
      case "settings":
        applyRemoteSettings(msg.settings);
        break;
      default:
        break;
    }
  }

  /* ----------------------------- Pulse display ---------------------------- */

  function renderPulse() {
    const live = state.sensorConnected && isValidBpm(state.bpm);
    if (live) {
      const zone = ZONES[zoneIndexFor(state.bpm, state.settings.maxHr)];
      els.pulseCard.dataset.state = "live";
      els.bpmValue.textContent = String(state.bpm);
      els.zoneLabel.textContent = `${zone.code} · ${zone.name}`;
      els.pulseCard.style.setProperty("--pulse-color", zone.color);
      els.pulseCard.style.setProperty("--bpm", String(state.bpm));
    } else {
      els.pulseCard.dataset.state = "idle";
      els.bpmValue.textContent = "--";
      els.zoneLabel.textContent = "Нет сигнала";
      els.pulseCard.style.setProperty("--pulse-color", MUTED_COLOR);
      els.pulseCard.style.removeProperty("--bpm");
    }
  }

  function armReadingWatchdog() {
    if (state.readingTimer) window.clearTimeout(state.readingTimer);
    state.readingTimer = window.setTimeout(() => {
      state.readingTimer = 0;
      if (state.sensorConnected) clearReading(true);
    }, STALE_MS);
  }

  function clearReading(sendStatus) {
    if (state.readingTimer) {
      window.clearTimeout(state.readingTimer);
      state.readingTimer = 0;
    }
    const hadReading = state.sensorConnected || state.bpm !== null;
    state.sensorConnected = false;
    state.bpm = null;
    renderPulse();
    if (sendStatus && hadReading) wsSend({ type: "status", sensorConnected: false });
  }

  function acceptRemoteReading(bpm) {
    state.bpm = bpm;
    state.sensorConnected = true;
    state.lastReadingAt = Date.now();
    renderPulse();
    armReadingWatchdog();
  }

  function sendReading(bpm) {
    if (!isValidBpm(bpm)) return;
    state.bpm = bpm;
    state.sensorConnected = true;
    state.lastReadingAt = Date.now();
    renderPulse();
    armReadingWatchdog();
    wsSend({ type: "bpm", bpm, ts: Date.now() });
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
    state.settings = readControls();
    saveSettings();
    updateSettingMeta();
    renderPulse();
    // The preview iframe and every OBS source get the settings via the room.
    queueSettingsSend();
  }

  function applyRemoteSettings(raw) {
    const next = normalizeSettings(raw);
    if (JSON.stringify(next) === JSON.stringify(state.settings)) return;
    state.settings = next;
    saveSettings();
    syncControls();
    renderPulse();
  }

  function resetSettings() {
    state.settings = normalizeSettings(DEFAULT_SETTINGS);
    saveSettings();
    syncControls();
    renderPulse();
    queueSettingsSend();
  }

  /* ---------------------------- Web Bluetooth ----------------------------- */

  function bluetoothSupportError() {
    if (!window.isSecureContext) {
      return "Web Bluetooth работает только по HTTPS или на http://localhost. Откройте панель по защищённому адресу.";
    }
    if (!("bluetooth" in navigator) || typeof navigator.bluetooth.requestDevice !== "function") {
      return "Этот браузер не поддерживает Web Bluetooth. Используйте Chrome, Edge или Opera на компьютере или Android.";
    }
    return "";
  }

  function updateSecureUi() {
    if (window.isSecureContext) {
      els.securePill.textContent = window.location.protocol === "https:" ? "HTTPS" : "SECURE";
      els.securePill.className = "chip chip--ok";
      els.securePill.title = "Защищённый контекст: Web Bluetooth доступен";
    } else {
      els.securePill.textContent = "НУЖЕН HTTPS";
      els.securePill.className = "chip chip--warn";
      els.securePill.title = "Web Bluetooth не работает по незащищённому HTTP (кроме localhost)";
    }
  }

  function friendlyBtError(error, stage) {
    const name = error && error.name;
    if (name === "SecurityError") {
      return "Доступ к Bluetooth запрещён браузером. Проверьте разрешения сайта и HTTPS.";
    }
    if (name === "NotFoundError") {
      return stage === "service" || stage === "characteristic"
        ? "На устройстве не найден Heart Rate Service (0x180D)."
        : "Устройство не найдено.";
    }
    if (name === "NotSupportedError") {
      return "Устройство не поддерживает нужный BLE-профиль Heart Rate.";
    }
    if (name === "NetworkError") {
      return "Не удалось подключиться. Убедитесь, что датчик рядом, включён и не занят другим приложением.";
    }
    if (name === "InvalidStateError") {
      return "Адаптер Bluetooth выключен или недоступен.";
    }
    const msg = error && error.message ? String(error.message) : name || "неизвестная ошибка";
    return `Ошибка Bluetooth: ${msg}`;
  }

  function setBtUi(mode, message, device) {
    state.btUiMode = mode;
    const connectedLike = mode === "connected" || mode === "reconnecting";
    const labels = {
      idle: "Подключить устройство",
      connecting: "Подключение…",
      connected: "Отключить",
      reconnecting: "Отключить",
      error: "Подключить устройство",
    };
    els.connectBtn.classList.toggle("btn--stop", connectedLike);
    els.connectBtn.disabled = !state.btAvailable || mode === "connecting";
    els.connectBtnText.textContent = labels[mode] || labels.idle;

    const dev = device !== undefined ? device : state.device;
    if (connectedLike && dev) {
      els.deviceName.textContent = dev.name || "BLE-датчик";
    } else if (mode === "connecting" && dev) {
      els.deviceName.textContent = dev.name || "BLE-датчик";
    } else {
      els.deviceName.textContent = "Не подключено";
    }
    els.btStatus.textContent = message;
  }

  function clearBtRetry() {
    if (state.btRetryTimer) {
      window.clearTimeout(state.btRetryTimer);
      state.btRetryTimer = 0;
    }
  }

  function scheduleBtRetry(device, session, delay) {
    clearBtRetry();
    state.btRetryTimer = window.setTimeout(() => {
      state.btRetryTimer = 0;
      if (session === state.btSession && state.btActive && state.device === device) {
        openGatt(device, session, true);
      }
    }, delay);
  }

  function parseHeartRate(dataView) {
    if (!dataView || dataView.byteLength < 2) return null;
    const flags = dataView.getUint8(0);
    let bpm;
    if (flags & 0x01) {
      if (dataView.byteLength < 3) return null;
      bpm = dataView.getUint16(1, true);
    } else {
      bpm = dataView.getUint8(1);
    }
    return isValidBpm(bpm) ? bpm : null;
  }

  function onHeartRateMeasurement(event) {
    const value = event.target && event.target.value;
    const bpm = parseHeartRate(value);
    if (bpm !== null) sendReading(bpm);
  }

  function onGattDisconnected(device, session) {
    if (session !== state.btSession || !state.btActive || state.device !== device) return;
    state.characteristic = null;
    clearReading(true);
    setBtUi("reconnecting", "Связь с датчиком потеряна. Переподключение…", device);
    state.btRetryDelay = Math.round(1000 * 1.7);
    scheduleBtRetry(device, session, 1000);
  }

  function abortBluetoothWithError(message) {
    state.btSession += 1;
    state.btActive = false;
    state.btRetryDelay = 1000;
    clearBtRetry();
    const device = state.device;
    state.device = null;
    state.characteristic = null;
    if (device && device.gatt) {
      try {
        device.gatt.disconnect();
      } catch (_err) {
        /* ignore */
      }
    }
    clearReading(true);
    setBtUi("error", message, null);
  }

  async function openGatt(device, session, isRetry) {
    if (session !== state.btSession || !state.btActive) return;
    setBtUi(isRetry ? "reconnecting" : "connecting", isRetry ? "Переподключение к датчику…" : "Подключение к датчику…", device);

    let stage = "connect";
    try {
      if (!device.gatt) {
        const noGatt = new Error("GATT unavailable");
        noGatt.name = "NotSupportedError";
        throw noGatt;
      }
      const server = await device.gatt.connect();
      if (session !== state.btSession || !state.btActive) {
        try {
          device.gatt.disconnect();
        } catch (_err) {
          /* ignore */
        }
        return;
      }
      stage = "service";
      const service = await server.getPrimaryService("heart_rate");
      stage = "characteristic";
      const characteristic = await service.getCharacteristic("heart_rate_measurement");
      characteristic.removeEventListener("characteristicvaluechanged", onHeartRateMeasurement);
      characteristic.addEventListener("characteristicvaluechanged", onHeartRateMeasurement);
      await characteristic.startNotifications();
      if (session !== state.btSession || !state.btActive) {
        try {
          characteristic.removeEventListener("characteristicvaluechanged", onHeartRateMeasurement);
          await characteristic.stopNotifications();
        } catch (_err) {
          /* ignore */
        }
        try {
          device.gatt.disconnect();
        } catch (_err) {
          /* ignore */
        }
        return;
      }
      state.characteristic = characteristic;
      state.btRetryDelay = 1000;
      setBtUi("connected", "Поток пульса идёт в OBS", device);
    } catch (error) {
      if (session !== state.btSession) return;
      state.characteristic = null;
      const permanent =
        error && (error.name === "NotSupportedError" || (stage !== "connect" && error.name === "NotFoundError"));
      if (permanent) {
        abortBluetoothWithError(friendlyBtError(error, stage));
        return;
      }
      if (!state.btActive) return;

      clearReading(true);
      const delay = state.btRetryDelay;
      state.btRetryDelay = Math.min(8000, Math.round(state.btRetryDelay * 1.7));
      const seconds = delay % 1000 === 0 ? String(delay / 1000) : (delay / 1000).toFixed(1);
      setBtUi("reconnecting", `Нет связи с датчиком. Повтор через ${seconds} с…`, device);
      scheduleBtRetry(device, session, delay);
    }
  }

  async function requestAndConnect() {
    if (!state.btAvailable) return;
    const session = ++state.btSession;
    state.btActive = true;
    clearBtRetry();
    setBtUi("connecting", "Выберите датчик в окне браузера…", null);

    let device;
    try {
      // Any BLE device exposing the standard Heart Rate service (0x180D).
      device = await navigator.bluetooth.requestDevice({ filters: [{ services: ["heart_rate"] }] });
    } catch (error) {
      if (session !== state.btSession) return;
      state.btActive = false;
      if (error && error.name === "NotFoundError") {
        setBtUi("idle", "Выбор устройства отменён. Можно попробовать снова.", null);
      } else {
        setBtUi("error", friendlyBtError(error, "request"), null);
      }
      return;
    }
    if (session !== state.btSession) return;

    state.device = device;
    state.btRetryDelay = 1000;
    if (typeof device.addEventListener === "function") {
      device.addEventListener("gattserverdisconnected", () => onGattDisconnected(device, session));
    }
    await openGatt(device, session, false);
  }

  function disconnectBluetooth(showIdle) {
    state.btSession += 1;
    state.btActive = false;
    state.btRetryDelay = 1000;
    clearBtRetry();
    const device = state.device;
    state.device = null;
    state.characteristic = null;
    if (device && device.gatt) {
      try {
        device.gatt.disconnect();
      } catch (_err) {
        /* ignore */
      }
    }
    clearReading(true);
    setBtUi("idle", showIdle ? "Отключено. Можно подключить другой датчик." : "", null);
  }

  function onConnectClick() {
    if (state.btUiMode === "connected" || state.btUiMode === "reconnecting") {
      disconnectBluetooth(true);
    } else if (state.btUiMode !== "connecting") {
      requestAndConnect();
    }
  }

  function initBluetoothUi() {
    const reason = bluetoothSupportError();
    state.btAvailable = reason === "";
    if (!state.btAvailable) {
      els.btWarning.textContent = reason;
      els.btWarning.hidden = false;
      setBtUi("idle", "Bluetooth недоступен в этом браузере или по этому адресу", null);
      els.connectBtn.disabled = true;
      els.connectBtnText.textContent = "Bluetooth недоступен";
    } else {
      els.btWarning.hidden = true;
      setBtUi("idle", "Нажмите кнопку и выберите браслет, часы или HR-ремень", null);
    }
  }

  /* ------------------------------- OBS link ------------------------------- */

  async function copyOverlayLink() {
    const text = els.overlayUrl.value;
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch (_err) {
      try {
        els.overlayUrl.focus();
        els.overlayUrl.select();
        copied = document.execCommand("copy");
      } catch (_err2) {
        copied = false;
      }
    }
    els.copyUrl.textContent = copied ? "Скопировано ✓" : "Выделите ссылку";
    if (state.copyTimer) window.clearTimeout(state.copyTimer);
    state.copyTimer = window.setTimeout(() => {
      els.copyUrl.textContent = "Копировать";
    }, 1800);
    if (!copied) {
      els.overlayUrl.focus();
      els.overlayUrl.select();
    }
  }

  function openOverlay() {
    const win = window.open(els.overlayUrl.value, "_blank");
    if (win) win.opener = null;
  }

  /* --------------------------------- Boot --------------------------------- */

  function bindEvents() {
    els.connectBtn.addEventListener("click", onConnectClick);
    els.copyUrl.addEventListener("click", copyOverlayLink);
    els.openOverlay.addEventListener("click", openOverlay);
    els.resetSettings.addEventListener("click", resetSettings);
    els.showGraph.addEventListener("change", onControlsChanged);
    els.showZone.addEventListener("change", onControlsChanged);
    els.showLabel.addEventListener("change", onControlsChanged);
    els.labelText.addEventListener("input", onControlsChanged);
    els.scale.addEventListener("input", onControlsChanged);
    els.maxHr.addEventListener("input", onControlsChanged);
  }

  function init() {
    state.roomId = loadRoomId();
    state.settings = loadSettings();

    const overlayUrl = `${window.location.origin}/overlay/${encodeURIComponent(state.roomId)}`;
    els.overlayUrl.value = overlayUrl;
    els.roomId.textContent = state.roomId;
    els.preview.src = overlayUrl;

    updateSecureUi();
    syncControls();
    renderPulse();
    initBluetoothUi();
    bindEvents();
    setWsBadge("warn", "Подключение к серверу…");
    connectWS();
  }

  init();
})();
