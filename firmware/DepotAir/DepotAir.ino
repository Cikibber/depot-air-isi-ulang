// Firmware depot air minum isi ulang (FIRMWARE_SPEC.md + HANDOFF_PERUBAHAN_DESAIN.md).
// Buka file ini di Arduino IDE. Board: "ESP32 Dev Module". Library: ArduinoJson 7, PubSubClient,
// LiquidCrystal I2C (dan MFRC522 bila HW_RFID = 1). Lihat firmware/TESTING.md.
//
// Task kontrol 200 ms di core 1 memiliki Process dan semua aktuator. Jaringan di core 0 (net.cpp),
// LCD/RFID/tombol di task UI prioritas rendah (ui.cpp). Jaringan lambat/putus tidak menahan loop kontrol.
#include <Arduino.h>

#include "actuators.h"
#include "app.h"
#include "config.h"
#include "process.h"
#include "sensors.h"
#include "storage.h"

Shared g;
QueueHandle_t qRpcIn, qRpcOut, qEvents, qUi;

static const HwFlags HW = {HW_VALVE != 0, HW_RFID != 0, HW_LCD != 0, HW_STOP_BTN != 0};

/** Kejadian -> antrean jaringan (non-blocking; bila penuh, kejadian dibuang). Perubahan -> mask. */
class FirmwareSink : public EventSink {
 public:
  uint32_t changed = 0;
  void onEvent(const char* key, JsonObjectConst value) override {
#if ENABLE_NETWORK
    EventOut e;
    JsonDocument d;
    const int64_t ts = value["ts"] | static_cast<int64_t>(0);
    if (ts > 0) d["ts"] = ts;
    JsonObject values = ts > 0 ? d["values"].to<JsonObject>() : d.to<JsonObject>();
    values[key] = value;
    serializeJson(d, e.payload, sizeof e.payload);
    xQueueSend(qEvents, &e, 0);
#endif
#if !SERIAL_PLOT
    Serial.printf("[%s] ", key);
    serializeJson(value, Serial);
    Serial.println();
#endif
  }
  void onChanged(uint32_t mask) override { changed |= mask; }
};

static FirmwareSink sink;
static Process proc(HW, sink);

static void publishAttributes(uint32_t mask) {
  JsonDocument d;
  proc.writeAttributes(d.to<JsonObject>(), mask);
  xSemaphoreTake(g.mtx, portMAX_DELAY);
  serializeJson(d, g.attrs, sizeof g.attrs);
  g.attrsReady = true;
  xSemaphoreGive(g.mtx);
}

static void publishTelemetry(int64_t now) {
  JsonDocument d;
  if (now > 0) {
    d["ts"] = now;
    proc.writeTelemetry(d["values"].to<JsonObject>());
  } else {
    proc.writeTelemetry(d.to<JsonObject>());
  }
  xSemaphoreTake(g.mtx, portMAX_DELAY);
  serializeJson(d, g.telemetry, sizeof g.telemetry);
  g.telemetryReady = true;
  xSemaphoreGive(g.mtx);
}

static void handleRpcQueue(int64_t now) {
  RpcIn in;
  while (xQueueReceive(qRpcIn, &in, 0) == pdTRUE) {
    JsonDocument req, reply;
    RpcOut out;
    strncpy(out.id, in.id, sizeof out.id);
    if (deserializeJson(req, in.payload) != DeserializationError::Ok) {
      reply["ok"] = false;
      reply["reason"] = "Permintaan RPC bukan JSON yang valid";
    } else {
      proc.handleRpc(req["method"] | "", req["params"], reply, now, now > 0);
    }
    serializeJson(reply, out.payload, sizeof out.payload);
    xQueueSend(qRpcOut, &out, 0);
  }
}

static void handleUiQueue(int64_t now) {
  UiCmd c;
  while (xQueueReceive(qUi, &c, 0) == pdTRUE) {
    switch (c.kind) {
      case UiCmd::STOP: proc.stopButton(now); break;
      case UiCmd::OPERATOR: {  // kartu operator = START (lewat validasi yang sama dengan RPC, tercatat di cmd_log)
        proc.operatorCard();
        JsonDocument params, reply;
        proc.handleRpc("start", params.as<JsonVariantConst>(), reply, now, now > 0, true);
        Serial.printf("[rfid] kartu operator: START %s %s\n", reply["ok"] ? "diterima" : "ditolak", reply["reason"] | "");
        break;
      }
      case UiCmd::CUSTOMER: proc.customerCard(c.name, now); break;
      case UiCmd::UNKNOWN_CARD: proc.customerCard(nullptr, now); break;
    }
  }
}

