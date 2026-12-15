# Panduan uji firmware di alat (Arduino IDE)

Desain sekarang mengikuti `HANDOFF_PERUBAHAN_DESAIN.md`:

- Pompa diatur PID level lewat PWM (GPIO32, 1 kHz) ke modul MOSFET. Kp 3, Ki 0,05, Kd 0, setpoint bawaan 60 % (jarak 9 cm).
- U PID (0..100 %) dipetakan ke PWM 35..100 %; U < 2 % berarti pompa OFF. Parameter ada di `LIMITS.pid` (`src/contract.ts`).
  TODO: ukur PWM terendah saat pompa mulai mengalir, lalu isi `pwmMinPct` (sekarang 35).
- Valve diisi lewat tombol **Isi galon** di dashboard.
- TDS dan pH hanya untuk monitoring, belum dikalibrasi.

Urutan uji:
1. Tes per komponen.
2. Firmware utama tanpa WiFi, lewat Serial Monitor.
3. Firmware utama dengan ThingsBoard.
4. Dashboard mode `thingsboard`.

Angka yang belum diukur ditandai `// TODO` di `DepotAir/config.h` dan `src/contract.ts`. Firmware tidak mengarang angka.

## Persiapan Arduino IDE (sekali saja)

1. **Board.** Tools > Board > esp32 > **ESP32 Dev Module**. Paket "esp32 by Espressif Systems" versi 3.x sudah terpasang.
2. **Port.** Tools > Port > **COM10**, atau port CP210x yang muncul saat ESP32 dicolok.
3. **Library.** Pasang lewat Sketch > Include Library > Manage Libraries:
   - **ArduinoJson** oleh Benoit Blanchon, versi 7.x.
   - **PubSubClient** oleh Nick O'Leary.
   - **LiquidCrystal I2C** oleh Frank de Brabander.
   - **MFRC522** oleh GithubCommunity. Hanya perlu bila RFID dipakai.

   Peringatan "may be incompatible ... avr" pada LiquidCrystal I2C boleh diabaikan.
4. **Upload.** Tombol panah (Upload). Bila muncul `Wrong boot mode detected` atau `Failed to connect`:
   - tahan tombol **BOOT** di ESP32 saat tulisan `Connecting....` muncul, lalu lepas;
   - atau pasang kapasitor 10 µF antara EN dan GND.
5. **Serial Monitor.** Tools > Serial Monitor, baud **115200**, akhiran baris **Both NL & CR**.
   Tutup Serial Monitor sebelum upload berikutnya; port yang sedang dibuka menyebabkan `Access is denied`.

Struktur folder (Arduino IDE membuka satu folder = satu sketch):

```
firmware/
  DepotAir/DepotAir.ino           firmware utama (semua .h/.cpp di folder yang sama)
  DepotAir/config.h               pin, flag perangkat, kalibrasi
  DepotAir/secrets.h              WiFi + token ThingsBoard (salin dari secrets.example.h, TIDAK di-commit)
  test_sketches/<nama>/<nama>.ino sketch tes per komponen
```

Wiring persis `docs/wiring-final.png`. Periksa sebelum menyalakan:

- **Pompa.** Modul MOSFET IN ← GPIO32, aktif HIGH. Dioda 1N4007 paralel pompa, katoda ke kutub +.
  Bila pompa sempat berputar saat ESP32 boot, pasang resistor 10 kΩ dari GPIO32 ke GND.
- **Valve.** Relay K2, IN2 ← GPIO33, aktif LOW (LOW = buka), memakai kontak NO.
- **HC-SR04.** ECHO → 1 kΩ → GPIO26, lalu 2 kΩ dari GPIO26 ke GND. TRIG langsung ke GPIO25.
- **pH.** Po → 4,7 kΩ → GPIO36, lalu 10 kΩ ke GND.
- **Flow.** Kabel kuning → 4,7 kΩ → GPIO27, lalu 10 kΩ ke GND.
- **TDS.** Sinyal langsung ke GPIO35.
- **LCD I2C.** SDA GPIO16, SCL GPIO17.
- **Ground.** Semua GND disatukan.

