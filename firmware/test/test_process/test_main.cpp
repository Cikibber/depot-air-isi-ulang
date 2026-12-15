// HANDOFF_PERUBAHAN_DESAIN.md: histeresis pompa (jarak cm), pengaman, distribusi, transaksi isi galon.
// Ambang bawaan: nyala >= 12 cm, mati <= 7 cm, darurat <= 5 cm, minimal jual <= 16 cm.
#include <unity.h>

#include "../support/recorder.h"

void setUp() {}
void tearDown() {}

static void boot_stopped_pompa_off() {
  Recorder r;
  Process p(hwNone(), r);
  run(p, normal(14), 2);
  ASSERT_RUN(STOPPED, p);
  TEST_ASSERT_FALSE(p.pumpOn());
  ASSERT_DIST(DITAHAN, p);
}

static void histeresis_nyala_dan_mati() {
  Recorder r;
  Process p(hwNone(), r);
  run(p, normal(14), 1);
  TEST_ASSERT_TRUE(rpc(p, "start")["ok"]);
  run(p, normal(14), 0.2f);
  TEST_ASSERT_TRUE(p.pumpOn());       // jarak >= 12: air rendah
  run(p, normal(10), 2);
  TEST_ASSERT_TRUE(p.pumpOn());       // di antara 7 dan 12: tetap ON
  run(p, normal(7), 2);
  TEST_ASSERT_FALSE(p.pumpOn());      // jarak <= 7: OFF
  run(p, normal(10), 2);
  TEST_ASSERT_FALSE(p.pumpOn());      // di antara: tetap OFF
  run(p, normal(12), 1);
  TEST_ASSERT_TRUE(p.pumpOn());
}

static void jeda_3_detik_sebelum_nyala_lagi() {
  Recorder r;
  Process p(hwNone(), r);
  rpc(p, "start");
  run(p, normal(14), 1);
  TEST_ASSERT_TRUE(p.pumpOn());
  run(p, normal(7), 1);               // OFF langsung
  TEST_ASSERT_FALSE(p.pumpOn());
  run(p, normal(13), 1.2f);           // median sudah >= 12, tetapi belum 3 s sejak OFF
  TEST_ASSERT_FALSE(p.pumpOn());
  run(p, normal(13), 2);
  TEST_ASSERT_TRUE(p.pumpOn());
}

static void median_5_bacaan_menahan_satu_lonjakan() {
  Recorder r;
  Process p(hwNone(), r);
  run(p, normal(10), 1);
  p.tick(normal(30), DT, NOW);        // satu pantulan liar
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 10, p.levelCm());
  TEST_ASSERT_FLOAT_WITHIN(0.1f, 55, p.levelPct());  // (21 - 10) / 20
}

static void darurat_penuh_di_semua_mode() {
  Recorder r;
  Process p(hwNone(), r);
  rpc(p, "start");
  rpc(p, "setMode", R"({"mode":"MANUAL"})");
  run(p, normal(10), 1);
  TEST_ASSERT_TRUE(rpc(p, "manualPump", R"({"on":true})")["ok"]);
  run(p, normal(10), 0.2f);
  TEST_ASSERT_TRUE(p.pumpOn());
  run(p, normal(5), 1);               // <= 5 cm
  TEST_ASSERT_FALSE(p.pumpOn());
  TEST_ASSERT_TRUE(p.alarmActive(Alarm::LEVEL_FULL));
  TEST_ASSERT_FALSE(rpc(p, "manualPump", R"({"on":true})")["ok"]);
  run(p, normal(6.5f), 1);            // belum di atas batas mati 7 cm: masih aktif
  TEST_ASSERT_TRUE(p.alarmActive(Alarm::LEVEL_FULL));
  run(p, normal(7.5f), 1);
  TEST_ASSERT_FALSE(p.alarmActive(Alarm::LEVEL_FULL));
  TEST_ASSERT_FALSE(p.pumpOn());      // manualOn direset oleh darurat
  TEST_ASSERT_TRUE(r.has("alarm_event", "LEVEL_FULL"));
}

