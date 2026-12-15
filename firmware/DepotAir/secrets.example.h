// Salin file ini menjadi secrets.h (folder yang sama) lalu isi. secrets.h TIDAK ikut di-commit (.gitignore).
#pragma once

#define WIFI_SSID "nama-wifi"
#define WIFI_PASS "password-wifi"

// ThingsBoard Cloud: MQTT over TLS, port 8883.
#define TB_HOST "mqtt.thingsboard.cloud"
#define TB_PORT 8883
// Access token perangkat (ThingsBoard > Entities > Devices > perangkat > Copy access token).
#define TB_TOKEN "ISI_ACCESS_TOKEN_PERANGKAT"
