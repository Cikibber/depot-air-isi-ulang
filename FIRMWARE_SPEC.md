# Spesifikasi Firmware ESP32: Depot Air Minum Isi Ulang

Firmware baru untuk ESP32 DevKit, ditulis dari awal. Firmware ini harus cocok dengan tiga hal:

1. **Wiring final** di `docs/wiring-final.png`, persis seperti tabel di bagian 2. Jangan memindah pin.
2. **Kontrak data** di `DASHBOARD_SPEC.md` bagian 4 (nama telemetri, atribut, kejadian, kode alarm, RPC). Firmware dan dashboard harus memakai nama yang sama persis.
3. **Aturan proses dari proposal** (Bab III, Tabel 1, Tabel 2), dirangkum di bagian 5.

Firmware ini menggantikan kode Arduino PID lama. Fungsi PID boleh ditulis ulang mengikuti bagian 5.3.

---

## 1. Tahapan

| Tahap | Isi | Hasil |
| --- | --- | --- |
| 1 | Sketch tes per komponen | Angka kalibrasi untuk `config.h` |
| 2 | Firmware kontrol lokal tanpa WiFi, keluaran Serial Plotter | PID level teruji di alat |
| 3 | Firmware lengkap dengan MQTT ke ThingsBoard | Data tampil di dashboard mode `thingsboard` |
| 4 | Valve, RFID, LCD, tombol STOP | Diaktifkan lewat flag `hw` saat sudah dipasang |

Tahap 2 dan 3 adalah satu program yang sama. WiFi dan MQTT bisa dimatikan lewat `config.h` (`ENABLE_NETWORK 0`).

---

## 2. Wiring final (wajib persis)

Sumber: `docs/wiring-final.png`.

| Perangkat | Kaki perangkat | Ke ESP32 / rail | Komponen di antaranya |
| --- | --- | --- | --- |
| **TDS (Gravity TDS)** | VCC | Rail 3V3 | |
| | GND | Rail GND | |
| | Sinyal (A) | **GPIO35** (ADC1) | Langsung, tanpa pembagi |
| **pH (PH-4502C)** | V+ | Rail 5V | |
| | G | Rail GND | |
| | Po | **GPIO36 / VP** (ADC1) | Pembagi: 4,7 kΩ seri dari Po ke pin, 10 kΩ dari pin ke GND |
| **Flow (YF-S201)** | Merah | Rail 5V | |
| | Hitam | Rail GND | |
| | Kuning (sinyal) | **GPIO27** | Pembagi: 4,7 kΩ seri dari sinyal ke pin, 10 kΩ dari pin ke GND |
| **Ultrasonik (HC-SR04)** | VCC | Rail 5V | |
| | TRIG | **GPIO25** | Langsung |
| | ECHO | **GPIO26** | Pembagi: 1 kΩ seri dari ECHO ke pin, 2 kΩ dari pin ke GND |
| | GND | Rail GND | |
| **Modul MOSFET (pompa 12 V)** | PWM (sinyal) | **GPIO32** | |
| | GND (sinyal) | Rail GND | |
| | VIN+ | Rail 12V | |
| | VIN− | Rail GND | |
| | OUT+ / OUT− | Pompa + / Pompa − | Dioda 1N4007 paralel pompa, katoda ke kutub + |

Rail daya: 5V dari pin VIN ESP32 (USB), 3V3 dari pin 3V3 ESP32, 12V dari adaptor (hanya ke modul MOSFET dan nanti valve). Semua GND disatukan di rail GND.

### Pin dicadangkan (belum dipasang, flag `hw` = false)

| Fungsi | Pin | Catatan |
| --- | --- | --- |
| Valve NC + relay (IN) | GPIO33 | Relay 5V |
| Tombol STOP | GPIO13 | Satu kaki ke pin, satu ke GND; `INPUT_PULLUP`, aktif LOW |
| LCD I2C | SDA GPIO16, SCL GPIO17 | LCD 5V |
| RFID RC522 | SCK GPIO18, MISO GPIO19, MOSI GPIO23, SDA/CS GPIO21, RST GPIO22 | RFID 3V3 |

Pin cadangan untuk sensor tambahan: analog GPIO34 atau GPIO39 (ADC1), pulsa atau digital GPIO14. **Tidak ada sensor kekeruhan** di wiring final.

### Konsekuensi pembagi tegangan di kode

