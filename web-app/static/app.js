/* PulseBridge web dashboard © 2026 by mijkeeee: Web Bluetooth (Heart Rate 0x180D / 0x2A37),
 * room WebSocket publishing, overlay settings, OBS link generation and RU/EN UI. */
(() => {
  "use strict";

  const MIN_BPM = 25;
  const MAX_BPM = 250;
  const STALE_MS = 8000;
  const STORAGE_ROOM = "pulsebridge.roomId";
  const STORAGE_SETTINGS = "pulsebridge.settings";
  const ROOM_RE = /^[A-Za-z0-9_-]{3,64}$/;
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

  const I18N = {
    ru: {
      "meta.title": "PulseBridge by mijkeeee — пульс для стрима",
      "meta.description": "PulseBridge by mijkeeee — пульс с вашего браслета или часов в OBS через Web Bluetooth.",
      "nav.obsLink": "OBS-ссылка",
      "pulse.eyebrow": "Пульс",
      "pulse.title": "Ваше сердце в эфире",
      "pulse.now": "Сейчас",
      "pulse.sensorLabel": "Датчик",
      "pulse.steps.1.title": "Подключите датчик",
      "pulse.steps.1.text": "HUAWEI Band 10, Garmin, Polar, Coros, Xiaomi, нагрудные ремни — подойдёт любой BLE-датчик с сервисом Heart Rate (0x180D).",
      "pulse.steps.2.title": "Настройте виджет",
      "pulse.steps.2.text": "График за 60 секунд, подпись, масштаб и пульсовые зоны. Изменения сразу видны в превью и в OBS.",
      "pulse.steps.3.title": "Вставьте ссылку в OBS",
      "pulse.steps.3.text": "Источник «Браузер» → ссылка из блока справа. Размер 400 × 225, фон прозрачный автоматически.",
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
      "design.labelHint": "До 24 символов",
      "design.scale": "Масштаб виджета",
      "design.scaleHint": "0.6× — компактно, 1.6× — крупно. Меняйте размер источника в OBS под масштаб.",
      "design.maxHr": "Максимальный пульс",
      "design.maxHrHint": "Z1 < 60% · Z2 60–70% · Z3 70–80% · Z4 80–90% · Z5 ≥ 90% от max HR.",
      "preview.title": "Живое превью",
      "preview.sceneCaption": "условный игровой кадр",
      "preview.note": "Это тот же виджет, что и в OBS. В источнике фон прозрачный — здесь он показан поверх имитации игрового кадра.",
      "link.label": "Постоянная ссылка для OBS",
      "link.inputAria": "Ссылка для OBS Browser Source",
      "link.hint": "Комната <code id=\"room-id\">…</code> хранится в этом браузере и не меняется между сессиями.",
      "link.open": "Открыть оверлей ↗",
      "steps.eyebrow": "Инструкция",
      "steps.title": "Три шага до OBS",
      "steps.1.title": "Добавьте источник «Браузер»",
      "steps.1.text": "В OBS нажмите «+» в панели «Источники» и выберите «Браузер» (Browser Source).",
      "steps.2.title": "Вставьте ссылку и размер",
      "steps.2.text": "Ширина <code>400</code>, высота <code>225</code>. Галочка «Прозрачный фон» не нужна: страница уже полностью прозрачная.",
      "steps.3.title": "Подключите датчик на этой вкладке",
      "steps.3.text": "Пока вкладка открыта, пульс и настройки дизайна передаются в OBS по WebSocket. Свернуть окно можно, закрывать — нет.",
      "compat.title": "Совместимость",
      "compat.hint": "Web Bluetooth не работает в Firefox и Safari. Для работы нужен HTTPS или <code>http://localhost</code>.",
      "footer.left": "© 2026 by mijkeeee · PulseBridge · open-source мост «пульс → OBS»",
      "footer.right": "Данные не покидают ваш сервер: комната живёт в памяти процесса.",
      "footer.donate": "♥ Поддержать проект",
      "footer.donateAria": "Поддержать проект — донаты добровольные и по желанию",
      "common.copy": "Копировать",
      "common.copied": "Скопировано ✓",
      "common.copyFailed": "Выделите ссылку",
      "ws.connecting": "Подключение к серверу…",
      "ws.online": "Сервер на связи",
      "ws.reconnecting": "Переподключение к серверу…",
      "secure.https": "HTTPS",
      "secure.secure": "SECURE",
      "secure.needHttps": "НУЖЕН HTTPS",
      "secure.secureTitle": "Защищённый контекст: Web Bluetooth доступен",
      "secure.needHttpsTitle": "Web Bluetooth не работает по незащищённому HTTP (кроме localhost)",
      "pulse.noSignal": "Нет сигнала",
      "pulse.notConnected": "Не подключено",
      "pulse.sensorFallback": "BLE-датчик",
      "zone.rest": "Отдых",
      "zone.easy": "Легко",
      "zone.aerobic": "Аэробная",
      "zone.threshold": "Порог",
      "zone.maximum": "Максимум",
      "connect.idle": "Подключить устройство",
      "connect.connecting": "Подключение…",
      "connect.disconnect": "Отключить",
      "connect.unavailable": "Bluetooth недоступен",
      "bt.idleHint": "Нажмите кнопку и выберите браслет, часы или HR-ремень",
      "bt.unavailableHint": "Bluetooth недоступен в этом браузере или по этому адресу",
      "bt.choosing": "Выберите датчик в окне браузера…",
      "bt.connecting": "Подключение к датчику…",
      "bt.reconnecting": "Переподключение к датчику…",
      "bt.connected": "Поток пульса идёт в OBS",
      "bt.cancelled": "Выбор устройства отменён. Можно попробовать снова.",
      "bt.disconnected": "Отключено. Можно подключить другой датчик.",
      "bt.lost": "Связь с датчиком потеряна. Переподключение…",
      "bt.retryIn": "Нет связи с датчиком. Повтор через {seconds} с…",
      "bt.err.https": "Web Bluetooth работает только по HTTPS или на http://localhost. Откройте панель по защищённому адресу.",
      "bt.err.unsupported": "Этот браузер не поддерживает Web Bluetooth. Используйте Chrome, Edge или Opera на компьютере или Android.",
      "bt.err.security": "Доступ к Bluetooth запрещён браузером. Проверьте разрешения сайта и HTTPS.",
      "bt.err.noService": "На устройстве не найден Heart Rate Service (0x180D).",
      "bt.err.notFound": "Устройство не найдено.",
      "bt.err.notSupported": "Устройство не поддерживает нужный BLE-профиль Heart Rate.",
      "bt.err.network": "Не удалось подключиться. Убедитесь, что датчик рядом, включён и не занят другим приложением.",
      "bt.err.invalidState": "Адаптер Bluetooth выключен или недоступен.",
      "bt.err.generic": "Ошибка Bluetooth: {message}",
    },
    en: {
      "meta.title": "PulseBridge by mijkeeee — heart rate for your stream",
      "meta.description": "PulseBridge by mijkeeee — stream your BLE band or watch heart rate to OBS via Web Bluetooth.",
      "nav.obsLink": "OBS link",
      "pulse.eyebrow": "Heart rate",
      "pulse.title": "Your heart, live on stream",
      "pulse.now": "Now",
      "pulse.sensorLabel": "Sensor",
      "pulse.steps.1.title": "Connect your sensor",
      "pulse.steps.1.text": "HUAWEI Band 10, Garmin, Polar, Coros, Xiaomi, chest straps — any BLE sensor exposing the Heart Rate service (0x180D) works.",
      "pulse.steps.2.title": "Tune the widget",
      "pulse.steps.2.text": "60-second graph, label, scale and heart-rate zones. Changes show up instantly in the preview and in OBS.",
      "pulse.steps.3.title": "Paste the link into OBS",
      "pulse.steps.3.text": "Add a Browser Source with the link from the panel on the right. Size 400 × 225; the background is transparent automatically.",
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
      "design.labelHint": "Up to 24 characters",
      "design.scale": "Widget scale",
      "design.scaleHint": "0.6× is compact, 1.6× is large. Adjust the OBS source size to match.",
      "design.maxHr": "Maximum heart rate",
      "design.maxHrHint": "Z1 < 60% · Z2 60–70% · Z3 70–80% · Z4 80–90% · Z5 ≥ 90% of max HR.",
      "preview.title": "Live preview",
      "preview.sceneCaption": "sample game frame",
      "preview.note": "This is the same widget OBS renders. In the source the background is transparent; here it sits on top of a mock game frame.",
      "link.label": "Permanent OBS link",
      "link.inputAria": "OBS Browser Source link",
      "link.hint": "Room <code id=\"room-id\">…</code> is stored in this browser and stays the same across sessions.",
      "link.open": "Open overlay ↗",
      "steps.eyebrow": "Guide",
      "steps.title": "Three steps to OBS",
      "steps.1.title": "Add a Browser Source",
      "steps.1.text": "In OBS click “+” in the Sources panel and choose “Browser” (Browser Source).",
      "steps.2.title": "Paste the link and size",
      "steps.2.text": "Width <code>400</code>, height <code>225</code>. No transparency checkbox is needed: the page is already fully transparent.",
      "steps.3.title": "Connect the sensor in this tab",
      "steps.3.text": "While this tab stays open, heart rate and design settings stream to OBS over WebSocket. You can minimize the window, but do not close it.",
      "compat.title": "Compatibility",
      "compat.hint": "Web Bluetooth does not work in Firefox or Safari. HTTPS or <code>http://localhost</code> is required.",
      "footer.left": "© 2026 by mijkeeee · PulseBridge · open-source heart-rate → OBS bridge",
      "footer.right": "Your data stays on your server: each room lives in process memory.",
      "footer.donate": "♥ Support the project",
      "footer.donateAria": "Support the project — donations are optional",
      "common.copy": "Copy",
      "common.copied": "Copied ✓",
      "common.copyFailed": "Select the link",
      "ws.connecting": "Connecting to server…",
      "ws.online": "Server online",
      "ws.reconnecting": "Reconnecting to server…",
      "secure.https": "HTTPS",
      "secure.secure": "SECURE",
      "secure.needHttps": "HTTPS NEEDED",
      "secure.secureTitle": "Secure context: Web Bluetooth is available",
      "secure.needHttpsTitle": "Web Bluetooth does not work over insecure HTTP (except localhost)",
      "pulse.noSignal": "No signal",
      "pulse.notConnected": "Not connected",
      "pulse.sensorFallback": "BLE sensor",
      "zone.rest": "Rest",
      "zone.easy": "Easy",
      "zone.aerobic": "Aerobic",
      "zone.threshold": "Threshold",
      "zone.maximum": "Maximum",
      "connect.idle": "Connect device",
      "connect.connecting": "Connecting…",
      "connect.disconnect": "Disconnect",
      "connect.unavailable": "Bluetooth unavailable",
      "bt.idleHint": "Click the button and pick a band, watch or HR strap",
      "bt.unavailableHint": "Bluetooth is unavailable in this browser or at this address",
      "bt.choosing": "Pick your sensor in the browser dialog…",
      "bt.connecting": "Connecting to the sensor…",
      "bt.reconnecting": "Reconnecting to the sensor…",
      "bt.connected": "Heart rate is streaming to OBS",
      "bt.cancelled": "Device selection cancelled. You can try again.",
      "bt.disconnected": "Disconnected. You can connect another sensor.",
      "bt.lost": "Sensor link lost. Reconnecting…",
      "bt.retryIn": "No sensor link. Retrying in {seconds} s…",
      "bt.err.https": "Web Bluetooth works only over HTTPS or on http://localhost. Open the dashboard via a secure address.",
      "bt.err.unsupported": "This browser does not support Web Bluetooth. Use Chrome, Edge or Opera on desktop or Android.",
      "bt.err.security": "Bluetooth access was blocked by the browser. Check site permissions and HTTPS.",
      "bt.err.noService": "The Heart Rate Service (0x180D) was not found on this device.",
      "bt.err.notFound": "Device not found.",
      "bt.err.notSupported": "This device does not support the BLE Heart Rate profile.",
      "bt.err.network": "Could not connect. Make sure the sensor is nearby, awake and not used by another app.",
      "bt.err.invalidState": "The Bluetooth adapter is off or unavailable.",
      "bt.err.generic": "Bluetooth error: {message}",
    },
  };

  const $ = (id) => document.getElementById(id);
  const els = {
    wsBadge: $("ws-badge"),
    wsBadgeText: $("ws-badge-text"),
    langRu: $("lang-ru"),
    langEn: $("lang-en"),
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
    preview: $("overlay-preview"),
    overlayUrl: $("overlay-url"),
    copyUrl: $("copy-url"),
    openOverlay: $("open-overlay"),
  };

  const state = {
    roomId: "",
    settings: { ...DEFAULT_SETTINGS },
    ws: null,
    wsState: "connecting",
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
    btReasonKey: "",
    btUi: { mode: "idle", messageKey: "bt.idleHint", vars: {}, device: null },
    btSession: 0,
    btRetryTimer: 0,
    btRetryDelay: 1000,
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

  function detectLang() {
    return String(navigator.language || "ru").toLowerCase().startsWith("ru") ? "ru" : "en";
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
    const autoLang = detectLang();
    if (!raw) return normalizeSettings({ ...DEFAULT_SETTINGS, lang: autoLang }, autoLang);
    try {
      return normalizeSettings(JSON.parse(raw), autoLang);
    } catch (_err) {
      return normalizeSettings({ ...DEFAULT_SETTINGS, lang: autoLang }, autoLang);
    }
  }

  function saveSettings() {
    storageSet(STORAGE_SETTINGS, JSON.stringify(state.settings));
  }

  /* -------------------------- Static UI language -------------------------- */

  function updateSecureUi() {
    if (window.isSecureContext) {
      els.securePill.textContent = window.location.protocol === "https:" ? t("secure.https") : t("secure.secure");
      els.securePill.className = "chip chip--ok";
      els.securePill.title = t("secure.secureTitle");
    } else {
      els.securePill.textContent = t("secure.needHttps");
      els.securePill.className = "chip chip--warn";
      els.securePill.title = t("secure.needHttpsTitle");
    }
  }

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
    const roomIdEl = document.getElementById("room-id");
    if (roomIdEl) roomIdEl.textContent = state.roomId;

    els.langRu.classList.toggle("is-active", next === "ru");
    els.langEn.classList.toggle("is-active", next === "en");
    els.langRu.setAttribute("aria-pressed", String(next === "ru"));
    els.langEn.setAttribute("aria-pressed", String(next === "en"));

    if (state.copyTimer) {
      window.clearTimeout(state.copyTimer);
      state.copyTimer = 0;
    }
    els.copyUrl.textContent = t("common.copy");
    if (!state.btAvailable && state.btReasonKey) els.btWarning.textContent = t(state.btReasonKey);

    updateSecureUi();
    renderPulse();
    renderBtUi();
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
      state.wsDelay = 1000;
      setWsState("online");
      // Local settings (including UI/overlay language) are the source of truth here.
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
      els.zoneLabel.textContent = `${zone.code} · ${t(`zone.${zone.key}`)}`;
      els.pulseCard.style.setProperty("--pulse-color", zone.color);
      els.pulseCard.style.setProperty("--bpm", String(state.bpm));
    } else {
      els.pulseCard.dataset.state = "idle";
      els.bpmValue.textContent = "--";
      els.zoneLabel.textContent = t("pulse.noSignal");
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
    state.settings = readControls();
    saveSettings();
    updateSettingMeta();
    renderPulse();
    // The preview iframe and every OBS source get the settings via the room.
    queueSettingsSend();
  }

  function applyRemoteSettings(raw) {
    const next = normalizeSettings(raw, state.settings.lang);
    if (JSON.stringify(next) === JSON.stringify(state.settings)) return;
    const langChanged = next.lang !== state.settings.lang;
    state.settings = next;
    saveSettings();
    if (langChanged) applyUiLanguage(next.lang);
    syncControls();
    renderPulse();
  }

  function resetSettings() {
    state.settings = normalizeSettings({ ...DEFAULT_SETTINGS, lang: state.settings.lang }, state.settings.lang);
    saveSettings();
    syncControls();
    renderPulse();
    queueSettingsSend();
  }

  function onLanguageClick(lang) {
    const next = lang === "en" ? "en" : "ru";
    if (next === state.settings.lang) return;
    state.settings = normalizeSettings({ ...state.settings, lang: next }, next);
    saveSettings();
    applyUiLanguage(next);
    syncControls();
    queueSettingsSend();
  }

  /* ---------------------------- Web Bluetooth ----------------------------- */

  function bluetoothSupportError() {
    if (!window.isSecureContext) return "bt.err.https";
    if (!("bluetooth" in navigator) || typeof navigator.bluetooth.requestDevice !== "function") {
      return "bt.err.unsupported";
    }
    return "";
  }

  function friendlyBtError(error, stage) {
    const name = error && error.name;
    if (name === "SecurityError") return { key: "bt.err.security", vars: {} };
    if (name === "NotFoundError") {
      return { key: stage === "service" || stage === "characteristic" ? "bt.err.noService" : "bt.err.notFound", vars: {} };
    }
    if (name === "NotSupportedError") return { key: "bt.err.notSupported", vars: {} };
    if (name === "NetworkError") return { key: "bt.err.network", vars: {} };
    if (name === "InvalidStateError") return { key: "bt.err.invalidState", vars: {} };
    const msg = error && error.message ? String(error.message) : name || "unknown error";
    return { key: "bt.err.generic", vars: { message: msg } };
  }

  function setBtUi(mode, messageKey, vars, device) {
    state.btUi = { mode, messageKey: messageKey || "", vars: vars || {}, device };
    renderBtUi();
  }

  function renderBtUi() {
    const ui = state.btUi;
    const mode = ui.mode || "idle";
    const connectedLike = mode === "connected" || mode === "reconnecting";
    const labels = {
      idle: "connect.idle",
      connecting: "connect.connecting",
      connected: "connect.disconnect",
      reconnecting: "connect.disconnect",
      error: "connect.idle",
    };
    els.connectBtn.classList.toggle("btn--stop", connectedLike);
    els.connectBtn.disabled = !state.btAvailable || mode === "connecting";
    els.connectBtnText.textContent = state.btAvailable
      ? t(labels[mode] || "connect.idle")
      : t("connect.unavailable");

    const dev = ui.device;
    if (dev && (connectedLike || mode === "connecting")) {
      els.deviceName.textContent = dev.name || t("pulse.sensorFallback");
    } else {
      els.deviceName.textContent = t("pulse.notConnected");
    }
    els.btStatus.textContent = ui.messageKey ? t(ui.messageKey, ui.vars) : "";
  }

  function initBluetoothUi() {
    const reasonKey = bluetoothSupportError();
    state.btReasonKey = reasonKey;
    state.btAvailable = reasonKey === "";
    if (!state.btAvailable) {
      els.btWarning.textContent = t(reasonKey);
      els.btWarning.hidden = false;
      setBtUi("idle", "bt.unavailableHint", {}, null);
    } else {
      els.btWarning.hidden = true;
      setBtUi("idle", "bt.idleHint", {}, null);
    }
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
    setBtUi("reconnecting", "bt.lost", {}, device);
    state.btRetryDelay = Math.round(1000 * 1.7);
    scheduleBtRetry(device, session, 1000);
  }

  function abortBluetoothWithError(info) {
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
    setBtUi("error", info.key, info.vars, null);
  }

  async function openGatt(device, session, isRetry) {
    if (session !== state.btSession || !state.btActive) return;
    setBtUi(isRetry ? "reconnecting" : "connecting", isRetry ? "bt.reconnecting" : "bt.connecting", {}, device);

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
      setBtUi("connected", "bt.connected", {}, device);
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
      setBtUi("reconnecting", "bt.retryIn", { seconds }, device);
      scheduleBtRetry(device, session, delay);
    }
  }

  async function requestAndConnect() {
    if (!state.btAvailable) return;
    const session = ++state.btSession;
    state.btActive = true;
    clearBtRetry();
    setBtUi("connecting", "bt.choosing", {}, null);

    let device;
    try {
      // Any BLE device exposing the standard Heart Rate service (0x180D).
      device = await navigator.bluetooth.requestDevice({ filters: [{ services: ["heart_rate"] }] });
    } catch (error) {
      if (session !== state.btSession) return;
      state.btActive = false;
      if (error && error.name === "NotFoundError") {
        setBtUi("idle", "bt.cancelled", {}, null);
      } else {
        const info = friendlyBtError(error, "request");
        setBtUi("error", info.key, info.vars, null);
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
    setBtUi("idle", showIdle ? "bt.disconnected" : "bt.idleHint", {}, null);
  }

  function onConnectClick() {
    const mode = state.btUi.mode;
    if (mode === "connected" || mode === "reconnecting") {
      disconnectBluetooth(true);
    } else if (mode !== "connecting") {
      requestAndConnect();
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
    els.copyUrl.textContent = copied ? t("common.copied") : t("common.copyFailed");
    if (state.copyTimer) window.clearTimeout(state.copyTimer);
    state.copyTimer = window.setTimeout(() => {
      els.copyUrl.textContent = t("common.copy");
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
    els.langRu.addEventListener("click", () => onLanguageClick("ru"));
    els.langEn.addEventListener("click", () => onLanguageClick("en"));
    els.skinInputs.forEach((input) => input.addEventListener("change", onControlsChanged));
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
    saveSettings();

    const overlayUrl = `${window.location.origin}/overlay/${encodeURIComponent(state.roomId)}`;
    els.overlayUrl.value = overlayUrl;
    els.preview.src = overlayUrl;

    initBluetoothUi();
    applyUiLanguage(state.settings.lang);
    syncControls();
    renderPulse();
    bindEvents();
    setWsState("connecting");
    connectWS();
  }

  init();
})();
