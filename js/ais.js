// Ships — AIS (v2.10): live and recorded vessel movement on the GeoVision map.
// Sources
//  • Baltic live — Fintraffic Digitraffic open AIS (CC BY 4.0, no key): REST snapshot
//    + MQTT-over-WebSocket stream (wss://meri.digitraffic.fi/mqtt), REST polling fallback.
//  • Global live — AISStream.io through YOUR relay (AISStream does not allow browsers to
//    connect directly; tools/ais-relay has a ready-to-deploy relay that keeps the API key secret).
//    The relay may also send NMEA !AIVDM sentences or simple JSON positions.
//  • Files — AIS CSV (NOAA MarineCadastre, Danish Maritime Authority, most exports),
//    NMEA AIVDM logs (with or without tag-block timestamps) and GeoJSON points → animated playback.
//  • Demo — simulated traffic (clearly labelled; not real vessels).
// Map: ship arrows rotated by heading / course and coloured by type, trails, predicted
// path, labels, OpenSeaMap sea marks. Panel: vessel card, filters, search, statistics,
// recording, exports to normal GeoVision layers.
import { map, state, fitBBox } from './map.js';
import { h, toast, setKids, fmt, download, loadScript } from './util.js';
import { btn } from './ui.js';
import { addVectorLayer } from './layers.js';
import { addHistory } from './project.js';
import { LIBS } from './config.js';

// ------------------------------------------------------------------ reference tables
export const CATS = [
  ['cargo', 'Cargo', '#35b863'], ['tanker', 'Tanker', '#e5484d'], ['passenger', 'Passenger', '#3b82f6'], ['fishing', 'Fishing', '#f59e0b'],
  ['service', 'Tug & service', '#14b8c4'], ['hsc', 'High speed', '#facc15'], ['pleasure', 'Sailing & pleasure', '#d946ef'], ['gov', 'Military & law', '#94a36b'], ['other', 'Other / unknown', '#94a3b8'],
];
const CAT = Object.fromEntries(CATS.map(([k, l, c]) => [k, { k, l, c }]));
/** AIS ship-type code (or text) → category key */
export function catOf(t) {
  if (t == null || t === '') return 'other';
  if (typeof t === 'string' && !/^\d+$/.test(t.trim())) {
    const s = t.toLowerCase();
    if (/tank/.test(s)) return 'tanker'; if (/cargo|container|bulk|carrier|freight|ro-ro|vehicle/.test(s)) return 'cargo';
    if (/passeng|ferry|cruise/.test(s)) return 'passenger'; if (/fish|trawl/.test(s)) return 'fishing';
    if (/tug|tow|pilot|sar|rescue|tender|dredg|diving|pollution|medical|supply|offshore|port/.test(s)) return 'service';
    if (/hsc|high speed|wig/.test(s)) return 'hsc'; if (/sail|pleasure|yacht/.test(s)) return 'pleasure';
    if (/military|law|navy|coast ?guard|police/.test(s)) return 'gov';
    return 'other';
  }
  const n = +t;
  if (n >= 70 && n <= 79) return 'cargo'; if (n >= 80 && n <= 89) return 'tanker'; if (n >= 60 && n <= 69) return 'passenger';
  if (n === 30) return 'fishing'; if ([31, 32, 33, 34, 50, 51, 52, 53, 54, 58].includes(n)) return 'service';
  if ((n >= 40 && n <= 49) || (n >= 20 && n <= 29)) return 'hsc'; if (n === 36 || n === 37) return 'pleasure'; if (n === 35 || n === 55) return 'gov';
  return 'other';
}
const TYPE_NAMES = { 30: 'Fishing', 31: 'Towing', 32: 'Towing (large)', 33: 'Dredging', 34: 'Diving ops', 35: 'Military ops', 36: 'Sailing', 37: 'Pleasure craft', 50: 'Pilot vessel', 51: 'Search and rescue', 52: 'Tug', 53: 'Port tender', 54: 'Anti-pollution', 55: 'Law enforcement', 58: 'Medical transport', 59: 'Non-combatant' };
export function typeName(t) {
  if (t == null || t === '') return 'Unknown type';
  if (typeof t === 'string' && !/^\d+$/.test(t.trim())) return t;
  const n = +t;
  if (TYPE_NAMES[n]) return TYPE_NAMES[n];
  if (n >= 20 && n <= 29) return 'Wing in ground'; if (n >= 40 && n <= 49) return 'High-speed craft';
  if (n >= 60 && n <= 69) return 'Passenger'; if (n >= 70 && n <= 79) return 'Cargo'; if (n >= 80 && n <= 89) return 'Tanker';
  if (n >= 90 && n <= 99) return 'Other type';
  return `Type ${n}`;
}
const NAV = ['Under way using engine', 'At anchor', 'Not under command', 'Restricted manoeuvrability', 'Constrained by draught', 'Moored', 'Aground', 'Engaged in fishing', 'Under way sailing', 'Reserved (HSC)', 'Reserved (WIG)', 'Power-driven towing astern', 'Power-driven pushing ahead', 'Reserved', 'AIS-SART / MOB / EPIRB', 'Not defined'];
// Maritime Identification Digits (first 3 digits of a ship MMSI) → [ISO code, country]
const MID_SRC = 'AL201Albania|AD202Andorra|AT203Austria|PT204Azores (Portugal)|BE205Belgium|BY206Belarus|BG207Bulgaria|VA208Vatican|CY209,210,212Cyprus|DE211,218Germany|GE213Georgia|MD214Moldova|MT215,229,248,249,256Malta|AM216Armenia|DK219,220Denmark|ES224,225Spain|FR226,227,228France|FI230Finland|FO231Faroe Islands|GB232,233,234,235United Kingdom|GI236Gibraltar|GR237,239,240,241Greece|HR238Croatia|MA242Morocco|HU243Hungary|NL244,245,246Netherlands|IT247Italy|IE250Ireland|IS251Iceland|LI252Liechtenstein|LU253Luxembourg|MC254Monaco|PT255,263Portugal|NO257,258,259Norway|PL261Poland|ME262Montenegro|RO264Romania|SE265,266Sweden|SK267Slovakia|SM268San Marino|CH269Switzerland|CZ270Czechia|TR271Türkiye|UA272Ukraine|RU273Russia|MK274North Macedonia|LV275Latvia|EE276Estonia|LT277Lithuania|SI278Slovenia|RS279Serbia|AI301Anguilla|US303,338,366,367,368,369United States|AG304,305Antigua and Barbuda|CW306Curaçao / Sint Maarten|AW307Aruba|BS308,309,311Bahamas|BM310Bermuda|BZ312Belize|BB314Barbados|CA316Canada|KY319Cayman Islands|CR321Costa Rica|CU323Cuba|DM325Dominica|DO327Dominican Republic|GP329Guadeloupe|GD330Grenada|GL331Greenland|GT332Guatemala|HN334Honduras|HT336Haiti|JM339Jamaica|KN341Saint Kitts and Nevis|LC343Saint Lucia|MX345Mexico|MQ347Martinique|MS348Montserrat|NI350Nicaragua|PA351,352,353,354,355,356,357,370,371,372,373,374Panama|PR358Puerto Rico|SV359El Salvador|PM361Saint Pierre and Miquelon|TT362Trinidad and Tobago|TC364Turks and Caicos|VC375,376,377Saint Vincent and the Grenadines|VG378British Virgin Islands|VI379US Virgin Islands|AF401Afghanistan|SA403Saudi Arabia|BD405Bangladesh|BH408Bahrain|BT410Bhutan|CN412,413,414China|TW416Taiwan|LK417Sri Lanka|IN419India|IR422Iran|AZ423Azerbaijan|IQ425Iraq|IL428Israel|JP431,432Japan|TM434Turkmenistan|KZ436Kazakhstan|UZ437Uzbekistan|JO438Jordan|KR440,441South Korea|PS443Palestine|KP445North Korea|KW447Kuwait|LB450Lebanon|KG451Kyrgyzstan|MO453Macao|MV455Maldives|MN457Mongolia|NP459Nepal|OM461Oman|PK463Pakistan|QA466Qatar|SY468Syria|AE470,471United Arab Emirates|TJ472Tajikistan|YE473,475Yemen|HK477Hong Kong|BA478Bosnia and Herzegovina|AU503Australia|MM506Myanmar|BN508Brunei|FM510Micronesia|PW511Palau|NZ512New Zealand|KH514,515Cambodia|CX516Christmas Island|CK518Cook Islands|FJ520Fiji|CC523Cocos Islands|ID525Indonesia|KI529Kiribati|LA531Laos|MY533Malaysia|MP536Northern Mariana Islands|MH538Marshall Islands|NC540New Caledonia|NU542Niue|NR544Nauru|PF546French Polynesia|PH548Philippines|PG553Papua New Guinea|PN555Pitcairn|SB557Solomon Islands|AS559American Samoa|WS561Samoa|SG563,564,565,566Singapore|TH567Thailand|TO570Tonga|TV572Tuvalu|VN574Vietnam|VU576,577Vanuatu|WF578Wallis and Futuna|ZA601South Africa|AO603Angola|DZ605Algeria|BI609Burundi|BJ610Benin|BW611Botswana|CF612Central African Republic|CM613Cameroon|CG615Congo|KM616,620Comoros|CV617Cabo Verde|CI619Côte d’Ivoire|DJ621Djibouti|EG622Egypt|ET624Ethiopia|ER625Eritrea|GA626Gabon|GH627Ghana|GM629Gambia|GW630Guinea-Bissau|GQ631Equatorial Guinea|GN632Guinea|BF633Burkina Faso|KE634Kenya|LR636,637Liberia|SS638South Sudan|LY642Libya|LS644Lesotho|MU645Mauritius|MG647Madagascar|ML649Mali|MZ650Mozambique|MR654Mauritania|MW655Malawi|NE656Niger|NG657Nigeria|NA659Namibia|RE660Réunion|RW661Rwanda|SD662Sudan|SN663Senegal|SC664Seychelles|SH665Saint Helena|SO666Somalia|SL667Sierra Leone|ST668São Tomé and Príncipe|SZ669Eswatini|TD670Chad|TG671Togo|TN672Tunisia|TZ674,677Tanzania|UG675Uganda|CD676DR Congo|ZM678Zambia|ZW679Zimbabwe|AR701Argentina|BR710Brazil|BO720Bolivia|CL725Chile|CO730Colombia|EC735Ecuador|FK740Falkland Islands|GF745French Guiana|GY750Guyana|PY755Paraguay|PE760Peru|SR765Suriname|UY770Uruguay|VE775Venezuela';
const MID = {};
for (const e of MID_SRC.split('|')) { const m = /^([A-Z]{2})([\d,]+)(.+)$/.exec(e); if (m) for (const d of m[2].split(',')) MID[d] = [m[1], m[3]]; }
export function flagOf(mmsi) {
  const s = String(mmsi);
  const d = s.length === 9 && s[0] >= '2' && s[0] <= '7' ? s.slice(0, 3) : null;
  const f = d && MID[d];
  if (!f) return { iso: '', country: s.startsWith('99') ? 'Aid to navigation' : s.startsWith('98') ? 'Craft with parent ship' : s.startsWith('111') ? 'SAR aircraft' : '', emoji: '' };
  return { iso: f[0], country: f[1], emoji: String.fromCodePoint(...[...f[0]].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) };
}

