// Animated symbology: pulsing / rippling / glowing / blinking / bouncing /
// spinning point symbols and flowing / comet / pulsing / glowing lines (roads,
// routes, pipelines, polygon outlines). One requestAnimationFrame loop updates
// the paint properties of the helper sub-layers <id>-anim and <id>-flow.
import { map } from './map.js';

const POLY = ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false];
const LINE = ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false];
const POINT = ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false];
const NEVER = ['boolean', false];
export const POINT_ANIMS = [
  { value: 'none', label: 'None (static)' }, { value: 'pulse', label: 'Pulse (expanding halo)' }, { value: 'ripple', label: 'Ripple / sonar rings' },
  { value: 'glow', label: 'Breathing glow' }, { value: 'blink', label: 'Blink' }, { value: 'bounce', label: 'Bounce' }, { value: 'spin', label: 'Spin (symbols)' },
];
export const LINE_ANIMS = [
  { value: 'none', label: 'None (static)' }, { value: 'flow', label: 'Flowing dashes (traffic / direction)' }, { value: 'comet', label: 'Moving light (comet)' },
  { value: 'pulse', label: 'Pulsing width' }, { value: 'glow', label: 'Neon glow' },
];
const DASH_SEQ = [[0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0], [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5]];
const active = new Map(); // layer id → layer
let raf = 0, last = 0;
export const defaultAnim = () => ({ point: 'none', line: 'none', speed: 1, color: '', reverse: false, outline: true, size: 1 });
const has = (id) => !!map.getLayer(id);

/** Called from applyStyle: set up helper layers and (un)register the layer. */
export function syncAnim(l) {
  const a = l.style.anim;
  const id = l.id;
  if (!has(`${id}-anim`)) return;
  const pa = a?.point && a.point !== 'none' ? a.point : null;
  const la = a?.line && a.line !== 'none' ? a.line : null;
  // reset properties possibly changed by previous animations
  map.setPaintProperty(`${id}-circle`, 'circle-translate', [0, 0]);
  map.setLayoutProperty(`${id}-icon`, 'icon-offset', [0, 0]);
  map.setFilter(`${id}-anim`, pa && ['pulse', 'ripple', 'glow'].includes(pa) ? POINT : NEVER);
  map.setFilter(`${id}-flow`, la ? (a.outline !== false ? ['any', LINE, POLY] : LINE) : NEVER);
  if (la) {
    const w = Math.max(1, l.style.width) * (+a.size || 1);
    map.setPaintProperty(`${id}-flow`, 'line-gradient', undefined);
    map.setPaintProperty(`${id}-flow`, 'line-dasharray', undefined);
    map.setPaintProperty(`${id}-flow`, 'line-blur', la === 'glow' ? w * 1.6 : la === 'pulse' ? 1 : 0);
    map.setPaintProperty(`${id}-flow`, 'line-width', la === 'glow' ? w * 4 : la === 'comet' ? w + 2.5 : la === 'flow' ? Math.max(1.5, w * 0.7) : w + 3);
    map.setPaintProperty(`${id}-flow`, 'line-color', a.color || (la === 'flow' ? '#ffffff' : lineColor(l)));
    map.setPaintProperty(`${id}-flow`, 'line-opacity', 1);
    map.setLayoutProperty(`${id}-flow`, 'line-cap', la === 'flow' ? 'butt' : 'round');
  }
  if (pa && has(`${id}-anim`)) {
    const c = a.color || colorOf(l);
    map.setPaintProperty(`${id}-anim`, 'circle-color', pa === 'ripple' ? 'rgba(0,0,0,0)' : c);
    map.setPaintProperty(`${id}-anim`, 'circle-stroke-color', c);
    map.setPaintProperty(`${id}-anim`, 'circle-stroke-width', pa === 'ripple' ? 2.2 : 0);
    map.setPaintProperty(`${id}-anim`, 'circle-blur', pa === 'glow' ? 0.9 : pa === 'pulse' ? 0.15 : 0);
  }
  if (pa || la) active.set(id, l); else { if (active.has(id)) restore(l); active.delete(id); }
  if (active.size && !raf) raf = requestAnimationFrame(tick);
}
function colorOf(l) {
  const s = l.style;
  if (s.mode === 'single' || !s.classes?.length) return s.color;
  return map.getPaintProperty(`${l.id}-circle`, 'circle-color') || s.color;
}
function lineColor(l) { return l.style.mode === 'single' ? l.style.color : map.getPaintProperty(`${l.id}-circle`, 'circle-color') || l.style.color; }
function restore(l) {
  const o = l.opacity;
  if (!has(`${l.id}-circle`)) return;
  map.setPaintProperty(`${l.id}-circle`, 'circle-opacity', l.style.fillNone ? 0 : o);
  map.setPaintProperty(`${l.id}-circle`, 'circle-stroke-opacity', o);
  map.setPaintProperty(`${l.id}-icon`, 'icon-opacity', o);
  map.setLayoutProperty(`${l.id}-icon`, 'icon-rotate', l.style.rotField ? ['+', ['to-number', ['get', l.style.rotField], 0], +l.style.rotate || 0] : +l.style.rotate || 0);
}
export function stopAll() { for (const l of active.values()) restore(l); active.clear(); }

