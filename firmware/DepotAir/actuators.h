// Aktuator: pompa (modul MOSFET GPIO32, aktif HIGH, PWM) dan valve (relay K2 GPIO33, aktif LOW).
#pragma once

/** Dipanggil PALING AWAL di setup(): pompa OFF, valve CLOSED sebelum pin jadi OUTPUT. */
void actuatorsBegin();
/** Duty PWM pompa 0..100 %; 0 = OFF. */
void pumpSetPwm(float pct);
void valveSet(bool open);