// ------------------------------------------------------------------ state
const DT = { rest: 'https://meri.digitraffic.fi/api/ais/v1', mqtt: 'wss://meri.digitraffic.fi:443/mqtt', bbox: [16.5, 57.5, 31.5, 66.2] };
const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* private mode */ } return null; };
const A = {
  tab: 'baltic', src: '', live: false, status: 'Not connected', statusKind: '', msgs: 0, msgWin: [], updated: 0,
  ships: new Map(), sel: null, follow: false, root: null, ui: {}, dirty: true, raf: 0, lastPaint: 0, interval: 250, layersOn: false,
  cats: new Set(CATS.map((c) => c[0])), moving: false, inAoi: false, maxAge: 120, q: '', trailMin: 30, showTrails: true, showLabels: true, showPred: true, seamarks: false,
  mq: null, ws: null, poll: 0, relayUrl: store('gv-ais-relay') || '', relayArea: 'view',
  pb: null, // playback: { t0, t1, t, playing, speed, tracks: Map, label, simulated }
  rec: true,
};
const now = () => (A.pb ? A.pb.t : Date.now());
const valid = (v) => v != null && Number.isFinite(v);
function ship(mmsi) {
  let s = A.ships.get(mmsi);
  if (!s) { s = { mmsi, trail: [], t: 0 }; A.ships.set(mmsi, s); }
  return s;
}
/** Merge a position report. */
function pos(mmsi, lon, lat, t, o = {}) {
  if (!valid(lon) || !valid(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lon === 0 && lat === 0)) return;
  const s = ship(mmsi);
  if (t < s.t) return; // older than what we have
  s.lon = lon; s.lat = lat; s.t = t;
  if (valid(o.sog) && o.sog < 102.3) s.sog = o.sog; if (valid(o.cog) && o.cog < 360) s.cog = o.cog; else if (o.cog != null) s.cog = undefined;
  s.hdg = valid(o.hdg) && o.hdg < 360 ? o.hdg : undefined; if (valid(o.nav)) s.nav = o.nav; if (valid(o.rot)) s.rot = o.rot;
  if (A.rec) {
    const tr = s.trail, last = tr[tr.length - 1];
    if (!last || t - last[2] > 20000 || Math.abs(last[0] - lon) + Math.abs(last[1] - lat) > 0.0004) { tr.push([lon, lat, t, s.sog ?? null]); if (tr.length > 3000) tr.splice(0, tr.length - 3000); }
  }
  A.dirty = true;
}
/** Merge static / voyage data. */
function meta(mmsi, o) {
  const s = ship(mmsi);
  for (const k of ['name', 'call', 'imo', 'type', 'dest', 'eta', 'draught', 'len', 'beam']) if (o[k] != null && o[k] !== '' && !(k === 'imo' && !+o[k])) s[k] = typeof o[k] === 'string' ? o[k].replace(/@+$/, '').trim() : o[k];
  A.dirty = true;
}
function tick() { A.msgs++; const n = Date.now(); A.msgWin.push(n); while (A.msgWin.length && n - A.msgWin[0] > 60000) A.msgWin.shift(); A.updated = n; }

