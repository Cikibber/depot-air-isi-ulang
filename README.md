# Dashboard Depot Air Isi Ulang (ESP32 + ThingsBoard)

Web dashboard operator untuk maket depot air minum isi ulang. Sumber kebenaran: `DASHBOARD_SPEC.md`.
ESP32 yang memutuskan; dashboard hanya menampilkan data dan mengirim RPC, lalu menampilkan jawaban perangkat.

## Menjalankan

```bash
npm install
cp .env.example .env      # Windows: copy .env.example .env
npm run dev               # http://localhost:5173
npm run test              # tes unit (Vitest)
npm run build             # build produksi ke dist/
npm run preview           # menjalankan hasil build (proxy /api tetap aktif)
```

## Mode data

Pilih lewat `.env`:

| Variabel | Isi |
| --- | --- |
| `VITE_DATA_MODE` | `mock` (simulator di browser) atau `thingsboard` (data asli) |
| `VITE_TB_HOST` | Alamat ThingsBoard, mis. `https://thingsboard.cloud` (target proxy Vite) |
| `VITE_TB_DEVICE_ID` | UUID perangkat ESP32 di ThingsBoard |
| `VITE_TELEMETRY_INTERVAL_S` | Interval telemetri perangkat (bawaan 5) |
| `VITE_STALE_AFTER_S` | Umur data sebelum dianggap kedaluwarsa (bawaan 15) |

Setelah mengubah `.env`, hentikan lalu jalankan ulang `npm run dev`.

### Mode `mock`

- Header menampilkan label "Mode demo, data simulasi".
- Simulator (`src/data/mock/sim.ts`) memakai aturan yang sama dengan firmware (`firmware/DepotAir/process.cpp`):
  - PID level (Kp 3, Ki 0,05, Kd 0, setpoint 60 %) yang mengatur PWM pompa 35–100 %, darurat ≤ 5 cm, jeda 3 s;
  - median 5 bacaan;
  - `PUMP_NO_RISE` 120 s (hanya saat output ≥ 80 %);
  - valve hanya bila jarak ≤ 16 cm, ditutup oleh target, STOP, fault, level rendah, `FLOW_NONE`, atau 60 s;
  - TDS/pH hanya monitoring (`quality_interlock = false`);
  - validasi RPC yang sama dengan tabel 4.5.
- Saat dibuka, simulator mengisi histori 60 menit terakhir, jadi grafik "Level dan setpoint" langsung berisi.
  Rentang 6 dan 24 jam hanya berisi 60 menit itu.
- Tombol **Simulator** di kiri bawah membuka beberapa aksi:
  - memicu skenario: TDS > 300, pH keluar rentang, sensor level gagal, pompa tidak menaikkan air, valve tanpa aliran, perangkat terputus 30 detik;
  - menempel kartu operator (START);
  - menempel kartu pelanggan (transaksi volume target, potong saldo);
  - beralih ke preset hw "wiring saat ini" (valve + LCD + RFID, tanpa tombol STOP).
- Percepat fisika dengan `?speed=10` di URL. Waktu di grafik tetap waktu dinding. Sesi operator tetap berjalan di waktu nyata.
- Asumsi plant mock (bukan aturan firmware): ada pemakaian kontinu 0,03 cm/s selama RUNNING supaya PID terus bekerja.

### Mode `thingsboard`

1. Isi `.env`:
   ```
   VITE_DATA_MODE=thingsboard
   VITE_TB_HOST=https://thingsboard.cloud
   VITE_TB_DEVICE_ID=<UUID perangkat>
   ```
2. `npm run dev`, buka http://localhost:5173, lalu masuk dengan akun operator ThingsBoard.
   Username dan password tidak disimpan di `.env`. JWT disimpan di `sessionStorage` (hilang saat tab ditutup)
   dan di-refresh otomatis; bila refresh gagal, dashboard kembali ke halaman login.

Yang dipakai dashboard (tanpa MQTT, tanpa device token):

| Fungsi | Endpoint |
| --- | --- |
| Login | `POST /api/auth/login`, refresh `POST /api/auth/token` |
| Histori | `GET /api/plugins/telemetry/DEVICE/{id}/values/timeseries?keys=…&startTs=…&endTs=…&limit=50000&agg=NONE` |
| Atribut | `GET /api/plugins/telemetry/DEVICE/{id}/values/attributes/CLIENT_SCOPE` |
| RPC | `POST /api/rpc/twoway/{id}` body `{ method, params, timeout }` |
| Live | WebSocket `/api/ws`: `authCmd` + `TIMESERIES` (LATEST_TELEMETRY), `ATTRIBUTES` (CLIENT_SCOPE), `ATTRIBUTES` (SERVER_SCOPE, key `active`) |

**CORS:** semua `/api` (REST + WebSocket) diteruskan oleh proxy Vite (`server.proxy` dan `preview.proxy` di
`vite.config.ts`) ke `VITE_TB_HOST`, dengan verifikasi TLS tetap aktif. Proxy ini hanya ada di `npm run dev`
dan `npm run preview`. Kalau `dist/` di-hosting statis, pasang reverse proxy yang sama (mis. Nginx:
`location /api { proxy_pass https://thingsboard.cloud; proxy_http_version 1.1; proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade"; }`).

