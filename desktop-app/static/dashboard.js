/* PulseBridge Desktop dashboard © 2026 by mijkeeee: BLE scan/select, live BPM,
 * overlay design, OBS link, Wi-Fi push helpers and RU/EN localization. */
(() => {
  "use strict";

  const MIN_BPM = 25;
  const MAX_BPM = 250;
  const MUTED_COLOR = "#8b98ad";
  const SKIN_IDS = Object.freeze(["pulse", "glass", "monitor", "minimal", "terminal", "ribbon", "orbit", "arcade"]);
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
  const ZONES = Object.freeze([
    Object.freeze({ code: "Z1", key: "rest", color: "#38bdf8", min: 0 }),
    Object.freeze({ code: "Z2", key: "easy", color: "#22c55e", min: 0.6 }),
    Object.freeze({ code: "Z3", key: "aerobic", color: "#facc15", min: 0.7 }),
    Object.freeze({ code: "Z4", key: "threshold", color: "#fb923c", min: 0.8 }),
    Object.freeze({ code: "Z5", key: "maximum", color: "#f43f5e", min: 0.9 }),
  ]);
  const BLE_CHIP_CLASS = Object.freeze({
    idle: "chip--muted",
    connecting: "chip--warn",
    connected: "chip--ok",
    disconnected: "chip--warn",
    error: "chip--err",
  });

  const I18N = {
    ru: {
      "meta.title": "PulseBridge Desktop by mijkeeee — панель управления",
      "meta.description": "PulseBridge Desktop by mijkeeee — локальная панель BLE-пульса и OBS-оверлея.",
      "desk.brand.subtitle": "by mijkeeee · Desktop · локальный BLE-мост",
      "desk.pulse.eyebrow": "BLE-датчик",
      "desk.pulse.title": "Пульс без браузера",
      "desk.sensorLabel": "Текущий датчик",
      "desk.device.none": "Не выбран",
      "desk.forget": "Забыть датчик",
      "desk.scan.eyebrow": "Сканирование",
      "desk.scan.title": "Найденные устройства",
      "desk.scan.button": "Сканировать",
      "desk.scan.buttonBusy": "Сканирование…",
      "desk.scan.hint": "Сначала идут датчики с Heart Rate Service (<code>0x180D</code>), затем — по уровню сигнала. Системное спаривание в настройках Bluetooth ОС не требуется. Показаны все найденные устройства, включая не поддерживающие пульс.",
      "desk.overlay.title": "Оверлей и превью",
      "desk.overlay.sceneCaption": "условный игровой кадр",
      "desk.overlay.linkLabel": "Ссылка для OBS (локально)",
      "desk.overlay.linkInputAria": "Ссылка для OBS Browser Source",
      "desk.overlay.linkHint": "В OBS на этом же компьютере: источник «Браузер», ширина 400, высота 225. Фон виджета полностью прозрачный.",
      "desk.push.eyebrow": "Резервный канал",
      "desk.push.title": "Пульс со смартфона по Wi-Fi",
      "desk.push.description": "Для Apple Watch и Wear OS: отправляйте BPM HTTP-запросом из ярлыка, Tasker или собственного приложения на этот компьютер. Достаточно одного POST в секунду или чаще; после 8–12 секунд тишины оверлей сам покажет «--».",
      "desk.push.testLabel": "Проверить вручную",
      "desk.push.testButton": "Отправить BPM",
      "desk.footer.left": "© 2026 by mijkeeee · PulseBridge Desktop · BLE (bleak) + локальный сервер + системный трей",
      "desk.footer.right": "Настройки и выбранный датчик хранятся в settings.json рядом с приложением.",
      "desk.footer.donate": "♥ Поддержать проект",
      "desk.footer.donateAria": "Поддержать проект — донаты добровольные и по желанию",
      "design.eyebrow": "Кастомизатор",
      "design.title": "Дизайн оверлея",
      "design.reset": "Сбросить",
      "design.graph.title": "Живой график",
      "design.graph.desc": "Canvas-кривая пульса за последние 60 секунд",
      "design.zone.title": "Пульсовая зона",
      "design.zone.desc": "Цвет сердца и подпись Z1–Z5 по шкале max HR",
      "design.skin.label": "Скин оверлея",
      "design.skin.pulse": "Пульс",
      "design.skin.pulseDesc": "Крупное сердце и неоновая обводка",
      "design.skin.glass": "Стекло",
      "design.skin.glassDesc": "Лёгкая стеклянная карточка",
      "design.skin.monitor": "Монитор",
      "design.skin.monitorDesc": "Компактная полоса ЭКГ",
      "design.skin.minimal": "Минимал",
      "design.skin.minimalDesc": "Чистая типографика без рамки",
      "design.skin.terminal": "Терминал",
      "design.skin.terminalDesc": "Ретро-консоль с курсором",
      "design.skin.ribbon": "Лента",
      "design.skin.ribbonDesc": "Компактная лента-пилюля в одну строку",
      "design.skin.orbit": "Орбита",
      "design.skin.orbitDesc": "Круглый индикатор с сердцем на кольце",
      "design.skin.arcade": "Аркада",
      "design.skin.arcadeDesc": "Пиксельная рамка и ретро-тени",
      "design.label.title": "Подпись",
      "design.label.desc": "Имя или ник над сердцем",
      "design.labelText": "Текст подписи",
      "design.labelHint": "До 24 символов; пустое поле скрывает подпись",
      "design.scale": "Масштаб виджета",
      "design.scaleHint": "0.6× — компактно, 1.6× — крупно. Подберите размер источника в OBS под масштаб.",
      "design.maxHr": "Максимальный пульс",
      "design.maxHrHint": "Z1 < 60% · Z2 60–70% · Z3 70–80% · Z4 80–90% · Z5 ≥ 90% от max HR.",
      "common.copy": "Копировать",
      "common.copied": "Скопировано ✓",
      "common.copyFailed": "Не удалось",
      "ws.connecting": "Подключение к серверу…",
      "ws.online": "Сервер на связи",
      "ws.reconnecting": "Переподключение к серверу…",
      "pulse.caption": "Сейчас",
      "pulse.noSignal": "Нет сигнала",
      "pulse.sensorFallback": "BLE-датчик",
      "zone.rest": "Отдых",
      "zone.easy": "Легко",
      "zone.aerobic": "Аэробная",
      "zone.threshold": "Порог",
      "zone.maximum": "Максимум",
      "ble.status.idle": "Не выбран",
      "ble.status.connecting": "Подключение…",
      "ble.status.connected": "Подключено",
      "ble.status.disconnected": "Переподключение…",
      "ble.status.error": "Ошибка",
      "ble.line.idle": "Выберите датчик из списка ниже — PulseBridge сам подключится и будет переподключаться при обрывах связи.",
      "ble.line.connecting": "Подключение к {name}… Системное спаривание не требуется.",
      "ble.line.connected": "Датчик {name} подключён. Пульс передаётся в оверлей; при обрыве связи подключение восстановится автоматически.",
      "ble.line.disconnected": "Связь с {name} потеряна. Автоматическое переподключение…",
      "ble.line.error": "Ошибка подключения: {error}. Повторная попытка произойдёт автоматически.",
      "ble.btn.connect": "Подключить",
      "ble.btn.retry": "Повторить",
      "ble.btn.selected": "Выбрано",
      "ble.btn.connecting": "Подключение…",
      "ble.hrBadge.no": "без 0x180D",
      "ble.rssiNA": "RSSI н/д",
      "ble.unnamed": "Безымянное устройство",
      "ble.unknownError": "неизвестная ошибка",
      "ble.empty.initial": "Нажмите «Сканировать»: PulseBridge покажет ближайшие BLE-устройства, уровень сигнала RSSI и наличие сервиса <code>0x180D</code>.",
      "ble.empty.none": "BLE-устройства не найдены. Убедитесь, что Bluetooth-адаптер включён, датчик активен, и повторите сканирование.",
      "scan.note.scanning": "Идёт поиск BLE-устройств… Это занимает около 6 секунд.",
      "scan.note.found": "Найдено устройств: {count}, с Heart Rate Service (0x180D): {hr}. Выберите датчик в списке.",
      "scan.note.empty": "Поиск завершён: рядом не найдено ни одного BLE-устройства.",
      "scan.note.failed": "Сканирование не удалось: {error}",
      "scan.note.selected": "Выбрано устройство «{name}». Подключаемся…",
      "scan.note.selectionFailed": "Не удалось выбрать устройство: {error}",
      "scan.note.forgotten": "Датчик удалён из settings.json. Можно выбрать другой.",
      "scan.note.forgetFailed": "Не удалось отключить датчик: {error}",
      "confirm.forget": "Забыть выбранный датчик? PulseBridge отключится от него и не будет переподключаться.",
      "push.loading": "Определяем адрес компьютера в локальной сети…",
      "push.noLan": "Не удалось определить LAN-адрес компьютера. Используйте адрес вручную: http://<IP-компьютера>:<порт>/api/push.",
      "push.lanDisabled": "Приём по локальной сети отключён: сервер слушает только 127.0.0.1. Запустите приложение без «--host 127.0.0.1», чтобы открыть /api/push для Wi-Fi.",
      "push.statusFailed": "Сервер ещё не ответил. Обновите страницу после восстановления соединения.",
      "push.invalid": "Введите число от 25 до 250.",
      "push.sending": "Отправляем…",
      "push.sent": "Отправлено {bpm} BPM. Пульс появится в оверлее и превью.",
      "push.error": "Ошибка отправки: {error}",
    },
    en: {
      "meta.title": "PulseBridge Desktop by mijkeeee — control panel",
      "meta.description": "PulseBridge Desktop by mijkeeee — local BLE heart-rate and OBS overlay dashboard.",
      "desk.brand.subtitle": "by mijkeeee · Desktop · local BLE bridge",
      "desk.pulse.eyebrow": "BLE sensor",
      "desk.pulse.title": "Heart rate without a browser",
      "desk.sensorLabel": "Current sensor",
      "desk.device.none": "Not selected",
      "desk.forget": "Forget sensor",
      "desk.scan.eyebrow": "Scanning",
      "desk.scan.title": "Discovered devices",
      "desk.scan.button": "Scan",
      "desk.scan.buttonBusy": "Scanning…",
      "desk.scan.hint": "Heart-rate sensors (<code>0x180D</code>) come first, then devices sorted by signal strength. No OS-level Bluetooth pairing is required. All discovered BLE devices are shown, including those without heart rate.",
      "desk.overlay.title": "Overlay & preview",
      "desk.overlay.sceneCaption": "sample game frame",
      "desk.overlay.linkLabel": "OBS link (local)",
      "desk.overlay.linkInputAria": "OBS Browser Source link",
      "desk.overlay.linkHint": "In OBS on this computer: Browser Source, width 400, height 225. The widget background is fully transparent.",
      "desk.push.eyebrow": "Fallback channel",
      "desk.push.title": "Heart rate from your phone over Wi-Fi",
      "desk.push.description": "For Apple Watch and Wear OS: send BPM via an HTTP request from a shortcut, Tasker or your own app to this computer. One POST per second (or more often) is enough; after 8–12 seconds of silence the overlay shows “--” by itself.",
      "desk.push.testLabel": "Send a test",
      "desk.push.testButton": "Send BPM",
      "desk.footer.left": "© 2026 by mijkeeee · PulseBridge Desktop · BLE (bleak) + local server + system tray",
      "desk.footer.right": "Settings and the selected sensor are stored in settings.json next to the app.",
      "desk.footer.donate": "♥ Support the project",
      "desk.footer.donateAria": "Support the project — donations are optional",
      "design.eyebrow": "Customizer",
      "design.title": "Overlay design",
      "design.reset": "Reset",
      "design.graph.title": "Live graph",
      "design.graph.desc": "Canvas pulse curve for the last 60 seconds",
      "design.zone.title": "Heart-rate zone",
      "design.zone.desc": "Heart color and Z1–Z5 label based on max HR",
      "design.skin.label": "Overlay skin",
      "design.skin.pulse": "Pulse",
      "design.skin.pulseDesc": "Bold heart and neon outline",
      "design.skin.glass": "Glass",
      "design.skin.glassDesc": "Light frosted card",
      "design.skin.monitor": "Monitor",
      "design.skin.monitorDesc": "Compact ECG strip",
      "design.skin.minimal": "Minimal",
      "design.skin.minimalDesc": "Clean typography, no card",
      "design.skin.terminal": "Terminal",
      "design.skin.terminalDesc": "Retro console with cursor",
      "design.skin.ribbon": "Ribbon",
      "design.skin.ribbonDesc": "Compact one-line ticker pill",
      "design.skin.orbit": "Orbit",
      "design.skin.orbitDesc": "Circular gauge with heart on the ring",
      "design.skin.arcade": "Arcade",
      "design.skin.arcadeDesc": "Blocky frame and retro shadows",
      "design.label.title": "Label",
      "design.label.desc": "Name or nickname above the heart",
      "design.labelText": "Label text",
      "design.labelHint": "Up to 24 characters; an empty field hides the label",
      "design.scale": "Widget scale",
      "design.scaleHint": "0.6× is compact, 1.6× is large. Adjust the OBS source size to match.",
      "design.maxHr": "Maximum heart rate",
      "design.maxHrHint": "Z1 < 60% · Z2 60–70% · Z3 70–80% · Z4 80–90% · Z5 ≥ 90% of max HR.",
      "common.copy": "Copy",
      "common.copied": "Copied ✓",
      "common.copyFailed": "Copy failed",
      "ws.connecting": "Connecting to server…",
      "ws.online": "Server online",
      "ws.reconnecting": "Reconnecting to server…",
      "pulse.caption": "Now",
      "pulse.noSignal": "No signal",
      "pulse.sensorFallback": "BLE sensor",
      "zone.rest": "Rest",
      "zone.easy": "Easy",
      "zone.aerobic": "Aerobic",
      "zone.threshold": "Threshold",
      "zone.maximum": "Maximum",
      "ble.status.idle": "Not selected",
      "ble.status.connecting": "Connecting…",
      "ble.status.connected": "Connected",
      "ble.status.disconnected": "Reconnecting…",
      "ble.status.error": "Error",
      "ble.line.idle": "Pick a sensor from the list below — PulseBridge will connect and keep reconnecting if the link drops.",
      "ble.line.connecting": "Connecting to {name}… No OS-level pairing is required.",
      "ble.line.connected": "Sensor {name} is connected. Heart rate is streaming to the overlay; if the link drops it will reconnect automatically.",
      "ble.line.disconnected": "Link to {name} lost. Reconnecting automatically…",
      "ble.line.error": "Connection error: {error}. A retry will happen automatically.",
      "ble.btn.connect": "Connect",
      "ble.btn.retry": "Retry",
      "ble.btn.selected": "Selected",
      "ble.btn.connecting": "Connecting…",
      "ble.hrBadge.no": "no 0x180D",
      "ble.rssiNA": "RSSI n/a",
      "ble.unnamed": "Unnamed device",
      "ble.unknownError": "unknown error",
      "ble.empty.initial": "Click “Scan”: PulseBridge will list nearby BLE devices, their RSSI signal level and whether they expose <code>0x180D</code>.",
      "ble.empty.none": "No BLE devices found. Make sure the Bluetooth adapter is on, the sensor is active, and scan again.",
      "scan.note.scanning": "Scanning for BLE devices… This takes about 6 seconds.",
      "scan.note.found": "Devices found: {count}, with Heart Rate Service (0x180D): {hr}. Pick a sensor from the list.",
      "scan.note.empty": "Scan complete: no BLE devices found nearby.",
      "scan.note.failed": "Scan failed: {error}",
      "scan.note.selected": "Selected “{name}”. Connecting…",
      "scan.note.selectionFailed": "Could not select the device: {error}",
      "scan.note.forgotten": "Sensor removed from settings.json. You can pick another one.",
      "scan.note.forgetFailed": "Could not disconnect the sensor: {error}",
      "confirm.forget": "Forget the selected sensor? PulseBridge will disconnect and stop reconnecting to it.",
      "push.loading": "Detecting the computer's LAN address…",
      "push.noLan": "Could not detect the computer's LAN address. Use it manually: http://<computer-ip>:<port>/api/push.",
      "push.lanDisabled": "LAN receiving is off: the server listens on 127.0.0.1 only. Start the app without “--host 127.0.0.1” to open /api/push for Wi-Fi.",
      "push.statusFailed": "The server has not responded yet. Refresh the page once the connection is back.",
      "push.invalid": "Enter a number between 25 and 250.",
      "push.sending": "Sending…",
      "push.sent": "Sent {bpm} BPM. It will appear in the overlay and preview.",
      "push.error": "Send failed: {error}",
    },
  };

  const $ = (id) => document.getElementById(id);
  const els = {
    wsBadge: $("ws-badge"),
    wsBadgeText: $("ws-badge-text"),
    langRu: $("lang-ru"),
    langEn: $("lang-en"),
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
    skinInputs: Array.from(document.querySelectorAll('input[name="skin"]')),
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
    wsState: "connecting",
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
    statusLoaded: false,
    statusUrls: null,
    pushUrls: [],
    pushLocalUrl: "",
    scanNote: { key: "", vars: {}, kind: "warn" },
    scanEmptyKey: "ble.empty.initial",
    scanEmptyVars: {},
    pushResult: { key: "", vars: {}, color: "" },
  };

  function t(key, vars) {
    const lang = state.settings && state.settings.lang === "en" ? "en" : "ru";
    let template = (I18N[lang] && I18N[lang][key]) ?? I18N.ru[key];
    if (template === undefined) return key;
    if (!vars) return template;
    return template.replace(/\{(\w+)\}/g, (match, name) =>
      vars[name] !== undefined ? String(vars[name]) : match
    );
  }

  /* ------------------------------- Utilities ------------------------------ */

  function clampNumber(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function normalizeSettings(raw, fallbackLang = DEFAULT_SETTINGS.lang) {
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
      lang: src.lang === "en" ? "en" : src.lang === "ru" ? "ru" : fallbackLang,
      skin: SKIN_IDS.includes(src.skin) ? src.skin : DEFAULT_SETTINGS.skin,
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

  /* -------------------------- Static UI language -------------------------- */

  function applyUiLanguage(lang) {
    const next = lang === "en" ? "en" : "ru";
    state.settings = normalizeSettings({ ...state.settings, lang: next }, next);
    document.documentElement.lang = next;
    document.title = t("meta.title");
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute("content", t("meta.description"));

    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    document.querySelectorAll("[data-i18n-html]").forEach((el) => {
      el.innerHTML = t(el.dataset.i18nHtml);
    });
    document.querySelectorAll("[data-i18n-aria-label]").forEach((el) => {
      el.setAttribute("aria-label", t(el.dataset.i18nAriaLabel));
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      el.setAttribute("placeholder", t(el.dataset.i18nPlaceholder));
    });

    els.langRu.classList.toggle("is-active", next === "ru");
    els.langEn.classList.toggle("is-active", next === "en");
    els.langRu.setAttribute("aria-pressed", String(next === "ru"));
    els.langEn.setAttribute("aria-pressed", String(next === "en"));

    els.copyOverlay.textContent = t("common.copy");
    renderScanButton();
    renderScanNote();
    renderScanEmpty();
    renderPushResult();
    renderPushUrls();
    renderBle();
    renderPulse();
    setWsState(state.wsState);
  }

  /* ----------------------------- Server socket ---------------------------- */

  function setWsState(wsState) {
    state.wsState = wsState;
    const kind = wsState === "online" ? "ok" : "warn";
    els.wsBadge.className = `badge badge--${kind}`;
    els.wsBadgeText.textContent = t(`ws.${wsState}`);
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
      state.wsDelay = 1000;
      setWsState("online");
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
      setWsState("reconnecting");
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
      els.zoneLabel.textContent = `${zone.code} · ${t(`zone.${zone.key}`)}`;
      els.pulseCard.style.setProperty("--pulse-color", zone.color);
      els.pulseCard.style.setProperty("--bpm", String(state.liveBpm));
    } else {
      els.pulseCard.dataset.state = "idle";
      els.bpmValue.textContent = "--";
      els.zoneLabel.textContent = t("pulse.noSignal");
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
    els.skinInputs.forEach((input) => {
      input.checked = input.value === s.skin;
    });
    els.showGraph.checked = s.showGraph;
    els.showZone.checked = s.showZone;
    els.showLabel.checked = s.showLabel;
    els.labelText.value = s.label;
    els.scale.value = String(s.scale);
    els.maxHr.value = String(s.maxHr);
    updateSettingMeta();
  }

  function readControls() {
    return normalizeSettings(
      {
        showGraph: els.showGraph.checked,
        showZone: els.showZone.checked,
        showLabel: els.showLabel.checked,
        label: els.labelText.value,
        scale: els.scale.value,
        maxHr: els.maxHr.value,
        lang: state.settings.lang,
        skin: (els.skinInputs.find((input) => input.checked) || {}).value || state.settings.skin,
      },
      state.settings.lang
    );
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
    const next = normalizeSettings(raw, state.settings.lang);
    if (JSON.stringify(next) === JSON.stringify(state.settings)) return;
    const langChanged = next.lang !== state.settings.lang;
    state.settings = next;
    if (langChanged) applyUiLanguage(next.lang);
    syncControls();
    renderPulse();
  }

  function resetSettings() {
    state.controlsTouched = true;
    state.settings = normalizeSettings({ ...DEFAULT_SETTINGS, lang: state.settings.lang }, state.settings.lang);
    syncControls();
    renderPulse();
    queueSettingsSend();
  }

  function onLanguageClick(lang) {
    const next = lang === "en" ? "en" : "ru";
    if (next === state.settings.lang) return;
    state.controlsTouched = true;
    state.settings = normalizeSettings({ ...state.settings, lang: next }, next);
    applyUiLanguage(next);
    syncControls();
    renderPulse();
    queueSettingsSend();
  }

  /* ------------------------------ BLE status ------------------------------ */

  function applyBle(ble) {
    if (!ble || typeof ble !== "object") return;
    state.ble = { ...state.ble, ...ble };
    renderBle();
  }

  function renderBle() {
    const status = BLE_CHIP_CLASS[state.ble.status] ? state.ble.status : "idle";
    els.bleStatusChip.className = `chip ${BLE_CHIP_CLASS[status]}`;
    els.bleStatusChip.textContent = t(`ble.status.${status}`);

    const address = state.ble.device_address || "";
    const deviceName = state.ble.device_name || t("pulse.sensorFallback");
    els.currentDeviceName.textContent = address ? deviceName : t("desk.device.none");
    els.currentDeviceAddress.textContent = address || "—";
    els.disconnectBtn.disabled = !address;

    let lineKey = "ble.line.idle";
    let vars = {};
    if (status === "connecting") {
      lineKey = "ble.line.connecting";
      vars = { name: deviceName };
    } else if (status === "connected") {
      lineKey = "ble.line.connected";
      vars = { name: deviceName };
    } else if (status === "disconnected") {
      lineKey = "ble.line.disconnected";
      vars = { name: deviceName };
    } else if (status === "error") {
      lineKey = "ble.line.error";
      vars = { error: state.ble.error || t("ble.unknownError") };
    }
    els.bleStatusText.textContent = t(lineKey, vars);
    els.bleStatusText.classList.toggle("is-error", status === "error");

    if (state.devices.length > 0) renderDevices();
  }

  /* ------------------------------ BLE scan UI ----------------------------- */

  function renderScanButton() {
    els.scanBtn.disabled = state.scanning;
    els.scanBtn.textContent = state.scanning ? t("desk.scan.buttonBusy") : t("desk.scan.button");
  }

  function renderScanNote() {
    const note = state.scanNote;
    if (!note.key) {
      els.scanNote.hidden = true;
      return;
    }
    els.scanNote.hidden = false;
    els.scanNote.className = `notice notice--${note.kind || "warn"}`;
    els.scanNote.textContent = t(note.key, note.vars);
  }

  function showScanNote(key, vars, kind) {
    state.scanNote = { key: key || "", vars: vars || {}, kind: kind || "warn" };
    renderScanNote();
  }

  function renderScanEmpty() {
    els.scanEmpty.innerHTML = t(state.scanEmptyKey, state.scanEmptyVars);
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
      button.textContent = t("ble.btn.selected");
      button.disabled = true;
      button.classList.add("btn--ghost");
    } else if (current && (status === "disconnected" || status === "error")) {
      button.textContent = t("ble.btn.retry");
      button.disabled = false;
      button.classList.add("btn--ghost");
    } else {
      button.textContent = t("ble.btn.connect");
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
      title.append(makeEl("strong", "", device.name || t("ble.unnamed")));
      const hrBadge = makeEl(
        "span",
        `hr-badge${device.has_heart_rate ? " is-hr" : ""}`,
        device.has_heart_rate ? "0x180D" : t("ble.hrBadge.no")
      );
      title.append(hrBadge);
      main.append(title);
      main.append(makeEl("span", "mono", device.address || "—"));

      const level = signalLevel(device.rssi);
      const signal = makeEl("div", "device-signal");
      const rssiText = level > 0 ? `${device.rssi} dBm` : t("ble.rssiNA");
      signal.append(makeEl("span", "rssi", rssiText));
      const bars = makeEl("span", `signal-bars${level === 1 ? " is-weak" : ""}`);
      bars.setAttribute("aria-hidden", "true");
      for (let i = 0; i < 4; i += 1) {
        const bar = document.createElement("i");
        if (i < level) bar.classList.add("on");
        bars.append(bar);
      }
      signal.append(bars);

      const button = makeEl("button", "btn btn--sm", "");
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
    renderScanButton();
    showScanNote("scan.note.scanning", {}, "warn");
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
        state.scanEmptyKey = "ble.empty.none";
        state.scanEmptyVars = {};
        renderScanEmpty();
        els.scanEmpty.hidden = false;
        showScanNote("scan.note.empty", {}, "warn");
      } else {
        els.scanEmpty.hidden = true;
        const hrCount = state.devices.filter((d) => d.has_heart_rate).length;
        showScanNote("scan.note.found", { count: state.devices.length, hr: hrCount }, "ok");
      }
    } catch (err) {
      showScanNote("scan.note.failed", { error: (err && err.message) || String(err) }, "err");
      if (state.devices.length === 0) els.scanEmpty.hidden = false;
    } finally {
      state.scanning = false;
      renderScanButton();
    }
  }

  async function selectDevice(device, button) {
    if (button) {
      button.disabled = true;
      button.textContent = t("ble.btn.connecting");
    }
    showScanNote("scan.note.selected", { name: device.name || t("ble.unnamed") }, "ok");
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
      showScanNote("scan.note.selectionFailed", { error: (err && err.message) || String(err) }, "err");
      renderDevices();
    }
  }

  async function forgetDevice() {
    if (!state.ble.device_address) return;
    if (!window.confirm(t("confirm.forget"))) return;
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
      showScanNote("scan.note.forgotten", {}, "ok");
    } catch (err) {
      showScanNote("scan.note.forgetFailed", { error: (err && err.message) || String(err) }, "err");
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
    button.textContent = copied ? t("common.copied") : t("common.copyFailed");
    const previous = Number(button.dataset.copyTimer || "0");
    if (previous) window.clearTimeout(previous);
    button.dataset.copyTimer = String(
      window.setTimeout(() => {
        button.textContent = t("common.copy");
        button.dataset.copyTimer = "0";
      }, 1600)
    );
  }

  function copyOverlayLink() {
    copyText(els.overlayUrl.value, els.copyOverlay);
  }

  /* ------------------------------- Push UI -------------------------------- */

  function renderPushUrls() {
    const urls = state.statusUrls;
    const pushUrls = urls && Array.isArray(urls.push_urls) ? urls.push_urls : [];
    const local = (urls && urls.push_local_url) || "";
    state.pushUrls = pushUrls;
    state.pushLocalUrl = local;
    els.pushUrls.replaceChildren();
    els.pushExampleUrl.textContent = pushUrls[0] || local || "http://127.0.0.1:8765/api/push";

    if (!urls) {
      const key = state.statusLoaded ? "push.statusFailed" : "push.loading";
      els.pushUrls.append(makeEl("div", "push-url-empty", t(key)));
      return;
    }
    if (pushUrls.length === 0) {
      els.pushUrls.append(makeEl("div", "push-url-empty", t(urls.lan_enabled ? "push.noLan" : "push.lanDisabled")));
      return;
    }
    for (const url of pushUrls) {
      const row = makeEl("div", "push-url");
      row.append(makeEl("code", "", url));
      const button = makeEl("button", "link-btn", t("common.copy"));
      button.type = "button";
      button.addEventListener("click", () => copyText(url, button));
      row.append(button);
      els.pushUrls.append(row);
    }
  }

  function renderPushResult() {
    const result = state.pushResult;
    els.pushResult.textContent = result.key ? t(result.key, result.vars) : "";
    els.pushResult.style.color = result.color || "";
  }

  function setPushResult(key, vars, color) {
    state.pushResult = { key: key || "", vars: vars || {}, color: color || "" };
    renderPushResult();
  }

  async function sendTestPush() {
    const raw = els.pushBpm.value.trim();
    const bpm = Number(raw);
    if (!raw || !Number.isFinite(bpm) || bpm < MIN_BPM || bpm > MAX_BPM) {
      setPushResult("push.invalid", {}, "#fecaca");
      return;
    }
    els.pushTestBtn.disabled = true;
    setPushResult("push.sending", {}, "");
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
      setPushResult("push.sent", { bpm: data.bpm }, "#a7f3d0");
    } catch (err) {
      setPushResult("push.error", { error: (err && err.message) || String(err) }, "#fecaca");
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
      state.statusLoaded = true;
      state.statusUrls = data.urls || {};
      if (data.version) els.appVersion.textContent = String(data.version);

      renderPushUrls();
      const overlayUrl = state.statusUrls.overlay_url || `${window.location.origin}/overlay/${encodeURIComponent(state.room)}`;
      els.overlayUrl.value = overlayUrl;
      els.overlayPreview.src = overlayUrl;

      if (data.snapshot && data.snapshot.settings) applyRemoteSettings(data.snapshot.settings);
      applyBle(data.ble || {});
      if (data.snapshot && data.snapshot.sensorConnected === true && validBpm(data.snapshot.bpm)) {
        setLiveBpm(data.snapshot.bpm);
      }
    } catch (err) {
      state.statusLoaded = true;
      state.statusUrls = null;
      state.room = "default";
      const fallback = `${window.location.origin}/overlay/${encodeURIComponent(state.room)}`;
      els.overlayUrl.value = fallback;
      els.overlayPreview.src = fallback;
      renderPushUrls();
      console.warn("PulseBridge status request failed:", err);
    }
  }

  function bindEvents() {
    els.scanBtn.addEventListener("click", scanDevices);
    els.disconnectBtn.addEventListener("click", forgetDevice);
    els.copyOverlay.addEventListener("click", copyOverlayLink);
    els.pushTestBtn.addEventListener("click", sendTestPush);
    els.resetSettings.addEventListener("click", resetSettings);
    els.langRu.addEventListener("click", () => onLanguageClick("ru"));
    els.langEn.addEventListener("click", () => onLanguageClick("en"));
    els.skinInputs.forEach((input) => input.addEventListener("change", onControlsChanged));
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
    applyUiLanguage(state.settings.lang);
    syncControls();
    renderPulse();
    setWsState("connecting");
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
