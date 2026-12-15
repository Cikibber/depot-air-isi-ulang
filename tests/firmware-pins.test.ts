// Memeriksa firmware/DepotAir/config.h terhadap wiring final (FIRMWARE_SPEC.md bagian 2, docs/wiring-final.png)
// dan memastikan pin cadangan hanya dipakai di dalam blok #if HW_* (tidak disentuh selama flag = 0).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const FW = join(__dirname, '..', 'firmware');
const SKETCH = join(FW, 'DepotAir');
const config = readFileSync(join(SKETCH, 'config.h'), 'utf8');
const define = (name: string) => config.match(new RegExp(`#define\\s+${name}\\s+(\\S+)`))?.[1];

const INSTALLED = { PIN_TDS: 35, PIN_PH: 36, PIN_FLOW: 27, PIN_US_TRIG: 25, PIN_US_ECHO: 26, PIN_PUMP: 32 };
const RESERVED = {
  PIN_VALVE: [33, 'HW_VALVE'], PIN_STOP_BTN: [13, 'HW_STOP_BTN'], PIN_LCD_SDA: [16, 'HW_LCD'], PIN_LCD_SCL: [17, 'HW_LCD'],
  PIN_RFID_SCK: [18, 'HW_RFID'], PIN_RFID_MISO: [19, 'HW_RFID'], PIN_RFID_MOSI: [23, 'HW_RFID'],
  PIN_RFID_SS: [21, 'HW_RFID'], PIN_RFID_RST: [22, 'HW_RFID'],
} as const;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? sources(p) : /\.(cpp|h|ino)$/.test(f) && f !== 'config.h' ? [p] : [];
  });
}

describe('firmware: pin sesuai wiring final', () => {
  it('pin terpasang persis', () => {
    for (const [k, v] of Object.entries(INSTALLED)) expect(Number(define(k)), k).toBe(v);
  });
  it('pin cadangan persis', () => {
    for (const [k, [v]] of Object.entries(RESERVED)) expect(Number(define(k)), k).toBe(v);
  });
  it('pembagi pH 4,7k/10k', () => {
    expect(define('PH_DIVIDER_RATIO')).toBe('((4.7f');
    expect(config).toMatch(/PH_DIVIDER_RATIO \(\(4\.7f \+ 10\.0f\) \/ 10\.0f\)/);
  });
  it('flag hw sesuai rakitan saat ini: valve, LCD, RFID terpasang; tombol STOP tidak dipakai', () => {
    expect(define('HW_VALVE')).toBe('1');
    expect(define('HW_LCD')).toBe('1');
    expect(define('HW_RFID')).toBe('1');
    expect(define('HW_STOP_BTN')).toBe('0');
  });
  it('pompa aktif HIGH, valve aktif LOW (HANDOFF 1)', () => {
    expect(define('PUMP_ON_LEVEL')).toBe('1');
    expect(define('VALVE_OPEN_LEVEL')).toBe('0');
  });
  it('sketch tes Arduino memakai pin yang sama dengan config.h', () => {
    const dir = join(FW, 'test_sketches');
    const bad: string[] = [];
    for (const name of readdirSync(dir)) {
      const src = readFileSync(join(dir, name, `${name}.ino`), 'utf8');
      for (const m of src.matchAll(/#define\s+(PIN_\w+)\s+(\d+)/g)) {
        if (Number(define(m[1])) !== Number(m[2])) bad.push(`${name}: ${m[1]} ${m[2]} != ${define(m[1])}`);
      }
    }
    expect(bad).toEqual([]);
  });
  it('pin cadangan hanya dipakai di dalam #if flag hw yang sesuai', () => {
    const violations: string[] = [];
    for (const file of sources(SKETCH)) {
      const stack: string[] = [];
      readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
        const t = line.trim();
        if (/^#if/.test(t)) stack.push(t);
        else if (/^#endif/.test(t)) stack.pop();
        else if (/^#else/.test(t) && stack.length) stack[stack.length - 1] = `!${stack[stack.length - 1]}`;
        for (const [pin, [, flag]] of Object.entries(RESERVED)) {
          if (!new RegExp(`\\b${pin}\\b`).test(t) || t.startsWith('//')) continue;
          const guarded = stack.some((c) => !c.startsWith('!') && c.includes(flag));
          if (!guarded) violations.push(`${file}:${i + 1} ${pin} di luar #if ${flag}`);
        }
      });
    }
    expect(violations).toEqual([]);
  });
});
