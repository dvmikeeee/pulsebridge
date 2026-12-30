# PulseBridge Web

**by mijkeeee**

© 2026 by mijkeeee  
Разработка: 2026

Веб-приложение: дашборд с Web Bluetooth + FastAPI-сервер, который ретранслирует пульс и настройки дизайна в OBS-оверлей по WebSocket. Один экземпляр обслуживает неограниченное число комнат `/overlay/<room_id>`; комната создаётся при первом подключении и живёт в памяти процесса.

## Возможности

- Поиск любых BLE-датчиков с Heart Rate Service (`0x180D`): HUAWEI Band 10, Garmin, Polar, Coros, Xiaomi, нагрудные ремни и т. п.
- Разбор Heart Rate Measurement (`0x2A37`): 8-битный и 16-битный LE формат.
- Автопереподключение к выбранному устройству при обрыве GATT (экспоненциальная задержка до 8 с), кнопка «Отключить».
- Постоянная ссылка для OBS: `https://<домен>/overlay/<room_id>`; `room_id` генерируется один раз и хранится в `localStorage`.
- Живое превью (iframe того же оверлея), кастомизатор (8 скинов, график, зоны, подпись, масштаб, max HR), тёмный адаптивный интерфейс.
- Восемь скинов оверлея: «Пульс» (`pulse`), «Стекло» (`glass`), «Монитор» (`monitor`), «Минимал» (`minimal`), «Терминал» (`terminal`), «Лента» (`ribbon`), «Орбита» (`orbit`) и «Аркада» (`arcade`); переключаются в кастомизаторе и применяются в OBS сразу, без перезагрузки источника.
- Прозрачный оверлей с сердцем, Canvas-графиком за 60 секунд и пульсовыми зонами Z1–Z5.
- Двуязычный интерфейс **RU / EN**: переключатель в шапке; при первом открытии язык определяется по браузеру (`navigator.language`), затем хранится в `localStorage` и синхронизируется с оверлеем (названия зон и «Нет сигнала» / «No signal»).
- Если вкладка закрыта, датчик отключён или данные не приходят 8–12 секунд, оверлей показывает `--` и приглушённое сердце.

## Локальный запуск

Требуется Python 3.10+ (в Docker используется 3.12).

```bash
cd web-app
python -m venv .venv
# Windows: .venv\Scripts\activate
source .venv/bin/activate
pip install -r requirements.txt

# вариант 1
uvicorn main:app --host 127.0.0.1 --port 8000
# вариант 2 (читает HOST/PORT из окружения)
python main.py
```

Откройте `http://localhost:8000` в **Chrome, Edge или Opera** (desktop или Android).

> Web Bluetooth доступен только в защищённом контексте: `https://...` либо `http://localhost` / `http://127.0.0.1`. По адресу вида `http://192.168.1.10:8000` кнопка Bluetooth будет недоступна — используйте HTTPS-прокси.

Проверка API:

```bash
curl http://127.0.0.1:8000/api/health
# {"ok":true,"rooms":0,"clients":0,"staleSeconds":12.0}
```

## Docker

`docker-compose.yml` находится в этом каталоге, а контекст сборки — корень репозитория (образу нужен `../shared/overlay`).

```bash
cd web-app
docker compose up -d --build
docker compose logs -f pulsebridge
curl http://127.0.0.1:8000/api/health
```

Что внутри:

- `Dockerfile` — `python:3.12-slim`, непривилегированный пользователь `pulsebridge`, healthcheck на `/api/health`, запуск `uvicorn main:app --host 0.0.0.0 --port 8000`.
- `docker-compose.yml` — публикует порт только на `127.0.0.1:8000`, `restart: unless-stopped`, `PULSEBRIDGE_STALE_SECONDS=12`.
- `deploy/nginx.conf.example` — готовый шаблон Nginx: редирект HTTP→HTTPS, TLS, проксирование `/ws/` с `Upgrade`/`Connection`, длинные таймауты для WebSocket.