static void updateUiSnapshot() {
  UiSnapshot u;
  u.haveLevel = proc.haveLevel();
  u.levelCm = proc.levelCm();
  u.levelPct = proc.levelPct();
  u.pump = proc.pumpOn();
  u.pwmPct = proc.pwmPct();
  u.valve = proc.valveOpen();
  strlcpy(u.run, contract::RUNSTATE_NAMES[static_cast<int>(proc.runState())], sizeof u.run);
  strlcpy(u.dist, contract::DISTSTATUS_NAMES[static_cast<int>(proc.distStatus())], sizeof u.dist);
  strlcpy(u.alarm, contract::ALARM_NAMES[static_cast<int>(proc.alarmCode())], sizeof u.alarm);
  u.session = proc.opSession();
  u.mqtt = g.mqttConnected;
  xSemaphoreTake(g.mtx, portMAX_DELAY);
  g.ui = u;
  xSemaphoreGive(g.mtx);
}

static const char* SERIAL_HELP =
    "? perintah: start | stop | reset | mode auto|manual | pump 1|0 | sp <level_%> | isi <liter> | status";

/**
 * Perintah lewat Serial Monitor (115200, akhiri dengan Enter / "Both NL & CR"):
 *   start | stop | reset | mode auto|manual | pump 1|0 | sp 60 | isi 0.6 | status
 * Lewat Process::handleRpc(localSerial = true): validasi parameter dan interlock sama dengan RPC.
 */
static void handleSerial(int64_t now) {
  static char line[64];
  static size_t n = 0;
  while (Serial.available()) {
    const char c = Serial.read();
    if (c != '\n' && c != '\r') { if (n < sizeof line - 1) line[n++] = c; continue; }
    if (!n) continue;
    line[n] = '\0';
    n = 0;
    JsonDocument params, reply;
    char a[16] = "";
    float x = 0;
    int k = 0;
    const char* method = nullptr;
    if (!strcmp(line, "start")) method = "start";
    else if (!strcmp(line, "stop")) method = "stop";
    else if (!strcmp(line, "reset")) method = "resetFault";
    else if (!strcmp(line, "status")) {
      Serial.printf("# jarak=%.1fcm level=%.0f%% setpoint=%.0f%% pid=%.1f%% pwm=%.0f%% pompa=%s valve=%s run=%s dist=%s (%s) alarm=%s\n",
                    proc.levelCm(), proc.levelPct(), proc.setpointPct(), proc.pidOut(), proc.pwmPct(), proc.pumpOn() ? "ON" : "OFF",
                    proc.valveOpen() ? "OPEN" : "CLOSED", contract::RUNSTATE_NAMES[static_cast<int>(proc.runState())],
                    contract::DISTSTATUS_NAMES[static_cast<int>(proc.distStatus())], proc.distReason(),
                    contract::ALARM_NAMES[static_cast<int>(proc.alarmCode())]);
      continue;
    }
    else if (sscanf(line, "mode %15s", a) == 1) { method = "setMode"; params["mode"] = strcasecmp(a, "manual") ? "AUTO" : "MANUAL"; }
    else if (sscanf(line, "pump %d", &k) == 1) { method = "manualPump"; params["on"] = k != 0; }
    else if (sscanf(line, "sp %f", &x) == 1) { method = "setSetpoint"; params["value"] = x; }
    else if (sscanf(line, "isi %f", &x) == 1) { method = "dispense"; params["liters"] = x; }
    if (!method) { Serial.println(SERIAL_HELP); continue; }
    proc.handleRpc(method, params.as<JsonVariantConst>(), reply, now, now > 0, true);
    Serial.print("# ");
    serializeJson(reply, Serial);
    Serial.println();
  }
}