static void sensor_level_gagal_5_kali_fault() {
  Recorder r;
  Process p(hwNone(), r);
  run(p, normal(14), 1);
  rpc(p, "start");
  SensorInput bad = normal(14);
  bad.levelValid = false;
  for (int i = 0; i < 4; i++) p.tick(bad, DT, NOW);
  ASSERT_RUN(RUNNING, p);
  p.tick(bad, DT, NOW);  // ke-5
  ASSERT_RUN(FAULT, p);
  TEST_ASSERT_TRUE(p.alarmActive(Alarm::LEVEL_SENSOR_FAIL));
  TEST_ASSERT_FALSE(p.pumpOn());
  TEST_ASSERT_FALSE(rpc(p, "resetFault")["ok"]);  // sensor masih gagal
  p.tick(normal(14), DT, NOW);
  TEST_ASSERT_TRUE(rpc(p, "resetFault")["ok"]);
  ASSERT_RUN(STOPPED, p);
}

static void bacaan_valid_menyela_menghitung_ulang() {
  Recorder r;
  Process p(hwNone(), r);
  rpc(p, "start");
  SensorInput bad = normal(10);
  bad.levelValid = false;
  for (int k = 0; k < 3; k++) {
    for (int i = 0; i < 4; i++) p.tick(bad, DT, NOW);
    p.tick(normal(10), DT, NOW);
  }
  TEST_ASSERT_FALSE(p.alarmActive(Alarm::LEVEL_SENSOR_FAIL));
}

static void pompa_tanpa_turun_1cm_120s_fault() {
  Recorder r;
  Process p(hwNone(), r);
  run(p, normal(14), 1);
  rpc(p, "start");
  run(p, normal(14), 119);
  ASSERT_RUN(RUNNING, p);
  run(p, normal(13.5f), 2);           // turun hanya 0,5 cm
  ASSERT_RUN(FAULT, p);
  TEST_ASSERT_TRUE(p.alarmActive(Alarm::PUMP_NO_RISE));
  TEST_ASSERT_FALSE(p.pumpOn());
}

static void jendela_pump_no_rise_direset_tiap_turun_1cm() {
  Recorder r;
  Process p(hwNone(), r);
  run(p, normal(16), 1);
  rpc(p, "start");
  float cm = 16;
  for (int i = 0; i < 4; i++) { run(p, normal(cm), 100); cm -= 1.0f; }  // 400 s, turun 1 cm tiap 100 s
  ASSERT_RUN(RUNNING, p);
  TEST_ASSERT_TRUE(p.pumpOn());       // 13 cm: masih di atas batas nyala
}

static void kualitas_hanya_monitoring() {
  Recorder r;
  Process p(hwValve(), r);
  rpc(p, "start");
  SensorInput s = normal(10);
  s.tds = 450;
  s.ph = 5.0f;
  run(p, s, 1);
  ASSERT_DIST(SIAP, p);               // QUALITY_INTERLOCK 0: tidak menahan
  TEST_ASSERT_FALSE(p.alarmActive(Alarm::TDS_HIGH));
  TEST_ASSERT_FALSE(p.alarmActive(Alarm::PH_OUT));
  s.tdsValid = false;
  run(p, s, 1);
  ASSERT_DIST(SIAP, p);
  JsonDocument a;
  p.writeAttributes(a.to<JsonObject>(), Process::CH_HW);
  TEST_ASSERT_FALSE(a["quality_interlock"].as<bool>());
  TEST_ASSERT_FALSE(a["quality_calibrated"].as<bool>());
}

static void level_rendah_menahan_distribusi() {
  Recorder r;
  Process p(hwValve(), r);
  rpc(p, "start");
  run(p, normal(16), 2);
  ASSERT_DIST(SIAP, p);               // <= 16 cm
  run(p, normal(16.5f), 2);
  ASSERT_DIST(DITAHAN, p);
  TEST_ASSERT_EQUAL_STRING("Air di bawah batas jual (jarak > 16 cm)", p.distReason());
}

static void flow_tidak_valid_menahan_bila_ada_valve() {
  Recorder r;
  Process p(hwValve(), r);
  rpc(p, "start");
  SensorInput s = normal(10);
  s.flowValid = false;
  run(p, s, 1);
  ASSERT_DIST(DITAHAN, p);
  TEST_ASSERT_TRUE(p.alarmActive(Alarm::SENSOR_INVALID));
}

