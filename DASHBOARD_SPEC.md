# Spesifikasi Dashboard: Depot Air Minum Isi Ulang (ESP32 + ThingsBoard)

Dokumen ini adalah sumber kebenaran untuk membangun dashboard web proyek maket depot air minum isi ulang. Semua aturan proses di sini diambil dari proposal kelompok (Bab III, Tabel 1, Tabel 2, Subbab 3.4 dan 3.5, Tabel 9) dan dari wiring final.

Berkas acuan visual:

- `docs/mockup-dashboard.jpg`: tata letak dan gaya yang harus diikuti. Angka di mockup hanya contoh.
- `docs/wiring-final.png`: daftar sensor dan pin yang benar-benar terpasang.

---

## 1. Ringkasan

Dashboard adalah web app untuk operator. Fungsinya memantau level tangki olahan, kualitas air, pompa, distribusi, transaksi, dan saldo, serta mengirim perintah ke ESP32.

Prinsip yang tidak boleh dilanggar:

1. **ESP32 yang memutuskan, dashboard hanya menampilkan dan meminta.** Dashboard tidak mengendalikan pompa, tidak membuka valve, dan tidak memutuskan interlock. Semua perintah dikirim sebagai RPC; ESP32 memeriksa lalu menjawab diterima atau ditolak beserta alasannya.
2. **Jangan pernah menampilkan perintah sebagai berhasil sebelum ada jawaban `ok: true` dari perangkat.**
3. **Status ON/OPEN adalah status perintah pengendali, bukan konfirmasi posisi fisik.** Prototipe belum punya sensor umpan balik aktuator. Teks ini wajib tampil di panel status perangkat.
4. **Data kedaluwarsa harus terlihat jelas.** Kalau telemetri terakhir terlalu lama, angka tidak boleh terlihat seperti data terkini.

---

## 2. Arsitektur

```
ESP32 ──MQTT/TLS──► ThingsBoard Cloud ◄──REST + WebSocket── Dashboard (web app ini)
        telemetri, atribut,            histori, langganan live,
        jawaban RPC                    RPC two-way, login operator
```

- ESP32 terhubung ke ThingsBoard Cloud lewat MQTT dengan device token (dikerjakan tim firmware, bukan bagian app ini).
- Dashboard **tidak** memakai MQTT dan **tidak pernah** memegang device token. Dashboard login sebagai akun operator ThingsBoard dan memakai:
  - REST API: login (JWT), histori time-series, atribut, RPC two-way ke perangkat.
  - WebSocket API: langganan telemetri dan atribut secara live.
- Periksa endpoint dan format pesan terhadap dokumentasi ThingsBoard terbaru sebelum menulis klien. Endpoint yang umum dipakai:
  - `POST /api/auth/login` → `{ token, refreshToken }`
  - `GET /api/plugins/telemetry/DEVICE/{deviceId}/values/timeseries?keys=...&startTs=...&endTs=...`
  - `GET /api/plugins/telemetry/DEVICE/{deviceId}/values/attributes/CLIENT_SCOPE`
  - `POST /api/rpc/twoway/{deviceId}` dengan body `{ method, params, timeout }`
  - WebSocket telemetri (`/api/ws` atau `/api/ws/plugins/telemetry`, tergantung versi) dengan perintah langganan time-series dan atribut.
- **CORS:** jika ThingsBoard Cloud menolak permintaan langsung dari browser, lewatkan semua `/api` dan WebSocket melalui proxy Vite (`server.proxy` dan `preview.proxy`). Jangan menonaktifkan pemeriksaan TLS.

### Mode data

App punya dua sumber data dengan antarmuka yang sama (`DataSource`):

| Mode | Kapan dipakai | Perilaku |
| --- | --- | --- |
| `thingsboard` | Alat terpasang dan ThingsBoard sudah disiapkan | Data asli dari ThingsBoard |
| `mock` | Alat belum siap, demo, atau pengembangan | Simulator di browser yang mengikuti aturan bagian 6 dan menjawab RPC dengan validasi yang sama seperti firmware |