## Tahap 1: tes per komponen

Buka `firmware/test_sketches/<nama>/<nama>.ino` (File > Open), upload, lalu buka Serial Monitor 115200.
Langkah uji tertulis di komentar bagian atas tiap sketch.

| Sketch | Yang diuji | Cara | Hasil wajar / angka yang dicatat |
| --- | --- | --- | --- |
| `test_level` | Jarak HC-SR04, median 5 bacaan | Kosongkan tangki, lalu isi perlahan | Tangki kosong: median ≈ 21 cm (= D_kosong). Bila beda, ubah `TANK_EMPTY_CM` di `src/contract.ts` lalu `npm run gen:contract`. Kolom `gagal_berturut` tetap 0 |
| `test_pump` | Pompa ON/OFF (GPIO32) | Ketik `1` lalu `0` | Pompa menyala dan mati. Selang hisap harus terendam |
| `test_valve_flow` | Valve (GPIO33) + flow (GPIO27, 125 pulsa/L) | `o` buka, `c` tutup, `v 0.6` isi 0,6 L, `r` nol-kan | Saat `v 0.6`, botol berisi ±600 mL lalu valve menutup sendiri |
| `test_ph_tds` | TDS (GPIO35), pH (GPIO36) | Celup probe ke air | Hanya angka monitoring. Untuk kalibrasi nanti: catat `V_po` di buffer pH 7 dan pH 4 |
| `test_lcd` | Scanner I2C + tulisan uji | Upload saja | Alamat tercetak (0x27 / 0x3F). Isi ke `LCD_I2C_ADDR` di `config.h` |
| `test_rfid` | RC522 (belum terpasang) | Tempel kartu | UID tercetak; isi ke `OPERATOR_UIDS` / `CUSTOMER_CARDS` |

## Tahap 2: firmware utama tanpa WiFi (Serial Monitor)

Di `DepotAir/config.h` ubah `#define ENABLE_NETWORK 1` menjadi `0` (tidak butuh `secrets.h`), buka `DepotAir/DepotAir.ino`, upload.
Untuk grafik, ubah juga `SERIAL_PLOT` ke `1` lalu buka Tools > Serial Plotter. Plotter menggambar `level`, `setpoint`, `pid_out`, dan `pwm` (%).

Saat boot sistem **STOPPED**, pompa OFF, dan valve CLOSED. Sistem baru bekerja setelah perintah `start`. Setpoint dan mode tersimpan di NVS.

Perintah Serial Monitor (ketik lalu Enter; jawaban diawali `#`). Perintah ini lewat validasi dan interlock yang sama dengan RPC dashboard:

| Perintah | Arti |
| --- | --- |
| `start` / `stop` | Mulai / STOP (pompa OFF, valve CLOSED) |
| `mode auto` / `mode manual` | Mode pompa |
| `pump 1` / `pump 0` | Pompa PWM 100 % / OFF (hanya mode manual) |
| `sp 60` | Setpoint level 60 % (30 sampai 70) |
| `isi 0.6` | Buka valve sampai 0,6 L (0,1 sampai 2 L) |
| `reset` | Reset fault (ditolak bila penyebab masih ada) |
| `status` | Cetak keadaan sekarang |

Tiap 5 s tercetak baris status `jarak=… level=…% sp=…% pid=…% pwm=…% pompa=… valve=… flow=… tds=… ph=… run=… dist=… alarm=… mqtt=…`.
LCD menampilkan jarak, persen, dan PWM pompa (`P:82` atau `P:OFF`) di baris 1. Baris 2 berisi alarm, atau status distribusi dan koneksi.

### Skenario uji

Ambang bawaan dihitung dari D_kosong 21 cm dan tinggi 20 cm:

