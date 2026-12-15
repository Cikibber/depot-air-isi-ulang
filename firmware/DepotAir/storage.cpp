#include "storage.h"

#include <Preferences.h>

static const char* NS = "depot2";  // namespace baru: setelan PID lama (namespace "depot") tidak dipakai lagi

struct CardDef { const char* uid; const char* name; };
static const CardDef DEFAULT_CARDS[] = CUSTOMER_CARDS;

void storageLoad(Process& p) {
  Preferences pr;
  pr.begin(NS, true);
  const Mode mode = pr.getUChar("mode", 0) == 1 ? Mode::MANUAL : Mode::AUTO;
  p.loadSettings(mode, pr.getFloat("on", JARAK_POMPA_NYALA_CM), pr.getFloat("off", JARAK_POMPA_MATI_CM),
                 pr.getInt("tariff", TARIFF_DEFAULT_RP), pr.getFloat("target", TARGET_VOLUME_DEFAULT_L));
  const String bal = pr.getString("bal", "");
  pr.end();

  JsonDocument d;
  if (bal.length()) deserializeJson(d, bal);
  // Hanya kartu di CUSTOMER_CARDS; saldo kartu lama yang sudah dihapus dari config.h tidak dimuat.
  for (const CardDef& c : DEFAULT_CARDS) p.addCard(c.name, d[c.name] | 0);
}

void storageSave(const Process& p, uint32_t mask) {
  Preferences pr;
  pr.begin(NS, false);
  if (mask & Process::CH_THRESH) { pr.putFloat("on", p.onCm()); pr.putFloat("off", p.offCm()); }
  if (mask & Process::CH_MODE) pr.putUChar("mode", p.mode() == Mode::MANUAL ? 1 : 0);
  if (mask & Process::CH_TARIFF) pr.putInt("tariff", p.tariff());
  if (mask & Process::CH_TARGET) pr.putFloat("target", p.targetL());
  if (mask & Process::CH_BALANCES) {
    JsonDocument d;
    for (int i = 0; i < p.cardCount(); i++) d[p.card(i).name] = p.card(i).balance;
    String s;
    serializeJson(d, s);
    pr.putString("bal", s);
  }
  pr.end();
}