Mode dipilih lewat `.env` (`VITE_DATA_MODE=mock|thingsboard`). Saat mode `mock`, tampilkan label "Mode demo, data simulasi" di header supaya tidak tertukar dengan data asli.

### Konfigurasi `.env` (buat `.env.example`, jangan commit nilai asli)

```
VITE_DATA_MODE=mock
VITE_TB_HOST=https://thingsboard.cloud
VITE_TB_DEVICE_ID=
VITE_TELEMETRY_INTERVAL_S=5
VITE_STALE_AFTER_S=15
```

Username dan password operator diisi di halaman login, tidak disimpan di `.env`. Simpan JWT di memori (boleh `sessionStorage`), bukan `localStorage`. Tangani token kedaluwarsa dengan refresh atau kembali ke login.

---

## 3. Perangkat keras yang terpasang (wiring final)

| Fungsi | Perangkat | Pin ESP32 | Status |
| --- | --- | --- | --- |
| Level tangki olahan | Ultrasonik HC-SR04 | TRIG GPIO25, ECHO GPIO26 | Terpasang |
| TDS | Gravity TDS | GPIO35 (ADC1) | Terpasang |
| pH | PH-4502C | GPIO36 / VP (ADC1) | Terpasang |
| Debit distribusi | YF-S201 | GPIO27 (pulsa) | Terpasang |
| Pompa 12 V | Modul MOSFET, PWM 1 kHz, aktif HIGH | GPIO32 | Terpasang |
| Valve + relay | Relay K2 (IN2), aktif LOW, kontak NO | GPIO33 | Terpasang |
| Tombol STOP | Push button | GPIO13 | Tidak dipakai |
| LCD 16x2 I2C | LCD | SDA GPIO16, SCL GPIO17 | Terpasang |
| RFID RC522 | SPI | SCK18, MISO19, MOSI23, CS21, RST22 | Terpasang |

**Kekeruhan (turbidity) tidak ada di wiring final**, jadi dashboard tidak menampilkan kartu atau grafik kekeruhan. Jangan menambahkannya.

Karena tombol STOP tidak dipakai, perangkat melaporkan atribut `hw` (bagian 4.2). Panel yang bergantung pada perangkat tersebut tetap dibangun, tetapi menampilkan keadaan kosong "Belum terpasang (slot GPIO33 dicadangkan)" bila flag-nya `false`. Saat flag berubah menjadi `true`, panel aktif tanpa perlu mengubah kode.

---

## 4. Kontrak data dengan firmware

Bagian ini juga menjadi pegangan tim firmware. Tulis ulang sebagai `src/contract.ts` (tipe TypeScript dan konstanta). Jika nama key berubah, ubah di satu tempat itu saja.

### 4.1 Telemetri (dikirim ESP32 setiap 5 detik)

