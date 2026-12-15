/*
 * test_pump: pompa lewat modul MOSFET di GPIO32, aktif HIGH (HIGH = ON), hanya ON/OFF.
 * Serial Monitor 115200, ketik lalu Enter:  1 = pompa ON, 0 = pompa OFF.
 * Keselamatan: selang hisap harus terendam; jangan jalankan pompa kering lebih dari beberapa detik.
 * Bila pompa sempat berputar saat ESP32 dinyalakan, pasang resistor 10 kOhm dari GPIO32 ke GND.
 */
#define PIN_PUMP 32  // sama dengan DepotAir/config.h
#define PUMP_ON HIGH
#define PUMP_OFF LOW

void setup() {
  digitalWrite(PIN_PUMP, PUMP_OFF);  // OFF dulu, baru OUTPUT (urutan boot wajib)
  pinMode(PIN_PUMP, OUTPUT);
  Serial.begin(115200);
  Serial.println("test_pump: ketik 1 = ON, 0 = OFF");
}

void loop() {
  if (!Serial.available()) return;
  const char c = Serial.read();
  if (c == '1') { digitalWrite(PIN_PUMP, PUMP_ON); Serial.println("pompa ON"); }
  else if (c == '0') { digitalWrite(PIN_PUMP, PUMP_OFF); Serial.println("pompa OFF"); }
}
