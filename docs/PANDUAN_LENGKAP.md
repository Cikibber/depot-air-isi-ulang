   # Panduan lengkap: ThingsBoard → tes komponen → kontrol lokal → online → dashboard

Kerjakan berurutan. Setiap langkah punya **hasil yang diharapkan**; jangan lanjut kalau hasilnya belum sesuai.
Catat angka di **Lembar catatan** (bagian akhir).

---

## Bagian A. ThingsBoard Cloud (sekali saja, tanpa alat)

ThingsBoard adalah server tempat ESP32 mengirim data (lewat MQTT) dan dashboard membaca data (lewat REST/WebSocket).
Untuk MQTT **tidak ada setelan khusus di server**: cukup buat device dan pakai access token-nya.

### A1. Buat akun
1. Buka https://thingsboard.cloud, pilih **Sign up**, daftar (paket gratis cukup), verifikasi email, login.
2. Lihat alamat di address bar setelah login.
   - `thingsboard.cloud` → lanjut, semua setelan proyek sudah cocok.
   - Bila berbeda (mis. `eu.thingsboard.cloud`) → berhenti dan beri tahu saya; host MQTT, root CA, dan `VITE_TB_HOST` perlu disesuaikan.
3. Akun ini adalah **Tenant Administrator** (pemilik). Jangan dipakai sehari-hari untuk dashboard.

### A2. Buat device
1. Menu kiri **Entities → Devices** → tombol **+** → **Add new device**.
2. Name: `Depot-ESP32`. Device profile: `default`. Klik **Add**.
3. Hasil: device muncul di daftar dengan status **Inactive** (normal, ESP32 belum tersambung).

### A3. Salin access token (untuk firmware)
1. Klik baris `Depot-ESP32` → di panel detail klik **Copy access token** (atau **Manage credentials** → salin isi *Access token*).
2. Simpan sementara di Notepad. Token ini = "password" ESP32. **Jangan dibagikan atau di-commit.**
3. Nanti diisi ke `firmware/DepotAir/secrets.h` → `TB_TOKEN`.

### A4. Salin Device ID (untuk dashboard)
1. Di panel detail device klik **Copy device Id** (bentuk UUID, mis. `784f3940-...`).
2. Nanti diisi ke `.env` → `VITE_TB_DEVICE_ID`.

### A5. Percepat deteksi "perangkat terputus"
Bawaan ThingsBoard baru menandai device tidak aktif setelah 600 s.
1. Detail device → tab **Attributes** → pilih **Server attributes** → **+**.
2. Key `inactivityTimeout`, Value type **Integer**, Value `60000` (milidetik) → **Add**.

### A6. Uji token dari PC (tanpa ESP32)
PowerShell (ganti `TOKEN`):
```powershell
Invoke-RestMethod -Method Post -Uri "https://thingsboard.cloud/api/v1/TOKEN/telemetry" -ContentType "application/json" -Body '{"level_pct":50,"level_cm":11,"tds_mgl":180,"ph":7.4}'
```
Hasil: tidak ada error; di device → tab **Latest telemetry** muncul `level_pct = 50` dst. Status device sempat **Active**.
Error 401 = token salah.

### A7. Buat akun operator untuk dashboard
Dashboard login sebagai operator, bukan memakai token device.
1. **Customers** → **+** → Title `Operator Depot` → **Add**.
2. Pindahkan device ke customer: **Entities → Devices** → centang `Depot-ESP32` → tombol/aksi **Change owner** → pilih `Operator Depot` → simpan.
3. Buat user: buka customer `Operator Depot` → bagian **Users** / grup **Customer Administrators** → **+** → isi email operator
   → Activation method: **Display activation link** → **Add** → buka link aktivasi → buat password.
   - Harus grup **Customer Administrators**. Grup *Customer Users* hanya read-only dan **tidak bisa mengirim RPC** (perintah akan gagal).
4. Uji: buka jendela incognito → login ke thingsboard.cloud dengan akun operator → device `Depot-ESP32` terlihat.

> Nama menu bisa sedikit berbeda antar versi ThingsBoard. Bila tombol tidak ditemukan, cari di menu ⋮ pada baris device/customer.
> Untuk uji cepat boleh login dashboard memakai akun tenant, tetapi untuk demo/serah terima pakai akun operator.

