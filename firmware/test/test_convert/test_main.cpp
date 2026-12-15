// Konversi sensor (FIRMWARE_SPEC 5.2) memakai konstanta kalibrasi di config.h.
#include <unity.h>

#include "convert.h"

void setUp() {}
void tearDown() {}

static void ph_memakai_pembagi_147() {
  // V_adc 1,7 V -> V_po = 2,499 V
  const float vpo = 1.7f * (4.7f + 10.0f) / 10.0f;
  TEST_ASSERT_FLOAT_WITHIN(1e-4, vpo, phVoltFromMv(1700));
  TEST_ASSERT_FLOAT_WITHIN(1e-3, PH_SLOPE * vpo + PH_OFFSET, phFromVolt(phVoltFromMv(1700)));
}

static void tds_rumus_gravity() {
  TEST_ASSERT_FLOAT_WITHIN(1e-3, 0, tdsFromMv(0));
  const float v = 0.5f;
  const float expected = (133.42f * v * v * v - 255.86f * v * v + 857.39f * v) * 0.5f * TDS_K;
  TEST_ASSERT_FLOAT_WITHIN(1e-2, expected, tdsFromMv(500));
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(ph_memakai_pembagi_147);
  RUN_TEST(tds_rumus_gravity);
  return UNITY_END();
}
