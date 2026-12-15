// Konversi sensor (FIRMWARE_SPEC 5.2). Murni, tanpa Arduino.
#pragma once
#include "config.h"

/** Rumus Gravity TDS, suhu tetap 25 C (koefisien kompensasi = 1), dikali TDS_K. mv = tegangan pin. */
inline float tdsFromMv(float mv) {
  const float v = mv / 1000.0f;
  return (133.42f * v * v * v - 255.86f * v * v + 857.39f * v) * 0.5f * TDS_K;
}

/** V_po (volt) dari tegangan pin ADC setelah pembagi 4,7k/10k: V_po = V_adc x 1,47. */
inline float phVoltFromMv(float mvAdc) { return mvAdc / 1000.0f * PH_DIVIDER_RATIO; }

/** pH dari V_po (volt), PH_SLOPE/PH_OFFSET bawaan sampai dikalibrasi. */
inline float phFromVolt(float vPo) { return PH_SLOPE * vPo + PH_OFFSET; }
