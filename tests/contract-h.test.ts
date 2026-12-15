import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error skrip .mjs tanpa deklarasi tipe
import { generate, HEADER_PATH } from '../scripts/gen-contract-h.mjs';

describe('firmware/DepotAir/contract.h', () => {
  it('sama persis dengan hasil generate dari src/contract.ts (jalankan npm run gen:contract bila gagal)', () => {
    const onDisk = readFileSync(HEADER_PATH, 'utf8').replace(/\r\n/g, '\n');
    expect(onDisk).toBe(generate());
  });
});
