// PID level pompa. Logika murni, tanpa Arduino: diuji dengan `pio test -e native`.
// Satuan: setpoint dan level dalam %, output U dalam % (0..100). Parameter ada di src/contract.ts (LIMITS.pid).
#pragma once

struct Pid {
  float kp, ki, kd;
  float integral = 0;

  Pid(float p, float i, float d) : kp(p), ki(i), kd(d) {}

  /** Kosongkan integral dan riwayat PV (STOP, fault, mode manual, darurat penuh). */
  void reset() { integral = 0; hasPrev_ = false; }

  /**
   * Satu langkah. e = sp - pv; D dari perubahan PV (bukan error); U dibatasi 0..100.
   * Anti-windup bersyarat: integral tidak ditambah selama output jenuh di 0 % atau 100 %.
   */
  float step(float sp, float pv, float dt);

 private:
  float prevPv_ = 0;
  bool hasPrev_ = false;
};

/** U < offBelow -> 0 (pompa OFF); selain itu pwmMin + U x (100 - pwmMin) / 100. */
float pidToPwm(float u, float pwmMin, float offBelow);