- pH: `V_po = V_adc × (4,7 + 10) / 10 = V_adc × 1,47`. Kalibrasi pH memakai `V_po`.
- Flow: pulsa tetap dihitung apa adanya (hanya level tegangannya yang turun).
- ECHO: tidak ada perubahan perhitungan waktu.

Baca ADC dengan `analogReadMilliVolts()` (sudah dikalibrasi pabrik) dan rata-ratakan beberapa sampel. Semua pin analog memakai ADC1 supaya tetap bisa dibaca saat WiFi aktif.

---

## 3. Lingkungan dan struktur

- PlatformIO, board `esp32dev`, framework Arduino. Pastikan versi core ESP32 Arduino dan pakai API LEDC yang sesuai (core 3.x: `ledcAttach(pin, freq, res)`; core 2.x: `ledcSetup` + `ledcAttachPin`).
- Library: ArduinoJson (v7), PubSubClient (atau klien MQTT lain yang mendukung TLS), Preferences (NVS). Nanti di Tahap 4: MFRC522 dan LiquidCrystal_I2C.
- Logika murni (PID, interlock, histeresis kualitas, deteksi fault, validasi RPC) ditulis tanpa bergantung pada Arduino, supaya bisa diuji di komputer dengan `pio test -e native`.

```
firmware/
├─ platformio.ini            # env: esp32dev, native (tes), dan env per sketch tes
├─ include/
│  ├─ config.h               # pin, ambang, interval, konstanta kalibrasi, flag hw
│  ├─ contract.h             # nama key telemetri, atribut, alarm, RPC (sama dengan src/contract.ts)
│  └─ secrets.example.h      # WIFI_SSID, WIFI_PASS, TB_HOST, TB_TOKEN (secrets.h di .gitignore)
├─ src/
│  ├─ main.cpp
│  ├─ sensors/               # level, tds, ph, flow
│  ├─ control/               # pid, interlock, state machine, quality
│  ├─ actuators/             # pompa (LEDC), valve (Tahap 4)
│  └─ net/                   # wifi, mqtt, telemetry, rpc, waktu (NTP)
├─ test_sketches/            # Tahap 1, satu folder per komponen
├─ test/                     # tes unit native (Unity)
└─ TESTING.md                # panduan uji di alat, untuk tim
```

---

## 4. Tahap 1: sketch tes per komponen

Setiap sketch berdiri sendiri, mencetak hasil ke Serial Monitor (115200), dan punya komentar langkah uji di bagian atas.

| Sketch | Yang diuji | Angka yang dicari |
| --- | --- | --- |
| `test_level` | Jarak HC-SR04 setiap 200 ms, median 5 bacaan | `TANK_EMPTY_CM` (jarak saat kosong), `TANK_FULL_CM` (jarak saat 100%) |
| `test_tds` | Tegangan GPIO35 dan nilai TDS (rumus Gravity TDS, suhu tetap 25 °C) | Faktor koreksi `TDS_K` bila dibandingkan TDS meter |
| `test_ph` | Tegangan GPIO36, `V_po` (× 1,47), dan pH | `PH_SLOPE`, `PH_OFFSET` dari buffer pH 7 dan pH 4 |
| `test_flow` | Pulsa GPIO27 via interrupt, total pulsa, L/menit | `FLOW_PULSES_PER_L` dengan menampung tepat 1 L |
| `test_pump` | PWM GPIO32 1 kHz, naik 0 sampai 100% per 5% setiap 3 detik, dan perintah lewat Serial | `PWM_MIN_PCT`: PWM terendah pompa mulai mengalir (proposal menebak 35%) |

`TESTING.md` menjelaskan cara menjalankan setiap sketch, cara mengisi angka ke `config.h`, dan hasil yang wajar. Firmware **tidak boleh mengarang angka kalibrasi**. Isi nilai bawaan dengan komentar `// TODO kalibrasi`.

---

## 5. Perilaku firmware utama

### 5.1 Siklus

- Loop kontrol setiap **200 ms** di core 1: baca sensor, cek validitas, cek interlock, hitung PID, atur pompa (dan valve di Tahap 4).
- Jaringan (WiFi, TLS, MQTT, telemetri, RPC) di task FreeRTOS terpisah di core 0. **Koneksi yang lambat atau putus tidak boleh menahan loop kontrol.** Reconnect dicoba berkala (mis. tiap 5 s), tidak memblokir.
- Telemetri setiap 5 s. Atribut klien saat boot dan setiap kali berubah. Kejadian (`tx_event`, `alarm_event`, `cmd_log`) dikirim saat terjadi.
- Waktu dari NTP untuk timestamp dan pemeriksaan `expires_at`.
- Opsi `SERIAL_PLOT 1`: cetak `level setpoint pid_out pwm` setiap 200 ms untuk Serial Plotter saat penyetelan.

