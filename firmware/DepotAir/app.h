// Antarmuka antar-task. Task kontrol (core 1) memiliki Process; task jaringan (core 0) dan task UI
// hanya bertukar pesan lewat antrean FreeRTOS dan buffer bersama yang dilindungi mutex.
#pragma once
#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <freertos/semphr.h>
#include <sys/time.h>

struct RpcIn  { char id[16]; char payload[512]; };   // jaringan -> kontrol
struct RpcOut { char id[16]; char payload[384]; };   // kontrol -> jaringan
struct EventOut { char payload[384]; };              // {"ts":..,"values":{"tx_event":{..}}}
struct UiCmd { enum Kind : uint8_t { OPERATOR, CUSTOMER, UNKNOWN_CARD, STOP } kind; char name[24]; };

/** Ringkasan untuk LCD (ditulis task kontrol tiap siklus). */
struct UiSnapshot {
  float levelCm, levelPct, pwmPct;
  bool haveLevel, pump, valve;
  char run[8], dist[9], alarm[20];
  int32_t session;
  bool mqtt;
};

struct Shared {
  SemaphoreHandle_t mtx;
  char telemetry[768];   // JSON siap kirim
  bool telemetryReady;
  char attrs[768];       // JSON atribut klien yang berubah
  bool attrsReady;
  UiSnapshot ui;
  volatile bool mqttConnected;
  volatile bool resendAttrs;   // jaringan minta semua atribut dikirim ulang (setelah reconnect)
};

extern Shared g;
extern QueueHandle_t qRpcIn, qRpcOut, qEvents, qUi;

/** Epoch ms bila waktu sudah sinkron NTP, selain itu 0. */
inline int64_t epochMs() {
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  if (tv.tv_sec < 1700000000) return 0;
  return static_cast<int64_t>(tv.tv_sec) * 1000 + tv.tv_usec / 1000;
}

void netTaskStart();   // net.cpp
void uiTaskStart();    // ui.cpp
