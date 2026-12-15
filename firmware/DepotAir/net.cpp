// Task jaringan (core 0): WiFi, NTP, MQTT over TLS ke ThingsBoard Cloud, telemetri, atribut klien,
// kejadian, dan RPC. Tidak pernah menyentuh Process; hanya bertukar pesan dengan task kontrol.
// Topik (ThingsBoard MQTT Device API, dicek 2026-11-18):
//   v1/devices/me/telemetry, v1/devices/me/attributes, v1/devices/me/rpc/request/+ , v1/devices/me/rpc/response/{id}
#include "config.h"

#if ENABLE_NETWORK
#include <PubSubClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>

#include "app.h"
#include "root_ca.h"

#if __has_include("secrets.h")
#include "secrets.h"
#else
#error "Salin secrets.example.h menjadi secrets.h (di folder sketch DepotAir) lalu isi, atau set ENABLE_NETWORK 0 di config.h"
#endif

static const char* T_TELEMETRY = "v1/devices/me/telemetry";
static const char* T_ATTRS = "v1/devices/me/attributes";
static const char* T_RPC_SUB = "v1/devices/me/rpc/request/+";
static const char* T_RPC_REQ_PREFIX = "v1/devices/me/rpc/request/";
static const char* T_RPC_RES_PREFIX = "v1/devices/me/rpc/response/";

static WiFiClientSecure tls;
static PubSubClient mqtt(tls);

/** Permintaan RPC masuk: diteruskan ke task kontrol. Bila antrean penuh, langsung ditolak. */
static void onMessage(char* topic, byte* payload, unsigned int len) {
  const size_t pre = strlen(T_RPC_REQ_PREFIX);
  if (strncmp(topic, T_RPC_REQ_PREFIX, pre) != 0) return;
  RpcIn in;
  strlcpy(in.id, topic + pre, sizeof in.id);
  if (len >= sizeof in.payload) len = sizeof in.payload - 1;
  memcpy(in.payload, payload, len);
  in.payload[len] = '\0';
  if (xQueueSend(qRpcIn, &in, 0) != pdTRUE) {
    char t[64];
    snprintf(t, sizeof t, "%s%s", T_RPC_RES_PREFIX, in.id);
    mqtt.publish(t, "{\"ok\":false,\"reason\":\"Perangkat sibuk, coba lagi\",\"applied\":{}}");
  }
}

static bool connectMqtt() {
  // client id unik per perangkat; autentikasi ThingsBoard: username = access token
  char cid[32];
  snprintf(cid, sizeof cid, "depot-%012llx", static_cast<unsigned long long>(ESP.getEfuseMac()));
  if (!mqtt.connect(cid, TB_TOKEN, nullptr)) {
    Serial.printf("[net] MQTT gagal, state=%d\n", mqtt.state());
    return false;
  }
  mqtt.subscribe(T_RPC_SUB, 1);
  Serial.println("[net] MQTT terhubung ke ThingsBoard");
  // Perintah yang tiba saat terputus tidak diproses (tidak ada antrean): buang sisa jawaban lama.
  xQueueReset(qRpcOut);
  return true;
}

static void netTask(void*) {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  tls.setCACert(TB_ROOT_CA);
  tls.setHandshakeTimeout(10);
  mqtt.setServer(TB_HOST, TB_PORT);
  mqtt.setBufferSize(1024);
  mqtt.setKeepAlive(30);
  mqtt.setSocketTimeout(5);
  mqtt.setCallback(onMessage);

  bool ntpStarted = false;
  bool attrsAllSent = false;
  uint32_t lastTry = 0;
  for (;;) {
    const uint32_t ms = millis();
    if (WiFi.status() != WL_CONNECTED) {
      g.mqttConnected = false;
      if (ms - lastTry >= RECONNECT_PERIOD_MS) { lastTry = ms; WiFi.reconnect(); }
    } else {
      if (!ntpStarted) { configTime(0, 0, NTP_SERVER, NTP_SERVER2); ntpStarted = true; }
      if (!mqtt.connected()) {
        g.mqttConnected = false;
        attrsAllSent = false;
        if (ms - lastTry >= RECONNECT_PERIOD_MS) { lastTry = ms; g.mqttConnected = connectMqtt(); }
      } else {
        g.mqttConnected = true;
        mqtt.loop();

        char buf[768];
        bool send = false;
        // telemetri terbaru
        xSemaphoreTake(g.mtx, portMAX_DELAY);
        if (g.telemetryReady) { strlcpy(buf, g.telemetry, sizeof buf); g.telemetryReady = false; send = true; }
        xSemaphoreGive(g.mtx);
        if (send) mqtt.publish(T_TELEMETRY, buf);
        // atribut klien: kirim yang berubah; setelah (re)connect kirim semuanya lewat task kontrol
        send = false;
        xSemaphoreTake(g.mtx, portMAX_DELAY);
        if (g.attrsReady) { strlcpy(buf, g.attrs, sizeof buf); g.attrsReady = false; send = true; }
        xSemaphoreGive(g.mtx);
        if (send) mqtt.publish(T_ATTRS, buf);
        if (!attrsAllSent) { attrsAllSent = true; g.resendAttrs = true; }  // task kontrol menyiapkan semua atribut
        // kejadian
        EventOut e;
        while (xQueueReceive(qEvents, &e, 0) == pdTRUE) mqtt.publish(T_TELEMETRY, e.payload);
        // jawaban RPC
        RpcOut out;
        while (xQueueReceive(qRpcOut, &out, 0) == pdTRUE) {
          char t[64];
          snprintf(t, sizeof t, "%s%s", T_RPC_RES_PREFIX, out.id);
          mqtt.publish(t, out.payload);
        }
      }
    }
    vTaskDelay(pdMS_TO_TICKS(20));
  }
}

void netTaskStart() { xTaskCreatePinnedToCore(netTask, "net", 12288, nullptr, 3, nullptr, 0); }

#endif  // ENABLE_NETWORK
