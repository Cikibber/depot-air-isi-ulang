// Perangkat tambahan: tombol STOP (GPIO13), LCD I2C 16x2 (GPIO16/17), RFID RC522 (SPI GPIO18/19/23/21/22).
// Semua bagian dikunci flag HW_* di config.h; bila 0, pin cadangan tidak pernah disentuh.
// Task prioritas rendah di core 1: hanya mengirim UiCmd ke task kontrol dan membaca UiSnapshot.
#include "app.h"
#include "config.h"

#if HW_LCD || HW_RFID || HW_STOP_BTN

#if HW_LCD
#include <LiquidCrystal_I2C.h>
#include <Wire.h>
static LiquidCrystal_I2C lcd(LCD_I2C_ADDR, 16, 2);
#endif
#if HW_RFID
#include <MFRC522.h>
#include <SPI.h>
static MFRC522 rfid(PIN_RFID_SS, PIN_RFID_RST);
struct CardMap { const char* uid; const char* name; };
static const CardMap CUSTOMERS[] = CUSTOMER_CARDS;
static const char* OPERATORS[] = OPERATOR_UIDS;
#endif

#if HW_RFID || HW_STOP_BTN
static void send(UiCmd::Kind k, const char* name = "") {
  UiCmd c;
  c.kind = k;
  strlcpy(c.name, name, sizeof c.name);
  xQueueSend(qUi, &c, pdMS_TO_TICKS(50));
}
#endif

#if HW_RFID
static void pollRfid() {
  static char lastUid[24] = "";
  static uint32_t lastAt = 0;
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return;
  char uid[24] = "";
  for (byte i = 0; i < rfid.uid.size && i < 10; i++) snprintf(uid + 2 * i, sizeof uid - 2 * i, "%02X", rfid.uid.uidByte[i]);
  rfid.PICC_HaltA();
  if (strcmp(uid, lastUid) == 0 && millis() - lastAt < 3000) return;  // tempelan ganda
  strlcpy(lastUid, uid, sizeof lastUid);
  lastAt = millis();
  for (const char* op : OPERATORS) if (strcasecmp(op, uid) == 0) return send(UiCmd::OPERATOR);
  for (const CardMap& c : CUSTOMERS) if (strcasecmp(c.uid, uid) == 0) return send(UiCmd::CUSTOMER, c.name);
  Serial.printf("[rfid] kartu tidak terdaftar: %s\n", uid);  // dipakai untuk mengisi UID di config.h
  send(UiCmd::UNKNOWN_CARD);
}
#endif

#if HW_LCD
static void drawLcd() {
  UiSnapshot u;
  xSemaphoreTake(g.mtx, portMAX_DELAY);
  u = g.ui;
  xSemaphoreGive(g.mtx);
  char l1[24], l2[24];  // lebih dari 16 kolom, dipotong ke 16
  // Baris 1: jarak, persen, PWM pompa (%). Contoh "12.3cm  44% P:82 "
  char pw[4] = "OFF";
  if (u.pump) snprintf(pw, sizeof pw, "%d", constrain(static_cast<int>(lroundf(u.pwmPct)), 0, 100));
  if (u.haveLevel) snprintf(l1, sizeof l1, "%4.1fcm %3.0f%% P:%-3s", u.levelCm, u.levelPct, pw);
  else snprintf(l1, sizeof l1, "Level ---  P:%-3s", pw);
  // Baris 2: alarm bila ada; selain itu status distribusi/valve dan koneksi.
  if (strcmp(u.alarm, "NONE") != 0) snprintf(l2, sizeof l2, "%-16.16s", u.alarm);
  else if (strcmp(u.run, "RUNNING") != 0) snprintf(l2, sizeof l2, "%-8.8s %s", u.run, u.mqtt ? "online " : "offline");
  else snprintf(l2, sizeof l2, "%-8.8s %s", u.valve ? "ISI" : u.dist, u.mqtt ? "online " : "offline");
  l1[16] = l2[16] = '\0';
  lcd.setCursor(0, 0); lcd.print(l1);
  lcd.setCursor(0, 1); lcd.print(l2);
}
#endif

static void uiTask(void*) {
#if HW_STOP_BTN
  pinMode(PIN_STOP_BTN, INPUT_PULLUP);
  bool stable = HIGH, last = HIGH;
  uint32_t changedAt = 0;
#endif
#if HW_LCD
  Wire.begin(PIN_LCD_SDA, PIN_LCD_SCL);
  lcd.init();
  lcd.backlight();
#endif
#if HW_RFID
  SPI.begin(PIN_RFID_SCK, PIN_RFID_MISO, PIN_RFID_MOSI, PIN_RFID_SS);
  rfid.PCD_Init();
#endif
  uint32_t lastRfid = 0, lastLcd = 0;
  for (;;) {
    const uint32_t ms = millis();
    (void)ms;
#if HW_STOP_BTN
    const bool r = digitalRead(PIN_STOP_BTN);  // aktif LOW
    if (r != last) { last = r; changedAt = ms; }
    if (ms - changedAt >= STOP_DEBOUNCE_MS && r != stable) {
      stable = r;
      if (stable == LOW) send(UiCmd::STOP);
    }
#endif
#if HW_RFID
    if (ms - lastRfid >= 200) { lastRfid = ms; pollRfid(); }
#endif
#if HW_LCD
    if (ms - lastLcd >= 1000) { lastLcd = ms; drawLcd(); }
#endif
    (void)lastRfid; (void)lastLcd;
    vTaskDelay(pdMS_TO_TICKS(10));
  }
}

void uiTaskStart() { xTaskCreatePinnedToCore(uiTask, "ui", 6144, nullptr, 1, nullptr, 1); }

#endif  // HW_LCD || HW_RFID || HW_STOP_BTN
