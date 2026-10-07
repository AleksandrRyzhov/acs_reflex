/*
 * Настольный USB-считыватель Mifare для СКУД «Рефлекс».
 * STM32 Black Pill (STM32F401CC / STM32F411CE) + RC522.
 *
 * Плата подключается к ПК как USB-клавиатура: прикладываешь карту — в поле ввода
 * печатается её UID десятичным числом и нажимается Enter.
 *
 * Почему десятичное, а не HEX:
 *   - сервер принимает номер карты только цифрами (до 20 цифр, ведущие нули значимы);
 *   - цифры печатаются одинаково на любой раскладке, а буквы A–F на русской
 *     превратились бы в «ФИСВУА».
 * Длина с ведущими нулями фиксирована по размеру UID: 4 байта → 10 цифр, 7 байт → 17 цифр.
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
 * Кнопка порядка байтов — встроенная кнопка KEY на плате (PA0, замыкает на GND).
 * Если удерживать её при прикладывании карты, байты UID берутся в обратном порядке.
 * Нужна, чтобы подобрать порядок, совпадающий с номером, который видит терминал.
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

#define SS_PIN     PA4
#define RST_PIN    PA3
#define BUTTON_PIN PA0   // встроенная кнопка KEY
#define LED_PIN    PC13  // встроенный светодиод, горит при LOW

// Повтор той же карты раньше этого срока не печатается (карта лежит на считывателе)
#define REPEAT_GUARD_MS 1500

MFRC522 mfrc522(SS_PIN, RST_PIN);

byte lastUid[10];
byte lastUidSize = 0;
unsigned long lastReadAt = 0;

void setup() {
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, HIGH);
  pinMode(BUTTON_PIN, INPUT_PULLUP);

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
  // 10-байтовые UID не влезают в 64 бита и в 20 цифр — на практике не встречаются
  if (size > 8) {
    stopCard();
    return;
  }

  bool reversed = (digitalRead(BUTTON_PIN) == LOW);

  if (!isRepeat(mfrc522.uid.uidByte, size)) {
    uint64_t value = 0;
    for (byte i = 0; i < size; i++) {
      byte b = reversed ? mfrc522.uid.uidByte[size - 1 - i] : mfrc522.uid.uidByte[i];
      value = (value << 8) | b;
    }

    char text[21];
    formatDecimal(value, decimalWidth(size), text);
    Keyboard.print(text);
    Keyboard.write(KEY_RETURN);

    blink(50);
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

// uint64_t → десятичная строка с ведущими нулями до width (Arduino print не умеет uint64)
void formatDecimal(uint64_t value, byte width, char *out) {
  for (int i = width - 1; i >= 0; i--) {
    out[i] = '0' + (value % 10);
    value /= 10;
  }
  out[width] = '\0';
}

void blink(unsigned int ms) {
  digitalWrite(LED_PIN, LOW);
  delay(ms);
  digitalWrite(LED_PIN, HIGH);
}
