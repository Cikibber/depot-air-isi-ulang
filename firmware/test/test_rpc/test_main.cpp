// Validasi RPC: rentang, ambang level, manualPump {on}, expires_at, cmd_id ganda, otorisasi hw.rfid, fault.
#include <unity.h>

#include "../support/recorder.h"

void setUp() {}
void tearDown() {}

static const char* reason(const JsonDocument& d) { return d["reason"].as<const char*>(); }

static void ambang_level_divalidasi() {
  Recorder r;
  Process p(hwNone(), r);
  TEST_ASSERT_EQUAL_STRING("Batas mati harus lebih dari 5 cm (batas darurat)",
                           reason(rpc(p, "setLevelThresholds", R"({"on_cm":12,"off_cm":5})")));
  TEST_ASSERT_EQUAL_STRING("Batas nyala harus minimal 3 cm lebih besar dari batas mati",
                           reason(rpc(p, "setLevelThresholds", R"({"on_cm":9.9,"off_cm":7})")));
  TEST_ASSERT_EQUAL_STRING("Batas nyala maksimum 21 cm (tangki kosong)",
                           reason(rpc(p, "setLevelThresholds", R"({"on_cm":22,"off_cm":8})")));
  TEST_ASSERT_EQUAL_STRING("Batas nyala dan batas mati harus berupa angka",
                           reason(rpc(p, "setLevelThresholds", R"({"on_cm":"12","off_cm":7})")));
  TEST_ASSERT_EQUAL_FLOAT(12, p.onCm());
  JsonDocument ok = rpc(p, "setLevelThresholds", R"({"on_cm":14,"off_cm":8})");
  TEST_ASSERT_TRUE(ok["ok"]);
  TEST_ASSERT_EQUAL_FLOAT(14, ok["applied"]["pump_on_cm"].as<float>());
  TEST_ASSERT_EQUAL_FLOAT(14, p.onCm());
  TEST_ASSERT_EQUAL_FLOAT(8, p.offCm());
  TEST_ASSERT_TRUE(r.changed & Process::CH_THRESH);
  TEST_ASSERT_TRUE(rpc(p, "setLevelThresholds", R"({"on_cm":21,"off_cm":5.1})")["ok"]);  // batas tepi
}

static void ambang_baru_dipakai_histeresis() {
  Recorder r;
  Process p(hwNone(), r);
  rpc(p, "start");
  run(p, normal(13), 1);
  TEST_ASSERT_TRUE(p.pumpOn());
  rpc(p, "setLevelThresholds", R"({"on_cm":15,"off_cm":10})");
  run(p, normal(10), 2);
  TEST_ASSERT_FALSE(p.pumpOn());
  run(p, normal(14), 5);
  TEST_ASSERT_FALSE(p.pumpOn());      // 14 < 15: belum nyala
}

static void parameter_lain() {
  Recorder r;
  Process p(hwNone(), r);
  TEST_ASSERT_FALSE(rpc(p, "setTariff", R"({"rp_per_l":2.5})")["ok"]);
  TEST_ASSERT_FALSE(rpc(p, "setTariff", R"({"rp_per_l":0})")["ok"]);
  TEST_ASSERT_TRUE(rpc(p, "setTariff", R"({"rp_per_l":600})")["ok"]);
  TEST_ASSERT_EQUAL(600, p.tariff());
  TEST_ASSERT_FALSE(rpc(p, "setTargetVolume", R"({"liters":2.5})")["ok"]);
  TEST_ASSERT_TRUE(rpc(p, "setTargetVolume", R"({"liters":1.5})")["ok"]);
  TEST_ASSERT_FALSE(rpc(p, "setMode", R"({"mode":"X"})")["ok"]);
  TEST_ASSERT_EQUAL_STRING("Volume isi 0,1 sampai 2 L", reason(rpc(p, "dispense", R"({"liters":0.05})")));
  TEST_ASSERT_EQUAL_STRING("Volume isi 0,1 sampai 2 L", reason(rpc(p, "dispense", R"({"liters":2.1})")));
  TEST_ASSERT_EQUAL_STRING("Method tidak dikenal", reason(rpc(p, "bukaSemua")));
  TEST_ASSERT_EQUAL_STRING("Method tidak dikenal", reason(rpc(p, "setSetpoint", R"({"value":50})")));
  TEST_ASSERT_EQUAL_STRING("Method tidak dikenal", reason(rpc(p, "setPid", R"({"kp":1,"ki":0,"kd":0})")));
}