// ------------------------------------------------------------------ Digitraffic (Baltic, open, CC BY 4.0)
const etaDT = (e) => { if (!e) return ''; const mo = (e >> 16) & 15, d = (e >> 11) & 31, hh = (e >> 6) & 31, mi = e & 63; return mo && d ? `${String(d).padStart(2, '0')}.${String(mo).padStart(2, '0')} ${hh < 24 ? String(hh).padStart(2, '0') : '--'}:${mi < 60 ? String(mi).padStart(2, '0') : '--'}` : ''; };
async function getJSON(url) { const r = await fetch(url, { headers: { Accept: 'application/json' } }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }
async function digitrafficSnapshot(since = 0) {
  const loc = await getJSON(`${DT.rest}/locations${since ? `?from=${since}` : ''}`);
  for (const f of loc.features || []) {
    const p = f.properties || {}, c = f.geometry?.coordinates || [];
    pos(f.mmsi ?? p.mmsi, c[0], c[1], p.timestampExternal || Date.now(), { sog: p.sog, cog: p.cog, hdg: p.heading, nav: p.navStat, rot: p.rot });
  }
  tick();
  return (loc.features || []).length;
}
async function digitrafficMeta() {
  const v = await getJSON(`${DT.rest}/vessels?from=${Date.now() - 7 * 86400000}`);
  for (const m of v) meta(m.mmsi, { name: m.name, call: m.callSign, imo: m.imo, type: m.shipType, dest: m.destination, eta: etaDT(m.eta), draught: m.draught ? m.draught / 10 : null, len: (m.referencePointA || 0) + (m.referencePointB || 0) || null, beam: (m.referencePointC || 0) + (m.referencePointD || 0) || null });
}
async function startBaltic() {
  stopAll();
  if (A.src !== 'baltic') { A.ships = new Map(); A.sel = null; }
  A.src = 'baltic'; A.live = true; A.pb = null; setStatus('Connecting to Digitraffic…', 'busy');
  ensureLayers(); startLoop();
  if (!insideBox(DT.bbox)) fitBBox(DT.bbox, { padding: 20 });
  try {
    const n = await digitrafficSnapshot();
    setStatus(`Snapshot: ${fmt(n, 0)} vessels — opening live stream…`, 'busy');
    digitrafficMeta().then(() => { A.dirty = true; drawPanel(); }).catch(() => {});
  } catch (e) { setStatus(`Could not reach Digitraffic (${e.message}). Check your connection and try again.`, 'err'); A.live = false; drawPanel(); return; }
  try {
    if (typeof mqtt === 'undefined') await loadScript(LIBS.mqtt);
    const url = store('gv-ais-mqtt') || DT.mqtt; // override only for testing
    // eslint-disable-next-line no-undef
    const c = mqtt.connect(url, { clientId: `GeoVision_${Math.random().toString(36).slice(2, 10)}`, clean: true, reconnectPeriod: 8000, connectTimeout: 12000, protocolVersion: 4 });
    A.mq = c;
    let ok = false;
    const fb = setTimeout(() => { if (!ok && A.mq === c) { c.end(true); A.mq = null; startPolling(); } }, 15000);
    c.on('connect', () => { ok = true; clearTimeout(fb); c.subscribe(['vessels-v2/+/location', 'vessels-v2/+/metadata']); setStatus('Live · Digitraffic stream (Baltic Sea)', 'live'); drawPanel(); });
    c.on('message', (topic, buf) => {
      const m = /^vessels-v2\/(\d+)\/(location|metadata)$/.exec(topic);
      if (!m) return;
      let d; try { d = JSON.parse(buf.toString()); } catch { return; }
      const mmsi = +m[1];
      if (m[2] === 'location') pos(mmsi, d.lon, d.lat, (d.time || Date.now() / 1000) * 1000, { sog: d.sog, cog: d.cog, hdg: d.heading, nav: d.navStat, rot: d.rot });
      else meta(mmsi, { name: d.name, call: d.callSign, imo: d.imo, type: d.type, dest: d.destination, eta: etaDT(d.eta), draught: d.draught ? d.draught / 10 : null, len: (d.refA || 0) + (d.refB || 0) || null, beam: (d.refC || 0) + (d.refD || 0) || null });
      tick();
    });
    c.on('error', (e) => { if (!ok) { clearTimeout(fb); c.end(true); if (A.mq === c) { A.mq = null; startPolling(); } } else setStatus(`Stream error: ${e.message}`, 'err'); });
    c.on('reconnect', () => { if (ok) setStatus('Reconnecting to the Digitraffic stream…', 'busy'); });
  } catch { startPolling(); }
  drawPanel();
}
function startPolling() {
  if (!A.live || A.src !== 'baltic') return;
  setStatus('Live · Digitraffic, updated every 30 s (stream unavailable)', 'live');
  clearInterval(A.poll);
  A.poll = setInterval(async () => { try { await digitrafficSnapshot(Date.now() - 120000); } catch { setStatus('Digitraffic not reachable — retrying…', 'err'); } }, 30000);
  drawPanel();
}

// ------------------------------------------------------------------ AISStream (or any) relay
function startRelay() {
  const url = A.relayUrl.trim();
  if (!/^wss?:\/\//.test(url)) return toast('Enter your relay address (wss://…). See “How to get a global live feed”.', 'warn');
  stopAll(); store('gv-ais-relay', url);
  if (A.src !== 'relay') { A.ships = new Map(); A.sel = null; }
  A.src = 'relay'; A.live = true; A.pb = null; ensureLayers(); startLoop();
  setStatus('Connecting to your relay…', 'busy');
  let ws;
  try { ws = new WebSocket(url); } catch (e) { setStatus(`Bad address: ${e.message}`, 'err'); A.live = false; return drawPanel(); }
  A.ws = ws;
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => {
    const b = A.relayArea === 'world' ? [-180, -90, 180, 90] : A.relayArea === 'aoi' && state.aoi ? turf.bbox(state.aoi) : viewBox();
    ws.send(JSON.stringify({ BoundingBoxes: [[[b[1], b[0]], [b[3], b[2]]]], FilterMessageTypes: ['PositionReport', 'StandardClassBPositionReport', 'ExtendedClassBPositionReport', 'ShipStaticData', 'StaticDataReport'] }));
    setStatus(`Live · relay connected (${A.relayArea === 'world' ? 'worldwide' : A.relayArea === 'aoi' ? 'AOI' : 'map view'})`, 'live'); drawPanel();
  };
  const dec = new TextDecoder();
  ws.onmessage = (e) => {
    const txt = typeof e.data === 'string' ? e.data : dec.decode(e.data);
    for (const line of txt.split(/\r?\n/)) { if (line.trim()) relayLine(line.trim()); }
  };
  ws.onerror = () => setStatus('Relay connection failed — check the address and that the relay is running.', 'err');
  ws.onclose = (e) => { if (A.ws === ws) { A.live = false; setStatus(`Relay closed (${e.code}${e.reason ? `: ${e.reason}` : ''}).`, e.code === 1000 ? '' : 'err'); drawPanel(); } };
  drawPanel();
}
function relayLine(line) {
  if (line[0] === '!' || line[0] === '\\') { const r = nmea.push(line, Date.now()); if (r) apply(r); tick(); return; }
  let d; try { d = JSON.parse(line); } catch { return; }
  if (d.error) { setStatus(`Relay: ${d.error}`, 'err'); return; }
  if (d.MessageType && d.MetaData) { // AISStream format
    const md = d.MetaData, mt = d.MessageType, m = d.Message?.[mt] || {};
    const t = md.time_utc ? Date.parse(md.time_utc.replace(' +0000 UTC', 'Z').replace(/ /, 'T').replace(/\.\d+Z?$/, 'Z')) || Date.now() : Date.now();
    if (/Position/.test(mt)) pos(md.MMSI, md.longitude ?? m.Longitude, md.latitude ?? m.Latitude, t, { sog: m.Sog, cog: m.Cog, hdg: m.TrueHeading, nav: m.NavigationalStatus, rot: m.RateOfTurn });
    if (mt === 'ShipStaticData') meta(md.MMSI, { name: m.Name || md.ShipName, call: m.CallSign, imo: m.ImoNumber, type: m.Type, dest: m.Destination, eta: m.Eta?.Month ? `${String(m.Eta.Day).padStart(2, '0')}.${String(m.Eta.Month).padStart(2, '0')} ${String(m.Eta.Hour).padStart(2, '0')}:${String(m.Eta.Minute).padStart(2, '0')}` : '', draught: m.MaximumStaticDraught || null, len: m.Dimension ? (m.Dimension.A + m.Dimension.B) || null : null, beam: m.Dimension ? (m.Dimension.C + m.Dimension.D) || null : null });
    else if (mt === 'StaticDataReport') { const a = m.ReportA, b = m.ReportB; meta(md.MMSI, { name: a?.Valid ? a.Name : md.ShipName, call: b?.Valid ? b.CallSign : null, type: b?.Valid ? b.ShipType : null }); }
    else if (md.ShipName) meta(md.MMSI, { name: md.ShipName });
  } else if (d.mmsi && (d.lat ?? d.latitude) != null) { // simple JSON
    pos(+d.mmsi, +(d.lon ?? d.lng ?? d.longitude), +(d.lat ?? d.latitude), d.time ? (typeof d.time === 'number' ? (d.time < 1e12 ? d.time * 1000 : d.time) : Date.parse(d.time)) : Date.now(), { sog: d.sog, cog: d.cog, hdg: d.heading, nav: d.status });
    if (d.name || d.shiptype || d.type) meta(+d.mmsi, { name: d.name, type: d.shiptype ?? d.type, dest: d.destination, call: d.callsign, imo: d.imo });
  }
  tick();
}
function apply(r) {
  if (r.kind === 'pos') pos(r.mmsi, r.lon, r.lat, r.t, r);
  else meta(r.mmsi, r);
}

// ------------------------------------------------------------------ NMEA AIVDM decoder (types 1-3, 5, 18, 19, 24, 27)
const nmea = {
  frag: new Map(),
  push(line, tDefault) {
    let t = tDefault;
    const tb = /^\\([^\\]*)\\/.exec(line);
    if (tb) { const c = /(?:^|,)c:(\d+)/.exec(tb[1]); if (c) t = (+c[1] > 1e12 ? +c[1] : +c[1] * 1000); line = line.slice(tb[0].length); }
    const p = line.split('*')[0].split(',');
    if (!/^!(AI|AB|BS|SA)?VD[MO]$/.test(p[0]) && !/^!..VD[MO]$/.test(p[0])) return null;
    const total = +p[1], num = +p[2], id = p[3], payload = p[5] || '', fill = +p[6] || 0;
    let bits;
    if (total > 1) {
      const key = `${id}-${p[4]}`; const f = this.frag.get(key) || []; f[num - 1] = [payload, fill]; this.frag.set(key, f);
      if (f.filter(Boolean).length < total) return null;
      this.frag.delete(key); bits = f.map(([pl]) => toBits(pl)).join('');
    } else bits = toBits(payload);
    return decodeAIS(bits, t);
  },
};
function toBits(pl) { let s = ''; for (const ch of pl) { let v = ch.charCodeAt(0) - 48; if (v > 40) v -= 8; s += v.toString(2).padStart(6, '0'); } return s; }
const U = (b, s, l) => parseInt(b.substr(s, l) || '0', 2);
const I = (b, s, l) => { const v = U(b, s, l); return b[s] === '1' ? v - 2 ** l : v; };
const T6 = (b, s, l) => { let o = ''; for (let i = 0; i < l / 6; i++) { const c = U(b, s + i * 6, 6); o += String.fromCharCode(c < 32 ? c + 64 : c); } return o.replace(/@.*$/, '').trim(); };
export function decodeAIS(b, t) {
  const type = U(b, 0, 6), mmsi = U(b, 8, 30);
  if (!mmsi) return null;
  const P = (lonS, latS, k = 600000) => [I(b, lonS, 28) / k, I(b, latS, 27) / k];
  if (type >= 1 && type <= 3) { const [lon, lat] = P(61, 89); return { kind: 'pos', mmsi, lon, lat, t, nav: U(b, 38, 4), rot: I(b, 42, 8), sog: U(b, 50, 10) / 10, cog: U(b, 116, 12) / 10, hdg: U(b, 128, 9) }; }
  if (type === 18 || type === 19) { const [lon, lat] = P(57, 85); const r = { kind: 'pos', mmsi, lon, lat, t, sog: U(b, 46, 10) / 10, cog: U(b, 112, 12) / 10, hdg: U(b, 124, 9) }; if (type === 19) Object.assign(r, { name: T6(b, 143, 120), type: U(b, 263, 8) }); return r; }
  if (type === 27) { const lon = I(b, 44, 18) / 600, lat = I(b, 62, 17) / 600; return { kind: 'pos', mmsi, lon, lat, t, nav: U(b, 40, 4), sog: U(b, 79, 6), cog: U(b, 85, 9) }; }
  if (type === 5) { const mo = U(b, 274, 4), d = U(b, 278, 5), hh = U(b, 283, 5), mi = U(b, 288, 6); return { kind: 'meta', mmsi, imo: U(b, 40, 30), call: T6(b, 70, 42), name: T6(b, 112, 120), type: U(b, 232, 8), len: U(b, 240, 9) + U(b, 249, 9) || null, beam: U(b, 258, 6) + U(b, 264, 6) || null, eta: mo && d ? `${String(d).padStart(2, '0')}.${String(mo).padStart(2, '0')} ${String(hh).padStart(2, '0')}:${String(mi).padStart(2, '0')}` : '', draught: U(b, 294, 8) / 10 || null, dest: T6(b, 302, 120) }; }
  if (type === 24) { const part = U(b, 38, 2); return part === 0 ? { kind: 'meta', mmsi, name: T6(b, 40, 120) } : { kind: 'meta', mmsi, type: U(b, 40, 8), call: T6(b, 90, 42), len: U(b, 132, 9) + U(b, 141, 9) || null, beam: U(b, 150, 6) + U(b, 156, 6) || null }; }
  return null;
}

// ------------------------------------------------------------------ files → playback
const COLS = {
  mmsi: /^(mmsi|userid|user_id|ship_id|mmsi_number)$/, time: /^(basedatetime|#?\s*timestamp|time|datetime|date_time|time_utc|timestamp_utc|ts|date|basedate|received|time_stamp)$/,
  lat: /^(lat|latitude|y)$/, lon: /^(lon|long|lng|longitude|x)$/, sog: /^(sog|speed|speed_over_ground|speedoverground)$/, cog: /^(cog|course|course_over_ground|courseoverground)$/,
  hdg: /^(heading|true_heading|trueheading|hdg)$/, name: /^(vesselname|vessel_name|name|shipname|ship_name)$/, type: /^(vesseltype|vessel_type|ship ?type|shiptype|ship_type|type)$/,
  imo: /^imo$/, call: /^(callsign|call_sign|call sign)$/, dest: /^destination$/, nav: /^(status|navigational status|nav_status|navstatus|navigational_status)$/,
  len: /^(length|loa)$/, beam: /^(width|beam)$/, draught: /^(draft|draught)$/,
};
function parseTime(v) {
  if (v == null || v === '') return NaN;
  const s = String(v).trim();
  if (/^\d{9,13}(\.\d+)?$/.test(s)) { const n = +s; return n < 1e12 ? n * 1000 : n; }
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s); // DMA: dd/mm/yyyy hh:mm:ss
  if (m) return Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0));
  m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?/.exec(s);
  if (m && !/[Z+]|[-+]\d\d:?\d\d$/.test(s.slice(19))) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)); // no zone → UTC (AIS convention)
  return Date.parse(s);
}
function splitCSV(line, sep) {
  if (!line.includes('"')) return line.split(sep);
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) { const c = line[i]; if (c === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; } else if (c === sep && !q) { out.push(cur); cur = ''; } else cur += c; }
  out.push(cur); return out;
}
/** Parse AIS records from text → {points: [{mmsi,t,lon,lat,…}], metas: Map} */
export function parseAISText(text, name = '') {
  const pts = [], metas = new Map();
  const head = text.slice(0, 2000);
  if (/^\s*(\\[^\\]*\\)?!..VD[MO]/m.test(head)) { // NMEA log
    nmea.frag.clear();
    let t0 = Date.now(), i = 0;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim(); if (!line) continue;
      const r = nmea.push(line.replace(/^[^!\\]*(?=[!\\])/, ''), t0 + i++); // no timestamp → order
      if (!r) continue;
      if (r.kind === 'pos') pts.push(r); else metas.set(r.mmsi, { ...(metas.get(r.mmsi) || {}), ...r });
    }
    return { pts, metas, kind: 'NMEA' };
  }
  if (/^\s*[{[]/.test(head)) { // GeoJSON
    const gj = JSON.parse(text);
    for (const f of gj.features || []) {
      if (f.geometry?.type !== 'Point') continue;
      const p = f.properties || {}, low = Object.fromEntries(Object.entries(p).map(([k, v]) => [k.toLowerCase(), v]));
      const g = (re) => { const k = Object.keys(low).find((x) => re.test(x)); return k ? low[k] : undefined; };
      const mmsi = +g(COLS.mmsi); if (!mmsi) continue;
      pts.push({ mmsi, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], t: parseTime(g(COLS.time)), sog: +g(COLS.sog), cog: +g(COLS.cog), hdg: +g(COLS.hdg) });
      const m = { name: g(COLS.name), type: g(COLS.type), imo: g(COLS.imo), call: g(COLS.call), dest: g(COLS.dest) };
      if (m.name || m.type) metas.set(mmsi, { ...(metas.get(mmsi) || {}), ...m });
    }
    return { pts, metas, kind: 'GeoJSON' };
  }
  const lines = text.split(/\r?\n/);
  const sep = [',', ';', '\t', '|'].map((s) => [s, lines[0].split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const hdr = splitCSV(lines[0], sep).map((x) => x.trim().replace(/^"|"$/g, '').toLowerCase());
  const col = {}; for (const [k, re] of Object.entries(COLS)) { const i = hdr.findIndex((x) => re.test(x)); if (i >= 0) col[k] = i; }
  if (col.mmsi == null || col.lat == null || col.lon == null) throw new Error(`${name || 'File'}: need MMSI, latitude and longitude columns (found: ${hdr.slice(0, 12).join(', ')}).`);
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const r = splitCSV(lines[i], sep);
    const mmsi = +r[col.mmsi]; if (!mmsi) continue;
    const num = (k) => (col[k] != null && r[col[k]] !== '' ? +r[col[k]] : undefined);
    const p = { mmsi, lon: num('lon'), lat: num('lat'), t: col.time != null ? parseTime(r[col.time]) : NaN, sog: num('sog'), cog: num('cog'), hdg: num('hdg') };
    const nv = col.nav != null ? r[col.nav] : ''; if (nv !== '') p.nav = /^\d+$/.test(nv) ? +nv : NAV.findIndex((x) => x.toLowerCase() === String(nv).toLowerCase().trim());
    pts.push(p);
    if (!metas.has(mmsi) || i % 50 === 0) {
      const str = (k) => (col[k] != null ? String(r[col[k]] ?? '').trim() : '');
      const m = { name: str('name'), type: str('type'), imo: str('imo').replace(/^IMO/i, ''), call: str('call'), dest: str('dest'), len: num('len') || null, beam: num('beam') || null, draught: num('draught') || null };
      metas.set(mmsi, { ...(metas.get(mmsi) || {}), ...Object.fromEntries(Object.entries(m).filter(([, v]) => v !== '' && v != null && !(typeof v === 'number' && !v))) });
    }
  }
  return { pts, metas, kind: 'CSV' };
}
/** Build playback tracks from points. */
export function buildTracks(pts, metas) {
  const by = new Map();
  for (const p of pts) {
    if (!valid(p.lon) || !valid(p.lat) || (p.lon === 0 && p.lat === 0) || Math.abs(p.lat) > 90) continue;
    let a = by.get(p.mmsi); if (!a) by.set(p.mmsi, a = []); a.push(p);
  }
  const tracks = new Map(); let t0 = Infinity, t1 = -Infinity, n = 0;
  for (const [mmsi, a] of by) {
    const timed = a.filter((p) => Number.isFinite(p.t));
    if (!timed.length) continue;
    timed.sort((x, y) => x.t - y.t);
    const keep = [];
    for (const p of timed) { const l = keep[keep.length - 1]; if (!l || p.t - l.t >= 10000) keep.push(p); else keep[keep.length - 1] = p; } // thin to ≥ 10 s
    const k = keep.length; n += k;
    const tr = { mmsi, ts: new Float64Array(k), xs: new Float64Array(k), ys: new Float64Array(k), sog: new Float32Array(k), cog: new Float32Array(k), hdg: new Float32Array(k), nav: new Int8Array(k), meta: metas.get(mmsi) || {} };
    keep.forEach((p, i) => { tr.ts[i] = p.t; tr.xs[i] = p.lon; tr.ys[i] = p.lat; tr.sog[i] = valid(p.sog) ? p.sog : NaN; tr.cog[i] = valid(p.cog) && p.cog < 360 ? p.cog : NaN; tr.hdg[i] = valid(p.hdg) && p.hdg < 360 ? p.hdg : NaN; tr.nav[i] = valid(p.nav) ? p.nav : -1; });
    t0 = Math.min(t0, tr.ts[0]); t1 = Math.max(t1, tr.ts[k - 1]);
    tracks.set(mmsi, tr);
  }
  return { tracks, t0, t1, n };
}
export async function openAISFiles(files) {
  const all = [], metas = new Map(); const kinds = new Set();
  for (const f of files) {
    if (f.size > 400e6) { toast(`${f.name} is ${fmt(f.size / 1e6, 0)} MB — too large for a browser. Filter it first (one area / one day).`, 'warn'); continue; }
    const r = parseAISText(await f.text(), f.name);
    for (const p of r.pts) all.push(p); for (const [k, v] of r.metas) metas.set(k, { ...(metas.get(k) || {}), ...v });
    kinds.add(r.kind);
  }
  if (!all.length) return toast('No AIS positions found in the file(s).', 'warn');
  const tb = buildTracks(all, metas);
  if (!tb.tracks.size) return toast('The positions have no usable time stamps.', 'warn');
  startPlayback({ ...tb, label: `${files.map((f) => f.name).join(', ')} (${[...kinds].join(' + ')})` });
}
function startPlayback({ tracks, t0, t1, n, label, simulated = false }) {
  stopAll();
  A.src = simulated ? 'demo' : 'file'; A.live = false; A.ships = new Map(); A.sel = null;
  A.pb = { tracks, t0, t1, t: t0, playing: true, speed: Math.max(1, Math.round((t1 - t0) / 1000 / 90)), label, simulated, n };
  for (const [mmsi, tr] of tracks) { const s = ship(mmsi); Object.assign(s, normMeta(tr.meta)); }
  ensureLayers(); startLoop();
  let b = [180, 90, -180, -90]; for (const tr of tracks.values()) for (let i = 0; i < tr.xs.length; i += Math.max(1, tr.xs.length >> 4)) { b = [Math.min(b[0], tr.xs[i]), Math.min(b[1], tr.ys[i]), Math.max(b[2], tr.xs[i]), Math.max(b[3], tr.ys[i])]; }
  fitBBox(b, { padding: 50, maxZoom: 12 });
  setStatus(`${simulated ? 'Simulated demo' : 'Playback'} · ${fmt(tracks.size, 0)} vessels, ${fmt(n, 0)} positions`, 'play');
  addHistory('AIS playback', label, { vessels: tracks.size, positions: n }, '');
  drawPanel();
}
const normMeta = (m) => ({ name: m.name || undefined, call: m.call || undefined, imo: m.imo ? +m.imo || undefined : undefined, type: m.type !== '' && m.type != null ? (/^\d+$/.test(String(m.type)) ? +m.type : m.type) : undefined, dest: m.dest || undefined, eta: m.eta || undefined, draught: m.draught || undefined, len: m.len || undefined, beam: m.beam || undefined });
/** Ship states at playback time t. */
function playbackFrame() {
  const pb = A.pb, t = pb.t, win = A.trailMin * 60000;
  for (const [mmsi, tr] of pb.tracks) {
    const s = A.ships.get(mmsi);
    const ts = tr.ts, k = ts.length;
    if (t < ts[0] || t > ts[k - 1] + 600000) { s.lon = undefined; s.trail = []; continue; } // not yet / gone (keep 10 min after last fix)
    let lo = 0, hi = k - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ts[m] <= t) lo = m; else hi = m; }
    if (t >= ts[k - 1]) lo = hi = k - 1;
    const f = hi > lo ? (t - ts[lo]) / (ts[hi] - ts[lo]) : 0;
    const gap = ts[hi] - ts[lo] > 3 * 3600000; // long gap: hold position
    s.lon = gap ? tr.xs[lo] : tr.xs[lo] + (tr.xs[hi] - tr.xs[lo]) * f; s.lat = gap ? tr.ys[lo] : tr.ys[lo] + (tr.ys[hi] - tr.ys[lo]) * f;
    s.t = t > ts[k - 1] ? ts[k - 1] : t;
    const brg = hi > lo ? bearing(tr.xs[lo], tr.ys[lo], tr.xs[hi], tr.ys[hi]) : NaN;
    s.sog = Number.isFinite(tr.sog[lo]) ? tr.sog[lo] : hi > lo ? (hav(tr.xs[lo], tr.ys[lo], tr.xs[hi], tr.ys[hi]) / ((ts[hi] - ts[lo]) / 3600000)) / 1.852 : 0;
    s.cog = Number.isFinite(tr.cog[lo]) ? tr.cog[lo] : Number.isFinite(brg) ? brg : undefined;
    s.hdg = Number.isFinite(tr.hdg[lo]) ? tr.hdg[lo] : undefined;
    s.nav = tr.nav[lo] >= 0 ? tr.nav[lo] : undefined;
    // trail: fixes inside the window + current point
    const out = []; let j = lo; while (j > 0 && ts[j - 1] >= t - win) j--;
    for (let q = j; q <= lo; q++) out.push([tr.xs[q], tr.ys[q], ts[q], tr.sog[q]]);
    out.push([s.lon, s.lat, t, s.sog]);
    s.trail = out;
  }
}

