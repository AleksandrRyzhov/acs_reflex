# ZKTeco Push — SpeedFace V5L

Протокол: [ZKTECO_AC_TERMINAL_PUSH_PROTOCOL_V1.3-20190510.md](./ZKTECO_AC_TERMINAL_PUSH_PROTOCOL_V1.3-20190510.md).  
Решения: [ADR-0053](../adr/0053-zkteco-push-speedface-v5l.md).

## Как подключить живой терминал

1. В системе создайте устройство модели **ZKTeco SpeedFace V5L** с **серийным номером** (`SN` с экрана терминала):

   ```http
   POST /api/devices
   { "name": "SpeedFace вход", "catalogModel": "zkteco.speedface-v5l", "serialNumber": "<SN>" }
   ```

   Мастер UI пока ориентирован на ISAPI (адрес + пароль); для Push достаточно API или следующего шага UI.

2. На терминале в Cloud / ADMS укажите адрес сервера **без** `/api`:

   `http://<IP-сервера>:<порт>/iclock`

   (за nginx — тот же хост, location `/iclock/` уже в `deploy/nginx/nginx.conf`).

3. Терминал сделает `GET /iclock/cdata?SN=…&options=all` → online; события — `POST …/cdata?table=rtlog`; команды сверки — `GET /iclock/getrequest`.

4. Примите устройство в UI (очистка терминала). Список людей с терминала через QUERY пока заглушка — уточняется разведкой.

## Что уже в коде

- Драйвер `zkteco` / `ZktecoDriver` (люди, карты, лица, очистка).
- Online по активности Push; ISAPI-путь не затронут.
- События `rtlog` → журнал `events` (`zkteco-event-kinds.ts`).

## Дальше (разведка на SpeedFace V5L)

- QUERY пользователей / timezone ↔ наши недельные планы.
- Управление дверью и настройки с экрана устройства.
- Поле SN в мастере добавления.