| Ambang | Jarak | Persen | Akibat |
| --- | --- | --- | --- |
| Setpoint PID (bawaan) | 9 cm | 60 % | PID menahan level di sini |
| Darurat penuh | ≤ 5 cm | 80 % | Pompa dipaksa OFF |
| Minimal jual | ≤ 16 cm | 25 % | Valve boleh membuka |

1. **PID level.** Lakukan `start` dengan air rendah (jarak ≥ 12 cm). PWM besar di awal, lalu mengecil saat level mendekati setpoint 60 % (9 cm).
   Catat waktu naik, overshoot, dan error akhir. Ubah setpoint dengan `sp 50`, lihat respons di Serial Plotter.
   Ada jeda minimal 3 s antara OFF dan ON berikutnya.
2. **Darurat penuh.** Lakukan `mode manual` lalu `pump 1`, dan biarkan air naik.
   - Pada jarak ≤ 5 cm pompa OFF dan muncul `[alarm_event] LEVEL_FULL`.
   - Selama itu, `pump 1` ditolak.
   - Alarm hilang setelah jarak naik di atas 7 cm.
3. **Sensor level dicabut.** Saat RUNNING, cabut kabel ECHO.
   - Dalam 5 bacaan (1 s) muncul `LEVEL_SENSOR_FAIL`, `run=FAULT`, dan pompa OFF.
   - `reset` ditolak selama sensor masih dicabut.
   - Sambungkan lagi, lalu `reset` (status jadi `STOPPED`), lalu `start`.
4. **Pompa jalan tanpa air.** Angkat selang hisap sebentar saat pompa ON.
   Setelah output PID ≥ 80 % selama 120 s tanpa jarak turun 1 cm muncul `PUMP_NO_RISE`, status `FAULT`, dan pompa OFF.
   Celupkan lagi, `reset`, `start`.
   TODO: ganti 120 s dengan 2 × waktu naik 5 cm yang terukur pada PWM 100 % (`pump.noRiseWindowS` di `src/contract.ts`).
5. **Isi galon.** Lakukan `isi 0.6` dengan jarak ≤ 16 cm.
   Valve terbuka sampai 0,6 L, lalu tertutup, dan tercetak `[tx_event] … "card":"Manual (dashboard)" … SELESAI`.
   Uji juga kondisi berikut:
   - Selang tertekuk: valve tertutup dengan `FLOW_NONE` setelah 5 + 10 s.
   - Air turun di bawah batas jual: `LEVEL_LOW_STOP`, valve tertutup.
   - `stop` saat mengisi: valve langsung tertutup.
   - Batas 60 s: valve tertutup walau target belum tercapai.

## Tahap 3: ThingsBoard

1. Kembalikan `ENABLE_NETWORK` ke `1` (dan `SERIAL_PLOT` ke `0`).
2. Salin `DepotAir/secrets.example.h` ke `DepotAir/secrets.h` (folder yang sama). Isi `WIFI_SSID`, `WIFI_PASS`, `TB_TOKEN`.
   - `TB_HOST` = `mqtt.thingsboard.cloud`, `TB_PORT` = 8883 (TLS).
   - `secrets.h` tidak di-commit.
3. Upload `DepotAir.ino` dan buka Serial Monitor.
   Harapan: `[net] MQTT terhubung ke ThingsBoard`, lalu baris status dengan `mqtt=1`.
4. Periksa di ThingsBoard:
   - **Latest telemetry:** `level_cm`, `level_pct`, `pump_cmd`, `pid_out_pct`, `pwm_pct`, `valve_cmd`, `tds_mgl`, `ph`, `ph_v`, `flow_lpm`, `volume_tx_l`, … tiap 5 s.
   - **Attributes > Client:** `setpoint_pct`, `pid_kp`, `pid_ki`, `pid_kd`, `flow_pulses_per_l`, `quality_calibrated`, `quality_interlock`, `hw`, `fw_version`.
