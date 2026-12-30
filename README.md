<p align="center"><img src="assets/icon.svg" width="96" height="96" alt="PulseBridge"></p>

# PulseBridge

**by mijkeeee**

© 2026 by mijkeeee  
Разработка: 2026

[![Author](https://img.shields.io/badge/author-mijkeeee-fb7185)](https://github.com/dvmikeeee)
[![GitHub](https://img.shields.io/badge/GitHub-dvmikeeee%2Fpulsebridge-181717?logo=github)](https://github.com/dvmikeeee/pulsebridge)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

Кроссплатформенный open-source аналог Pulsoid: пульс с BLE-браслета, часов или нагрудного ремня попадает в **прозрачный оверлей для OBS Studio**. Один и тот же виджет (`shared/overlay/`) используется веб-приложением и десктопным приложением.

```bash
git clone https://github.com/dvmikeeee/pulsebridge.git
cd pulsebridge
```

```
                     ┌───────────────────────────── web-app ─────────────────────────────┐
 Браслет / часы ──BLE──► Браузер (Web Bluetooth) ──WS──► FastAPI-комната ──WS──► shared/overlay (OBS)
 (HUAWEI, Garmin,     │  Chrome / Edge / Opera              /overlay/<room>       index.html/style.css/overlay.js
  Polar, Coros, ...)  └───────────────────────────────────────────────────────────────────────────────┘
                     ┌──────────────────────────── desktop-app ──────────────────────────┐
 Браслет / часы ──BLE──► bleak (без браузера) ──► aiohttp + WebSocket ──► shared/overlay (OBS)
 Смартфон по Wi-Fi ────► POST /api/push {"bpm":85} ──┘        ▲
 (Apple Watch, Wear OS)                                       └── панель http://127.0.0.1:8765
                     └───────────────────────────────────────────────────────────────────────────────┘
```

## Модули

| Каталог | Что это | Когда выбирать |
|---|---|---|
| [`shared/overlay/`](shared/overlay/) | Прозрачный HTML/CSS/JS-виджет для OBS Browser Source: SVG-сердце, BPM, пульсовые зоны, Canvas-график за 60 секунд | Используется автоматически обоими приложениями |
| [`web-app/`](web-app/) | Сайт с Web Bluetooth + FastAPI/WebSocket-сервер + Docker/Nginx | Нужна постоянная ссылка `https://<домен>/overlay/<room_id>`, стрим с другого ПК, не хочется ставить софт |
| [`desktop-app/`](desktop-app/) | Фоновый клиент для Windows/macOS/Linux: `bleak`, локальный сервер, трей, `POST /api/push`, сборка PyInstaller | Нужен пульс без открытого браузера, минимальная задержка, резервный приём со смартфона |

## Сравнение режимов

| | Web (`web-app`) | Desktop: BLE | Desktop: Wi-Fi push |
|---|---|---|---|
| Источник пульса | Браузер (Web Bluetooth) | `bleak` напрямую | Смартфон → `POST /api/push` |
| Нужен браузер | Да, вкладка открыта во время стрима | Нет | Нет |
| Где работает | VPS/сервер или локальный ПК | Ваш ПК | Ваш ПК |
| Ссылка для OBS | `https://<домен>/overlay/<room_id>` | `http://127.0.0.1:8765/overlay/default` | та же |
| Требуется HTTPS | Да, для Web Bluetooth (или `http://localhost`) | Нет | Нет (локальная сеть) |
| Установка | Docker + Nginx | Готовый бинарник / Python | Тот же бинарник |
| Плюсы | Доступ с любого устройства, «постоянная» ссылка | Нет браузера, автореконнект, трей | Работает с Apple Watch / Wear OS через ярлык |
| Ограничения | Вкладку нельзя закрывать; Firefox/Safari не поддерживают Web Bluetooth | Нужен локальный ПК, включённый во время стрима | Телефон и ПК в одной Wi-Fi сети; приложение на телефоне должно уметь слать HTTP |

## Язык интерфейса / Language

Веб-панель, Desktop-панель, системный трей и оверлей работают на **русском и английском** языках. Переключатель **RU / EN** находится в шапке панели:

- **Web**: при первом открытии язык выбирается по языку браузера (`navigator.language`), затем хранится в `localStorage` (`pulsebridge.settings.lang`) и передаётся в комнату;
- **Desktop**: язык хранится в `settings.json` (`overlay.lang`); переключатель меняет панель, меню и подсказку трея, а также оверлей;
- **Оверлей**: названия пульсовых зон Z1–Z5 и сообщение «Нет сигнала» / «No signal» следуют выбранному языку (`lang`: `ru` или `en`);
- язык можно сменить и при уже открытом OBS-источнике — виджет обновится по WebSocket без перезагрузки.

## Быстрый старт

Готовые бинарники для Windows, macOS и Linux публикуются в разделе [Releases](https://github.com/dvmikeeee/pulsebridge/releases/latest) (собираются workflow `Build Desktop App`). Для запуска из исходников требуется Python 3.10+ (рекомендуется 3.12).

### 1. Web-приложение локально

```bash
cd web-app
python -m venv .venv
# Windows: .venv\Scripts\activate
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8000
```

Откройте `http://localhost:8000`. Web Bluetooth работает на `localhost`/`127.0.0.1` без HTTPS; для доступа с других устройств нужен HTTPS (см. ниже).

### 2. Web-приложение в Docker

```bash
cd web-app
docker compose up -d --build
curl http://127.0.0.1:8000/api/health
```

Контейнер слушает только `127.0.0.1:8000`. Для публичного доступа поставьте Nginx с HTTPS по примеру [`web-app/deploy/nginx.conf.example`](web-app/deploy/nginx.conf.example). Подробности — в [`web-app/README.md`](web-app/README.md).

### 3. Desktop-приложение

```bash
cd desktop-app
python -m venv .venv
# Windows: .venv\Scripts\activate
source .venv/bin/activate
pip install -r requirements.txt
python main.py
```

Приложение откроет панель `http://127.0.0.1:8765`, свернётся в трей и начнёт искать BLE-устройства. Первый запуск и права Bluetooth — в [`desktop-app/README.md`](desktop-app/README.md).

Готовые бинарники собираются GitHub Actions ([`.github/workflows/build-desktop.yml`](.github/workflows/build-desktop.yml)) или локально:

```bash
pip install -r desktop-app/requirements.txt
python desktop-app/build.py
# dist/PulseBridge.exe (Windows), dist/PulseBridge.app (macOS), dist/PulseBridge (Linux)
```

## Гайд по OBS Studio

1. Запустите выбранный режим и получите ссылку:
   - **Web**: блок «Постоянная ссылка для OBS» на дашборде, например `https://pulse.example.com/overlay/Ab3dEf9hJk2m`.
   - **Desktop**: блок «Ссылка для OBS (локально)», например `http://127.0.0.1:8765/overlay/default`.
2. В OBS нажмите **«+» → «Браузер» (Browser Source)**.
3. Вставьте ссылку, задайте **ширина 400, высота 225** (или больше при масштабе > 1). Галочка «Прозрачный фон» не нужна: у страницы `background: transparent`; локальный файл выбирать не нужно.
4. Нажмите «ОК». Подключите датчик:
   - **Web**: нажмите «Подключить устройство» на вкладке дашборда и выберите браслет/часы в окне браузера. Вкладка должна оставаться открытой (свернуть можно).
   - **Desktop**: выберите датчик в списке найденных устройств. Браузер после настройки можно закрыть.
5. Если сигнал пропал, датчик отключился или вкладка закрыта, оверлей в течение 8 секунд показывает `--` и приглушённое сердце, а не «зависшее» последнее значение.

Полезно знать:

- Оверлей обновляется по WebSocket; простое обновление страницы в OBS не требуется. Если включено «Обновлять браузер, когда сцена активна», виджет быстро переподключится.
- Если после обновления PulseBridge OBS показывает старый виджет или не применяется новый скин: правый клик по источнику → **«Обновить кэш текущей страницы»** (Refresh cache of current page) или один раз пересоздайте источник. Страница оверлея, его CSS и JS отдаются с `Cache-Control: no-store`, а ссылки на ассеты версионируются, поэтому дальнейшие обновления подхватываются обычным обновлением страницы.
- Ссылка Web-версии постоянная: `room_id` хранится в `localStorage` браузера и не меняется между сессиями. Состояние комнаты (пульс, настройки) живёт в памяти сервера и очищается при рестарте контейнера.
- Превью на дашборде — это тот же оверлей в `<iframe>`, поэтому дизайн и пульс видны сразу.
- Если OBS и сервер на разных машинах, ссылка `http://127.0.0.1:...` не подойдёт: используйте Web-режим с HTTPS или откройте порт Desktop-приложения в локальной сети.

## Виджет оверлея

Файлы: [`shared/overlay/index.html`](shared/overlay/index.html), [`style.css`](shared/overlay/style.css), [`overlay.js`](shared/overlay/overlay.js). Оба сервера раздают их по пути `/overlay-assets/`, а страницу — по `/overlay/<room_id>`.

- Полностью прозрачный фон (`html, body { background: transparent !important; }`).
- SVG-сердце с анимацией `animation-duration: calc(60s / var(--bpm, 60))` — частота сокращений следует за пульсом; при отсутствии сигнала анимация ставится на паузу, иконка серая и приглушённая.
- Контрастная обводка и тени текста для читаемости поверх любой игры.
- Восемь скинов в кастомизаторе (настройка `skin`), переключаются на лету без перезагрузки OBS:
  - **«Пульс» / `pulse`** (по умолчанию) — крупное неоновое сердце и цифры с контрастной обводкой, без подложки;
  - **«Стекло» / `glass`** — полупрозрачная стеклянная карточка, тонкие цифры, пульсовая зона в виде пилюли;
  - **«Монитор» / `monitor`** — компактная полоса ЭКГ с сеткой, моноширинными цифрами и скобками у зоны;
  - **«Минимал» / `minimal`** — чистая типографика без карточки, контурное сердце и тонкая линия графика;
  - **«Терминал» / `terminal`** — тёмная консоль с приглашением `>`, мигающим курсором и сканлайнами;
  - **«Лента» / `ribbon`** — компактная горизонтальная лента-пилюля в одну строку;
  - **«Орбита» / `orbit`** — круглая шкала с сердцем на кольце, BPM в центре и графиком снизу;
  - **«Аркада» / `arcade`** — ретро-рамка с пиксельными углами и жёсткими тенями.
- Canvas-график за последние 60 секунд (включается настройкой `showGraph`), плавная кривая, заливка, точка на конце, подложка для контраста.
- Автоматическая смена цвета по пульсовым зонам от `maxHr`:

| Зона | Порог | Цвет | Название |
|---|---|---|---|
| Z1 | < 60% max HR | `#38bdf8` | Rest |
| Z2 | 60–70% | `#22c55e` | Easy |
| Z3 | 70–80% | `#facc15` | Aerobic |
| Z4 | 80–90% | `#fb923c` | Threshold |
| Z5 | ≥ 90% | `#f43f5e` | Maximum |

- Нет сигнала дольше 8 секунд, `status.sensorConnected=false` или закрытый WebSocket → `--`, «Нет сигнала» / «No signal», серая иконка, история графика очищается; при появлении данных виджет оживает сам.
- Названия зон в оверлее локализованы: RU — Отдых / Легко / Аэробная / Порог / Максимум, EN — Rest / Easy / Aerobic / Threshold / Maximum; язык задаётся настройкой `lang` и переключателем RU/EN на панели.

### Настройки дизайна

| Поле | Тип | По умолчанию | Описание |
|---|---|---|---|
| `showGraph` | bool | `true` | Canvas-график за 60 секунд |
| `showZone` | bool | `true` | Подпись и цвет пульсовой зоны |
| `showLabel` | bool | `true` | Показывать подпись над сердцем |
| `label` | string | `"PulseBridge"` | До 24 символов; пустая строка скрывает подпись |
| `scale` | number | `1.0` | Масштаб виджета, 0.6–1.6 |
| `maxHr` | int | `190` | Максимальный пульс для расчёта зон, 120–220 |
| `lang` | string | `"ru"` | Язык оверлея и подсказок зон: `"ru"` или `"en"` (Web-панель при первом запуске выбирает по языку браузера) |
| `skin` | string | `"pulse"` | Скин оверлея: `"pulse"`, `"glass"`, `"monitor"`, `"minimal"`, `"terminal"`, `"ribbon"`, `"orbit"` или `"arcade"` |

Значения нормализуются и на сервере, и в оверлее, и в дашбордах (`lang` принимает только `ru`/`en`, остальное заменяется на `ru`; `skin` — только один из 8 кодов скинов, остальное заменяется на `pulse`). В Desktop-режиме настройки сохраняются в `settings.json`; в Web-режиме — в `localStorage` браузера и в памяти комнаты на сервере.

## Протокол

Единый для обоих бэкендов:

```
WS /ws/<room_id>?role=source|overlay
```

- `overlay` (OBS, превью) — только читает. При подключении получает снимок `{"type":"state", ...}`.
- `source` (дашборд) — публикует:
  - `{"type":"bpm","bpm":72,"ts":...}` — BPM 25–250; `sensorConnected` становится `true`;
  - `{"type":"status","sensorConnected":false}` — сигнал потерян;
  - `{"type":"settings","settings":{...}}` — настройки дизайна;
  - `{"type":"ping"}` → `{"type":"pong"}`.
- Сервер рассылает всем в комнате: `state`, `bpm`, `status`, `settings`; Desktop дополнительно `ble` (состояние BLE-менеджера).
- Если `source`-вкладка закрылась, а пульс шёл только от неё, комната очищается. BLE/HTTP-источники Desktop при закрытии дашборда не затрагиваются.
- Данные «протухают» на сервере через `PULSEBRIDGE_STALE_SECONDS` (по умолчанию 12 с), а оверлей дополнительно страхует себя таймаутом 8 с.

Desktop API:

| Метод | Путь | Назначение |
|---|---|---|
| GET | `/` , `/dashboard` | Панель управления |
| GET | `/overlay/<room>` | Виджет для OBS |
| GET | `/ws/<room>?role=...` | WebSocket комнаты |
| GET | `/api/status` | Снимок комнаты, BLE-состояние, ссылки |
| GET | `/api/ble/scan?timeout=6` | Сканирование BLE-эфира |
| POST | `/api/ble/select` | `{"address":"...","name":"..."}` — запомнить датчик |
| POST | `/api/ble/disconnect` | Забыть датчик и отключиться |
| POST | `/api/push` | `{"bpm":85}` — пульс со смартфона (CORS `*`) |

Web API: `GET /api/health`, `GET /overlay/<room_id>`, `WS /ws/<room_id>`, статика `/static/*` и `/overlay-assets/*`.

## Пульс со смартфона (Apple Watch / Wear OS)

В Desktop-режиме сервер по умолчанию слушает `0.0.0.0:8765`. На дашборде в блоке «Пульс со смартфона по Wi-Fi» показаны LAN-адреса и пример:

```bash
curl -X POST http://192.168.1.10:8765/api/push \
  -H "Content-Type: application/json" \
  -d '{"bpm": 85}'
```

- **iOS Shortcuts**: действие «Получить содержимое URL» (Get Contents of URL), метод `POST`, тело JSON `{"bpm": 85}`. Расписание/автоматизация может брать текущий пульс из Health и отправлять его, пока идёт тренировка/стрим.
- **Android (HTTP Shortcuts, Tasker, MacroDroid, Wear OS-приложения)**: обычный HTTP POST с JSON; удобно привязать к плитке быстрых настроек или кнопке на часах.
- Отправляйте не реже раза в 1–2 секунды; после 8 секунд тишины оверлей покажет `--`. Допустимый BPM: 25–250, принимаются целые числа и числовые строки.
- Apple Watch не отдаёт сторонним приложениям стандартный BLE-сервис Heart Rate (0x180D) для прямого подключения, поэтому для него и нужен HTTP-мост через телефон.

## Структура репозитория

```text
pulsebridge/
├── README.md
├── LICENSE
├── .gitignore
├── .dockerignore
├── .github/workflows/build-desktop.yml
├── shared/overlay/{index.html,style.css,overlay.js}
├── web-app/
│   ├── main.py, requirements.txt, Dockerfile, docker-compose.yml, README.md
│   ├── deploy/nginx.conf.example
│   └── static/{index.html,app.js,style.css}
└── desktop-app/
    ├── main.py, ble_manager.py, server.py, config.py, tray.py
    ├── build.py, requirements.txt, README.md
    └── static/{dashboard.html,dashboard.js}
```

## Безопасность и ограничения

- **Web-комната**: `room_id` — это секретная ссылка; отдельной авторизации нет. Не публикуйте ссылку оверлея, если не хотите, чтобы кто-то мог отправлять в неё BPM/настройки (для этого нужен `role=source`).
- **Desktop** по умолчанию доступен всей локальной сети (это нужно для `POST /api/push`). В нём нет аутентификации: любой в той же сети может отправить BPM или изменить настройки. Используйте доверенную сеть/брандмауэр; для отключения LAN-доступа запускайте `python main.py --host 127.0.0.1`.
- Для Web Bluetooth на домене обязателен **HTTPS** с доверенным сертификатом. Исключение — `localhost`/`127.0.0.1`.
- Проект не является медицинским устройством; пульс считается по стандартному BLE Heart Rate Measurement (0x2A37).
- `settings.json`, `dist/`, `build/`, `*.spec`, `__pycache__`, `.venv` исключены из git через `.gitignore`.

## Документация модулей

- [web-app/README.md](web-app/README.md) — запуск, Docker, Nginx/SSL, Web Bluetooth, диагностика.
- [desktop-app/README.md](desktop-app/README.md) — запуск, права Bluetooth в Windows/macOS/Linux, трей, сборка, `settings.json`, диагностика.

## Поддержка проекта

Донаты добровольные и по желанию. Средства идут на поддержку сайта **https://qlivers.ru/** и развитие проекта **PulseBridge**:

https://www.donationalerts.com/r/mijkeeee

<a href="https://www.donationalerts.com/r/mijkeeee"><img src="assets/donate-button-ru.svg" alt="Поддержать проект" width="360"></a>

## Автор и лицензия

Автор: **mijkeeee** · [github.com/dvmikeeee](https://github.com/dvmikeeee)

© 2026 by mijkeeee  
Разработка: 2026

[MIT](LICENSE) · Copyright (c) 2026 by mijkeeee.