// ------------------------------------------------------------------ simulated demo (labelled; not real ships)
export function demoTracks() {
  // shipping lanes around the Strait of Hormuz and the UAE coast (lon, lat)
  const lanes = [
    [[58.6, 25.2], [57.2, 26.25], [56.55, 26.55], [56.1, 26.45], [55.3, 26.05], [54.2, 25.7], [52.6, 25.9], [51.6, 26.6], [50.6, 27.6]],
    [[50.4, 27.4], [51.5, 26.45], [52.6, 25.75], [54.2, 25.55], [55.25, 25.9], [56.0, 26.3], [56.5, 26.35], [57.1, 26.0], [58.5, 24.9]],
    [[56.45, 26.4], [55.6, 25.6], [55.05, 25.03]], [[55.03, 25.0], [55.7, 25.75], [56.45, 26.45]],
    [[56.45, 26.4], [56.36, 25.6], [56.36, 25.15]], [[55.28, 25.27], [55.7, 25.55], [56.2, 26.0]], [[54.2, 24.55], [53.6, 25.0], [52.6, 25.7]],
  ];
  const kinds = [[70, 'cargo', 14], [79, 'cargo', 13], [80, 'tanker', 12], [84, 'tanker', 11], [60, 'passenger', 18], [30, 'fishing', 6], [52, 'tug', 9], [37, 'pleasure', 15], [40, 'hsc', 28]];
  const names = ['AL NOOR', 'GULF STAR', 'DESERT ROSE', 'SEA FALCON', 'PEARL TRADER', 'OCEAN DHOW', 'HORMUZ SPIRIT', 'CORAL WAVE', 'SAND PIPER', 'BLUE MARLIN', 'JEBEL TRADER', 'NAKHEEL', 'SAFFRON', 'MUSANDAM', 'AZURE BAY', 'SILVER TIDE', 'DUNE RUNNER', 'FALCON EYE', 'MERIDIAN', 'ZAYED HARMONY'];
  const rnd = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
  const T0 = Date.UTC(2026, 0, 15, 6, 0, 0), H = 6 * 3600000;
  const pts = [], metas = new Map();
  for (let v = 0; v < 70; v++) {
    const lane = lanes[v % lanes.length], [type, , kn0] = kinds[Math.floor(rnd() * kinds.length)];
    const kn = kn0 * (0.8 + rnd() * 0.4), mmsi = 999000000 + v * 37 + 11; // 999… = clearly not a real ship MMSI
    metas.set(mmsi, { name: `SIM ${names[v % names.length]}${v >= names.length ? ` ${Math.floor(v / names.length) + 1}` : ''}`, type, dest: ['AE JEA', 'AE KLF', 'OM SOH', 'QA DOH', 'IR BND', 'SA DMM'][v % 6], call: `SIM${v}` });
    const seg = []; let L = 0; for (let i = 1; i < lane.length; i++) { const d = hav(...lane[i - 1], ...lane[i]); seg.push(d); L += d; }
    const off = (rnd() - 0.5) * 0.06, start = rnd() * L, anchored = rnd() < 0.12;
    for (let t = 0; t <= H; t += 60000) {
      let d = anchored ? start : (start + (kn * 1.852) * (t / 3600000)) % L, i = 0;
      while (i < seg.length - 1 && d > seg[i]) { d -= seg[i]; i++; }
      const f = Math.min(1, d / seg[i]), a = lane[i], b = lane[i + 1];
      const lon = a[0] + (b[0] - a[0]) * f + off * 0.7, lat = a[1] + (b[1] - a[1]) * f + off;
      pts.push({ mmsi, t: T0 + t, lon, lat, sog: anchored ? 0 : kn + (rnd() - 0.5), cog: anchored ? NaN : bearing(a[0], a[1], b[0], b[1]), nav: anchored ? 1 : 0 });
    }
  }
  return buildTracks(pts, metas);
}

