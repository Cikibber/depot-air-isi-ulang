// Perekam kejadian untuk tes native. Logika proses di-include langsung (satu unit kompilasi per tes).
#pragma once
#include <string.h>

#include <string>
#include <vector>

#include "pid.cpp"
#include "process.cpp"
#include "process_rpc.cpp"

struct Recorder : EventSink {
  struct Ev { std::string key, json; };
  std::vector<Ev> events;
  uint32_t changed = 0;

  void onEvent(const char* key, JsonObjectConst v) override {
    std::string s;
    serializeJson(v, s);
    events.push_back({key, s});
  }
  void onChanged(uint32_t mask) override { changed |= mask; }

  bool has(const char* key, const char* fragment) const {
    for (auto& e : events) if (e.key == key && e.json.find(fragment) != std::string::npos) return true;
    return false;
  }
};

constexpr int64_t NOW = 1763430720000LL;  // epoch ms tetap untuk tes
constexpr float DT = 0.2f;

/** Sensor normal: jarak air cm, TDS 180, pH 7,4, flow L/menit. */
inline SensorInput normal(float cm, float flowLpm = 0) {
  SensorInput s;
  s.levelValid = true; s.levelCm = cm;
  s.tdsValid = true; s.tds = 180;
  s.phValid = true; s.ph = 7.4f; s.phV = 2.5f;
  s.flowValid = true; s.flowLpm = flowLpm; s.flowLiters = flowLpm / 60.0f * DT;
  return s;
}

inline void run(Process& p, const SensorInput& s, float seconds, int64_t now = NOW) {
  for (int i = 0; i < static_cast<int>(seconds / DT + 0.5f); i++) p.tick(s, DT, now);
}

/** Kirim RPC dengan cmd_id unik dan expires_at valid. */
inline JsonDocument rpc(Process& p, const char* method, const char* paramsJson = "{}", bool synced = true,
                        int64_t expiresAt = NOW + 30000, const char* cmdId = nullptr) {
  static int counter = 0;
  JsonDocument params;
  deserializeJson(params, paramsJson);
  char id[24];
  snprintf(id, sizeof id, "cmd-%d", ++counter);
  params["cmd_id"] = cmdId ? cmdId : id;
  params["expires_at"] = expiresAt;
  JsonDocument reply;
  p.handleRpc(method, params.as<JsonVariantConst>(), reply, NOW, synced);
  return reply;
}

inline HwFlags hwNone() { return {false, false, false, false}; }
inline HwFlags hwValve() { return {true, false, true, false}; }  // rakitan sekarang: valve + LCD
inline HwFlags hwAll() { return {true, true, true, true}; }

#define ASSERT_RUN(expected, p) TEST_ASSERT_EQUAL(static_cast<int>(RunState::expected), static_cast<int>((p).runState()))
#define ASSERT_DIST(expected, p) TEST_ASSERT_EQUAL(static_cast<int>(DistStatus::expected), static_cast<int>((p).distStatus()))
