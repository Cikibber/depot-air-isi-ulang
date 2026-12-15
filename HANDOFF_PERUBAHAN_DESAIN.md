# Handoff: Perubahan Desain Hardware (berlaku mulai sekarang)

> **Pembaruan 2026-12-15:** pompa kembali memakai PID dengan PWM (Kp 3, Ki 0,05, Kd 0, setpoint 60 %). Bagian histeresis ON/OFF di dokumen ini tidak berlaku lagi; lihat `DASHBOARD_SPEC.md` dan `firmware/TESTING.md`.

Dokumen ini **menggantikan** bagian yang bertentangan di `FIRMWARE_SPEC.md` dan `DASHBOARD_SPEC.md`. Bagian lain di kedua spesifikasi tetap berlaku. Jika ada konflik, dokumen ini yang menang.

## Ringkasan perubahan

| Aspek | Sebelumnya | Sekarang |
|---|---|---|
| Pompa | Modul MOSFET, PWM, dikendalikan PID | **Tetap modul MOSFET di GPIO32 (sesuai wiring final), tetapi hanya ON/OFF**: tanpa pengaturan kecepatan, tanpa PID |
| Kontrol level | PID ke setpoint | **Aturan histeresis** dari jarak HC-SR04: pompa nyala di bawah batas bawah, mati di atas batas atas |
| pH dan TDS | Interlock distribusi, perlu kalibrasi | **Monitoring saja**, belum dikalibrasi. Tidak dipakai untuk menahan distribusi (bisa diaktifkan lewat flag) |
| Flow sensor | Belum dikalibrasi | **Sudah dikalibrasi: 190 pulsa per liter** (diuji dengan botol 600 mL) |
| Valve | Relay, pin IN | Relay channel **K2**, **IN2 ← GPIO33**, **aktif LOW**, kontak NO |

## 1. Hardware final

| Fungsi | Perangkat | Pin ESP32 | Catatan |
|---|---|---|---|
| Level | HC-SR04 | TRIG GPIO25, ECHO GPIO26 (pembagi 1k/2k) | Dipakai untuk aturan ON/OFF pompa |
| TDS | Gravity TDS | GPIO35 (langsung), VCC 3V3 | Monitoring, belum dikalibrasi |
| pH | PH-4502C | GPIO36/VP (pembagi 4,7k/10k, V_po = V_adc × 1,47), V+ 5V | Monitoring, belum dikalibrasi |
| Flow | YF-S201 | GPIO27 (pembagi 4,7k/10k), interrupt RISING | **190 pulsa/L** |
| Pompa | Modul MOSFET (PWM/sinyal, GND sinyal, VIN+ 12V, VIN− GND, OUT+/OUT− ke pompa) | **GPIO32** | **Aktif HIGH**: HIGH = ON, LOW = OFF. Dipakai ON/OFF saja (`digitalWrite`, atau LEDC duty 0%/100%). Dioda 1N4007 paralel pompa |
| Valve | Relay, pin IN (fisik: channel **K2**, **IN2**) | **GPIO33** | Aktif LOW: LOW = OPEN, HIGH = CLOSED, kontak NO |
| LCD 16x2 I2C | | SDA GPIO16, SCL GPIO17 | Alamat 0x27 atau 0x3F (cek dengan scanner) |
| RFID RC522 | | SCK18, MISO19, MOSI23, SS21, RST22, daya 3V3 | UID kartu diisi setelah tes |
| Tombol STOP | | GPIO13, INPUT_PULLUP, aktif LOW | Bila sudah dipasang |

Pin dan rangkaian mengikuti gambar wiring final (`docs/wiring-final.png`) persis. Catatan modul relay valve yang terpasang: 4 channel CW-022, relay **SRD-12VDC** (kumparan 12V), hanya channel K2 yang dipakai. Header kanan 2 pin: jumper dicabut, JD-VCC ke 12V. Header bawah: VCC ke 3V3, GND ke rail GND. Valve disuplai 12V lewat COM2/NO2, dengan dioda 1N4007 paralel valve. Daya 12V hanya ke modul MOSFET dan relay/valve, tidak disatukan dengan rail 5V atau 3V3.

**Urutan boot wajib** supaya pompa dan valve tidak sempat menyala saat ESP32 dinyalakan:
- Pompa (aktif HIGH): `digitalWrite(32, LOW)` **sebelum** `pinMode(32, OUTPUT)`. Bila pompa masih sempat berputar saat boot, tambahkan resistor 10 kΩ dari GPIO32 ke GND.
- Valve (aktif LOW): `digitalWrite(33, HIGH)` **sebelum** `pinMode(33, OUTPUT)`.

## 2. Logika kontrol baru

### 2.1 Level dan pompa (histeresis)