static void controlTask(void*) {
  const float dt = CONTROL_PERIOD_MS / 1000.0f;
  TickType_t wake = xTaskGetTickCount();
  uint32_t lastTelemetry = 0, lastStatus = 0, lastSave = 0, pendingSave = 0;
  publishAttributes(0xFFFFFFFF);  // semua atribut saat boot
  for (;;) {
    const int64_t now = epochMs();
    handleRpcQueue(now);
    handleUiQueue(now);
    handleSerial(now);

    proc.tick(sensorsRead(dt), dt, now);
    pumpSetPwm(proc.pwmPct());
    valveSet(proc.valveOpen());

    if (g.resendAttrs) { g.resendAttrs = false; sink.changed |= 0xFFFFFFFF; }
    if (sink.changed) {
      publishAttributes(sink.changed);
      pendingSave |= sink.changed;
      sink.changed = 0;
    }
    const uint32_t ms = millis();
    // NVS ditulis paling sering tiap 2 s (hanya saat setelan/saldo berubah)
    if (pendingSave && ms - lastSave >= 2000) { storageSave(proc, pendingSave); pendingSave = 0; lastSave = ms; }
    if (ms - lastTelemetry >= TELEMETRY_PERIOD_MS) { lastTelemetry = ms; publishTelemetry(now); }
    updateUiSnapshot();

#if SERIAL_PLOT
    (void)lastStatus;
    Serial.printf("level:%.1f setpoint:%.1f pid_out:%.1f pwm:%.1f\n", proc.levelPct(), proc.setpointPct(), proc.pidOut(),
                  proc.pwmPct());
#else
    if (ms - lastStatus >= 5000) {
      lastStatus = ms;
      if (!proc.haveLevel()) Serial.print("[level] HC-SR04 tidak membalas (cek 5V/GND/TRIG/ECHO) ");
      Serial.printf("jarak=%.1fcm level=%.0f%% sp=%.0f%% pid=%.1f%% pwm=%.0f%% pompa=%s valve=%s flow=%.2fL/m tds=%.0f ph=%.2f (V=%.2f) run=%s dist=%s alarm=%s mqtt=%d\n",
                    proc.levelCm(), proc.levelPct(), proc.setpointPct(), proc.pidOut(), proc.pwmPct(),
                    proc.pumpOn() ? "ON" : "OFF", proc.valveOpen() ? "OPEN" : "CLOSED", proc.flowLast(), proc.tdsLast(), proc.phLast(), proc.phVLast(),
                    contract::RUNSTATE_NAMES[static_cast<int>(proc.runState())],
                    contract::DISTSTATUS_NAMES[static_cast<int>(proc.distStatus())],
                    contract::ALARM_NAMES[static_cast<int>(proc.alarmCode())], g.mqttConnected ? 1 : 0);
    }
#endif
    vTaskDelayUntil(&wake, pdMS_TO_TICKS(CONTROL_PERIOD_MS));
  }
}

void setup() {
  actuatorsBegin();  // pompa OFF dan valve CLOSED secepat mungkin
  Serial.begin(115200);
  Serial.printf("\nDepot air firmware %s | network=%d plot=%d hw valve=%d rfid=%d lcd=%d stop=%d\n", FW_VERSION,
                ENABLE_NETWORK, SERIAL_PLOT, HW_VALVE, HW_RFID, HW_LCD, HW_STOP_BTN);
  Serial.println(SERIAL_HELP);

  g.mtx = xSemaphoreCreateMutex();
  qRpcIn = xQueueCreate(4, sizeof(RpcIn));
  qRpcOut = xQueueCreate(4, sizeof(RpcOut));
  qEvents = xQueueCreate(16, sizeof(EventOut));
  qUi = xQueueCreate(4, sizeof(UiCmd));

  sensorsBegin();
  storageLoad(proc);  // boot: run_state STOPPED, sistem menunggu perintah start

  xTaskCreatePinnedToCore(controlTask, "control", 12288, nullptr  , configMAX_PRIORITIES - 2, nullptr, 1);
#if ENABLE_NETWORK
  netTaskStart();
#endif
#if HW_LCD || HW_RFID || HW_STOP_BTN
  uiTaskStart();
#endif
}

void loop() { vTaskDelete(nullptr); }  // semua kerja ada di task
