/*
 * Настольный USB-считыватель Mifare для СКУД «Рефлекс».
 * STM32 Black Pill (STM32F401CC / STM32F411CE) + RC522.
 *
 * Плата подключается к ПК как USB-клавиатура: прикладываешь карту — в поле ввода
 * печатается её UID и нажимается Enter.
 *
 * Два формата номера (переключается кнопкой FORMAT):
 *   - десятичный (по умолчанию) — с ведущими нулями до фиксированной длины:
 *     4 байта → 10 цифр, 7 байт → 17 цифр. Сервер СКУД принимает номер карты только
 *     цифрами, и цифры печатаются одинаково на любой раскладке;
 *   - HEX — по 2 символа на байт, заглавными (4 байта → 8 символов). Буквы A–F на русской
 *     раскладке напечатаются как «ФИСВУА» — перед считыванием переключите раскладку.
 *
 * Порядок байтов (переключается кнопкой REVERSE): прямой (по умолчанию) или обратный.
 * Нужен, чтобы подобрать номер, совпадающий с тем, который видит терминал.
 *
 * Оба режима — переключатели: одно нажатие включает, следующее выключает. Выбор
 * сохраняется во флеш и переживает отключение питания. После нажатия светодиод
 * показывает новое состояние: 1 вспышка — выключено, 2 вспышки — включено.
 *
 * ── Подключение RC522 (питание ТОЛЬКО 3.3 В, от 5 В модуль сгорит) ──
 *
 *   RC522      Black Pill
 *   SDA (SS) → PA4
 *   SCK      → PA5   (SPI1 SCK)
 *   MOSI     → PA7   (SPI1 MOSI)
 *   MISO     → PA6   (SPI1 MISO)
 *   IRQ      → не подключать
 *   GND      → GND
 *   RST      → PA3
 *   3.3V     → 3V3
 *
 * ── Кнопки (без фиксации, вторым выводом на GND; подтяжка внутренняя, резисторы не нужны) ──
 *
 *   REVERSE (обратный порядок байтов) → PB0
 *   FORMAT  (десятичный / HEX)        → PB1
 *
 * Встроенные кнопки платы (KEY/PA0, BOOT0, NRST) прошивкой не используются.
 *
 * ── Сборка (Arduino IDE) ──
 *   Ядро:      STM32duino «STM32 MCU based boards» (Boards Manager)
 *   Плата:     Generic STM32F4 series → Board part number: BlackPill F401CC / F411CE
 *   USB support:  HID (keyboard and mouse)        ← без этого Keyboard не заработает
 *   U(S)ART support: Enabled (generic 'Serial') — по умолчанию; библиотеке MFRC522 нужен
 *                    объект Serial, иначе ошибка сборки (сам Serial не запускается)
 *   Upload method: STM32CubeProgrammer (DFU) — зажать BOOT0, нажать NRST, отпустить BOOT0
 *   Библиотека: MFRC522 (GithubCommunity / miguelbalboa) — через Library Manager.
 *   EEPROM — встроена в ядро STM32duino, ставить не нужно.
 */

#include <SPI.h>
#include <MFRC522.h>
#include <Keyboard.h>
#include <EEPROM.h>

#define SS_PIN      PA4
#define RST_PIN     PA3
#define REVERSE_PIN PB0
#define FORMAT_PIN  PB1
#define LED_PIN     PC13  // встроенный светодиод, горит при LOW

// Повтор той же карты раньше этого срока не печатается (карта лежит на считывателе)
#define REPEAT_GUARD_MS 1500
#define DEBOUNCE_MS     50

// Настройки во флеше — один байт: старшая половина — метка, младшая — флаги.
// Пустой флеш читается как 0xFF, метки там нет — берутся значения по умолчанию.
// Один байт — одна запись (стирание сектора) на одно нажатие.
#define SETTINGS_ADDR  0
#define SETTINGS_MAGIC 0xA0
#define FLAG_REVERSED  0x01
#define FLAG_HEX       0x02

struct Button {
  uint8_t pin;
  bool stable;              // устоявшееся состояние: true — отпущена (INPUT_PULLUP)
  bool lastRaw;
  unsigned long changedAt;
};

MFRC522 mfrc522(SS_PIN, RST_PIN);

Button reverseButton = { REVERSE_PIN, true, true, 0 };
Button formatButton  = { FORMAT_PIN,  true, true, 0 };

bool reversed = false;
bool hexFormat = false;

byte lastUid[10];
byte lastUidSize = 0;
unsigned long lastReadAt = 0;