- Baca jarak HC-SR04 setiap 200 ms, ambil median 5 bacaan. Bacaan tidak valid (timeout) tidak dipakai.
- Geometri tangki olahan: **tinggi dalam H = 20 cm**. Sensor HC-SR04 dipasang di tutup, menghadap ke bawah.
- **D_kosong** = jarak muka sensor ke dasar tangki. Nilai awal **21 cm** (sensor sekitar 1 cm di atas bibir tangki), `// TODO verifikasi dengan test_level saat tangki kosong`. Semua ambang di bawah dihitung dari D_kosong dan H, jadi bila D_kosong hasil ukur berbeda, ambang dihitung ulang dengan rumus yang sama.
- Rumus: **tinggi air = D_kosong − jarak**, dan **jarak ambang = D_kosong − (persen × H)**.

| Konstanta `config.h` | Arti | Persen tinggi air | Tinggi air | Jarak (D_kosong = 21) |
|---|---|---|---|---|
| `TANK_EMPTY_CM` | Jarak saat tangki kosong | 0% | 0 cm | **21** |
| `TANK_FULL_CM` | Jarak saat tangki 100% | 100% | 20 cm | **1** (hanya untuk menghitung persen) |
| `JARAK_PENUH_DARURAT_CM` | Pompa dipaksa mati di semua mode | 80% | 16 cm | **5** |
| `JARAK_POMPA_MATI_CM` | Pompa mati (tangki cukup) | 70% | 14 cm | **7** |
| `JARAK_POMPA_NYALA_CM` | Pompa nyala (perlu diisi) | 45% | 9 cm | **12** |
| `JARAK_MIN_JUAL_CM` | Batas valve boleh buka | 25% | 5 cm | **16** |

- Aturan tambahan: `JARAK_PENUH_DARURAT_CM` tidak boleh di bawah 5 cm (batas akurasi HC-SR04 dan supaya air tidak mengenai sensor), dan selisih `JARAK_POMPA_NYALA_CM` − `JARAK_POMPA_MATI_CM` minimal 3 cm. Validasi keduanya di firmware dan di RPC `setLevelThresholds`.
- Level persen untuk dashboard: `level_pct = (TANK_EMPTY_CM − jarak) / (TANK_EMPTY_CM − TANK_FULL_CM) × 100`, dibatasi 0 sampai 100.
- Penampang tangki diperkirakan sekitar 450 cm², jadi 1 cm tinggi air ≈ 0,45 L. Selisih histeresis 5 cm ≈ 2,25 L (sekitar 3 transaksi 600 mL).
- Aturan (mode AUTO, `run_state = RUNNING`):
  - jarak ≥ `JARAK_POMPA_NYALA_CM` → pompa **ON**
  - jarak ≤ `JARAK_POMPA_MATI_CM` → pompa **OFF**
  - di antara keduanya → pertahankan keadaan pompa
- Pengaman:
  - Sensor level gagal 5 kali berturut-turut → pompa OFF, valve CLOSED, `FAULT`, alarm `LEVEL_SENSOR_FAIL`.
  - Pompa ON lebih dari `POMPA_MAKS_DETIK` tanpa jarak berkurang minimal `POMPA_MIN_TURUN_CM` (1 cm) → pompa OFF, `FAULT`, alarm `PUMP_NO_RISE`. Nilai awal `POMPA_MAKS_DETIK = 120` (`// TODO`: ukur waktu pompa menaikkan air dari ambang NYALA ke MATI, lalu isi dua kali waktu itu).
  - Jarak ≤ `JARAK_PENUH_DARURAT_CM` (sedikit di bawah `JARAK_POMPA_MATI_CM`) → pompa OFF di semua mode, alarm `LEVEL_FULL`.
  - Jeda minimal `POMPA_JEDA_MS` (contoh 3000 ms) antar perubahan ON/OFF supaya relay tidak berkedip.
- Mode MANUAL: pompa mengikuti perintah `manualPump` (ON/OFF), tetapi pengaman di atas tetap berlaku.

### 2.2 Distribusi dan transaksi

- Volume dari flow: `volume_L = pulsa / 190.0`. Debit dari jumlah pulsa per detik.
- Valve boleh OPEN bila: tidak ada fault, jarak ≤ `JARAK_MIN_JUAL_CM` (tinggi air ≥ 5 cm), dan (bila RFID terpasang) kartu pelanggan sah dengan saldo cukup.
- Valve CLOSED bila: volume target tercapai, saldo habis, STOP, fault, level di bawah batas jual, atau valve terbuka tanpa pulsa flow selama 10 s setelah jeda 5 s (`FLOW_NONE`).
- Batas waktu buka valve sebagai pengaman: `VALVE_MAKS_MS` (contoh 60000).
- Saldo dipotong sesuai volume terukur flow.

### 2.3 pH dan TDS (monitoring)