### 5.2 Sensor

- **Level (%)** = `(TANK_EMPTY_CM − jarak) / (TANK_EMPTY_CM − TANK_FULL_CM) × 100`, dibatasi 0 sampai 100. Rata-rata bergerak 5 bacaan terakhir yang valid. Bacaan tidak valid: timeout `pulseIn` (mis. 30 ms) atau jarak di luar rentang wajar. **5 kali gagal berturut-turut → `LEVEL_SENSOR_FAIL`.**
- **TDS (mg/L)**: rumus Gravity TDS dengan kompensasi suhu tetap 25 °C (tidak ada sensor suhu), dikali `TDS_K`. Tidak valid bila tegangan di luar rentang modul.
- **pH** = `PH_SLOPE × V_po + PH_OFFSET`. Tidak valid bila di luar 0 sampai 14.
- **Flow (L/menit)** dari jumlah pulsa per interval dibagi `FLOW_PULSES_PER_L`. Volume transaksi dari akumulasi pulsa. Flow 0 saat valve tertutup adalah normal.

### 5.3 PID level (proposal 3.3)

- `e = SP − PV`, dihitung setiap 200 ms.
- **Derivatif dari perubahan level terukur**, bukan dari error: `D = −Kd × (PV − PV_sebelumnya) / dt`.
- Output `U` dibatasi 0 sampai 100%.
- **Anti-windup bersyarat**: integral tidak ditambah selama output jenuh di 0% atau 100%.
- **Pemetaan ke PWM**: `U < 2%` → pompa OFF (PWM 0); selain itu `PWM = PWM_MIN_PCT + U × (100 − PWM_MIN_PCT) / 100`. Nilai bawaan `PWM_MIN_PCT = 35`.
- **Integral dikosongkan** saat fault, reset fault, STOP, perubahan Kp/Ki/Kd, dan saat pompa dimatikan karena level ≥ 90%.
- Parameter awal: **Kp = 3, Ki = 0,05, Kd = 0** (satuan % output per % level). Jangan memakai Kp = 18,6 dari laporan simulasi; satuan dan modelnya berbeda.
- Setpoint 20 sampai 80%, nilai awal 60%. Kp, Ki, Kd, dan setpoint disimpan di NVS.

### 5.4 Interlock (prioritas tertinggi, tidak bisa dilewati perintah manual atau PID)

| Kondisi | Tindakan | Alarm |
| --- | --- | --- |
| Level ≥ 90% | Pompa OFF (AUTO dan MANUAL) | `LEVEL_FULL` |
| Sensor level gagal 5 kali | Pompa OFF, valve CLOSED, `run_state = FAULT` | `LEVEL_SENSOR_FAIL` |
| Output PID > 80% selama 60 s tetapi level naik < 3% | Pompa OFF, `FAULT` | `PUMP_NO_RISE` |
| STOP (tombol atau RPC) | Pompa OFF, valve CLOSED, `run_state = STOPPED` | `STOP_PRESSED` |
| TDS ≥ 300 | Distribusi ditahan, valve CLOSED | `TDS_HIGH` |
| pH < 6,5 atau > 8,5 | Distribusi ditahan, valve CLOSED | `PH_OUT` |
| TDS, pH, atau flow tidak valid | Distribusi ditahan, valve CLOSED | `SENSOR_INVALID` |
| Tangki penuh tetapi kualitas belum lolos | Distribusi ditahan | `QUALITY_NOT_READY` |

FAULT hanya hilang lewat `resetFault` setelah penyebabnya tidak ada lagi. Angka 60 s dan 3% ada di `config.h`.

### 5.5 Status distribusi (`dist_status`)

Dihitung ESP32 dengan histeresis (proposal Tabel 1 dan Tabel 2):

- **SIAP**: tidak ada fault, level ≥ 30%, TDS ≤ 250, pH 6,8 sampai 8,2, semua sensor valid.
- **DITAHAN**: salah satu batas tutup tercapai (TDS ≥ 300, pH < 6,5 atau > 8,5, level ≤ 20%, sensor tidak valid, fault, STOP). `dist_reason` berisi alasan singkat.
- Di antara batas buka dan batas tutup, status sebelumnya dipertahankan. Status DITAHAN baru kembali SIAP setelah nilai masuk lagi ke batas buka.
- **BERJALAN**: hanya di Tahap 4, saat transaksi aktif dan valve OPEN.

