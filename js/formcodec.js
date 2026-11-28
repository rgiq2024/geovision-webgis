// Pack / unpack a data-collection form into a URL-safe string (deflate + base64url)
// so the whole form travels inside the share link / QR code — no server needed.
// Shared by GeoVision (designer) and collect.html (mobile collector app).
const b64u = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64u = (s) => { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
async function pipe(u8, stream) { const r = new Blob([u8]).stream().pipeThrough(stream); return new Uint8Array(await new Response(r).arrayBuffer()); }
export async function encodeForm(form) {
  const json = new TextEncoder().encode(JSON.stringify(form));
  if (typeof CompressionStream !== 'undefined') { try { return `z${b64u(await pipe(json, new CompressionStream('deflate-raw')))}`; } catch { /* fall through */ } }
  return `j${b64u(json)}`;
}
export async function decodeForm(str) {
  const kind = str[0], data = unb64u(str.slice(1));
  const raw = kind === 'z' ? await pipe(data, new DecompressionStream('deflate-raw')) : data;
  return JSON.parse(new TextDecoder().decode(raw));
}
export const FIELD_TYPES = [
  ['text', 'Text'], ['textarea', 'Long text'], ['number', 'Number'], ['integer', 'Whole number'], ['select', 'Choice (one)'], ['multiselect', 'Choice (many)'],
  ['yesno', 'Yes / No'], ['date', 'Date'], ['time', 'Time'], ['datetime', 'Date & time'], ['photo', 'Photo'], ['rating', 'Rating (1–5)'],
  ['email', 'E-mail'], ['phone', 'Phone'], ['note', 'Section heading / note'],
];
/** Should field f be shown given answers a? (simple "show if <field> <op> <value>") */
export function visible(f, a) {
  const s = f.show;
  if (!s || !s.k) return true;
  const v = a[s.k], t = s.v ?? '';
  const arr = Array.isArray(v) ? v.map(String) : [String(v ?? '')];
  switch (s.op || '=') {
    case '=': return arr.includes(String(t));
    case '!=': return !arr.includes(String(t));
    case '>': return +v > +t;
    case '<': return +v < +t;
    case 'filled': return v != null && v !== '' && !(Array.isArray(v) && !v.length);
    case 'empty': return v == null || v === '' || (Array.isArray(v) && !v.length);
    default: return true;
  }
}
