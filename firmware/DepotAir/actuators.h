// Aktuator: pompa (modul MOSFET GPIO32, aktif HIGH, ON/OFF) dan valve (relay K2 GPIO33, aktif LOW).
#pragma once

/** Dipanggil PALING AWAL di setup(): pompa OFF, valve CLOSED sebelum pin jadi OUTPUT. */
void actuatorsBegin();
void pumpSet(bool on);
void valveSet(bool open);
