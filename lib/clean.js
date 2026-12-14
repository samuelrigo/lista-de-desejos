export const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function cleanUrl(v) {
  const s = text(v, 2000);
  if (!s) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
  } catch {
    return '';
  }
}

export function cleanPrice(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number'
    ? v
    : Number(String(v).replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

export function cleanPriority(v) {
  const n = Number(v);
  return [1, 2, 3].includes(n) ? n : 2;
}