### A8. Uji dashboard ke ThingsBoard (masih tanpa alat)
1. Di folder proyek, edit `.env`:
   ```
   VITE_DATA_MODE=thingsboard
   VITE_TB_HOST=https://thingsboard.cloud
   VITE_TB_DEVICE_ID=<Device ID dari A4>
   ```
2. `npm run dev` → buka http://localhost:5173 → login akun operator.
3. Hasil yang benar: login berhasil, kartu menampilkan angka dari A6, indikator **Perangkat terputus** (wajar, belum ada ESP32),
   tombol kontrol nonaktif. Bila login gagal "Username atau password salah" → cek akun A7.
4. Untuk kembali ke demo: `VITE_DATA_MODE=mock`, jalankan ulang `npm run dev`.

---

## Bagian B. Persiapan Arduino IDE dan alat

Firmware memakai **Arduino IDE**. Detail lengkap, termasuk tabel perintah dan skenario, ada di `firmware/TESTING.md`.

1. Board: Tools → Board → esp32 → **ESP32 Dev Module**. Port: COM yang muncul saat ESP32 dicolok (mis. COM10).
2. Library (Sketch → Include Library → Manage Libraries):
   - **ArduinoJson** 7.x;
   - **PubSubClient**;
   - **LiquidCrystal I2C** (Frank de Brabander);
   - **MFRC522**, hanya bila RFID dipakai.
3. Upload gagal (`Failed to connect`): tahan tombol **BOOT** saat `Connecting....` muncul.
4. Serial Monitor: 115200, **Both NL & CR**. Tutup sebelum upload berikutnya.
5. Periksa wiring sesuai `docs/wiring-final.png`.
   - [ ] MOSFET: IN←GPIO32, VIN+←12V, OUT±→pompa, dioda 1N4007 paralel pompa (garis ke +).
   - [ ] Relay K2: IN2←GPIO33 (aktif LOW), valve di kontak NO.
   - [ ] HC-SR04: TRIG GPIO25, ECHO lewat pembagi 1k/2k ke GPIO26.
   - [ ] LCD I2C: SDA GPIO16, SCL GPIO17.
   - [ ] Semua GND disatukan.

---

## Bagian C. Tahap 1: tes per komponen

Buka `firmware/test_sketches/<nama>/<nama>.ino`, upload, lalu buka Serial Monitor. Urutan yang disarankan:

1. `test_level`. Ukur jarak sensor ke dasar saat tangki kosong. Bawaan `TANK_EMPTY_CM` 21 cm (TODO verifikasi).
2. `test_pump`. Ketik `1` lalu `0`. Pompa harus menyala lalu mati. Selang hisap harus terendam.
3. `test_valve_flow`.
   - Ketik `o` lalu `c`. Valve harus membuka lalu menutup.
   - Ketik `v 0.6`. Botol harus terisi ±600 mL, lalu valve menutup sendiri.
4. `test_ph_tds`. Hanya monitoring. Catat `V_po` di air biasa (dan di buffer pH 7/4 bila ada).
5. `test_lcd`. Catat alamat I2C. Bila bukan 0x27, ubah `LCD_I2C_ADDR` di `firmware/DepotAir/config.h`.

---

## Bagian D. Tahap 2: firmware utama tanpa WiFi

1. Di `firmware/DepotAir/config.h` set `ENABLE_NETWORK 0`. Buka `firmware/DepotAir/DepotAir.ino`, lalu upload.
2. Saat boot status **STOPPED**. Ketik `start` di Serial Monitor.
3. Perintah: `start`, `stop`, `mode auto`, `mode manual`, `pump 1`, `pump 0`, `sp 60`, `isi 0.6`, `reset`, `status`.

| # | Skenario | Cara | Hasil yang diharapkan |
| --- | --- | --- | --- |
| 1 | PID level | `start` dengan jarak ≥ 12 cm | PWM besar lalu mengecil; level bertahan di sekitar 60 % (9 cm) |
| 2 | Darurat penuh | `mode manual`, `pump 1` | Pada ≤ 5 cm pompa OFF, `LEVEL_FULL`, `pump 1` ditolak |
| 3 | Sensor dicabut | Cabut ECHO saat RUNNING | `LEVEL_SENSOR_FAIL`, `FAULT`, pompa OFF; `reset` ditolak sampai disambung lagi |
| 4 | Pompa tanpa air | Angkat selang hisap saat pompa ON | Setelah output ≥ 80 % selama 120 s tanpa turun 1 cm: `PUMP_NO_RISE`, `FAULT` |
| 5 | Isi galon | `isi 0.6` dengan jarak ≤ 16 cm | Valve buka sampai 0,6 L lalu tutup; `tx_event` SELESAI |