void setup() {
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, HIGH);
  pinMode(REVERSE_PIN, INPUT_PULLUP);
  pinMode(FORMAT_PIN, INPUT_PULLUP);

  loadSettings();

  SPI.begin();
  mfrc522.PCD_Init();

  Keyboard.begin();
  // Даём хосту время опознать USB-клавиатуру
  delay(2000);

  blink(100);
}

void loop() {
  if (wasPressed(reverseButton)) {
    reversed = !reversed;
    saveSettings();
    showState(reversed);
  }
  if (wasPressed(formatButton)) {
    hexFormat = !hexFormat;
    saveSettings();
    showState(hexFormat);
  }

  if (!mfrc522.PICC_IsNewCardPresent() || !mfrc522.PICC_ReadCardSerial()) {
    delay(20);
    return;
  }

  byte size = mfrc522.uid.size;

  if (!isRepeat(mfrc522.uid.uidByte, size)) {
    byte ordered[10];
    for (byte i = 0; i < size; i++) {
      ordered[i] = reversed ? mfrc522.uid.uidByte[size - 1 - i] : mfrc522.uid.uidByte[i];
    }

    char text[21];
    // 10-байтовые UID не влезают в 64 бита и в 20 цифр — в десятичном виде не печатаются
    bool printable = hexFormat ? formatHex(ordered, size, text) : formatDecimal(ordered, size, text);
    if (printable) {
      Keyboard.print(text);
      Keyboard.write(KEY_RETURN);
      blink(50);
    }
  }

  memcpy(lastUid, mfrc522.uid.uidByte, size);
  lastUidSize = size;
  lastReadAt = millis();

  stopCard();
}

// Нажатие засчитывается один раз на переходе «отпущена → нажата», после устоявшихся DEBOUNCE_MS
bool wasPressed(Button &button) {
  bool raw = digitalRead(button.pin);
  unsigned long now = millis();
  if (raw != button.lastRaw) {
    button.lastRaw = raw;
    button.changedAt = now;
    return false;
  }
  if (raw != button.stable && now - button.changedAt >= DEBOUNCE_MS) {
    button.stable = raw;
    return raw == LOW;
  }
  return false;
}

void loadSettings() {
  byte value = EEPROM.read(SETTINGS_ADDR);
  if ((value & 0xF0) != SETTINGS_MAGIC) {
    return;
  }
  reversed = value & FLAG_REVERSED;
  hexFormat = value & FLAG_HEX;
}

void saveSettings() {
  byte value = SETTINGS_MAGIC | (reversed ? FLAG_REVERSED : 0) | (hexFormat ? FLAG_HEX : 0);
  EEPROM.update(SETTINGS_ADDR, value);
}

// 1 вспышка — режим выключен, 2 — включён
void showState(bool enabled) {
  byte count = enabled ? 2 : 1;
  for (byte i = 0; i < count; i++) {
    blink(150);
    delay(150);
  }
}

// Та же карта в пределах REPEAT_GUARD_MS — не печатаем повторно
bool isRepeat(const byte *uid, byte size) {
  return size == lastUidSize
      && memcmp(uid, lastUid, size) == 0
      && millis() - lastReadAt < REPEAT_GUARD_MS;
}

void stopCard() {
  mfrc522.PICC_HaltA();
  mfrc522.PCD_StopCrypto1();
}

// Байты → HEX заглавными, по 2 символа на байт
bool formatHex(const byte *bytes, byte size, char *out) {
  static const char digits[] = "0123456789ABCDEF";
  for (byte i = 0; i < size; i++) {
    out[i * 2] = digits[bytes[i] >> 4];
    out[i * 2 + 1] = digits[bytes[i] & 0x0F];
  }
  out[size * 2] = '\0';
  return true;
}

// Байты (старший первым) → десятичная строка с ведущими нулями до decimalWidth(size).
// Arduino print не умеет uint64, поэтому вручную.
bool formatDecimal(const byte *bytes, byte size, char *out) {
  if (size > 8) {
    return false;
  }
  uint64_t value = 0;
  for (byte i = 0; i < size; i++) {
    value = (value << 8) | bytes[i];
  }
  byte width = decimalWidth(size);
  for (int i = width - 1; i >= 0; i--) {
    out[i] = '0' + (value % 10);
    value /= 10;
  }
  out[width] = '\0';
  return true;
}

// Число цифр в максимальном значении UID из size байт: 3 → 8, 4 → 10, 7 → 17, 8 → 20
byte decimalWidth(byte size) {
  uint64_t max = (size >= 8) ? UINT64_MAX : ((uint64_t)1 << (size * 8)) - 1;
  byte width = 0;
  do {
    width++;
    max /= 10;
  } while (max > 0);
  return width;
}

void blink(unsigned int ms) {
  digitalWrite(LED_PIN, LOW);
  delay(ms);
  digitalWrite(LED_PIN, HIGH);
}
