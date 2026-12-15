#include "pid.h"

static float clamp01(float u) { return u < 0 ? 0 : (u > 100 ? 100 : u); }

float Pid::step(float sp, float pv, float dt) {
  const float e = sp - pv;
  const float d = (hasPrev_ && dt > 0) ? -kd * (pv - prevPv_) / dt : 0.0f;
  prevPv_ = pv;
  hasPrev_ = true;
  float u = kp * e + integral + d;
  const bool saturated = u <= 0.0f || u >= 100.0f;
  if (!saturated) {
    integral += ki * e * dt;
    u = kp * e + integral + d;
  }
  return clamp01(u);
}

float pidToPwm(float u, float pwmMin, float offBelow) {
  if (u < offBelow) return 0.0f;
  return pwmMin + clamp01(u) * (100.0f - pwmMin) / 100.0f;
}