### Деплой на VPS одной командой (после настройки Nginx)

```bash
# 1. DNS A-запись домена -> IP сервера; установлены docker, nginx, certbot.
cd /opt/pulsebridge/web-app
docker compose up -d --build

# 2. Конфиг Nginx (замените pulse.example.com на свой домен в файле)
sudo cp deploy/nginx.conf.example /etc/nginx/sites-available/pulsebridge
sudo ln -sf /etc/nginx/sites-available/pulsebridge /etc/nginx/sites-enabled/pulsebridge

# 3. Сертификат Let's Encrypt и перезагрузка Nginx
sudo certbot certonly --nginx -d pulse.example.com
sudo nginx -t && sudo systemctl reload nginx
```

После этого откройте `https://pulse.example.com`, нажмите «Подключить устройство» и скопируйте ссылку из блока «Постоянная ссылка для OBS» в OBS Browser Source (400 × 225).

Важно: контейнер слушает `127.0.0.1:8000`, поэтому Nginx должен стоять на том же хосте (или измените проброс порта и `proxy_pass` под свою схему). Для HTTPS-проксирования WebSocket не требуется отдельный путь — используется тот же `/ws/<room_id>`.

## Переменные окружения

| Переменная | По умолчанию | Назначение |
|---|---|---|
| `PULSEBRIDGE_STALE_SECONDS` | `12` | Через сколько секунд без новых BPM сервер сам сбрасывает состояние комнаты (минимум 3) |
| `HOST` | `0.0.0.0` | Адрес при запуске `python main.py` |
| `PORT` | `8000` | Порт при запуске `python main.py` |

## Как это работает

1. Дашборд (`static/app.js`) открывает WebSocket `/ws/<room_id>?role=source`.
2. `navigator.bluetooth.requestDevice({ filters: [{ services: ['heart_rate'] }] })` показывает браузерный chooser совместимых устройств.
3. После `gatt.connect()` → `getPrimaryService('heart_rate')` → `getCharacteristic('heart_rate_measurement')` → `startNotifications()` каждое уведомление превращается в `{type:"bpm", bpm, ts}` и уходит на сервер.
4. Сервер (`main.py`) хранит состояние комнаты и рассылает его всем подключённым: `state`, `bpm`, `status`, `settings`.
5. Оверлей (`/overlay/<room_id>`) — это `shared/overlay/index.html`; он подключается как `role=overlay`, только принимает сообщения и рисует виджет. Настройки дизайна применяются на лету.

### WebSocket-протокол

Подключение: `/ws/<room_id>?role=source` (дашборд) или `?role=overlay` (OBS/превью). `room_id`: `[A-Za-z0-9_-]{3,64}`.

| Направление | Сообщение | Комментарий |
|---|---|---|
| сервер → клиент | `{"type":"state","room","bpm","ts","sensorConnected","settings","source","serverTime"}` | Снимок при подключении |
| сервер → все | `{"type":"bpm","bpm":72,"ts":...,"sensorConnected":true}` | Новое значение |
| сервер → все | `{"type":"status","sensorConnected":false,"bpm":null,"ts":null}` | Сигнал потерян / вкладка закрыта / stale |
| сервер → все | `{"type":"settings","settings":{...}}` | Изменение дизайна |
| source → сервер | `{"type":"bpm","bpm":72}` | 25–250; некорректные значения игнорируются |
| source → сервер | `{"type":"status","sensorConnected":false}` | Сбросить пульс |
| source → сервер | `{"type":"settings","settings":{...}}` | Нормализуется сервером |
| любой → сервер | `{"type":"ping"}` → `{"type":"pong"}` | Проверка соединения |
| overlay → сервер | любой `bpm`/`settings` | Ответ `{"type":"error","error":"read_only"}` |

