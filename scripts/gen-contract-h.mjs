// Membuat firmware/include/contract.h dari src/contract.ts (satu sumber kebenaran).
// Jalankan: npm run gen:contract   (Node >= 22.6 menjalankan .ts langsung lewat type stripping)
// Tes tests/contract-h.test.ts gagal bila header di disk berbeda dari hasil generate.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as C from '../src/contract.ts';

const q = (s) => JSON.stringify(s); // literal string C dengan escape yang aman (UTF-8 dibiarkan)
const id = (s) => s.replace(/[^A-Za-z0-9_]/g, '_');

function strList(ns, values) {
  const lines = values.map((v) => `  constexpr const char* ${id(v)} = ${q(v)};`);
  return `namespace ${ns} {\n${lines.join('\n')}\n}  // namespace ${ns}\n`;
}

/** enum class + tabel nama, urutan sama dengan array di contract.ts. */
function enumWithNames(name, values, { withNone = false } = {}) {
  const all = withNone ? ['NONE', ...values] : values;
  return [
    `enum class ${name} : uint8_t { ${all.map(id).join(', ')}, COUNT };`,
    `constexpr const char* ${name.toUpperCase()}_NAMES[] = { ${all.map(q).join(', ')} };`,
    `static_assert(sizeof(${name.toUpperCase()}_NAMES) / sizeof(const char*) == static_cast<size_t>(${name}::COUNT), "${name} names");`,
    '',
  ].join('\n');
}

function flatten(obj, prefix = '') {
  const out = [];
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}_${k}` : k;
    if (typeof v === 'object') out.push(...flatten(v, key));
    else out.push([key, v]);
  }
  return out;
}

export function generate(c = C) {
  const alarms = Object.keys(c.ALARM_CODES);
  const methods = Object.keys(c.RPC_NEEDS_SESSION);
  const hwKeys = Object.keys(c.HW_ALL);
  const L = [];
  L.push('// FILE INI DIBUAT OTOMATIS dari src/contract.ts oleh scripts/gen-contract-h.mjs.');
  L.push('// Jangan diedit manual. Ubah src/contract.ts lalu jalankan: npm run gen:contract');
  L.push('#pragma once');
  L.push('#include <stddef.h>');
  L.push('#include <stdint.h>');
  L.push('');
  L.push('namespace contract {');
  L.push('');
  L.push('// 4.1 Telemetri');
  L.push(strList('tele', c.TELEMETRY_KEYS));
  L.push('// 4.2 Atribut klien');
  L.push(strList('attr', c.ATTRIBUTE_KEYS));
  L.push('// Flag hw (isi atribut "hw")');
  L.push(strList('hw', hwKeys));
  L.push('// 4.3 Kejadian');
  L.push(`namespace ev {\n  constexpr const char* tx = ${q(c.EVENT_KEYS.tx)};\n  constexpr const char* alarm = ${q(c.EVENT_KEYS.alarm)};\n  constexpr const char* cmd = ${q(c.EVENT_KEYS.cmd)};\n}  // namespace ev\n`);
  L.push('// Nilai string');
  L.push(enumWithNames('Mode', c.MODES));
  L.push(enumWithNames('RunState', c.RUN_STATES));
  L.push(enumWithNames('PumpCmd', c.PUMP_CMDS));
  L.push(enumWithNames('ValveCmd', c.VALVE_CMDS));
  L.push(enumWithNames('DistStatus', c.DIST_STATUSES));
  L.push(enumWithNames('TxResult', c.TX_RESULTS));
  L.push('// 4.4 Kode alarm (NONE = tidak ada alarm aktif)');
  L.push(enumWithNames('Alarm', alarms, { withNone: true }));
  L.push(`constexpr const char* ALARM_MESSAGES[] = { "", ${alarms.map((a) => q(c.ALARM_CODES[a])).join(', ')} };`);
  L.push(`constexpr bool ALARM_IS_FAULT[] = { false, ${alarms.map((a) => String(c.FAULT_CODES.includes(a))).join(', ')} };`);
  L.push('');
  L.push('// 4.5 RPC');
  L.push(enumWithNames('Rpc', methods));
  L.push(`constexpr bool RPC_NEEDS_SESSION[] = { ${methods.map((m) => String(c.RPC_NEEDS_SESSION[m])).join(', ')} };`);
  L.push(`constexpr bool RPC_ALLOWED_IN_FAULT[] = { ${methods.map((m) => String(c.RPC_ALLOWED_IN_FAULT.includes(m))).join(', ')} };`);
  L.push('');
  L.push('// Sesi operator: -1 = RFID tidak dipakai (hw.rfid = false), 0 = tidak ada sesi, > 0 = sisa detik');
  L.push(`constexpr int OP_SESSION_NOT_USED = ${c.OP_SESSION_NOT_USED};`);
  L.push(`constexpr bool OPERATOR_SESSION_REQUIRED = ${c.OPERATOR_SESSION_REQUIRED};`);
  L.push('// Nama kartu untuk transaksi dari tombol Isi galon (RPC dispense)');
  L.push(`constexpr const char* MANUAL_TX_CARD = ${q(c.MANUAL_TX_CARD)};`);
  L.push('');
  L.push('// Ambang proses (LIMITS)');
  L.push('namespace limits {');
  for (const [k, v] of flatten(c.LIMITS)) L.push(`  constexpr float ${k} = ${Number.isInteger(v) ? `${v}.0f` : `${v}f`};`);
  L.push('}  // namespace limits');
  L.push('');
  L.push('}  // namespace contract');
  return L.join('\n') + '\n';
}

export const HEADER_PATH = fileURLToPath(new URL('../firmware/DepotAir/contract.h', import.meta.url));

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(HEADER_PATH, generate());
  console.log(`Ditulis: ${HEADER_PATH}`);
}