Catat **waktu naik 5 cm pada PWM 100 %** (`mode manual`, `pump 1`). Dua kali waktu itu adalah nilai yang tepat untuk `pump.noRiseWindowS` (TODO).

---

## Bagian E. Tahap 3: sambungkan ESP32 ke ThingsBoard

1. Kembalikan `ENABLE_NETWORK 1`. Isi `firmware/DepotAir/secrets.h` (salin dari `secrets.example.h` bila belum ada):
   ```c
   #define WIFI_SSID "nama-wifi-2.4GHz"
   #define WIFI_PASS "password-wifi"
   #define TB_HOST "mqtt.thingsboard.cloud"
   #define TB_PORT 8883
   #define TB_TOKEN "token dari A3"
   ```
   ESP32 hanya bisa WiFi **2,4 GHz**.
2. Upload `DepotAir.ino` dan buka Serial Monitor. Harapan dalam ±15 s:
   - muncul `[net] MQTT terhubung ke ThingsBoard`;
   - baris status berisi `mqtt=1`.
3. Periksa di ThingsBoard → device.
   - **Latest telemetry** diperbarui tiap 5 s: `level_cm`, `level_pct`, `pump_cmd`, `pwm_pct`, `valve_cmd`, `run_state`, …
   - **Client attributes**: `setpoint_pct`, `pid_kp`, `pid_ki`, `pid_kd`, `tariff_rp_per_l`, `balances`, `hw`, `fw_version`, `quality_interlock`.
4. Bila gagal:
   - `state=-2`: WiFi, DNS, atau TLS.
   - `state=4` atau `5`: token salah.
   - `mqtt=0` tanpa baris `[net]`: WiFi belum tersambung.

---

## Bagian F. Dashboard dengan data asli

1. `.env` seperti A8 (`VITE_DATA_MODE=thingsboard`), `npm run dev`, login akun operator.
   Bila dev server sudah jalan, muat ulang halaman.
2. Uji berurutan. Setiap perintah harus memunculkan toast dan baris di **Jejak perintah**.
   - [ ] START → `run_state` RUNNING (wajib setelah boot).
   - [ ] Grafik "Level dan setpoint": level menuju setpoint, PWM mengecil saat mendekat.
   - [ ] Ubah setpoint (mis. 50) → atribut `setpoint_pct` berubah. Nilai 80 → ditolak.
   - [ ] Mode Manual → Pompa ON / Pompa OFF.
   - [ ] Isi galon 0,6 L → valve OPEN, volume berjalan tampil, valve CLOSED di target, transaksi "Manual (dashboard)".
   - [ ] STOP darurat → pompa OFF, valve CLOSED.
   - [ ] Cabut sensor level → `FAULT`; perintah selain STOP/reset ditolak dengan alasan.
   - [ ] Matikan WiFi 1 menit → "Data kedaluwarsa" lalu "Perangkat terputus"; loop kontrol tetap jalan.

---

## Bagian G. RFID (nanti)

1. Pasang RC522 sesuai wiring.
2. Upload `test_rfid` dan catat UID kartu.
3. Isi `OPERATOR_UIDS` / `CUSTOMER_CARDS`.
4. Set `HW_RFID 1` lalu upload ulang `DepotAir`.

---

## Lembar catatan

| Item | Nilai | Tanggal |
| --- | --- | --- |
| Device ID ThingsBoard | | |
| Jarak sensor ke dasar tangki kosong (D_kosong) | | |
| Alamat LCD I2C | | |
| `FLOW_PULSES_PER_L` (uji `v 1.0`, 3 percobaan) | | |
| `V_po` di air biasa / buffer pH 7 / pH 4 | | |
| Waktu naik 5 cm, PWM 100 % (untuk `noRiseWindowS`) | | |
| PWM minimum pompa mulai mengalir (`pwmMinPct`) | | |