static void manual_pump_on_off_dan_mode() {
  Recorder r;
  Process p(hwNone(), r);
  run(p, normal(10), 1);
  rpc(p, "start");
  TEST_ASSERT_EQUAL_STRING("Kontrol pompa manual hanya di mode Manual", reason(rpc(p, "manualPump", R"({"on":true})")));
  rpc(p, "setMode", R"({"mode":"MANUAL"})");
  TEST_ASSERT_EQUAL_STRING("Perintah pompa harus ON atau OFF", reason(rpc(p, "manualPump", R"({"on":1})")));
  TEST_ASSERT_FALSE(rpc(p, "manualPump", R"({"pwm_pct":50})")["ok"]);
  JsonDocument ok = rpc(p, "manualPump", R"({"on":true})");
  TEST_ASSERT_TRUE(ok["ok"]);
  TEST_ASSERT_EQUAL_STRING("ON", ok["applied"]["pump_cmd"]);
  run(p, normal(10), 0.2f);
  TEST_ASSERT_TRUE(p.pumpOn());
  TEST_ASSERT_TRUE(rpc(p, "manualPump", R"({"on":false})")["ok"]);
  run(p, normal(10), 0.2f);
  TEST_ASSERT_FALSE(p.pumpOn());
  // pindah ke AUTO dan kembali: perintah manual dilupakan
  rpc(p, "manualPump", R"({"on":true})");
  rpc(p, "setMode", R"({"mode":"AUTO"})");
  rpc(p, "setMode", R"({"mode":"MANUAL"})");
  run(p, normal(10), 4);
  TEST_ASSERT_FALSE(p.pumpOn());
}

static void expires_at_dan_cmd_id_ganda() {
  Recorder r;
  Process p(hwNone(), r);
  TEST_ASSERT_EQUAL_STRING("Perintah kedaluwarsa", reason(rpc(p, "setTariff", R"({"rp_per_l":550})", true, NOW - 1)));
  TEST_ASSERT_TRUE(rpc(p, "setTariff", R"({"rp_per_l":550})", true, NOW + 30000, "abc")["ok"]);
  TEST_ASSERT_EQUAL_STRING("Perintah ganda, sudah diproses",
                           reason(rpc(p, "setTariff", R"({"rp_per_l":700})", true, NOW + 30000, "abc")));
  TEST_ASSERT_EQUAL(550, p.tariff());
  for (int i = 0; i < 16; i++) rpc(p, "setTariff", R"({"rp_per_l":550})");  // hanya 16 terakhir diingat
  TEST_ASSERT_TRUE(rpc(p, "setTariff", R"({"rp_per_l":700})", true, NOW + 30000, "abc")["ok"]);
  JsonDocument params, reply;
  params["rp_per_l"] = 500;
  params["expires_at"] = NOW + 30000;
  p.handleRpc("setTariff", params.as<JsonVariantConst>(), reply, NOW, true);
  TEST_ASSERT_EQUAL_STRING("cmd_id wajib diisi", reason(reply));
}

static void waktu_belum_sinkron_hanya_stop() {
  Recorder r;
  Process p(hwNone(), r);
  TEST_ASSERT_EQUAL_STRING("Waktu perangkat belum sinkron", reason(rpc(p, "start", "{}", false)));
  TEST_ASSERT_TRUE(rpc(p, "stop", "{}", false)["ok"]);
}

static void konsol_serial_lokal_tetap_kena_validasi() {
  Recorder r;
  Process p(hwNone(), r);
  JsonDocument params, reply;
  p.handleRpc("start", params.as<JsonVariantConst>(), reply, 0, false, true);  // tanpa waktu, tanpa cmd_id
  TEST_ASSERT_TRUE(reply["ok"]);
  params["on_cm"] = 8;
  params["off_cm"] = 7;
  p.handleRpc("setLevelThresholds", params.as<JsonVariantConst>(), reply, 0, false, true);
  TEST_ASSERT_FALSE(reply["ok"]);
}

