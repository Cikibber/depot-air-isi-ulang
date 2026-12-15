#include "actuators.h"

#include <Arduino.h>

#include "config.h"

static_assert(PUMP_ON_LEVEL == 1, "PWM pompa mengandaikan modul MOSFET aktif HIGH");

void actuatorsBegin() {
  // Urutan boot wajib (HANDOFF 1): level OFF ditulis dulu, baru pinMode OUTPUT.
  digitalWrite(PIN_PUMP, LOW);
  pinMode(PIN_PUMP, OUTPUT);
  ledcAttach(PIN_PUMP, static_cast<uint32_t>(PWM_FREQ_HZ), PWM_RES_BITS);  // core ESP32 3.x
  ledcWrite(PIN_PUMP, 0);
#if HW_VALVE
  digitalWrite(PIN_VALVE, VALVE_OPEN_LEVEL ? LOW : HIGH);  // HIGH = CLOSED
  pinMode(PIN_VALVE, OUTPUT);
#endif
}

void pumpSetPwm(float pct) {
  constexpr uint32_t DUTY_MAX = (1u << PWM_RES_BITS) - 1;
  ledcWrite(PIN_PUMP, static_cast<uint32_t>(lroundf(constrain(pct, 0.0f, 100.0f) / 100.0f * DUTY_MAX)));
}

void valveSet(bool open) {
#if HW_VALVE
  digitalWrite(PIN_VALVE, open == (VALVE_OPEN_LEVEL != 0) ? HIGH : LOW);
#else
  (void)open;  // GPIO33 tidak disentuh selama valve belum terpasang
#endif
}