| Key | Tipe | Satuan / nilai | Keterangan |
| --- | --- | --- | --- |
| `level_cm` | number | cm | Jarak muka sensor ke permukaan air, median 5 bacaan. Makin kecil makin penuh |
| `level_pct` | number | % (0 sampai 100) | (21 − level_cm) / 20 × 100, dibatasi 0..100 |
| `tds_mgl` | number | mg/L | Monitoring, belum dikalibrasi |
| `ph` | number | pH | Monitoring, belum dikalibrasi |
| `ph_v` | number | volt | V_po mentah, untuk kalibrasi nanti |
| `flow_lpm` | number | L/menit | 0 saat valve tertutup adalah normal |
| `volume_tx_l` | number | L | Volume transaksi berjalan; 0 bila tidak ada |
| `mode` | string | `AUTO` \| `MANUAL` | |
| `run_state` | string | `RUNNING` \| `STOPPED` \| `FAULT` | |
| `pump_cmd` | string | `ON` \| `OFF` | Status perintah, bukan konfirmasi fisik. `ON` bila `pwm_pct` > 0 |
| `pid_out_pct` | number | % (0 sampai 100) | Output PID; 0 di mode MANUAL |
| `pwm_pct` | number | % (0 atau 35 sampai 100) | Duty PWM pompa setelah pemetaan PWM minimum |
| `valve_cmd` | string | `OPEN` \| `CLOSED` | Status perintah, bukan konfirmasi fisik |
| `dist_status` | string | `SIAP` \| `DITAHAN` \| `BERJALAN` | Diputuskan ESP32 |
| `dist_reason` | string | teks singkat | Alasan bila `DITAHAN`, mis. "TDS ≥ 300 mg/L" |
| `alarm_code` | string | kode di 4.4 atau `NONE` | Alarm aktif saat ini |
| `op_session_s` | number | detik | **-1**: sesi operator tidak dipakai (`OPERATOR_SESSION_REQUIRED = false`, keputusan 2026-12-08); perintah diotorisasi lewat akun dashboard walaupun RFID terpasang. Kartu operator di alat = START |

### 4.2 Atribut klien (ditulis ESP32 saat boot dan setiap kali berubah)

| Key | Contoh | Keterangan |
| --- | --- | --- |
| `setpoint_pct` | `60` | Setpoint level PID (%) |
| `pid_kp`, `pid_ki`, `pid_kd` | `3`, `0.05`, `0` | Parameter PID di firmware (hanya dibaca) |
| `tariff_rp_per_l` | `500` | Tarif per liter |
| `target_volume_l` | `1` | Volume target per transaksi |
| `balances` | `{"Pelanggan 1": 24300}` | Saldo per kartu, dari NVS |
| `hw` | `{"valve": true, "rfid": true, "lcd": true, "stop_btn": false}` | Perangkat yang sudah terpasang |
| `fw_version` | `"0.6.0"` | Versi firmware |
| `flow_pulses_per_l` | `125` | Kalibrasi flow (YF-S201) |
| `quality_calibrated` | `false` | pH/TDS sudah dikalibrasi |
| `quality_interlock` | `false` | `false` = TDS/pH hanya monitoring, tidak menahan distribusi |

### 4.3 Kejadian (telemetri JSON, dikirim saat terjadi)

`tx_event`: satu transaksi.

```json
{ "ts": 1763430720000, "card": "Pelanggan 1", "volume_l": 1.0, "cost_rp": 500, "result": "SELESAI", "note": "" }
```

`result`: `SELESAI` | `DIHENTIKAN` | `DITOLAK`. `note` berisi alasan, mis. "kualitas air", "kartu tidak terdaftar", "saldo tidak cukup", "level rendah".

`alarm_event`: perubahan alarm.

```json
{ "ts": 1763430720000, "code": "TDS_HIGH", "active": true, "message": "TDS di atas 300 mg/L, distribusi ditahan" }
```

`cmd_log`: setiap perintah yang diproses perangkat (untuk jejak audit).

```json
{ "ts": 1763430720000, "cmd_id": "uuid", "method": "setSetpoint", "ok": false, "reason": "Fault aktif" }
```

### 4.4 Kode alarm

