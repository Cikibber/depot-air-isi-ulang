/** Format angka dan waktu gaya Indonesia (koma desimal, titik ribuan). */
const nf = new Map<number, Intl.NumberFormat>();
export function num(v: number | undefined | null, digits = 0): string {
  if (v == null || !Number.isFinite(v)) return '–';
  let f = nf.get(digits);
  if (!f) nf.set(digits, (f = new Intl.NumberFormat('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits })));
  return f.format(v);
}
export const rp = (v: number | undefined | null) => (v == null ? '–' : `Rp ${num(v)}`);
export const clock = (ts: number, seconds = false) =>
  new Date(ts).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) }).replace(/\./g, ':');
export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
/** Durasi singkat: "45 s", "2 mnt 5 s". */
export const dur = (s: number) => (s < 60 ? `${num(s, 0)} s` : `${Math.floor(s / 60)} mnt ${Math.round(s % 60)} s`);
/** Parse input angka gaya Indonesia ("0,05" atau "0.05"). */
export const parseNum = (s: string) => Number(s.trim().replace(/\s/g, '').replace(',', '.'));