// ------------------------------------------------------------------ geometry helpers
function hav(a, b, c, d) { const R = 6371, r = Math.PI / 180; const x = Math.sin(((d - b) * r) / 2) ** 2 + Math.cos(b * r) * Math.cos(d * r) * Math.sin(((c - a) * r) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); }
function bearing(a, b, c, d) { const r = Math.PI / 180, y = Math.sin((c - a) * r) * Math.cos(d * r), x = Math.cos(b * r) * Math.sin(d * r) - Math.sin(b * r) * Math.cos(d * r) * Math.cos((c - a) * r); return ((Math.atan2(y, x) / r) + 360) % 360; }
function ahead(lon, lat, brg, km) { const R = 6371, r = Math.PI / 180, d = km / R, b = brg * r, p1 = lat * r, l1 = lon * r; const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b)); const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2)); return [l2 / r, p2 / r]; }
function viewBox() { const b = map.getBounds(); return [Math.max(-180, b.getWest()), Math.max(-90, b.getSouth()), Math.min(180, b.getEast()), Math.min(90, b.getNorth())]; }
function insideBox(b) { const c = map.getCenter(); return c.lng > b[0] && c.lng < b[2] && c.lat > b[1] && c.lat < b[3] && map.getZoom() > 4; }
const moving = (s) => (s.sog ?? 0) >= 0.5 && s.nav !== 1 && s.nav !== 5;
const rotOf = (s) => (valid(s.hdg) ? s.hdg : valid(s.cog) ? s.cog : 0);

// ------------------------------------------------------------------ filters
function visibleShips() {
  const out = [], tNow = now(), maxAge = A.pb ? Infinity : A.maxAge * 60000;
  const q = A.q.trim().toLowerCase();
  const aoi = A.inAoi && state.aoi ? state.aoi : null;
  const box = aoi ? turf.bbox(aoi) : null;
  for (const s of A.ships.values()) {
    if (s.lon == null) continue;
    if (tNow - s.t > maxAge) continue;
    if (!A.cats.has(catOf(s.type))) continue;
    if (A.moving && !moving(s)) continue;
    if (q && !(String(s.mmsi).startsWith(q) || (s.name || '').toLowerCase().includes(q) || String(s.imo || '').startsWith(q) || (s.call || '').toLowerCase() === q || (s.dest || '').toLowerCase().includes(q))) continue;
    if (aoi && (s.lon < box[0] || s.lon > box[2] || s.lat < box[1] || s.lat > box[3] || !turf.booleanPointInPolygon([s.lon, s.lat], aoi))) continue;
    out.push(s);
  }
  return out;
}

