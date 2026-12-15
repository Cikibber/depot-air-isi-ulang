/*
 * test_level: HC-SR04 (TRIG GPIO25, ECHO GPIO26 lewat pembagi 1k/2k). Buka di Arduino IDE, upload,
 * Serial Monitor 115200.
 * Langkah uji:
 *  1. Kosongkan tangki olahan. Catat "median_cm" yang stabil = D_kosong.
 *     Bila bukan 21 cm, ubah level.emptyCm di src/contract.ts lalu `npm run gen:contract`
 *     (semua ambang dihitung ulang: darurat 80 %, mati 70 %, nyala 45 %, min. jual 25 %).
 *  2. Isi air perlahan; median harus turun sekitar 1 cm per 1 cm kenaikan air.
 * Setiap 200 ms satu bacaan; median dari 5 bacaan valid terakhir dicetak.
 */
#include <algorithm>

#define PIN_US_TRIG 25  // sama dengan DepotAir/config.h
#define PIN_US_ECHO 26
const float TANK_EMPTY_CM = 21.0f;  // nilai awal D_kosong (HANDOFF 2.1)
const float TANK_FULL_CM = 1.0f;

static float readCm() {
  digitalWrite(PIN_US_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(PIN_US_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_US_TRIG, LOW);
  const unsigned long us = pulseIn(PIN_US_ECHO, HIGH, 30000UL);
  if (us == 0) return NAN;  // timeout
  const float cm = us * 0.0343f / 2.0f;
  return (cm < 2.0f || cm > 400.0f) ? NAN : cm;
}

static float buf[5];
static int n = 0, fails = 0;

void setup() {
  Serial.begin(115200);
  pinMode(PIN_US_TRIG, OUTPUT);
  pinMode(PIN_US_ECHO, INPUT);
  Serial.println("test_level: raw_cm median_cm level_pct gagal_berturut");
}

void loop() {
  const float cm = readCm();
  if (isnan(cm)) fails++;
  else { fails = 0; buf[n % 5] = cm; n++; }
  const int k = std::min(n, 5);
  float s[5];
  std::copy(buf, buf + k, s);
  std::sort(s, s + k);
  const float med = k ? s[k / 2] : NAN;
  const float lvl = (TANK_EMPTY_CM - med) / (TANK_EMPTY_CM - TANK_FULL_CM) * 100.0f;
  Serial.printf("%.1f %.1f %.1f %d\n", cm, med, constrain(lvl, 0.0f, 100.0f), fails);
  delay(200);
}