| Kode | Penyebab (proposal Tabel 2) | Efek di perangkat |
| --- | --- | --- |
| `LEVEL_SENSOR_FAIL` | Sensor level gagal terbaca 5 kali berturut-turut | Pompa OFF, valve CLOSED, fault |
| `PUMP_NO_RISE` | Output pompa ≥ 80 % selama 120 s tetapi jarak air tidak turun 1 cm (jendela direset tiap turun 1 cm) | Pompa OFF, fault |
| `LEVEL_FULL` | Jarak ≤ 5 cm (80 %); hilang setelah jarak naik di atas 7 cm | Pompa OFF (otomatis maupun manual) |
| `LEVEL_LOW_STOP` | Jarak > 16 cm (di bawah batas jual) saat transaksi | Valve CLOSED, transaksi dihentikan |
| `TDS_HIGH` | TDS ≥ 300 mg/L, hanya bila `quality_interlock` | Valve CLOSED, distribusi ditahan |
| `PH_OUT` | pH < 6,5 atau > 8,5, hanya bila `quality_interlock` | Valve CLOSED, distribusi ditahan |
| `FLOW_NONE` | Valve OPEN tetapi tidak ada aliran 10 s setelah jeda 5 s | Valve CLOSED, alarm distribusi |
| `SENSOR_INVALID` | Pembacaan TDS, pH, atau flow tidak valid | Valve CLOSED sampai valid |
| `STOP_PRESSED` | Tombol STOP atau perintah `stop` | Pompa OFF, valve CLOSED |
| `QUALITY_NOT_READY` | Tangki penuh tetapi kualitas belum lolos | Distribusi ditahan; operator memeriksa filter dan air |

Fault (`run_state = FAULT`) hanya bisa dihapus lewat `resetFault` oleh operator dengan sesi sah.

### 4.5 RPC (dashboard → ESP32, two-way)

Setiap permintaan menyertakan `cmd_id` (UUID) dan `expires_at` (epoch ms, sekarang + 30 s) supaya perintah lama atau ganda tidak dijalankan ulang. Jawaban perangkat selalu:

```json
{ "ok": true, "reason": "", "applied": { "setpoint_pct": 60 } }
```

| Method | Params | Validasi di perangkat (dashboard memeriksa hal yang sama sebelum mengirim) | Butuh sesi operator? (hanya bila `OPERATOR_SESSION_REQUIRED`) |
| --- | --- | --- | --- |
| `stop` | `{}` | Selalu diterima | Tidak |
| `start` | `{}` | Ditolak bila fault aktif | Ya |
| `setMode` | `{ "mode": "AUTO" \| "MANUAL" }` | Ditolak bila fault aktif | Ya |
| `setSetpoint` | `{ "value": n }` | Level 30 sampai 70 %. Disimpan di NVS | Ya |
| `setTariff` | `{ "rp_per_l": >0 }` | Bilangan bulat positif | Ya |
| `setTargetVolume` | `{ "liters": >0 }` | Maksimum mengikuti firmware (usul: 2 L) | Ya |
| `topUp` | `{ "card": "Pelanggan 1", "amount_rp": >0 }` | Kartu harus terdaftar | Ya |
| `resetFault` | `{}` | Hanya bila penyebab fault sudah hilang | Ya |
| `manualPump` | `{ "on": true \| false }` | Hanya di mode `MANUAL`; ON tetap ditolak bila jarak ≤ 5 cm (darurat) atau fault | Ya |
| `dispense` | `{ "liters": 0.1..2 }` | Isi galon tanpa kartu: valve dibuka bila status distribusi SIAP; ditutup ESP32 saat volume tercapai, STOP, fault, level rendah, `FLOW_NONE`, atau 60 s. Kartu "Manual (dashboard)", saldo tidak dipotong | Ya |

Perintah yang bertentangan dengan interlock **ditolak walaupun operator sah**, dan dashboard menampilkan alasannya apa adanya. Saat perangkat terputus, dashboard tidak mengirim perintah apa pun kecuali menampilkan bahwa perangkat tidak terhubung. Perintah tidak di-antre untuk dikirim ulang.

---

## 5. Tata letak dan komponen (ikuti mockup)

Gunakan `docs/mockup-dashboard.jpg` sebagai acuan susunan, jarak, warna, dan gaya. Bahasa antarmuka: Indonesia. Format angka Indonesia (koma desimal, titik ribuan, "Rp 24.300").

### 5.1 Header