function tick(now) {
  raf = 0;
  if (!active.size) return;
  raf = requestAnimationFrame(tick);
  if (now - last < 33) return; // ~30 fps
  last = now;
  for (const [id, l] of active) {
    if (!has(`${id}-anim`)) { active.delete(id); continue; }
    if (!l.visible) continue;
    try { frame(l, now / 1000); } catch { /* layer being rebuilt */ }
  }
}
function frame(l, t0) {
  const a = l.style.anim, id = l.id, sp = Math.max(0.1, +a.speed || 1), t = t0 * sp, o = l.opacity;
  const r = l.style.symbol ? (+l.style.symbolSize || l.style.radius * 2 + 6) / 2 : l.style.radius;
  const k = +a.size || 1;
  switch (a.point) {
    case 'pulse': { const p = (t % 1.6) / 1.6; map.setPaintProperty(`${id}-anim`, 'circle-radius', r + p * r * 2.6 * k); map.setPaintProperty(`${id}-anim`, 'circle-opacity', 0.55 * (1 - p) * o); break; }
    case 'ripple': { const p = (t % 2) / 2; map.setPaintProperty(`${id}-anim`, 'circle-radius', r + p * r * 3.4 * k); map.setPaintProperty(`${id}-anim`, 'circle-stroke-opacity', (1 - p) * o); map.setPaintProperty(`${id}-anim`, 'circle-opacity', 0); break; }
    case 'glow': { const p = 0.5 + 0.5 * Math.sin(t * 3); map.setPaintProperty(`${id}-anim`, 'circle-radius', r * (1.8 + p * 0.9) * k); map.setPaintProperty(`${id}-anim`, 'circle-opacity', (0.25 + 0.35 * p) * o); break; }
    case 'blink': { const v = Math.sin(t * 5) > -0.2 ? o : 0.12 * o; map.setPaintProperty(`${id}-circle`, 'circle-opacity', l.style.fillNone ? 0 : v); map.setPaintProperty(`${id}-circle`, 'circle-stroke-opacity', v); map.setPaintProperty(`${id}-icon`, 'icon-opacity', v); break; }
    case 'bounce': { const dy = -Math.abs(Math.sin(t * 4)) * 7 * k; map.setPaintProperty(`${id}-circle`, 'circle-translate', [0, dy]); map.setLayoutProperty(`${id}-icon`, 'icon-offset', [0, dy * 2]); break; }
    case 'spin': map.setLayoutProperty(`${id}-icon`, 'icon-rotate', ((t * 120) % 360) + (+l.style.rotate || 0)); break;
    default: break;
  }
  switch (a.line) {
    case 'flow': { let i = Math.floor(t * 14) % DASH_SEQ.length; if (a.reverse) i = DASH_SEQ.length - 1 - i; map.setPaintProperty(`${id}-flow`, 'line-dasharray', DASH_SEQ[i]); break; }
    case 'comet': {
      let p = (t * 0.35) % 1.3 - 0.15; if (a.reverse) p = 1 - p;
      const c = a.color || (l.style.mode === 'single' ? l.style.color : '#ffd400'), tail = 0.18;
      const stops = [[0, 'rgba(0,0,0,0)']];
      const push = (x, col) => { x = Math.max(0, Math.min(1, x)); if (x > stops.at(-1)[0] + 1e-4) stops.push([x, col]); };
      if (!a.reverse) { push(p - tail, 'rgba(0,0,0,0)'); push(p, c); push(p + 0.004, 'rgba(0,0,0,0)'); } else { push(p - 0.004, 'rgba(0,0,0,0)'); push(p, c); push(p + tail, 'rgba(0,0,0,0)'); }
      if (stops.at(-1)[0] < 1) stops.push([1, 'rgba(0,0,0,0)']);
      map.setPaintProperty(`${id}-flow`, 'line-gradient', ['interpolate', ['linear'], ['line-progress'], ...stops.flat()]);
      break;
    }
    case 'pulse': { const p = 0.5 + 0.5 * Math.sin(t * 4); map.setPaintProperty(`${id}-flow`, 'line-width', Math.max(1, l.style.width) * k + 2 + p * 5 * k); map.setPaintProperty(`${id}-flow`, 'line-opacity', (0.15 + 0.45 * (1 - p)) * o); break; }
    case 'glow': { const p = 0.5 + 0.5 * Math.sin(t * 2.5); map.setPaintProperty(`${id}-flow`, 'line-opacity', (0.35 + 0.5 * p) * o); break; }
    default: break;
  }
}
export const animatedCount = () => active.size;
