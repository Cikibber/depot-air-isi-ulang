// Pembacaan sensor (level, TDS, pH, flow). Dipanggil hanya dari task kontrol.
#pragma once
#include "process.h"

void sensorsBegin();
/** Satu cuplikan untuk Process::tick (dt = periode kontrol dalam detik). */
SensorInput sensorsRead(float dt);