- Judul "Depot Air Isi Ulang" dan subjudul.
- Indikator koneksi: titik hijau "MQTT terhubung · data terakhir N detik lalu"; kuning "Data kedaluwarsa" bila umur data > `VITE_STALE_AFTER_S`; merah "Perangkat terputus" bila tidak ada data > 60 s atau WebSocket putus.
- Chip mode: "Mode: Otomatis/Manual".
- Tombol merah **STOP darurat**: satu klik mengirim `stop` (tanpa dialog konfirmasi, karena ini tombol darurat). Tetap aktif walaupun sesi operator habis.
- Label "Mode demo, data simulasi" bila `VITE_DATA_MODE=mock`.

### 5.2 Baris kartu nilai (5 kartu)

| Kartu | Isi | Badge |
| --- | --- | --- |
| Level tangki olahan | `level_cm` cm besar dan `level_pct` %; bar persen dengan penanda setpoint; teks setpoint | Normal / Penuh (jarak ≤ 5 cm) / Rendah (jarak > 16 cm) |
| TDS | `tds_mgl` mg/L dengan bar; teks "Monitoring, belum dikalibrasi" selama `quality_interlock = false` | "Monitoring"; bila interlock aktif: Normal (≤ 250) / Waspada / Tutup (≥ 300) |
| pH | `ph` dengan skala; teks "Monitoring, belum dikalibrasi" dan `ph_v` | "Monitoring"; bila interlock aktif: Normal / Waspada / Tutup |
| Debit distribusi | `flow_lpm` L/menit; saat mengisi "Terisi `volume_tx_l` L", selain itu "Volume transaksi terakhir" | "Tidak ada aliran" saat 0 dan valve CLOSED (keadaan normal, bukan error) |
| Status distribusi | `dist_status` besar (Siap / Ditahan / Berjalan) + `dist_reason` | Warna mengikuti status |

Badge di kartu hanya **penanda visual** dari ambang Tabel 1. Status distribusi yang sebenarnya selalu dari `dist_status` perangkat.

### 5.3 Grafik (kiri)

1. **Level dan setpoint**: garis `level_cm` (sumbu Y 0 sampai 21 cm, dibalik supaya garis naik berarti air bertambah). Garis referensi: setpoint (dari atribut `setpoint_pct`), darurat penuh 5 cm, minimal jual 16 cm.
2. **PWM pompa**: grafik tangga 0–100 % dari `pwm_pct`, dengan catatan pemetaan PWM minimum dan jeda 3 s.
3. **TDS dan pH**: wajib menurut proposal walaupun tidak ada di mockup. Buat dua grafik kecil berdampingan (satu sumbu per grafik, jangan dual-axis), dengan garis batas buka dan batas tutup.

Pemilih rentang waktu di atas grafik: 15 menit, 40 menit (bawaan), 1 jam, 6 jam, 24 jam. Data historis diambil dari REST, lalu diperbarui live dari WebSocket. Grafik punya tooltip saat hover.

### 5.4 Panel Kontrol (kanan)

- Mode: tombol segmen Otomatis / Manual (`setMode`).
- START / STOP (`start` / `stop`).
- Setpoint level (PID pompa): satu input % (nilai awal dari atribut), validasi sama dengan `setSetpoint`, tombol "Kirim". Kp/Ki/Kd hanya ditampilkan.
- Isi galon: input volume (0,1 sampai 2 L) dan tombol "Buka valve" (`dispense`), aktif hanya bila `dist_status = SIAP`. Saat mengisi tampil volume berjalan. Bila `hw.valve = false`, tampil keadaan kosong.
- Penjualan: tarif per liter (Rp) dan volume target (L, untuk transaksi kartu), masing-masing dikirim lewat RPC.
- Pompa manual (hanya tampil di mode Manual): tombol Pompa ON / Pompa OFF (`manualPump { on }`).
- Sisa sesi operator: "Sesi operator: 3:42" dari `op_session_s`, atau "Tidak ada sesi. Tempelkan kartu operator di alat." Saat tidak ada sesi, semua kontrol kecuali STOP dinonaktifkan dengan tooltip penjelasan. Bila `op_session_s = -1` (artinya `hw.rfid = false`), tampilkan "Sesi RFID belum dipakai; perintah diotorisasi lewat akun dashboard" dan **tetap aktifkan kontrol**; perangkat menerima perintah dari akun operator dashboard dan tetap memutuskan interlock (FIRMWARE_SPEC.md 5.7). Simulator mock memakai perilaku yang sama pada preset "wiring saat ini".