static void stop_mematikan_pompa_dan_valve() {
  Recorder r;
  Process p(hwValve(), r);
  run(p, normal(14), 1);
  rpc(p, "start");
  run(p, normal(14), 1);
  TEST_ASSERT_TRUE(p.pumpOn());
  TEST_ASSERT_TRUE(rpc(p, "dispense", R"({"liters":1})")["ok"]);
  TEST_ASSERT_TRUE(p.valveOpen());
  TEST_ASSERT_TRUE(rpc(p, "stop")["ok"]);
  TEST_ASSERT_FALSE(p.pumpOn());
  TEST_ASSERT_FALSE(p.valveOpen());
  TEST_ASSERT_TRUE(p.alarmActive(Alarm::STOP_PRESSED));
  ASSERT_RUN(STOPPED, p);
  TEST_ASSERT_TRUE(r.has("tx_event", "dihentikan operator"));
}

static void isi_galon_dashboard_selesai_tanpa_potong_saldo() {
  Recorder r;
  Process p(hwValve(), r);
  p.addCard("Pelanggan 1", 1000);
  rpc(p, "start");
  run(p, normal(10), 1);
  JsonDocument rep = rpc(p, "dispense", R"({"liters":0.6})");
  TEST_ASSERT_TRUE(rep["ok"]);
  TEST_ASSERT_EQUAL_STRING("OPEN", rep["applied"]["valve_cmd"]);
  ASSERT_DIST(BERJALAN, p);
  run(p, normal(10, 1.5f), 25);       // 1,5 L/menit x 25 s = 0,625 L
  TEST_ASSERT_FALSE(p.txActive());
  TEST_ASSERT_FALSE(p.valveOpen());
  TEST_ASSERT_TRUE(r.has("tx_event", "\"card\":\"Manual (dashboard)\""));
  TEST_ASSERT_TRUE(r.has("tx_event", "\"result\":\"SELESAI\""));
  TEST_ASSERT_TRUE(r.has("tx_event", "\"cost_rp\":30"));  // 0,6 L x 500 Rp, dicatat saja
  TEST_ASSERT_EQUAL(1000, p.card(0).balance);
  TEST_ASSERT_FALSE(r.changed & Process::CH_BALANCES);
}

static void isi_galon_ditolak_bila_tidak_siap() {
  Recorder r;
  Process p(hwValve(), r);
  run(p, normal(10), 1);
  TEST_ASSERT_EQUAL_STRING("Sistem berhenti, tekan START dulu", rpc(p, "dispense", R"({"liters":0.6})")["reason"]);
  rpc(p, "start");
  run(p, normal(18), 2);
  TEST_ASSERT_EQUAL_STRING("Air di bawah batas jual (jarak > 16 cm)", rpc(p, "dispense", R"({"liters":0.6})")["reason"]);
  Recorder r2;
  Process q(hwNone(), r2);
  rpc(q, "start");
  run(q, normal(10), 1);
  TEST_ASSERT_EQUAL_STRING("Valve belum terpasang", rpc(q, "dispense", R"({"liters":0.6})")["reason"]);
  TEST_ASSERT_FALSE(q.valveOpen());
}

static void valve_ditutup_level_rendah_flow_none_dan_batas_waktu() {
  // level rendah di tengah pengisian
  Recorder r;
  Process p(hwValve(), r);
  rpc(p, "start");
  run(p, normal(15), 1);
  rpc(p, "dispense", R"({"liters":2})");
  run(p, normal(15, 1.0f), 3);
  run(p, normal(17, 1.0f), 1);
  TEST_ASSERT_FALSE(p.valveOpen());
  TEST_ASSERT_TRUE(p.alarmActive(Alarm::LEVEL_LOW_STOP));
  TEST_ASSERT_TRUE(r.has("tx_event", "level rendah"));
  // tidak ada aliran 10 s setelah jeda 5 s
  Recorder r2;
  Process q(hwValve(), r2);
  rpc(q, "start");
  run(q, normal(10), 1);
  rpc(q, "dispense", R"({"liters":1})");
  run(q, normal(10, 0), 14);
  TEST_ASSERT_TRUE(q.txActive());
  run(q, normal(10, 0), 2);
  TEST_ASSERT_FALSE(q.txActive());
  TEST_ASSERT_TRUE(q.alarmActive(Alarm::FLOW_NONE));
  // aliran terlalu lambat: valve ditutup setelah 60 s
  Recorder r3;
  Process v(hwValve(), r3);
  rpc(v, "start");
  run(v, normal(10), 1);
  rpc(v, "dispense", R"({"liters":2})");
  run(v, normal(10, 0.5f), 59);
  TEST_ASSERT_TRUE(v.valveOpen());
  run(v, normal(10, 0.5f), 1.2f);
  TEST_ASSERT_FALSE(v.valveOpen());
  TEST_ASSERT_TRUE(r3.has("tx_event", "batas waktu valve"));
}

