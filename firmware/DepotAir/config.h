// Konfigurasi firmware: fitur, flag perangkat keras, pin (persis docs/wiring-final.png), kalibrasi, waktu.
// Ambang proses (jarak level, batas waktu pompa/valve, 125 pulsa/L) ada di contract.h, dibuat dari
// src/contract.ts. Ubah di sana lalu jalankan `npm run gen:contract` supaya dashboard dan firmware sama.
#pragma once
#include "contract.h"

// ===================== Fitur =====================
#ifndef ENABLE_NETWORK
#define ENABLE_NETWORK 1      // 0 = uji lokal tanpa WiFi/MQTT (perintah lewat Serial Monitor)
#endif
#ifndef SERIAL_PLOT
#define SERIAL_PLOT 0         // 1 = cetak "level setpoint pid_out pwm" tiap 200 ms untuk Serial Plotter
#endif
#define FW_VERSION "0.6.0"

// ===================== Flag perangkat keras (atribut hw) =====================
// Selama 0, kode perangkat itu tidak pernah menyentuh pinnya.
#ifndef HW_VALVE
#define HW_VALVE    1   // Valve: relay K2, IN2 <- GPIO33, aktif LOW
#endif
#ifndef HW_RFID
#define HW_RFID     1   // RFID RC522, SPI GPIO18/19/23/21/22
#endif
#ifndef HW_LCD
#define HW_LCD      1   // LCD I2C 16x2, GPIO16/17
#endif
#ifndef HW_STOP_BTN
#define HW_STOP_BTN 0   // Tombol STOP GPIO13 (tidak dipakai)
#endif

// TDS dan pH: 0 = monitoring saja, tidak menahan distribusi (HANDOFF 2.3).
// 1 = ambang Tabel 1 (TDS <= 250 buka, >= 300 tutup; pH 6,8-8,2 buka, < 6,5 / > 8,5 tutup) berlaku.
#define QUALITY_INTERLOCK  0
#define QUALITY_CALIBRATED 0   // TODO kalibrasi pH/TDS, lalu ubah ke 1

// ===================== Pin =====================
#define PIN_TDS        35  // ADC1, langsung (tanpa pembagi)
#define PIN_PH         36  // VP, ADC1, pembagi 4,7k seri / 10k ke GND
#define PIN_FLOW       27  // pulsa, pembagi 4,7k seri / 10k ke GND, interrupt RISING
#define PIN_US_TRIG    25  // HC-SR04 TRIG, langsung
#define PIN_US_ECHO    26  // HC-SR04 ECHO, pembagi 1k seri / 2k ke GND
#define PIN_PUMP       32  // modul MOSFET pompa 12 V, aktif HIGH, PWM LEDC
#define PIN_VALVE      33  // relay valve K2 (IN2), aktif LOW (LOW = OPEN), kontak NO
#define PIN_STOP_BTN   13  // INPUT_PULLUP, aktif LOW
#define PIN_LCD_SDA    16
#define PIN_LCD_SCL    17
#define PIN_RFID_SCK   18
#define PIN_RFID_MISO  19
#define PIN_RFID_MOSI  23
#define PIN_RFID_SS    21
#define PIN_RFID_RST   22

#define PUMP_ON_LEVEL      1   // HIGH (duty PWM = waktu HIGH)
#define VALVE_OPEN_LEVEL   0   // LOW
#define LCD_I2C_ADDR   0x27    // TODO: cek dengan test_lcd (0x27 atau 0x3F)

// ===================== Ambang level (HANDOFF 2.1, nilai dari contract.h) =====================
#define TANK_EMPTY_CM          contract::limits::level_emptyCm      // D_kosong 21 cm. TODO verifikasi (test_level)
#define TANK_FULL_CM           contract::limits::level_fullCm       // 1 cm (100 %)
#define JARAK_PENUH_DARURAT_CM contract::limits::level_emergencyCm  // 5 cm (80 %)
#define JARAK_PENUH_LEPAS_CM   contract::limits::level_fullClearCm  // 7 cm (70 %): alarm penuh hilang di atas ini
#define JARAK_MIN_JUAL_CM      contract::limits::level_minSellCm    // 16 cm (25 %)
#define POMPA_MAKS_DETIK       contract::limits::pump_noRiseWindowS // 120 s pada output >= 80 %. TODO: 2 x waktu naik 5 cm
#define POMPA_MIN_TURUN_CM     contract::limits::pump_noRiseMinDropCm
#define POMPA_JEDA_MS          contract::limits::pump_minSwitchMs
#define VALVE_MAKS_MS          contract::limits::valveMaxMs
#define FLOW_PULSES_PER_L      contract::limits::flowPulsesPerL     // 125 pulsa/L (kalibrasi terakhir di alat)

// ===================== PID pompa (nilai dari contract.h) =====================
#define SETPOINT_DEFAULT_PCT contract::limits::pid_setpointPct  // 60 % (9 cm), bawaan; bisa diubah lewat RPC
#define PWM_MIN_PCT          contract::limits::pid_pwmMinPct    // TODO kalibrasi: PWM terendah pompa mulai mengalir
#define PWM_FREQ_HZ          contract::limits::pid_pwmFreqHz
#define PWM_RES_BITS         10

// ===================== Sensor =====================
#define PH_DIVIDER_RATIO ((4.7f + 10.0f) / 10.0f)  // V_po = V_adc x 1,47
#define LEVEL_DIST_MIN_CM   2.0f   // batas bawah jarak wajar HC-SR04
#define LEVEL_DIST_MAX_CM 400.0f
#define US_TIMEOUT_US     30000UL  // timeout pulseIn 30 ms
#define TDS_K               1.0f   // TODO kalibrasi: faktor koreksi terhadap TDS meter
#define TDS_VMAX_MV      2400.0f   // di atas ini dianggap tidak valid (keluaran modul 0-2,3 V)
#define PH_SLOPE           -5.70f  // TODO kalibrasi: dari buffer pH 7 dan pH 4
#define PH_OFFSET          21.34f  // TODO kalibrasi
#define FLOW_MAX_LPM       30.0f   // di atas ini flow dianggap tidak valid (batas atas YF-S201)
#define ADC_SAMPLES        16      // rata-rata sampel analogReadMilliVolts

// ===================== Penjualan =====================
#define TARIFF_DEFAULT_RP   500
#define TARGET_VOLUME_DEFAULT_L 0.6f
// UID kartu operator (heksadesimal tanpa pemisah), dibaca dengan test_rfid.
#define OPERATOR_UIDS { "61784906" }
// Kartu pelanggan: UID -> nama. Saldo disimpan di NVS.
#define CUSTOMER_CARDS { { "0317FC99", "Pelanggan 1" } }

// ===================== Waktu =====================
#define CONTROL_PERIOD_MS     200
#define TELEMETRY_PERIOD_MS  5000
#define RECONNECT_PERIOD_MS  5000
#define STOP_DEBOUNCE_MS       50
#define NTP_SERVER   "pool.ntp.org"
#define NTP_SERVER2  "time.google.com"
#define TZ_OFFSET_S  (7 * 3600)  // WIB, hanya untuk tampilan LCD; ts MQTT memakai epoch UTC