Setiap pengiriman perintah: tombol menampilkan status memproses, lalu toast "Diterima" atau "Ditolak: <reason>". Timeout (mis. 10 s) ditampilkan sebagai "Tidak ada jawaban dari perangkat". Nilai di form baru berubah ke nilai baru setelah atribut perangkat ikut berubah.

### 5.5 Baris bawah

- **Status perangkat**: Pompa (ON / OFF), Valve (OPEN / CLOSED), Alarm aktif. Teks tetap: "ON dan OPEN menunjukkan perintah pengendali, bukan konfirmasi posisi fisik karena belum ada sensor umpan balik." Baris "Alarm terakhir" dari `alarm_event`.
- **Daftar alarm**: riwayat `alarm_event` terbaru (waktu, kode, pesan, aktif/selesai). Boleh digabung ke panel status perangkat atau panel sendiri.
- **Transaksi terakhir**: tabel dari `tx_event` (Waktu, Kartu, Volume (L), Biaya (Rp), Hasil). Hasil `DIHENTIKAN` dan `DITOLAK` diberi warna peringatan beserta alasannya.
- **Saldo kartu**: daftar dari atribut `balances`; input isi ulang (Rp) dan tombol "Isi ulang" (`topUp`) dengan pilihan kartu. Teks: "Hanya diproses jika sesi operator di perangkat masih berlaku (5 menit)."

### 5.6 Halaman tambahan

Halaman Analisis respons PID tidak ada. Sejak 2026-12-15 pompa kembali memakai PID (PWM), menggantikan histeresis ON/OFF dari HANDOFF_PERUBAHAN_DESAIN.md.

### 5.7 Gaya visual

- Latar krem terang, kartu putih dengan sudut membulat dan border tipis, warna utama hijau teal, STOP merah, aksi utama gelap (lihat mockup).
- Font sans-serif geometris untuk judul dan angka besar, sans-serif biasa untuk teks.
- Warna seri grafik tetap per data (level = teal, PWM pompa = cokelat/oranye). Warna status (hijau, kuning, merah) hanya untuk status, dan selalu disertai teks.
- Responsif: tampilan desktop seperti mockup; di layar sempit kartu dan panel ditumpuk satu kolom.

---

## 6. Simulator mode `mock`

Simulator dipakai untuk pengembangan dan demo tanpa alat. Ia harus berperilaku seperti firmware menurut proposal, supaya UI teruji pada kasus nyata.

- Telemetri dikirim setiap 5 detik (boleh dipercepat dengan faktor waktu, mis. 10x, lewat pengaturan tersembunyi).
- Model level sederhana: jarak air turun saat pompa ON, naik saat valve OPEN dan selama ada pemakaian. Pompa mengikuti PID dan pemetaan PWM yang sama dengan firmware: darurat ≤ 5 cm, jeda 3 s sebelum menyala lagi, median 5 bacaan, cuplik 200 ms.
- TDS sekitar 180 mg/L dan pH sekitar 7,4 dengan noise kecil.
- Transaksi otomatis sesekali (mis. tiap 2 menit) dari "Pelanggan 1" dan "Pelanggan 2", hanya bila RFID terpasang, mengikuti syarat buka valve (jarak ≤ 16 cm, saldo cukup) dan potong saldo sesuai volume terukur.
- Skenario yang bisa dipicu dari panel debug (hanya muncul di mode mock): TDS naik di atas 300, pH keluar rentang, sensor level gagal, pompa tidak menaikkan level, valve terbuka tanpa aliran, perangkat terputus 30 detik, sesi operator habis.
- RPC di simulator memakai validasi yang sama dengan tabel 4.5, termasuk penolakan karena fault, sesi habis, rentang nilai, dan interlock.
- `hw` di mode mock: semua `true`, supaya semua panel bisa dicoba. Sediakan juga preset "wiring saat ini" (valve, RFID, LCD, STOP = `false`).