### Yang perlu disiapkan di ThingsBoard

- Perangkat ESP32 terdaftar; salin **Device ID** (UUID, dari halaman detail perangkat) ke `VITE_TB_DEVICE_ID`.
- Akun **operator**: user Customer yang ditugaskan ke customer pemilik perangkat (atau Tenant Admin untuk uji).
  User Customer hanya bisa membaca dan mengirim RPC ke perangkat yang di-assign ke customer-nya.
- Firmware mengirim telemetri, atribut klien, kejadian, dan menjawab RPC sesuai `src/contract.ts`.
  Jawaban RPC harus berupa JSON `{ "ok": bool, "reason": string, "applied": {...} }`.
- Pengaturan "inactivity timeout" perangkat menentukan kapan atribut server `active` menjadi `false`
  (dipakai untuk status "Perangkat terputus").

## Kontrak data

Semua key telemetri, atribut, kode alarm, ambang, dan tipe RPC hanya didefinisikan di `src/contract.ts`.
Jika firmware mengganti nama key atau ambang, ubah di file itu saja.

Keputusan yang disepakati di luar teks spesifikasi:

- RFID terpasang, tetapi sesi operator tidak dipakai (`OPERATOR_SESSION_REQUIRED = false`, `op_session_s = -1`):
  perintah dashboard diotorisasi lewat akun login. Kartu operator di alat = START; kartu pelanggan mengisi
  volume target dan memotong saldo (ditolak bila saldo < tarif × target). Kartu: 1 operator + 1 pelanggan.
- STOP saat perangkat terputus: tombol tetap bisa diklik, tetapi tidak dikirim (toast "tidak terkirim"). Perintah tidak di-antre.
- Saat FAULT, semua perintah selain `stop` dan `resetFault` ditolak (kriteria selesai bagian 8).
- Badge level dari jarak: ≤ 5 cm Penuh, > 16 cm Rendah. TDS/pH berlabel "Monitoring" selama `quality_interlock = false`.
- `setSetpoint` ditolak di luar 30 sampai 70 %.
- `PUMP_NO_RISE` hanya diawasi saat output ≥ 80 %, karena PID wajar menahan level tetap dengan output kecil.
  Jendela 120 s direset setiap jarak turun ≥ 1 cm. `LEVEL_FULL` hilang setelah jarak naik di atas 7 cm.
- Boot: STOPPED, butuh START. Setpoint disimpan di NVS.
- Jeda 3 s pompa hanya berlaku saat akan menyala; mati selalu langsung.
- Isi galon dari dashboard (`dispense`): kartu "Manual (dashboard)", `cost_rp` = tarif × volume (dicatat), saldo tidak dipotong.
- Volume target maksimum 2 L (`LIMITS.targetVolumeMaxL`).

## Firmware ESP32

Firmware dibuka, dikompilasi, dan di-upload lewat **Arduino IDE** (board "ESP32 Dev Module", core esp32 3.x).
Panduan lengkap: `firmware/TESTING.md`.

| Folder | Isi |
| --- | --- |
| `firmware/DepotAir/DepotAir.ino` | Firmware utama: kontrol 200 ms + MQTT TLS ke ThingsBoard. Semua `.h/.cpp` di folder yang sama |
| `firmware/test_sketches/<nama>/<nama>.ino` | Sketch tes per komponen: `test_level`, `test_pump`, `test_valve_flow`, `test_ph_tds`, `test_lcd`, `test_rfid` |
| `firmware/test/` + `platformio.ini` | Hanya untuk tes unit logika di komputer (`pio test -e native`, lewat Docker) |

- Library Arduino: ArduinoJson 7, PubSubClient, LiquidCrystal I2C (MFRC522 bila RFID dipakai).
- `firmware/DepotAir/contract.h` dibuat dari `src/contract.ts` dengan `npm run gen:contract`.
  `npm run test` gagal bila keduanya berbeda, dan juga memeriksa pin `config.h` (dan sketch tes) terhadap wiring final.
- Isi `firmware/DepotAir/secrets.h` (salin dari `secrets.example.h` di folder yang sama): WiFi dan access token perangkat.
  File ini di-`.gitignore`.

## Struktur

```
src/
  contract.ts            kontrak data + validasi parameter RPC
  data/DataSource.ts     antarmuka sumber data
  data/thingsboard.ts    REST + WebSocket + RPC ThingsBoard
  data/mock/             simulator firmware + sumber data mock
  state/store.ts         store (latest, histori, atribut, alarm, transaksi, cmd_log, toast) + sendCommand
  components/            header, kartu, grafik, panel kontrol, panel bawah, panel debug
  pages/                 Dashboard, Login
  lib/                   format angka Indonesia, badge/koneksi
tests/                   Vitest
```
