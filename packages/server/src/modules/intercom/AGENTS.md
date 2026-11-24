# Домофония — правила

Домофония говорит с терминалом: действуют правила [modules/devices/AGENTS.md](../devices/AGENTS.md) — прочитать их.
Устройство модуля — [docs/modules/intercom.md](../../../../../docs/modules/intercom.md); решения —
[ADR-0033](../../../../../docs/adr/0033-intercom-operator-media.md) (видео и разговор),
[ADR-0042](../../../../../docs/adr/0042-intercom-numbers-sip-station.md) (номера и SIP-станция).

Тела медиа (голос и лица), тела SIP и SDP, пароль и `Authorization` не логируются (ADR-0033, п. 5; ADR-0042, п. 8).
