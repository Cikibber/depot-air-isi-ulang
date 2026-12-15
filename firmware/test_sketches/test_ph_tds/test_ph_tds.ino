/*
 * test_ph_tds: TDS Gravity (GPIO35, langsung) dan pH PH-4502C (GPIO36/VP, pembagi 4,7k/10k).
 * Serial Monitor 115200. Setiap 1 s: tds_mV tds_mgL | ph_adc_mV V_po pH.
 * Nilai pH/TDS memakai konstanta bawaan (belum dikalibrasi; HANDOFF 2.3: monitoring saja).
 * Untuk kalibrasi nanti: catat V_po di buffer pH 7 (V7) dan pH 4 (V4), lalu
 *   PH_SLOPE = (7 - 4) / (V7 - V4),  PH_OFFSET = 7 - PH_SLOPE * V7  -> DepotAir/config.h.
 */
#define PIN_TDS 35  // sama dengan DepotAir/config.h
#define PIN_PH 36
const float PH_DIVIDER_RATIO = (4.7f + 10.0f) / 10.0f;
const float PH_SLOPE = -5.70f, PH_OFFSET = 21.34f, TDS_K = 1.0f;  // sama dengan config.h

float readMv(uint8_t pin) {
  uint32_t sum = 0;
  for (int i = 0; i < 16; i++) sum += analogReadMilliVolts(pin);
  return sum / 16.0f;
}

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  analogSetPinAttenuation(PIN_TDS, ADC_11db);
  analogSetPinAttenuation(PIN_PH, ADC_11db);
  Serial.println("test_ph_tds: tds_mV tds_mgL | ph_adc_mV V_po pH");
}

void loop() {
  const float tdsMv = readMv(PIN_TDS), v = tdsMv / 1000.0f;
  const float tds = (133.42f * v * v * v - 255.86f * v * v + 857.39f * v) * 0.5f * TDS_K;
  const float phMv = readMv(PIN_PH), vpo = phMv / 1000.0f * PH_DIVIDER_RATIO;
  Serial.printf("%.0f %.0f | %.0f %.3f %.2f\n", tdsMv, tds, phMv, vpo, PH_SLOPE * vpo + PH_OFFSET);
  delay(1000);
}
