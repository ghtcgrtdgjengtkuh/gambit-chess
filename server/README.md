# GAMBIT relay — мини-сервер лобби

Крошечный WebSocket-сервер, который передаёт сообщения между двумя игроками в лобби по коду.
Нужен только для онлайн-игр; сам сайт остаётся статическим на GitHub Pages.

## Как работает

- Подключение: `wss://<адрес-сервера>/ws?room=КОД&role=host|guest`
- Сервер держит до 2 клиентов на комнату и просто пересылает их JSON-сообщения друг другу.
- Если игрок отключается, второй получает `{"type":"leave"}`.
- Порт берётся из переменной окружения `PORT` (по умолчанию 8080).

## Локальный запуск

```bash
cd server
npm install
npm start
```

Сервер поднимется на `ws://localhost:8080/ws`.

Затем в файле `online-config.js` в корне сайта укажите:

```js
window.GAMBIT_RELAY_URL = 'ws://localhost:8080/ws';
```

## Бесплатный деплой (Render)

1. Запушьте репозиторий на GitHub (уже сделано).
2. Зайдите на https://render.com → **New → Web Service**.
3. Подключите репозиторий `gambit-chess`.
4. Настройки:
   - **Root Directory**: `server`
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Environment**: Node
5. После деплоя Render даст адрес вида `https://gambit-relay.onrender.com`.
6. Откройте `online-config.js` и пропишите:

```js
window.GAMBIT_RELAY_URL = 'wss://gambit-relay.onrender.com/ws';
```

7. Закоммитьте и запушьте — GitHub Pages обновится, и лобби пойдёт через ваш сервер.

> На бесплатном тарифе Render сервис «засыпает» без трафика ~15 минут. Первое подключение после сна занимает ~30 секунд. Запасной вариант — Railway, Fly.io или любой VPS.