static void otorisasi_hw_rfid() {
  // OPERATOR_SESSION_REQUIRED = false: RFID terpasang pun, perintah dashboard tidak butuh sesi kartu operator.
  static_assert(!contract::OPERATOR_SESSION_REQUIRED, "tes ini untuk mode tanpa sesi");
  Recorder r;
  Process q(hwAll(), r);
  q.addCard("Pelanggan 1", 0);
  TEST_ASSERT_EQUAL(-1, q.opSession());
  TEST_ASSERT_TRUE(rpc(q, "topUp", R"({"card":"Pelanggan 1","amount_rp":1000})")["ok"]);
  TEST_ASSERT_EQUAL(1000, q.card(0).balance);
  TEST_ASSERT_EQUAL_STRING("Kartu tidak terdaftar", reason(rpc(q, "topUp", R"({"card":"X","amount_rp":1000})")));
  q.operatorCard();
  run(q, normal(10), 301);
  TEST_ASSERT_EQUAL(-1, q.opSession());
  TEST_ASSERT_TRUE(rpc(q, "setLevelThresholds", R"({"on_cm":12,"off_cm":7})")["ok"]);
}

static void fault_hanya_stop_dan_reset() {
  Recorder r;
  Process p(hwValve(), r);
  run(p, normal(10), 1);
  rpc(p, "start");
  SensorInput bad = normal(10);
  bad.levelValid = false;
  run(p, bad, 1.2f);
  ASSERT_RUN(FAULT, p);
  const char* methods[][2] = {{"start", "{}"},
                              {"setMode", R"({"mode":"AUTO"})"},
                              {"setLevelThresholds", R"({"on_cm":12,"off_cm":7})"},
                              {"setTariff", R"({"rp_per_l":500})"},
                              {"setTargetVolume", R"({"liters":1})"},
                              {"manualPump", R"({"on":false})"},
                              {"dispense", R"({"liters":0.6})"}};
  for (auto& m : methods) {
    JsonDocument d = rpc(p, m[0], m[1]);
    TEST_ASSERT_FALSE_MESSAGE(d["ok"], m[0]);
    TEST_ASSERT_NOT_NULL(strstr(reason(d), "Fault aktif"));
  }
  TEST_ASSERT_TRUE(rpc(p, "stop")["ok"]);
  run(p, normal(10), 0.2f);
  TEST_ASSERT_TRUE(rpc(p, "resetFault")["ok"]);
}

static void setiap_perintah_tercatat_cmd_log() {
  Recorder r;
  Process p(hwNone(), r);
  rpc(p, "setLevelThresholds", R"({"on_cm":12,"off_cm":7})", true, NOW + 30000, "id-ok");
  rpc(p, "setLevelThresholds", R"({"on_cm":12,"off_cm":4})", true, NOW + 30000, "id-tolak");
  TEST_ASSERT_TRUE(r.has("cmd_log", "\"cmd_id\":\"id-ok\",\"method\":\"setLevelThresholds\",\"ok\":true"));
  TEST_ASSERT_TRUE(r.has("cmd_log", "\"cmd_id\":\"id-tolak\",\"method\":\"setLevelThresholds\",\"ok\":false"));
}

static void jawaban_selalu_berbentuk_kontrak() {
  Recorder r;
  Process p(hwNone(), r);
  JsonDocument ok = rpc(p, "setTariff", R"({"rp_per_l":700})");
  TEST_ASSERT_TRUE(ok["ok"].is<bool>());
  TEST_ASSERT_TRUE(ok["reason"].is<const char*>());
  TEST_ASSERT_EQUAL(700, ok["applied"]["tariff_rp_per_l"].as<int>());
  JsonDocument no = rpc(p, "tidakAda");
  TEST_ASSERT_TRUE(no["ok"].is<bool>());
  TEST_ASSERT_TRUE(no["reason"].is<const char*>());
  TEST_ASSERT_FALSE(no["applied"].is<JsonObject>());
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(ambang_level_divalidasi);
  RUN_TEST(ambang_baru_dipakai_histeresis);
  RUN_TEST(parameter_lain);
  RUN_TEST(manual_pump_on_off_dan_mode);
  RUN_TEST(expires_at_dan_cmd_id_ganda);
  RUN_TEST(waktu_belum_sinkron_hanya_stop);
  RUN_TEST(konsol_serial_lokal_tetap_kena_validasi);
  RUN_TEST(otorisasi_hw_rfid);
  RUN_TEST(fault_hanya_stop_dan_reset);
  RUN_TEST(setiap_perintah_tercatat_cmd_log);
  RUN_TEST(jawaban_selalu_berbentuk_kontrak);
  return UNITY_END();
}
