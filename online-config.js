/*
  Онлайн-лобби работает «из коробки» через публичные MQTT-брокеры (WebSocket),
  без собственного сервера и без аккаунтов.

  Если у вас есть свой мини-сервер (server/), укажите его адрес в GAMBIT_RELAY_URL —
  тогда он будет использоваться вместо MQTT (приоритетнее).
*/
window.GAMBIT_RELAY_URL = '';

window.GAMBIT_MQTT_URLS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt'
];