Настройки: `showGraph`, `showZone`, `showLabel` (bool), `label` (до 24 символов, пустая строка допустима), `scale` (0.6–1.6), `maxHr` (120–220), `lang` (`"ru"` или `"en"`, по умолчанию на сервере `"ru"`, Web-панель при первом запуске выбирает язык браузера), `skin` (`"pulse"`, `"glass"`, `"monitor"`, `"minimal"`, `"terminal"`, `"ribbon"`, `"orbit"` или `"arcade"`, по умолчанию `"pulse"`). Значения вне диапазонов приводятся к границам, неизвестный `lang` заменяется на `"ru"`, неизвестный `skin` — на `"pulse"`.

## HTTP-маршруты

| Метод | Путь | Описание |
|---|---|---|
| GET | `/` | Дашборд |
| GET | `/static/*` | `index.html`, `app.js`, `style.css` |
| GET | `/overlay/<room_id>` | HTML оверлея (тот же файл из `shared/overlay`) |
| GET | `/overlay-assets/*` | `style.css`, `overlay.js` оверлея |
| GET | `/api/health` | `{ok, rooms, clients, staleSeconds}` |
| WS | `/ws/<room_id>` | Комната |

## Диагностика

- **«Этот браузер не поддерживает Web Bluetooth»** — откройте Chrome/Edge/Opera; Firefox и Safari не поддерживают Web Bluetooth. На Linux проверьте `chrome://flags/#enable-experimental-web-platform-features` и работу BlueZ.
- **Плашка «НУЖЕН HTTPS»** — сайт открыт по HTTP не на localhost. Настройте Nginx с сертификатом.
- **Устройство не находится в chooser** — датчик должен рекламировать Heart Rate Service. В приложении производителя включите режим непрерывной передачи пульса / broadcast HR (например, Garmin: Broadcast Heart Rate; Polar: HR broadcast; нагрудные ремни обычно включены сразу). HUAWEI Band 10 и аналогичные браслеты должны быть сняты с зарядки и не подключены к другому телефону в момент выбора.
- **Пульс есть, а в OBS `--`** — проверьте, что ссылка скопирована целиком (`https://<домен>/overlay/<room_id>`), OBS открывает её по HTTPS и вкладка дашборда не закрыта. Откройте ссылку в обычном браузере: виджет должен подключиться к той же комнате.
- **В OBS не меняется скин или другие настройки кастомизатора** — обновите кэш источника: правый клик по Browser Source → «Обновить кэш текущей страницы» (Refresh cache of current page) или пересоздайте источник. Убедитесь, что в OBS вставлена ссылка именно той комнаты `<room_id>`, которая открыта в дашборде. После обновления страницы сервер отдаёт CSS/JS оверлея с `Cache-Control: no-store` и версией в ссылках.
- **`room_id` не меняется** — он хранится в `localStorage` ключа `pulsebridge.roomId`. Очистка данных сайта создаст новую комнату и новую ссылку.
- **Состояние пропало после рестарта** — это ожидаемо: комнаты и настройки в Web-версии хранятся в памяти. Ссылки при этом остаются рабочими.

## Безопасность

- Отдельной аутентификации нет: ссылка комнаты — секрет; любой, кто знает `room_id`, может подключиться с `role=source` и публиковать BPM/настройки. Не делитесь ссылкой оверлея публично.
- Не публикуйте контейнер напрямую в интернет: в `docker-compose.yml` порт привязан к `127.0.0.1`, снаружи — только Nginx с TLS.
- Сервер не пишет данные о пульсе на диск; всё находится в оперативной памяти.

## Поддержка проекта

Донаты добровольные и по желанию. Средства идут на поддержку сайта **https://qlivers.ru/** и развитие проекта **PulseBridge**:

https://www.donationalerts.com/r/mijkeeee

<a href="https://www.donationalerts.com/r/mijkeeee"><img src="../assets/donate-button-ru.svg" alt="Поддержать проект" width="360"></a>

---

Автор: **mijkeeee** · [github.com/dvmikeeee](https://github.com/dvmikeeee)  
© 2026 by mijkeeee · Разработка: 2026
