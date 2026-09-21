# ISAPI Value Series — Часть 3: Раздел 8. Zone Alarm

> Продолжение `ISAPI_part2_section7_access_control.md`.

---

## 8.1 Peripheral Management

### 8.1.1 Peripheral No.

Peripheral No. используется для указания конкретной периферии (детектор, сетевая камера, реле, звуковая сирена) при выполнении операций конфигурации параметров и обновления устройств.

**Категории узлов (Security Control Panel):**

| Категория | Описание |
|---|---|
| Zone ID | Идентифицирует конкретный детектор для обнаружения зоны и загрузки информации о тревоге |
| Network camera zone + channel ID | Идентифицирует конкретный канал сетевой камеры для верификации связанных видео, обнаружения зоны, загрузки информации о тревоге |
| Relay ID | Идентифицирует конкретное реле для управления потоком электричества в цепи |
| Sounder ID | Идентифицирует конкретную сирену для вывода звука при срабатывании тревог |
| Keypad ID | Идентифицирует конкретную клавиатуру для управления периферией |
| Card Reader ID | Идентифицирует конкретный считыватель карт для постановки/снятия с охраны |
| Keyfob ID | Идентифицирует конкретный брелок для постановки/снятия с охраны одной кнопкой |
| Repeater ID | Идентифицирует конкретный ретранслятор для усиления беспроводных сигналов |
| Wireless Output Module ID | Идентифицирует конкретный беспроводной выходной модуль для расширения числа реле, подключаемых к панели через беспроводную сеть |
| Transmitter ID | Идентифицирует конкретный передатчик для расширения числа детекторов, подключаемых к панели через беспроводную сеть |
| Expander ID | Идентифицирует конкретный expander: 1) wired zone module — доступ к проводным детекторам через RS-485; 2) wired output module — доступ к проводным детекторам через RS-485; 3) network zone module — доступ к проводным детекторам через сеть; 4) wireless R3 receiver — подключение беспроводной периферии к гибридным панелям через протокол R3; 5) wireless RX receiver — подключение беспроводной периферии через протокол RX; 6) e-map fence — доступ к натяжным и импульсным детекторам через RS-485; 7) network input/output module — доступ к проводным детекторам и проводным реле через сетевой TAP |

**Ways to access detectors — Peripheral No. rules (пример):**

- `1` — доступ к проводным детекторам через onboard zones
- `2` — доступ к pircams через RS-485 bus
- `5` — доступ к 1-2 детекторам через RS-485 bus с e-map fences
- `6` — доступ к 1 детектору через расширение зон e-map fences
- `7` — доступ к беспроводным детекторам через RS-485 bus с R3/RX receivers
- `8` — доступ к проводным детекторам через multi-channel wired zone modules
- `10` — доступ к проводным детекторам через keypads
- `11` — доступ к проводным детекторам через network zone modules

*(эти числа относятся к hybrid security control panel)*

**Для wireless security control panel:**
- `1` — доступ к проводным детекторам через onboard transmitters
- `3` — доступ к беспроводным детекторам через internal wireless receivers
- `4` — доступ к 1-2 проводным детекторам через расширение зон некоторых магнитных детекторов
- `9` — доступ к проводным детекторам через подключение беспроводных receivers к single-channel/multi-channel transmitters

---

## 8.2 Topology of Detectors and Peripherals

### 8.2.1 Topology of Detectors

**Гибридная security control panel** может получить доступ к детекторам следующими способами (номера соответствуют схеме подключения):
1. Wired Detector (проводной)
2. Pircam через RS-485 bus
3. Wireless Detector
4. Wired Detector 1/2/3 (через wireless detector расширение)
5. E-Map Fence
6. Wired Detector (через e-map fence extension)
7. R3/RX Receiver → Wireless Detector 1/2
8. Multi-Channel Wired Zone Module → Wired Detector
9. Single/Multi-Channel Transmitter → Wired Detector
10. Keypad
11. Network Zone Module → Wired Detector

**Wireless security control panel** может получить доступ следующими способами:
- `1` (onboard transmitters), `3` (internal wireless receivers), `4` (расширение зон некоторых магнитных детекторов, 1-2 проводных детектора), `9` (проводные детекторы через wireless receivers + single/multi-channel transmitters)

### 8.2.2 Topology of Peripherals

**Гибридная security control panel** может получить доступ к периферии следующими способами:
1. Keypad через RS-485 bus
2. Wireless cards и keyfobs через keypads
3. Wired sounders через onboard sounder modules
4. Wired relays через onboard relay modules
5. Wired relays через keypads
11. Wireless sounders, single-channel output modules (wireless relays), keyfobs через receivers, подключённые к RS-485 bus
12. Wired relays через wired output module, подключённый к RS-485 bus
13. Network cameras путём входа через сеть

**Wireless security control panel** может получить доступ следующими способами:
1. Keypads через wireless network
3. Wireless sounders через internal wireless receivers
4. Wired relays через onboard transmitters
6. Card readers через wireless network
7. Repeaters через wireless network
8. Keyfobs через wireless network
9. Wired relays через подключение wireless receivers к single/multi-channel transmitters
10. Wired relays через подключение wireless receivers к wireless output modules
13. Network cameras путём входа через сеть

---

*Продолжение — см. `ISAPI_part4_section9_api_reference.md`.*