5. Uji dari dashboard:
   - START.
   - Ubah setpoint level.
   - Mode Manual → Pompa ON/OFF.
   - Isi galon.
   - STOP darurat.

   Setiap perintah harus mendapat toast "diterima" atau "ditolak", dan tercatat di Jejak perintah.
6. Uji putus: matikan WiFi router.
   - Loop kontrol tetap jalan, dan pompa tetap diatur PID.
   - Dashboard menjadi "Data kedaluwarsa", lalu "Perangkat terputus".

Bila MQTT gagal:
- `state=-2` biasanya masalah WiFi, DNS, atau TLS. Cek root CA di `DepotAir/root_ca.h`.
- `state=4` atau `state=5` berarti token salah.

## Perangkat tambahan

Flag di `DepotAir/config.h`:

| Flag | Bawaan | Arti |
| --- | --- | --- |
| `HW_VALVE` | 1 | Valve terpasang |
| `HW_LCD` | 1 | LCD terpasang |
| `HW_STOP_BTN` | 0 | Tombol STOP fisik tidak dipakai |
| `HW_RFID` | 1 | RFID RC522 terpasang (library **MFRC522** wajib) |

### Alur RFID

1. **Daftarkan kartu.** Upload `test_rfid` (atau langsung `DepotAir`), lalu tempel kartu.
   UID tercetak, contoh `[rfid] kartu tidak terdaftar: A1B2C3D4`.
   Isi UID ke `DepotAir/config.h`:
   - `OPERATOR_UIDS { "UID_OPERATOR" }`
   - `CUSTOMER_CARDS { { "UID_PELANGGAN", "Pelanggan 1" } }`

   Upload ulang `DepotAir`.
2. **Kartu operator = START.** Lewat validasi yang sama dengan RPC `start` (ditolak saat FAULT).
   Tercetak `[rfid] kartu operator: START diterima`, dan tercatat di Jejak perintah.
3. **Kartu pelanggan** mengisi `target_volume_l` (panel Penjualan, bawaan 0,6 L).
   - Ditolak bila saldo < tarif × volume target, sistem belum START, transaksi lain berjalan, atau air di bawah batas jual.
   - Saldo dipotong sesuai volume terukur.
   - Transaksi berhenti sama seperti Isi galon: target, STOP, fault, level rendah, `FLOW_NONE`, 60 s, atau saldo habis.
4. **Kartu tidak terdaftar:** `tx_event` DITOLAK "kartu tidak terdaftar".
5. **Perintah dashboard** (START, mode, batas level, isi ulang saldo, Isi galon) cukup dari akun login.
   Tidak perlu tempel kartu operator (`OPERATOR_SESSION_REQUIRED = false` di `src/contract.ts`, `op_session_s` = -1).
6. **Isi saldo** dari panel Saldo kartu di dashboard (`topUp`). Saldo disimpan di NVS.

Uji transaksi:
1. Isi saldo Pelanggan 1, mis. Rp 10.000.
2. Tempel kartu operator (START).
3. Tempel kartu pelanggan.
4. Harapan: valve OPEN sampai 0,6 L, saldo berkurang, `tx_event` SELESAI.

Uji juga saldo kurang (DITOLAK) dan kartu asing (DITOLAK).

## Tes tanpa alat

```
# tes unit logika (PID, pengaman, RPC, transaksi) di komputer, lewat Docker (Docker Desktop harus jalan):
docker run --rm -v "<path>/firmware:/fw" -v pio-cache:/root/.platformio -w /fw python:3.12 \
  bash -c "pip install -q platformio==6.1.19 && pio test -e native"
# cek kompilasi tanpa membuka IDE
arduino-cli compile --fqbn esp32:esp32:esp32 firmware/DepotAir
# kontrak dan pin (dari folder root dashboard)
npm run gen:contract   # setelah src/contract.ts berubah
npm run test           # termasuk cek contract.h, pin config.h, dan pin sketch tes
```
