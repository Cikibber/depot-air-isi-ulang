#include "sensors.h"

#include <Arduino.h>

#include "config.h"
#include "convert.h"

static volatile uint32_t flowPulses = 0;
static void IRAM_ATTR onFlowPulse() { flowPulses = flowPulses + 1; }

// Debit dihitung dari jendela 1 s (5 cuplikan) supaya tidak terlalu kasar pada 200 ms.
static uint32_t pulseWin[5] = {0};
static int winI = 0;
static uint32_t lastPulses = 0;

static float readMv(uint8_t pin) {
  uint32_t sum = 0;
  for (int i = 0; i < ADC_SAMPLES; i++) sum += analogReadMilliVolts(pin);
  return sum / static_cast<float>(ADC_SAMPLES);
}

/** Satu bacaan HC-SR04 dalam cm; NAN bila timeout atau di luar rentang wajar. */
static float readDistanceCm() {
  digitalWrite(PIN_US_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(PIN_US_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_US_TRIG, LOW);
  const unsigned long us = pulseIn(PIN_US_ECHO, HIGH, US_TIMEOUT_US);
  if (us == 0) return NAN;
  const float cm = us * 0.0343f / 2.0f;
  return (cm < LEVEL_DIST_MIN_CM || cm > LEVEL_DIST_MAX_CM) ? NAN : cm;
}

void sensorsBegin() {
  pinMode(PIN_US_TRIG, OUTPUT);
  digitalWrite(PIN_US_TRIG, LOW);
  pinMode(PIN_US_ECHO, INPUT);
  analogReadResolution(12);
  analogSetPinAttenuation(PIN_TDS, ADC_11db);
  analogSetPinAttenuation(PIN_PH, ADC_11db);
  pinMode(PIN_FLOW, INPUT);
  attachInterrupt(digitalPinToInterrupt(PIN_FLOW), onFlowPulse, RISING);
}

SensorInput sensorsRead(float dt) {
  SensorInput s;
  const float cm = readDistanceCm();
  s.levelValid = !isnan(cm);
  s.levelCm = s.levelValid ? cm : 0;

  const float tdsMv = readMv(PIN_TDS);
  s.tdsValid = tdsMv <= TDS_VMAX_MV;
  s.tds = tdsFromMv(tdsMv);

  s.phV = phVoltFromMv(readMv(PIN_PH));
  s.ph = phFromVolt(s.phV);
  s.phValid = s.ph >= 0 && s.ph <= 14;

  noInterrupts();
  const uint32_t now = flowPulses;
  interrupts();
  const uint32_t d = now - lastPulses;
  lastPulses = now;
  pulseWin[winI] = d;
  winI = (winI + 1) % 5;
  uint32_t sum = 0;
  for (uint32_t p : pulseWin) sum += p;
  s.flowLiters = d / FLOW_PULSES_PER_L;
  s.flowLpm = sum / FLOW_PULSES_PER_L / (5 * dt) * 60.0f;
  s.flowValid = s.flowLpm <= FLOW_MAX_LPM;
  return s;
}