- Baca dan kirim nilai mentah: `tds_mgl` (rumus Gravity TDS, suhu tetap 25 °C, `TDS_K = 1.0`), `ph_v` (V_po dalam volt), dan `ph` dengan `PH_SLOPE`/`PH_OFFSET` bawaan (`// TODO kalibrasi`).
- Atribut `quality_calibrated = false`.
- `QUALITY_INTERLOCK` di `config.h`, bawaan **0**: TDS dan pH **tidak** menahan distribusi. Bila diubah ke 1, aturan ambang dari `DASHBOARD_SPEC.md` (TDS ≤ 250 buka, ≥ 300 tutup; pH 6,8–8,2 buka, < 6,5 atau > 8,5 tutup) berlaku.

## 3. Perubahan kontrak data

Ubah `src/contract.ts` (dashboard) dan `include/contract.h` (firmware) bersamaan.

### Dihapus

- Telemetri: `setpoint_pct`, `pid_out_pct`, `pwm_pct`
- Atribut: `kp`, `ki`, `kd`
- RPC: `setSetpoint`, `setPid`, `manualPump` versi PWM
- Halaman dashboard **Analisis respons PID**

### Ditambah atau diubah

| Jenis | Key | Keterangan |
|---|---|---|
| Telemetri | `level_cm` | Jarak sensor ke permukaan air |
| Telemetri | `level_pct` | Hanya bila `TANK_EMPTY_CM` dan `TANK_FULL_CM` diisi; bila tidak, jangan dikirim |
| Telemetri | `pump_cmd` | `ON` / `OFF` (tetap) |
| Telemetri | `ph_v` | Tegangan pH mentah, untuk kalibrasi nanti |
| Telemetri | `volume_tx_l` | Volume transaksi berjalan |
| Atribut | `pump_on_cm`, `pump_off_cm` | Batas histeresis aktif |
| Atribut | `flow_pulses_per_l` | 190 |
| Atribut | `quality_calibrated`, `quality_interlock` | `false`, `false` |
| RPC | `setLevelThresholds` `{ on_cm, off_cm }` | Ditolak bila `on_cm ≤ off_cm` atau di luar rentang wajar (mis. 2–200 cm) |
| RPC | `manualPump` `{ on: bool }` | Hanya di mode MANUAL; ditolak bila fault atau level penuh |

RPC lain (`stop`, `start`, `setMode`, `setTariff`, `setTargetVolume`, `topUp`, `resetFault`) tetap sama.

## 4. Perubahan dashboard

- **Kartu level**: tampilkan `level_cm` (dan `level_pct` bila ada) dengan penanda dua garis batas: "Pompa nyala" dan "Pompa mati".
- **Grafik level**: ganti "Level vs setpoint" menjadi **"Level dan status pompa"**: garis level (cm atau %), dua garis batas histeresis, dan pita atau garis langkah ON/OFF pompa di grafik terpisah di bawahnya (satu sumbu per grafik).
- **Hapus** grafik PWM pompa, input Kp/Ki/Kd, slider setpoint, dan halaman Analisis respons PID.
- **Panel kontrol**: ganti slider setpoint dengan dua input **batas nyala** dan **batas mati** (cm) plus tombol kirim (`setLevelThresholds`). Mode manual: tombol **Pompa ON / Pompa OFF**.
- **Kartu TDS dan pH**: tampilkan nilai dengan label jelas **"Monitoring, belum dikalibrasi"**. Badge ambang hanya informasi, dan status distribusi tidak bergantung padanya selama `quality_interlock = false`.
- **Kartu debit dan transaksi**: tetap, volume dihitung dari 190 pulsa/L.
- **Simulator mock**: ganti model PID dengan aturan histeresis yang sama, pompa ON menaikkan level dengan laju tetap.
- Perbarui `DASHBOARD_SPEC.md` dan README sesuai perubahan ini.

## 5. Sketch tes per komponen

Tetap buat di `test_sketches/` dengan pin di atas:

- `test_level`: cetak jarak (median 5) tiap 200 ms, untuk menentukan `JARAK_POMPA_NYALA_CM` dan `JARAK_POMPA_MATI_CM` di tangki.
- `test_pump`: perintah `1` ON / `0` OFF lewat Serial di GPIO32 (aktif HIGH, lewat modul MOSFET).
- `test_valve_flow`: buka valve sampai volume target (190 pulsa/L), cetak pulsa, volume, dan debit.
- `test_ph_tds`: cetak tegangan mentah dan nilai pH/TDS bawaan.
- `test_lcd`: scanner I2C lalu tulisan uji.
- `test_rfid`: versi chip dan UID kartu.

## 6. Yang perlu dikonfirmasi ke pengguna sebelum diimplementasikan

Pin sudah final sesuai gambar wiring; jangan memindah pin. Yang masih perlu ditanyakan:

1. Apakah tombol STOP, LCD, dan RFID sudah terpasang (atur flag `hw`).
2. Hasil ukur **D_kosong** dari `test_level`. Sampai ada hasil ukur, pakai nilai awal 21 cm dan ambang di bagian 2.1.

Tanyakan hal nomor 1 dulu. Ambang level sudah ditetapkan di bagian 2.1; jangan diubah tanpa hasil ukur.