// ------------------------------------------------------------------ map layers
const ID = { ships: 'ov-ais-ships', labels: 'ov-ais-labels', trails: 'ov-ais-trails', pred: 'ov-ais-pred', sea: 'ov-ais-seamarks' };
const fc = (features) => ({ type: 'FeatureCollection', features });
function shipIcon(color, kind) {
  const S = 48, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const c = cv.getContext('2d');
  c.translate(S / 2, S / 2);
  c.lineJoin = 'round';
  c.beginPath();
  if (kind === 'arrow') { c.moveTo(0, -19); c.bezierCurveTo(7, -9, 8, 4, 7, 16); c.lineTo(-7, 16); c.bezierCurveTo(-8, 4, -7, -9, 0, -19); }
  else { c.arc(0, 0, 7.5, 0, Math.PI * 2); }
  c.fillStyle = color; c.fill();
  c.lineWidth = 2.6; c.strokeStyle = 'rgba(7,21,40,.9)'; c.stroke();
  if (kind === 'arrow') { c.beginPath(); c.moveTo(0, -11); c.lineTo(0, 9); c.lineWidth = 1.4; c.strokeStyle = 'rgba(255,255,255,.55)'; c.stroke(); }
  return c.getImageData(0, 0, S, S);
}
function ensureLayers() {
  if (map.getSource(ID.ships)) { A.layersOn = true; return; }
  for (const [k, , col] of CATS) for (const kind of ['arrow', 'dot']) { const n = `gv-ais-${kind}-${k}`; if (!map.hasImage(n)) map.addImage(n, shipIcon(col, kind), { pixelRatio: 2 }); }
  map.addSource(ID.trails, { type: 'geojson', data: fc([]) });
  map.addLayer({ id: `${ID.trails}-line`, type: 'line', source: ID.trails, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: {
    'line-color': ['get', 'c'], 'line-width': ['interpolate', ['linear'], ['zoom'], 5, ['case', ['==', ['get', 'sel'], 1], 2.4, 0.8], 12, ['case', ['==', ['get', 'sel'], 1], 3.6, 2]],
    'line-opacity': ['case', ['==', ['get', 'sel'], 1], 0.95, 0.55] } });
  map.addSource(ID.pred, { type: 'geojson', data: fc([]) });
  map.addLayer({ id: `${ID.pred}-line`, type: 'line', source: ID.pred, minzoom: 7, paint: { 'line-color': ['get', 'c'], 'line-width': ['case', ['==', ['get', 'sel'], 1], 2.2, 1.1], 'line-opacity': ['case', ['==', ['get', 'sel'], 1], 0.9, 0.5], 'line-dasharray': [2, 2] } });
  map.addSource(ID.ships, { type: 'geojson', data: fc([]) });
  map.addLayer({ id: `${ID.ships}-sel`, type: 'circle', source: ID.ships, filter: ['==', ['get', 'sel'], 1], paint: { 'circle-radius': 17, 'circle-color': 'rgba(92,184,255,0.18)', 'circle-stroke-color': '#5cb8ff', 'circle-stroke-width': 2.2 } });
  map.addLayer({ id: `${ID.ships}-sym`, type: 'symbol', source: ID.ships, layout: {
    'icon-image': ['concat', 'gv-ais-', ['case', ['==', ['get', 'mv'], 1], 'arrow', 'dot'], '-', ['get', 'k']],
    'icon-rotate': ['get', 'r'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true,
    'icon-size': ['interpolate', ['linear'], ['zoom'], 3, ['case', ['==', ['get', 'mv'], 1], 0.55, 0.4], 8, ['case', ['==', ['get', 'mv'], 1], 0.85, 0.6], 13, ['case', ['==', ['get', 'mv'], 1], 1.25, 0.85]],
    'symbol-sort-key': ['get', 'sel'] } });
  map.addSource(ID.labels, { type: 'geojson', data: fc([]) }); // own source: a glyph failure must not hide the ships
  map.addLayer({ id: `${ID.ships}-lbl`, type: 'symbol', source: ID.labels, filter: ['any', ['==', ['get', 'sel'], 1], ['>=', ['zoom'], 10]], layout: {
    'text-field': ['get', 'n'], 'text-size': 11, 'text-offset': [0, 1.25], 'text-anchor': 'top', 'text-optional': true, 'text-font': ['Open Sans Semibold'] },
  paint: { 'text-color': '#ffffff', 'text-halo-color': '#071528', 'text-halo-width': 1.7 } });
  map.on('click', `${ID.ships}-sym`, (e) => { const f = e.features?.[0]; if (f) select(+f.properties.m); });
  map.on('mousemove', `${ID.ships}-sym`, hover);
  map.on('mouseleave', `${ID.ships}-sym`, () => { map.getCanvas().style.cursor = ''; A.pop?.remove(); A.pop = null; });
  A.layersOn = true;
  applyVis();
}
function removeLayers() {
  const st = map.getStyle?.(); if (!st) return;
  for (const l of [...st.layers]) if (l.id.startsWith('ov-ais-')) map.removeLayer(l.id);
  for (const s of Object.values(ID)) if (map.getSource(s)) map.removeSource(s);
  A.pop?.remove(); A.layersOn = false;
}
function applyVis() {
  const v = (ids, on) => ids.forEach((id) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'));
  v([`${ID.trails}-line`], A.showTrails); v([`${ID.pred}-line`], A.showPred); v([`${ID.ships}-lbl`], A.showLabels);
  if (A.seamarks && !map.getSource(ID.sea)) {
    map.addSource(ID.sea, { type: 'raster', tiles: ['https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 18, attribution: 'Sea marks © OpenSeaMap contributors' });
    map.addLayer({ id: `${ID.sea}-r`, type: 'raster', source: ID.sea, minzoom: 7 }, map.getLayer(`${ID.trails}-line`) ? `${ID.trails}-line` : undefined);
  } else if (!A.seamarks && map.getSource(ID.sea)) { map.removeLayer(`${ID.sea}-r`); map.removeSource(ID.sea); }
}
function hover(e) {
  const f = e.features?.[0]; if (!f) return;
  map.getCanvas().style.cursor = 'pointer';
  const s = A.ships.get(+f.properties.m); if (!s) return;
  const fl = flagOf(s.mmsi);
  const html = `<div class="ais-tip"><b>${fl.emoji} ${esc(s.name || `MMSI ${s.mmsi}`)}</b><span class="ais-type" style="--c:${CAT[catOf(s.type)].c}">${esc(typeName(s.type))}</span><br>${moving(s) ? `${fmt(s.sog, 1)} kn · ${valid(s.cog) ? `${Math.round(s.cog)}°` : '—'}` : esc(NAV[s.nav] || 'Stopped')}${s.dest ? ` · → ${esc(s.dest)}` : ''}<br><small>${ago(s.t)}</small></div>`;
  if (!A.pop) A.pop = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12, className: 'ais-popup' });
  A.pop.setLngLat([s.lon, s.lat]).setHTML(html).addTo(map);
}
const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function ago(t) { const s = Math.max(0, (now() - t) / 1000); return A.pb ? new Date(t).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : s < 90 ? `${Math.round(s)} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`; }
function paint() {
  if (!map.getSource(ID.ships)) return;
  if (A.pb) playbackFrame();
  const vis = visibleShips();
  const ships = [], trails = [], preds = [];
  const win = A.trailMin * 60000, tNow = now();
  for (const s of vis) {
    const k = catOf(s.type), sel = s.mmsi === A.sel ? 1 : 0, mv = moving(s) ? 1 : 0;
    ships.push({ type: 'Feature', properties: { m: s.mmsi, k, r: rotOf(s), mv, sel, n: s.name || String(s.mmsi) }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } });
    if (A.showTrails && s.trail.length > 1) {
      const pts = sel ? s.trail : s.trail.filter((p) => p[2] >= tNow - win);
      if (pts.length > 1) trails.push({ type: 'Feature', properties: { c: CAT[k].c, sel }, geometry: { type: 'LineString', coordinates: pts.map((p) => [p[0], p[1]]) } });
    }
    if (A.showPred && mv && valid(s.cog) && (sel || vis.length < 4000)) {
      const km = (s.sog * 1.852 * (sel ? 30 : 15)) / 60;
      preds.push({ type: 'Feature', properties: { c: CAT[k].c, sel }, geometry: { type: 'LineString', coordinates: [[s.lon, s.lat], ahead(s.lon, s.lat, s.cog, km)] } });
    }
  }
  ships.sort((a, b) => a.properties.sel - b.properties.sel);
  const shipFC = fc(ships);
  map.getSource(ID.ships).setData(shipFC);
  if (A.showLabels) map.getSource(ID.labels).setData(map.getZoom() >= 9 || A.sel != null ? shipFC : fc(ships.filter((f) => f.properties.sel)));
  map.getSource(ID.trails).setData(fc(trails));
  map.getSource(ID.pred).setData(fc(preds));
  A.count = vis.length; A.countMoving = vis.reduce((n, s) => n + moving(s), 0);
  if (A.follow && A.sel != null) { const s = A.ships.get(A.sel); if (s?.lon != null) map.easeTo({ center: [s.lon, s.lat], duration: 400 }); }
}

// ------------------------------------------------------------------ loop
function startLoop() {
  cancelAnimationFrame(A.raf);
  let last = 0;
  const frame = (ts) => {
    if (!A.layersOn) return;
    A.raf = requestAnimationFrame(frame);
    const dt = last ? Math.min(0.25, (ts - last) / 1000) : 0; last = ts;
    if (A.pb && A.pb.playing) { A.pb.t += dt * 1000 * A.pb.speed; if (A.pb.t > A.pb.t1) A.pb.t = A.pb.t0; A.dirty = true; }
    if (!A.dirty || ts - A.lastPaint < A.interval) return;
    A.lastPaint = ts; A.dirty = false;
    const t0 = performance.now();
    paint(); updateUI();
    A.interval = Math.min(1500, Math.max(A.pb ? 60 : 400, (performance.now() - t0) * 5));
  };
  A.raf = requestAnimationFrame(frame);
}
function stopAll() {
  if (A.mq) { try { A.mq.end(true); } catch { /* ignore */ } A.mq = null; }
  if (A.ws) { const w = A.ws; A.ws = null; try { w.close(1000); } catch { /* ignore */ } }
  clearInterval(A.poll); A.poll = 0; A.live = false;
}
export function stopAIS() {
  stopAll(); cancelAnimationFrame(A.raf); removeLayers(); A.pb = null; A.follow = false;
  setStatus('Not connected', ''); drawPanel();
}
function setStatus(s, kind) { A.status = s; A.statusKind = kind; if (A.ui.status?.isConnected) { A.ui.status.textContent = s; A.ui.status.dataset.k = kind; } }

// ------------------------------------------------------------------ selection
function select(mmsi) {
  A.sel = mmsi; A.dirty = true;
  drawPanel();
  const s = A.ships.get(mmsi);
  if (s?.lon != null && !A.follow) map.easeTo({ center: [s.lon, s.lat], zoom: Math.max(map.getZoom(), 10), duration: 700 });
}

// ------------------------------------------------------------------ panel
const PB_SPEEDS = [[1, '1×'], [10, '10×'], [60, '1 min/s'], [300, '5 min/s'], [900, '15 min/s'], [3600, '1 h/s']];
function updateUI() {
  const u = A.ui; if (!u.count?.isConnected) return;
  u.count.textContent = fmt(A.count || 0, 0); u.moving.textContent = fmt(A.countMoving || 0, 0);
  u.rate.textContent = A.pb ? fmt(A.pb.tracks.size, 0) : fmt(A.msgWin.length, 0);
  if (A.pb && u.clock) {
    const d = new Date(A.pb.t); u.clock.textContent = d.toISOString().slice(11, 19); u.date.textContent = d.toISOString().slice(0, 10);
    if (document.activeElement !== u.scrub) u.scrub.value = String(Math.round(((A.pb.t - A.pb.t0) / Math.max(1, A.pb.t1 - A.pb.t0)) * 1000));
    u.play.textContent = A.pb.playing ? '❚❚' : '▶';
  } else if (u.clock) { const d = new Date(); u.clock.textContent = d.toISOString().slice(11, 19); u.date.textContent = 'UTC · live'; }
  if (A.sel != null && u.card?.isConnected) fillCard(u.card, A.ships.get(A.sel));
}
const field = (k, v) => (v == null || v === '' ? null : h('div', null, h('small', null, k), h('b', null, v)));
function fillCard(el, s) {
  if (!s) return;
  const kmTrail = s.trail.reduce((a, p, i, arr) => (i ? a + hav(arr[i - 1][0], arr[i - 1][1], p[0], p[1]) : 0), 0);
  setKids(el.querySelector('.ais-facts'),
    field('Status', s.nav != null && NAV[s.nav] ? NAV[s.nav] : moving(s) ? 'Under way' : 'Stopped'),
    field('Speed', valid(s.sog) ? `${fmt(s.sog, 1)} kn (${fmt(s.sog * 1.852, 1)} km/h)` : '—'),
    field('Course / heading', `${valid(s.cog) ? `${Math.round(s.cog)}°` : '—'} / ${valid(s.hdg) ? `${Math.round(s.hdg)}°` : '—'}`),
    field('Destination', s.dest), field('ETA', s.eta),
    field('Size', s.len ? `${s.len} × ${s.beam || '?'} m` : null), field('Draught', s.draught ? `${fmt(s.draught, 1)} m` : null),
    field('Position', s.lon != null ? `${s.lat.toFixed(4)}°, ${s.lon.toFixed(4)}°` : '—'),
    field('Last report', ago(s.t)),
    field('Track', s.trail.length > 1 ? `${fmt(kmTrail / 1.852, 1)} nm, ${s.trail.length} fixes` : null));
}
function shipCard(s) {
  const k = catOf(s.type), fl = A.pb?.simulated ? { emoji: '🧪', country: 'Simulated' } : flagOf(s.mmsi);
  const card = h('div', { class: 'ais-card ais-ship', style: { '--c': CAT[k].c } },
    h('div', { class: 'ais-ship-head' }, h('span', { class: 'ais-type', style: { '--c': CAT[k].c } }, typeName(s.type)),
      h('button', { type: 'button', class: 'icon-btn small', 'aria-label': 'Close vessel', onclick: () => { A.sel = null; A.follow = false; A.dirty = true; drawPanel(); } }, '✕')),
    h('h3', null, h('span', { class: 'ais-flag', title: fl.country }, fl.emoji), s.name || `MMSI ${s.mmsi}`),
    h('p', { class: 'small muted' }, [`MMSI ${s.mmsi}`, s.imo ? `IMO ${s.imo}` : null, s.call ? `Call sign ${s.call}` : null, fl.country || null].filter(Boolean).join(' · ')),
    h('div', { class: 'ais-facts' }),
    h('div', { class: 'row wrap' },
      btn(A.follow ? 'Stop following' : 'Follow', () => { A.follow = !A.follow; drawPanel(); }, `btn tiny ${A.follow ? 'primary' : ''}`),
      btn('Zoom', () => s.lon != null && map.flyTo({ center: [s.lon, s.lat], zoom: 13 }), 'btn tiny'),
      btn('Track → layer', () => trackLayer(s), 'btn tiny', { disabled: s.trail.length < 2 }),
      btn('⇩ Track CSV', () => download(`ais_${s.mmsi}_track.csv`, toCSV([s], true), 'text/csv'), 'btn tiny', { disabled: s.trail.length < 2 })),
    s.mmsi < 990000000 ? h('p', { class: 'hint' }, 'Look up: ', h('a', { href: `https://www.marinetraffic.com/en/ais/details/ships/mmsi:${s.mmsi}`, target: '_blank', rel: 'noopener' }, 'MarineTraffic'), ' · ', h('a', { href: `https://www.vesselfinder.com/vessels/details/${s.mmsi}`, target: '_blank', rel: 'noopener' }, 'VesselFinder'), s.imo ? [' · ', h('a', { href: `https://www.equasis.org/`, target: '_blank', rel: 'noopener' }, 'Equasis')] : null) : h('p', { class: 'hint' }, 'Simulated vessel (demo).'));
  fillCard(card, s);
  return card;
}
function statsCard(vis) {
  const by = {}; for (const s of vis) { const k = catOf(s.type); by[k] = (by[k] || 0) + 1; }
  const max = Math.max(1, ...Object.values(by));
  const dest = {}; for (const s of vis) if (s.dest) { const d = s.dest.toUpperCase(); dest[d] = (dest[d] || 0) + 1; }
  const topDest = Object.entries(dest).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const fast = vis.filter((s) => valid(s.sog) && s.sog < 60).sort((a, b) => b.sog - a.sog).slice(0, 5);
  return h('details', { class: 'ais-card ais-stats' }, h('summary', null, 'Traffic statistics'),
    h('div', { class: 'ais-bars' }, CATS.filter(([k]) => by[k]).map(([k, l, c]) => h('div', null, h('span', null, l), h('i', { style: { width: `${(by[k] / max) * 100}%`, background: c } }), h('b', null, fmt(by[k], 0))))),
    topDest.length ? [h('h4', null, 'Top destinations'), h('ol', { class: 'ais-list' }, topDest.map(([d, n]) => h('li', { onclick: () => { A.q = d.toLowerCase(); A.dirty = true; drawPanel(); } }, d, h('span', null, fmt(n, 0)))))] : null,
    fast.length ? [h('h4', null, 'Fastest now'), h('ol', { class: 'ais-list' }, fast.map((s) => h('li', { onclick: () => select(s.mmsi) }, s.name || s.mmsi, h('span', null, `${fmt(s.sog, 1)} kn`))))] : null);
}
function sourceControls() {
  const busy = A.statusKind === 'busy' && A.src === A.tab;
  const on = (src) => A.live && A.src === src;
  if (A.tab === 'baltic') return h('div', null,
    h('p', { class: 'small' }, 'Every vessel in the Baltic Sea around Finland, live, from ', h('a', { href: 'https://www.digitraffic.fi/en/marine-traffic/', target: '_blank', rel: 'noopener' }, 'Fintraffic Digitraffic'), ' — open data (CC BY 4.0), no account needed.'),
    on('baltic') ? btn('■ Disconnect', () => { stopAll(); setStatus('Disconnected — positions kept', ''); drawPanel(); }, 'btn small wide') : btn(busy ? 'Connecting…' : '▶ Connect — live Baltic traffic', () => startBaltic(), 'btn primary wide', { disabled: busy }),
    h('div', { class: 'row wrap' }, btn('Zoom to Baltic', () => fitBBox(DT.bbox, { padding: 20 }), 'btn tiny'), btn('Helsinki', () => map.flyTo({ center: [24.95, 60.15], zoom: 11 }), 'btn tiny'), btn('Turku – Åland', () => map.flyTo({ center: [21.4, 60.25], zoom: 8.5 }), 'btn tiny')));
  if (A.tab === 'relay') return h('div', null,
    h('p', { class: 'small' }, 'Worldwide live AIS from ', h('a', { href: 'https://aisstream.io', target: '_blank', rel: 'noopener' }, 'AISStream.io'), ' (free key). AISStream does not let browsers connect directly, so GeoVision connects to your own small relay that holds the key.'),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Relay address'), h('input', { type: 'url', class: 'ais-input', placeholder: 'wss://your-relay.example.com', value: A.relayUrl, oninput: (e) => { A.relayUrl = e.target.value; } })),
    h('div', { class: 'seg' }, [['view', 'Map view'], ['aoi', 'AOI'], ['world', 'World']].map(([v, l]) => h('button', { type: 'button', class: A.relayArea === v ? 'active' : '', onclick: () => { if (v === 'aoi' && !state.aoi) return toast('Draw an AOI first.', 'warn'); A.relayArea = v; drawPanel(); } }, l))),
    on('relay') ? btn('■ Disconnect', () => { stopAll(); setStatus('Disconnected — positions kept', ''); drawPanel(); }, 'btn small wide') : btn('▶ Connect to relay', () => startRelay(), 'btn primary wide'),
    h('details', { class: 'ais-how' }, h('summary', null, 'How to get a global live feed (10 min, free)'),
      h('ol', null,
        h('li', null, 'Sign in at ', h('a', { href: 'https://aisstream.io', target: '_blank', rel: 'noopener' }, 'aisstream.io'), ' with GitHub and create an API key.'),
        h('li', null, 'Deploy the relay in this project’s ', h('code', null, 'tools/ais-relay'), ' folder (Node.js, one file) on any free host — Render, Railway, Fly.io or your own PC — and set ', h('code', null, 'AISSTREAM_API_KEY'), '.'),
        h('li', null, 'Paste the relay’s wss:// address above and Connect. The relay also accepts NMEA (!AIVDM) and simple JSON, so your own AIS receiver works too.'))));
  if (A.tab === 'file') return h('div', null,
    h('p', { class: 'small' }, 'Replay ship movement from AIS files: CSV (NOAA MarineCadastre, Danish Maritime Authority, most exports), NMEA !AIVDM logs or GeoJSON points — or a recording you saved from a live session.'),
    btn('Open AIS file…', () => pickFiles(), 'btn primary wide'),
    h('p', { class: 'hint' }, 'Free historical AIS: ', h('a', { href: 'https://hub.marinecadastre.gov/pages/vesseltraffic', target: '_blank', rel: 'noopener' }, 'NOAA MarineCadastre (USA)'), ' · ', h('a', { href: 'http://aisdata.ais.dk/', target: '_blank', rel: 'noopener' }, 'Danish Maritime Authority'), ' · ', h('a', { href: 'https://www.kystverket.no/en/sea-transport-and-ports/ais/access-to-ais-data/', target: '_blank', rel: 'noopener' }, 'Norwegian Coastal Administration'), '. Large daily files: cut to one area first.'));
  return h('div', null,
    h('p', { class: 'small' }, 'A simulated 6-hour scene of 70 vessels around the Strait of Hormuz and the UAE coast, to try playback, filters and exports offline. ', h('b', null, 'Not real ships'), ' — names start with “SIM”.'),
    btn('▶ Load simulated demo', () => { const t = demoTracks(); startPlayback({ ...t, label: 'Simulated demo (not real vessels)', simulated: true }); }, 'btn primary wide'));
}
function pickFiles() {
  const i = h('input', { type: 'file', accept: '.csv,.txt,.nmea,.ais,.log,.geojson,.json', multiple: true, onchange: async () => { try { await openAISFiles([...i.files]); } catch (e) { toast(e.message, 'error'); } } });
  i.click();
}
export function drawPanel() {
  const root = A.root; if (!root) return;
  const vis = A.layersOn ? visibleShips() : [];
  const counts = {}; for (const s of A.ships.values()) if (s.lon != null) { const k = catOf(s.type); counts[k] = (counts[k] || 0) + 1; }
  const u = A.ui = { count: h('b'), moving: h('b'), rate: h('b'), status: h('span', { class: 'ais-status', 'data-k': A.statusKind }, A.status), clock: h('span', { class: 'ais-clock' }), date: h('small') };
  const pb = A.pb;
  if (pb) {
    u.play = h('button', { type: 'button', class: 'ais-play', 'aria-label': 'Play / pause', onclick: () => { pb.playing = !pb.playing; updateUI(); } });
    u.scrub = h('input', { type: 'range', min: 0, max: 1000, value: 0, 'aria-label': 'Playback time', oninput: (e) => { pb.t = pb.t0 + (+e.target.value / 1000) * (pb.t1 - pb.t0); A.dirty = true; } });
  }
  const sel = A.sel != null ? A.ships.get(A.sel) : null;
  setKids(root,
    h('div', { class: 'ais-hero' },
      h('div', { class: 'ais-hero-top' }, h('h3', null, 'Ships · AIS'), A.layersOn ? h('button', { type: 'button', class: 'icon-btn small hdr', 'aria-label': 'Hide ships', title: 'Stop and hide ships', onclick: stopAIS }, '✕') : null),
      h('div', { class: 'ais-status-row' }, h('i', { class: `ais-dot ${A.statusKind}` }), u.status),
      h('div', { class: 'ais-clock-row' }, u.clock, u.date),
      pb ? h('div', { class: 'ais-ctrl' }, u.play,
        h('select', { class: 'ais-speed', 'aria-label': 'Playback speed', onchange: (e) => { pb.speed = +e.target.value; } }, [...new Set([...PB_SPEEDS.map((x) => x[0]), pb.speed])].sort((a, b) => a - b).map((v) => h('option', { value: v, selected: v === pb.speed }, PB_SPEEDS.find((x) => x[0] === v)?.[1] || `${fmt(v, 0)}×`))),
        h('button', { type: 'button', class: 'ais-now', onclick: () => { pb.t = pb.t0; A.dirty = true; } }, '⟲ Start')) : null,
      pb ? u.scrub : null,
      h('div', { class: 'ais-stats-row' }, h('div', null, u.count, h('small', null, 'ships shown')), h('div', null, u.moving, h('small', null, 'under way')), h('div', null, u.rate, h('small', null, pb ? 'vessels in file' : 'messages / min')))),
    h('div', { class: 'ais-body' },
      h('div', { class: 'ais-card' },
        h('div', { class: 'seg ais-src', role: 'tablist' }, [['baltic', 'Baltic live'], ['relay', 'Global live'], ['file', 'File'], ['demo', 'Demo']].map(([v, l]) => h('button', { type: 'button', role: 'tab', class: A.tab === v ? 'active' : '', onclick: () => { A.tab = v; drawPanel(); } }, l))),
        sourceControls()),
      A.layersOn ? h('input', { type: 'search', class: 'ais-search', placeholder: 'Name, MMSI, IMO, call sign or destination…', value: A.q, 'aria-label': 'Search vessels', oninput: (e) => { A.q = e.target.value; A.dirty = true; clearTimeout(A.qt); A.qt = setTimeout(() => { drawPanel(); const n = A.root.querySelector('.ais-search'); n?.focus(); n?.setSelectionRange(n.value.length, n.value.length); }, 300); } }) : null,
      A.q && vis.length ? h('ul', { class: 'ais-results' }, vis.slice(0, 8).map((s) => h('li', { onclick: () => select(s.mmsi) }, h('i', { style: { background: CAT[catOf(s.type)].c } }), h('b', null, s.name || s.mmsi), h('small', null, `${s.mmsi}${s.dest ? ` · → ${s.dest}` : ''}`)))) : null,
      sel ? shipCard(sel) : null,
      A.layersOn ? h('div', { class: 'ais-card' },
        h('h4', null, 'Vessel types'),
        h('div', { class: 'ais-chips' }, CATS.map(([k, l, c]) => h('button', { type: 'button', class: `ais-chip ${A.cats.has(k) ? 'on' : ''}`, style: { '--c': c }, onclick: () => { if (A.cats.has(k)) A.cats.delete(k); else A.cats.add(k); A.dirty = true; drawPanel(); } }, h('i'), l, h('small', null, fmt(counts[k] || 0, 0))))),
        h('div', { class: 'row wrap' }, btn('All', () => { A.cats = new Set(CATS.map((c) => c[0])); A.dirty = true; drawPanel(); }, 'btn tiny'), btn('Cargo + tankers', () => { A.cats = new Set(['cargo', 'tanker']); A.dirty = true; drawPanel(); }, 'btn tiny')),
        h('h4', null, 'Show'),
        ...[['moving', 'Only ships under way'], ['inAoi', 'Only inside my AOI'], ['showTrails', 'Trails'], ['showPred', 'Predicted path (15 min; 30 min for the selected ship)'], ['showLabels', 'Names (zoom in)'], ['seamarks', 'Sea marks & buoys (OpenSeaMap)']].map(([k, l]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: A[k], onchange: (e) => { if (k === 'inAoi' && e.target.checked && !state.aoi) { e.target.checked = false; return toast('Draw an AOI first (toolbar → AOI).', 'warn'); } A[k] = e.target.checked; applyVis(); A.dirty = true; } }), l)),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, `Trail length: ${A.trailMin} min`), h('input', { type: 'range', min: 5, max: 360, step: 5, value: A.trailMin, oninput: (e) => { A.trailMin = +e.target.value; e.target.previousElementSibling.textContent = `Trail length: ${A.trailMin} min`; A.dirty = true; } })),
        !pb ? h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Hide positions older than'), h('select', { onchange: (e) => { A.maxAge = +e.target.value; A.dirty = true; } }, [[15, '15 min'], [60, '1 hour'], [120, '2 hours'], [720, '12 hours'], [10080, '7 days']].map(([v, l]) => h('option', { value: v, selected: A.maxAge === v }, l)))) : null,
        h('div', { class: 'ais-legend' }, CATS.map(([, l, c]) => h('span', null, h('i', { style: { background: c } }), l)), h('span', null, h('i', { class: 'arrow' }), 'Arrow = under way (points along heading) · dot = anchored / moored'))) : null,
      A.layersOn && vis.length ? statsCard(vis) : null,
      A.layersOn ? h('div', { class: 'ais-card' },
        h('h4', null, 'Use in GeoVision'),
        h('div', { class: 'row wrap' },
          btn('Ships → layer', () => shipsLayer(), 'btn tiny'),
          btn('Tracks → layer', () => tracksLayer(), 'btn tiny'),
          !pb ? btn('⇩ Save recording (CSV)', () => saveRecording(), 'btn tiny') : null,
          !pb ? btn('Replay recording', () => replayRecording(), 'btn tiny') : null,
          btn('Dark basemap', () => import('./map.js').then((m) => m.setBasemap('carto-dark-nolabels')), 'btn tiny')),
        h('p', { class: 'hint' }, 'Layers keep MMSI, name, type, speed, course and time — use them for heat maps, buffers, AOI counts, dashboards and layouts.')) : null,
      h('p', { class: 'ais-credit' }, A.src === 'baltic' ? ['Baltic AIS: ', h('a', { href: 'https://www.digitraffic.fi/en/', target: '_blank', rel: 'noopener' }, 'Fintraffic / digitraffic.fi'), ', licence CC BY 4.0. '] : null, 'AIS shows what ships broadcast: positions can be delayed, missing or wrong. Not for navigation.')));
  updateUI();
}
export function aisTab() {
  if (!A.root) A.root = h('div', { class: 'ais' });
  drawPanel();
  return A.root;
}
export function openAIS(src) {
  import('./ui.js').then((u) => { document.body.classList.add('left-open'); if (src) A.tab = src; u.showTab('ais'); });
}