---

## 7. Struktur proyek yang disarankan

```
dashboard/
├─ docs/                       # mockup dan wiring (sudah ada)
├─ src/
│  ├─ contract.ts              # key telemetri, atribut, kode alarm, tipe RPC, ambang
│  ├─ data/
│  │  ├─ DataSource.ts         # antarmuka bersama
│  │  ├─ thingsboard.ts        # REST + WebSocket + RPC
│  │  └─ mock/                 # simulator + skenario
│  ├─ state/                   # store (latest, history, alarms, tx, attributes)
│  ├─ components/              # kartu, grafik, panel kontrol, tabel, toast
│  ├─ pages/                   # Dashboard, Login
│  └─ lib/                     # format angka Indonesia, badge/koneksi
├─ .env.example
└─ README.md                   # cara menjalankan, mode mock vs thingsboard, kontrak data
```

Stack: Vite + React + TypeScript. Grafik: Recharts atau uPlot. Styling: CSS biasa atau Tailwind, dengan token warna di satu tempat. Tes unit (Vitest) untuk `contract.ts`, validasi RPC, perhitungan badge, dan logika data kedaluwarsa.

---

## 8. Kriteria selesai

Dashboard dianggap selesai bila semua butir ini terpenuhi di mode `mock`, dan butir yang memakai data asli lolos setelah perangkat terhubung:

- [ ] Tampilan desktop sesuai mockup; tidak ada kartu atau grafik kekeruhan.
- [ ] Indikator koneksi berubah ke "Data kedaluwarsa" dan "Perangkat terputus" saat skenario putus dijalankan; kontrol selain tampilan dinonaktifkan selama terputus.
- [ ] Grafik level (cm) menunjukkan level menuju dan bertahan di sekitar setpoint; grafik PWM pompa ikut berubah.
- [ ] Batas level yang melanggar aturan (mati ≤ 5, selisih < 3, nyala > 21) tidak bisa dikirim dan ditolak perangkat.
- [ ] Isi galon: valve OPEN, volume berjalan tampil, valve CLOSED di target, transaksi "Manual (dashboard)" tercatat tanpa potong saldo.
- [ ] Skenario TDS > 300 atau pH di luar rentang (hanya bila `quality_interlock = true`): badge berubah, status distribusi "Ditahan" dengan alasan, alarm tercatat, transaksi yang sedang berjalan berstatus "Dihentikan".
- [ ] Skenario sensor level gagal atau pompa tidak menaikkan level: `run_state = FAULT`, perintah selain STOP dan `resetFault` ditolak dengan alasan yang tampil.
- [ ] STOP darurat selalu bisa diklik dan menghasilkan pompa OFF serta valve CLOSED.
- [ ] Isi ulang saldo ditolak saat sesi operator habis dan diterima saat sesi aktif; saldo di panel berubah setelah atribut perangkat berubah.
- [ ] Panel RFID menampilkan "Belum terpasang" dengan preset "wiring saat ini" (valve dan LCD terpasang).
- [ ] Toast diterima/ditolak/timeout muncul untuk setiap perintah.
- [ ] `npm run build` dan `npm run test` lulus tanpa error; README menjelaskan cara beralih ke mode `thingsboard`.

---

## 9. Di luar cakupan

- Firmware ESP32 dan konfigurasi perangkat ThingsBoard (dikerjakan tim firmware/IoT). Dashboard hanya mengikuti kontrak di bagian 4.
- Pembayaran sungguhan. Saldo prabayar adalah simulasi (proposal 3.4).
- Sensor kekeruhan, sterilisasi, dan fitur lain yang tidak ada di wiring final.
