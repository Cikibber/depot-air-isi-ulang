#include "actuators.h"

#include <Arduino.h>

#include "config.h"

void actuatorsBegin() {
  // Urutan boot wajib (HANDOFF 1): level OFF ditulis dulu, baru pinMode OUTPUT.
  digitalWrite(PIN_PUMP, PUMP_ON_LEVEL ? LOW : HIGH);
  pinMode(PIN_PUMP, OUTPUT);
#if HW_VALVE
  digitalWrite(PIN_VALVE, VALVE_OPEN_LEVEL ? LOW : HIGH);  // HIGH = CLOSED
  pinMode(PIN_VALVE, OUTPUT);
#endif
}

void pumpSet(bool on) { digitalWrite(PIN_PUMP, on == (PUMP_ON_LEVEL != 0) ? HIGH : LOW); }

void valveSet(bool open) {
#if HW_VALVE
  digitalWrite(PIN_VALVE, open == (VALVE_OPEN_LEVEL != 0) ? HIGH : LOW);
#else
  (void)open;  // GPIO33 tidak disentuh selama valve belum terpasang
#endif
}
