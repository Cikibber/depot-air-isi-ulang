// Penyimpanan NVS (Preferences): mode, batas nyala/mati pompa, tarif, volume target, saldo kartu.
#pragma once
#include "process.h"

/** Muat setelan dan kartu ke Process (kartu bawaan dari CUSTOMER_CARDS bila NVS kosong). */
void storageLoad(Process& p);
/** Simpan bagian yang berubah (mask = bit Process::CH_*). */
void storageSave(const Process& p, uint32_t mask);