Selama `hw.valve = false`, `valve_cmd` selalu `CLOSED` dan `dist_status` hanya SIAP atau DITAHAN.

### 5.6 Mode dan boot

- Saat boot: pompa OFF (pin PWM di-set LOW secepat mungkin di `setup()`), valve CLOSED, `run_state = STOPPED`, mode dari NVS (bawaan AUTO). Sistem tidak langsung mengisi tangki; harus menerima `start`.
- **AUTO**: PID mengatur pompa. **MANUAL**: pompa mengikuti `manualPump`; interlock tetap berlaku.

### 5.7 Otorisasi sementara selama RFID belum terpasang

Proposal mensyaratkan sesi operator RFID untuk perintah yang mengubah operasi atau saldo. Karena RFID belum terpasang:

- Bila `hw.rfid = false`: perintah dari dashboard **dianggap sah** (otorisasi dari akun operator ThingsBoard), dan firmware mengirim `op_session_s = -1` sebagai tanda "sesi RFID tidak dipakai".
- Bila `hw.rfid = true`: perintah selain `stop` ditolak dengan alasan "Tidak ada sesi operator" kecuali ada sesi aktif (5 menit setelah kartu operator ditempel). `op_session_s` berisi sisa detik.
- `stop` selalu diterima.

### 5.8 RPC

- Subscribe topik permintaan RPC perangkat, jawab ke topik respons dengan id yang sama. Cek nama topik di dokumentasi ThingsBoard terbaru.
- Jawaban selalu `{ "ok": bool, "reason": "...", "applied": {...} }`, termasuk untuk method tak dikenal.
- Tolak perintah dengan `expires_at` yang sudah lewat, dan perintah dengan `cmd_id` yang sudah pernah diproses (simpan 16 `cmd_id` terakhir).
- Validasi method, params, dan interlock persis seperti tabel `DASHBOARD_SPEC.md` 4.5.
- Setiap perintah yang diproses dicatat sebagai `cmd_log`.
- Setelah perubahan diterapkan, kirim ulang atribut klien yang berubah supaya dashboard memperbarui nilainya.
- Perintah tidak diproses saat MQTT terputus (tidak ada antrean).

### 5.9 Tahap 4 (setelah perangkat dipasang)

- Valve via relay GPIO33, tombol STOP GPIO13 (debounce, aktif LOW), LCD I2C 16x2 (status, level, alarm, saldo), RFID RC522 (UID operator di firmware, pelanggan dan saldo di NVS).
- Transaksi sesuai proposal: cek saldo ≥ volume target × tarif, level ≥ 30%, kualitas lolos, tidak ada fault; valve OPEN sampai volume target, saldo habis, atau syarat henti; potong saldo sesuai volume terukur; kirim `tx_event`. `FLOW_NONE` bila tidak ada aliran 10 s setelah jeda 5 s.
- Transaksi yang selesai saat MQTT putus disimpan sementara (antrean terbatas) dan dikirim setelah tersambung.
- Kode untuk Tahap 4 boleh disiapkan sekarang, tetapi semuanya dikunci oleh flag `hw` di `config.h` dan tidak menyentuh pin cadangan selama flag bernilai `false`.

---

## 6. Kriteria selesai (yang bisa dicek tanpa alat)

- [ ] `pio run -e esp32dev` berhasil tanpa warning penting; setiap sketch tes juga berhasil dikompilasi.
- [ ] `pio test -e native` lulus untuk: PID (derivatif dari PV, anti-windup, pemetaan PWM 35 sampai 100, < 2% OFF), interlock (90%, sensor gagal 5 kali, `PUMP_NO_RISE`), histeresis `dist_status`, validasi RPC (rentang, `expires_at`, `cmd_id` ganda, otorisasi `hw.rfid`).
- [ ] Pin di `config.h` sama persis dengan bagian 2; tidak ada pin cadangan yang dipakai saat flag `hw` bernilai `false`.
- [ ] Nama key di `contract.h` sama persis dengan `src/contract.ts` di dashboard (sediakan tes atau skrip pemeriksa sederhana).
- [ ] `TESTING.md` berisi langkah uji Tahap 1 dan 2 di alat, termasuk skenario proposal: setpoint 40% ke 70%, gangguan level turun, sensor level dicabut, pompa jalan tanpa air.
- [ ] `secrets.h` tidak ikut di-commit.