// ------------------------------------------------------------------ exports
function shipsLayer() {
  const vis = visibleShips(); if (!vis.length) return toast('No ships to export.', 'warn');
  const feats = vis.map((s) => ({ type: 'Feature', properties: { mmsi: s.mmsi, name: s.name || '', imo: s.imo || '', call_sign: s.call || '', type: typeName(s.type), category: CAT[catOf(s.type)].l, flag: flagOf(s.mmsi).country, sog_kn: valid(s.sog) ? +s.sog.toFixed(1) : null, cog: valid(s.cog) ? Math.round(s.cog) : null, heading: valid(s.hdg) ? Math.round(s.hdg) : null, status: NAV[s.nav] || '', destination: s.dest || '', length_m: s.len || null, time_utc: new Date(s.t).toISOString() }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } }));
  const l = addVectorLayer(fc(feats), `Ships ${new Date(now()).toISOString().slice(0, 16).replace('T', ' ')} UTC`, { source: A.pb?.label || A.status, kind: 'AIS snapshot' });
  addHistory('AIS ships to layer', '', { ships: feats.length }, l.name);
  toast(`${feats.length} ships added as a layer.`, 'ok');
}
function trackLine(s) { return { type: 'Feature', properties: { mmsi: s.mmsi, name: s.name || '', type: typeName(s.type), category: CAT[catOf(s.type)].l, fixes: s.trail.length, start_utc: new Date(s.trail[0][2]).toISOString(), end_utc: new Date(s.trail[s.trail.length - 1][2]).toISOString() }, geometry: { type: 'LineString', coordinates: s.trail.map((p) => [p[0], p[1]]) } }; }
function trackLayer(s) { if (s.trail.length < 2) return; addVectorLayer(fc([trackLine(s)]), `Track · ${s.name || s.mmsi}`, { kind: 'AIS track' }); toast('Track added as a layer.', 'ok'); }
function tracksLayer() {
  const vis = visibleShips().filter((s) => s.trail.length > 1);
  if (!vis.length) return toast(A.pb ? 'Play a little first — tracks build up as time runs.' : 'No tracks yet: wait for ships to report a few positions.', 'warn');
  addVectorLayer(fc(vis.map(trackLine)), 'Ship tracks', { kind: 'AIS tracks' }); toast(`${vis.length} tracks added as a layer.`, 'ok');
}
function toCSV(list, one = false) {
  const rows = [['mmsi', 'time_utc', 'lat', 'lon', 'sog', 'cog', 'heading', 'name', 'ship_type', 'call_sign', 'imo', 'destination']];
  for (const s of list) for (const p of (one || !A.pb ? s.trail : s.trail)) rows.push([s.mmsi, new Date(p[2]).toISOString(), p[1].toFixed(6), p[0].toFixed(6), p[3] != null && Number.isFinite(p[3]) ? (+p[3]).toFixed(1) : '', '', '', s.name || '', s.type ?? '', s.call || '', s.imo || '', s.dest || '']);
  return rows.map((r) => r.map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(',')).join('\n');
}
function saveRecording() {
  const list = [...A.ships.values()].filter((s) => s.trail.length);
  if (!list.length) return toast('Nothing recorded yet.', 'warn');
  const n = list.reduce((a, s) => a + s.trail.length, 0);
  download(`ais_recording_${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`, toCSV(list), 'text/csv');
  toast(`Saved ${fmt(n, 0)} positions of ${list.length} ships. Open it later with “File” to replay.`, 'ok');
}
function replayRecording() {
  const pts = [], metas = new Map();
  for (const s of A.ships.values()) { for (const p of s.trail) pts.push({ mmsi: s.mmsi, lon: p[0], lat: p[1], t: p[2], sog: p[3] }); metas.set(s.mmsi, { name: s.name, type: s.type, dest: s.dest, call: s.call, imo: s.imo, len: s.len, beam: s.beam, draught: s.draught }); }
  const tb = buildTracks(pts, metas);
  if (!tb.tracks.size || tb.t1 - tb.t0 < 60000) return toast('Record a few minutes of live traffic first.', 'warn');
  startPlayback({ ...tb, label: 'Recorded live session' });
}
export const aisState = () => A;
export { relayLine as aisRelayLine };
