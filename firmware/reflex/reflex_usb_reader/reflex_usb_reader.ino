/*
 * Универсальный настольный USB-считыватель Mifare.
 * STM32 Black Pill (STM32F401CC / STM32F411CE) + RC522.
 *
 * Плата подключается к ПК как USB-клавиатура: прикладываешь карту — в поле ввода
 * печатается её UID и нажимается Enter.
 *
 * Режимы задаются двумя кнопками с фиксацией; положение читается в момент считывания карты:
 *
 *   REVERSE  отжата — прямой порядок байтов UID
 *            нажата — обратный порядок
 *
 *   DECIMAL  отжата — HEX, по 2 символа на байт, заглавными (4 байта → 8 символов).
 *                     Буквы A–F зависят от раскладки ПК: на русской напечатается «ФИСВУА»
 *            нажата — десятичное число с ведущими нулями до фиксированной длины
 *                     (4 байта → 10 цифр, 7 байт → 17). Не зависит от раскладки.
 *                     Этот режим нужен для СКУД «Рефлекс»: сервер принимает номер карты
 *                     только цифрами.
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
 * ── Кнопки с фиксацией (один вывод на пин, второй на GND; подтяжка внутренняя,
 *    резисторы не нужны) ──
 *
 *   REVERSE → PB0
 *   DECIMAL → PB1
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
 */

#include <SPI.h>
#include <MFRC522.h>
#include <Keyboard.h>

#define SS_PIN      PA4
#define RST_PIN     PA3
#define REVERSE_PIN PB0
#define DECIMAL_PIN PB1
#define LED_PIN     PC13  // встроенный светодиод, горит при LOW

// Повтор той же карты раньше этого срока не печатается (карта лежит на считывателе)
#define REPEAT_GUARD_MS 1500

MFRC522 mfrc522(SS_PIN, RST_PIN);

byte lastUid[10];
byte lastUidSize = 0;
unsigned long lastReadAt = 0;

void setup() {
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, HIGH);
  pinMode(REVERSE_PIN, INPUT_PULLUP);
  pinMode(DECIMAL_PIN, INPUT_PULLUP);

  SPI.begin();
  mfrc522.PCD_Init();

  Keyboard.begin();
  // Даём хосту время опознать USB-клавиатуру
  delay(2000);

  blink(100);
}

void loop() {
  if (!mfrc522.PICC_IsNewCardPresent() || !mfrc522.PICC_ReadCardSerial()) {
    delay(20);
    return;
  }

  byte size = mfrc522.uid.size;

  if (!isRepeat(mfrc522.uid.uidByte, size)) {
    // INPUT_PULLUP: нажатая кнопка замыкает пин на GND
    bool reversed = digitalRead(REVERSE_PIN) == LOW;
    bool decimal = digitalRead(DECIMAL_PIN) == LOW;

    byte ordered[10];
    for (byte i = 0; i < size; i++) {
      ordered[i] = reversed ? mfrc522.uid.uidByte[size - 1 - i] : mfrc522.uid.uidByte[i];
    }

    char text[21];
    // 10-байтовые UID не влезают в 64 бита и в 20 цифр — в десятичном виде не печатаются
    bool printable = decimal ? formatDecimal(ordered, size, text) : formatHex(ordered, size, text);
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
