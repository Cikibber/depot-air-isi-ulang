/*
 * test_valve_flow: valve (relay K2, IN2 <- GPIO33, aktif LOW) + flow YF-S201 (GPIO27, RISING).
 * Serial Monitor 115200, ketik lalu Enter:
 *   o      = buka valve sampai ditutup manual     c = tutup valve
 *   v 0.6  = buka valve sampai 0,6 L terukur (125 pulsa/L), lalu tutup otomatis
 *   r      = nol-kan penghitung pulsa
 *   p      = pompa ON (isi ulang tangki olahan)    q = pompa OFF
 * Setiap 1 s dicetak: pulsa_total volume_L debit_L/menit valve pompa jarak_cm.
 * Pengaman valve: ditutup otomatis setelah 60 s, atau bila tidak ada pulsa 10 s setelah jeda 5 s.
 * Pengaman pompa: OFF otomatis saat jarak air <= 7 cm (batas mati bawaan), atau HC-SR04 gagal 5x berturut-turut.
 * Selang hisap pompa harus terendam air.
 */
#define PIN_VALVE 33  // sama dengan DepotAir/config.h
#define PIN_FLOW 27
#define PIN_PUMP 32     // MOSFET, aktif HIGH
#define PIN_US_TRIG 25  // HC-SR04
#define PIN_US_ECHO 26
#define VALVE_OPEN LOW
#define VALVE_CLOSED HIGH
const float PULSES_PER_L = 125.0f;
const uint32_t VALVE_MAX_MS = 60000;
const float PUMP_OFF_CM = 7.0f;   // = pump.offCm bawaan di src/contract.ts
const int LEVEL_FAIL_MAX = 5;     // = gagal berturut-turut sebelum LEVEL_SENSOR_FAIL

bool pumpOn = false;
int levelFails = 0;
float distCm = NAN;
uint32_t lastLevel = 0;

void setPump(bool on) {
  pumpOn = on;
  digitalWrite(PIN_PUMP, on ? HIGH : LOW);
  Serial.println(on ? "pompa ON" : "pompa OFF");
}

/** Satu bacaan HC-SR04 (cm), NAN bila timeout. */
float readDistanceCm() {
  digitalWrite(PIN_US_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(PIN_US_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_US_TRIG, LOW);
  const unsigned long us = pulseIn(PIN_US_ECHO, HIGH, 30000UL);
  return us == 0 ? NAN : us * 0.0343f / 2.0f;
}

volatile uint32_t pulses = 0;
void IRAM_ATTR onPulse() { pulses = pulses + 1; }

bool valveOpen = false;
float targetL = 0;  // 0 = tanpa target
uint32_t openedAt = 0, lastPulseAt = 0, lastPrint = 0, lastCount = 0, startCount = 0, seenCount = 0;

void setValve(bool o) {
  valveOpen = o;
  digitalWrite(PIN_VALVE, o ? VALVE_OPEN : VALVE_CLOSED);
  if (o) { openedAt = lastPulseAt = millis(); startCount = pulses; }
  Serial.println(o ? "valve OPEN" : "valve CLOSED");
}

void setup() {
  digitalWrite(PIN_VALVE, VALVE_CLOSED);  // CLOSED dulu, baru OUTPUT (urutan boot wajib)
  pinMode(PIN_VALVE, OUTPUT);
  digitalWrite(PIN_PUMP, LOW);            // pompa OFF dulu, baru OUTPUT
  pinMode(PIN_PUMP, OUTPUT);
  pinMode(PIN_US_TRIG, OUTPUT);
  digitalWrite(PIN_US_TRIG, LOW);
  pinMode(PIN_US_ECHO, INPUT);
  pinMode(PIN_FLOW, INPUT);
  attachInterrupt(digitalPinToInterrupt(PIN_FLOW), onPulse, RISING);
  Serial.begin(115200);
  Serial.println("test_valve_flow: o | c | v <liter> | r | p | q");
}

void loop() {
  if (Serial.available()) {
    String s = Serial.readStringUntil('\n');
    s.trim();
    if (s == "o") { targetL = 0; setValve(true); }
    else if (s == "c") setValve(false);
    else if (s == "r") { noInterrupts(); pulses = 0; interrupts(); lastCount = seenCount = startCount = 0; Serial.println("pulsa = 0"); }
    else if (s.startsWith("v ")) { targetL = s.substring(2).toFloat(); if (targetL > 0) setValve(true); }
    else if (s == "p") {
      if (!isnan(distCm) && distCm <= PUMP_OFF_CM) Serial.println("ditolak: tangki sudah penuh (jarak <= 7 cm)");
      else { levelFails = 0; setPump(true); }
    }
    else if (s == "q") setPump(false);
  }
  const uint32_t now = millis(), p = pulses;
  if (now - lastLevel >= 200) {  // baca level tiap 200 ms; pengaman pompa
    lastLevel = now;
    const float d = readDistanceCm();
    if (isnan(d)) levelFails++; else { levelFails = 0; distCm = d; }
    if (pumpOn && levelFails >= LEVEL_FAIL_MAX) { setPump(false); Serial.println("HC-SR04 gagal 5x, pompa dimatikan"); }
    else if (pumpOn && !isnan(d) && d <= PUMP_OFF_CM) { setPump(false); Serial.printf("tangki penuh (%.1f cm)\n", d); }
  }
  if (p != seenCount) { seenCount = p; lastPulseAt = now; }
  if (valveOpen) {
    const float vol = (p - startCount) / PULSES_PER_L;
    if (targetL > 0 && vol >= targetL) { setValve(false); Serial.printf("target %.2f L tercapai (%.3f L)\n", targetL, vol); }
    else if (now - openedAt >= VALVE_MAX_MS) { setValve(false); Serial.println("batas waktu 60 s"); }
    else if (now - openedAt > 5000 && now - lastPulseAt > 10000) { setValve(false); Serial.println("FLOW_NONE: tidak ada pulsa 10 s"); }
  }
  if (now - lastPrint >= 1000) {
    const float lpm = (p - lastCount) / PULSES_PER_L * 60.0f * 1000.0f / (now - lastPrint);
    Serial.printf("%lu %.3f %.2f %s %s %.1f\n", (unsigned long)p, p / PULSES_PER_L, lpm, valveOpen ? "OPEN" : "CLOSED",
                  pumpOn ? "P:ON" : "P:OFF", distCm);
    lastCount = p;
    lastPrint = now;
  }
}