static void valve_tidak_pernah_terbuka_tanpa_hw_valve() {
  Recorder r;
  Process p(hwNone(), r);
  p.addCard("Pelanggan 1", 10000);
  rpc(p, "start");
  run(p, normal(10), 1);
  p.customerCard("Pelanggan 1", NOW);
  run(p, normal(10), 1);
  TEST_ASSERT_FALSE(p.valveOpen());
  JsonDocument t;
  p.writeTelemetry(t.to<JsonObject>());
  TEST_ASSERT_EQUAL_STRING("CLOSED", t["valve_cmd"]);
  TEST_ASSERT_EQUAL(-1, t["op_session_s"].as<int>());
}

static void kartu_pelanggan_memotong_saldo() {
  Recorder r;
  Process p(hwAll(), r);
  p.addCard("Pelanggan 1", 10000);
  p.addCard("Pelanggan 2", 100);
  p.operatorCard();
  rpc(p, "start");
  run(p, normal(10), 1);
  p.customerCard(nullptr, NOW);
  TEST_ASSERT_TRUE(r.has("tx_event", "kartu tidak terdaftar"));
  p.customerCard("Pelanggan 2", NOW);
  TEST_ASSERT_TRUE(r.has("tx_event", "saldo tidak cukup"));
  p.customerCard("Pelanggan 1", NOW);
  TEST_ASSERT_TRUE(p.valveOpen());
  run(p, normal(10, 1.5f), 25);
  TEST_ASSERT_FALSE(p.txActive());
  TEST_ASSERT_TRUE(p.card(0).balance < 10000 && p.card(0).balance >= 10000 - 320);
}

static void telemetri_kunci_baru() {
  Recorder r;
  Process p(hwValve(), r);
  run(p, normal(11), 1);
  JsonDocument t;
  p.writeTelemetry(t.to<JsonObject>());
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 11, t["level_cm"].as<float>());
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 50, t["level_pct"].as<float>());
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 2.5f, t["ph_v"].as<float>());
  TEST_ASSERT_EQUAL_STRING("OFF", t["pump_cmd"]);
  TEST_ASSERT_TRUE(t["volume_tx_l"].is<float>());
  TEST_ASSERT_FALSE(t["pwm_pct"].is<float>());
  TEST_ASSERT_FALSE(t["setpoint_pct"].is<float>());
  JsonDocument a;
  p.writeAttributes(a.to<JsonObject>(), 0xFFFFFFFF);
  TEST_ASSERT_EQUAL_FLOAT(12, a["pump_on_cm"].as<float>());
  TEST_ASSERT_EQUAL_FLOAT(7, a["pump_off_cm"].as<float>());
  TEST_ASSERT_EQUAL_FLOAT(125, a["flow_pulses_per_l"].as<float>());
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(boot_stopped_pompa_off);
  RUN_TEST(histeresis_nyala_dan_mati);
  RUN_TEST(jeda_3_detik_sebelum_nyala_lagi);
  RUN_TEST(median_5_bacaan_menahan_satu_lonjakan);
  RUN_TEST(darurat_penuh_di_semua_mode);
  RUN_TEST(sensor_level_gagal_5_kali_fault);
  RUN_TEST(bacaan_valid_menyela_menghitung_ulang);
  RUN_TEST(pompa_tanpa_turun_1cm_120s_fault);
  RUN_TEST(jendela_pump_no_rise_direset_tiap_turun_1cm);
  RUN_TEST(kualitas_hanya_monitoring);
  RUN_TEST(level_rendah_menahan_distribusi);
  RUN_TEST(flow_tidak_valid_menahan_bila_ada_valve);
  RUN_TEST(stop_mematikan_pompa_dan_valve);
  RUN_TEST(isi_galon_dashboard_selesai_tanpa_potong_saldo);
  RUN_TEST(isi_galon_ditolak_bila_tidak_siap);
  RUN_TEST(valve_ditutup_level_rendah_flow_none_dan_batas_waktu);
  RUN_TEST(valve_tidak_pernah_terbuka_tanpa_hw_valve);
  RUN_TEST(kartu_pelanggan_memotong_saldo);
  RUN_TEST(telemetri_kunci_baru);
  return UNITY_END();
}
