// Drought Monitoring Lab: SPI from a monthly precipitation series (CSV) with
// configurable timescale and class thresholds; links to VCI/TCI/VHI.
import { h, runTask, fmt, parseCSV, readFileAs, pickFile, download, setKids } from './util.js';
import { openPanel, field, select, btn, row, section, num, text, table, helpBlock } from './ui.js';
import { computeSPI, SPI_CLASSES, classifySPI } from './spi.js';
import { chartBox, makeChart, chartExport } from './charts.js';
import { whenAttached, pushResult, openVHI } from './rs.js';
import { addHistory } from './project.js';

const parseRows = (t) => { const r = parseCSV(t); if (!r.length) return []; const hd = r[0].map((x) => x.trim()); return r.slice(1).map((x) => Object.fromEntries(hd.map((k, i) => [k, x[i]]))); };
const csvHeader = (t) => (parseCSV(t.split(/\r?\n/).slice(0, 2).join('\n'))[0] || []).map((x) => x.trim()).filter(Boolean);

const dr = { csv: '', dateCol: '', valCol: '', scale: 3, custom: 24, perMonth: true, classes: SPI_CLASSES.map((c) => ({ ...c })) };

export function openDroughtLab() {
  const body = h('div');
  const out = h('div', { class: 'results' });
  const draw = () => {
    let cols = [];
    if (dr.csv) { try { cols = csvHeader(dr.csv); } catch { cols = []; } }
    if (!cols.includes(dr.dateCol)) dr.dateCol = cols.find((c) => /date|time|month/i.test(c)) || cols[0] || '';
    if (!cols.includes(dr.valCol)) dr.valCol = cols.find((c) => /prec|rain|ppt|value|mm/i.test(c)) || cols[1] || '';
    const ta = h('textarea', { rows: 5, class: 'mono small', placeholder: 'date,precip_mm\n1991-01-01,12.4\n1991-02-01,30.1\n…', oninput: (e) => { dr.csv = e.target.value; } });
    ta.value = dr.csv;
    setKids(body, 
      helpBlock({
        description: 'Standardized Precipitation Index (McKee et al., 1993): precipitation accumulated over n months is fitted with a gamma distribution for each calendar month and transformed to a standard normal variable.',
        formula: 'SPI = Φ⁻¹( q + (1 − q)·G(x; α, β) )   — q: probability of zero, G: gamma CDF (Thom MLE)',
        input: 'Monthly precipitation time series (CSV with a date column and a precipitation column). 30+ years recommended.',
        output: 'SPI series, drought/wet classes, frequency table, chart, CSV/Excel.',
        limits: 'Spatial (gridded) SPI, SPEI, PDSI, TVDI, SVI and DSI need climate rasters and are on the backend roadmap. For satellite-based drought use VCI/TCI/VHI.',
      }),
      section('Precipitation data',
        row(btn('Load CSV file…', async () => { const [f] = await pickFile('.csv,.txt,.tsv'); if (f) { dr.csv = await readFileAs(f, 'text'); draw(); } }, 'btn small'),
          btn('Load demo series', async () => { const r = await fetch('data/demo/precip_monthly.csv'); dr.csv = await r.text(); draw(); }, 'btn small')),
        field('…or paste CSV', ta), btn('Read pasted data', draw, 'btn small'),
        cols.length ? [
          field('Date column', select(cols, dr.dateCol, (v) => { dr.dateCol = v; })),
          field('Precipitation column', select(cols, dr.valCol, (v) => { dr.valCol = v; })),
        ] : null),
      section('Parameters',
        field('Timescale', select([1, 3, 6, 9, 12, 'custom'].map((s) => ({ value: s, label: s === 'custom' ? 'Custom…' : `SPI-${s}` })), dr.scale, (v) => { dr.scale = v === 'custom' ? 'custom' : +v; draw(); })),
        dr.scale === 'custom' ? field('Months', num(dr.custom, { min: 1, max: 72, onchange: (e) => { dr.custom = +e.target.value; } })) : null,
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: dr.perMonth, onchange: (e) => { dr.perMonth = e.target.checked; } }), 'Fit distribution per calendar month (standard)'),
        h('details', null, h('summary', null, 'Class thresholds'),
          h('div', { class: 'table-wrap' }, h('table', { class: 'data-table compact' },
            h('thead', null, h('tr', null, ['Label', 'Min (≥)', 'Max (<)', 'Colour'].map((x) => h('th', null, x)))),
            h('tbody', null, dr.classes.map((c) => h('tr', null,
              h('td', null, text(c.label, { class: 'mini', oninput: (e) => { c.label = e.target.value; } })),
              h('td', null, num(Number.isFinite(c.min) ? c.min : '', { class: 'mini', placeholder: '−∞', onchange: (e) => { c.min = e.target.value === '' ? -Infinity : +e.target.value; } })),
              h('td', null, num(Number.isFinite(c.max) ? c.max : '', { class: 'mini', placeholder: '+∞', onchange: (e) => { c.max = e.target.value === '' ? Infinity : +e.target.value; } })),
              h('td', null, h('input', { type: 'color', value: c.color, oninput: (e) => { c.color = e.target.value; } }))))))),
          btn('Reset to McKee classes', () => { dr.classes = SPI_CLASSES.map((c) => ({ ...c })); draw(); }, 'btn small'))),
      row(btn('Compute SPI', () => runSPI(out), 'btn primary wide', { disabled: !cols.length }), btn('Satellite drought (VHI)…', openVHI, 'btn')),
      out);
  };
  draw();
  openPanel('Drought Monitoring Lab', body);
}

function runSPI(out) {
  return runTask('SPI', async () => {
    const rows = parseRows(dr.csv);
    const series = rows.map((r) => ({ date: String(r[dr.dateCol]).trim(), value: r[dr.valCol] === '' || r[dr.valCol] == null ? null : +r[dr.valCol] }))
      .filter((s) => !Number.isNaN(Date.parse(s.date)))
      .map((s) => ({ ...s, date: new Date(s.date).toISOString().slice(0, 10) }))
      .sort((a, b) => a.date.localeCompare(b.date));
    if (series.length < 24) throw new Error(`Only ${series.length} valid monthly records. At least 24 are needed (30 years recommended).`);
    if (series.some((s) => s.value != null && s.value < 0)) throw new Error('Precipitation contains negative values.');
    const scale = dr.scale === 'custom' ? dr.custom : dr.scale;
    const res = computeSPI(series, scale, { perMonth: dr.perMonth });
    const ok = res.filter((r) => r.spi != null);
    if (!ok.length) throw new Error('SPI could not be fitted (too few non-zero values per month). Try unticking “per calendar month”.');
    const freq = dr.classes.map((c) => ({ ...c, n: ok.filter((r) => classifySPI(r.spi, dr.classes) === c).length }));
    const title = `SPI-${scale} (${series[0].date.slice(0, 7)} → ${series.at(-1).date.slice(0, 7)})`;
    const csv = [['date', 'precip', `accum_${scale}m`, 'spi', 'class'], ...res.map((r, i) => [r.date, series[i].value, r.accum == null ? '' : +r.accum.toFixed(2), r.spi == null ? '' : +r.spi.toFixed(3), classifySPI(r.spi, dr.classes)?.label || ''])];
    const option = {
      title: { text: title, textStyle: { fontSize: 12 } }, xAxis: { type: 'time' }, yAxis: { type: 'value', name: 'SPI', min: -3.5, max: 3.5 },
      dataZoom: [{ type: 'inside' }, { type: 'slider', height: 16, bottom: 4 }], grid: { left: 44, right: 12, top: 30, bottom: 50 },
      series: [{ type: 'bar', barCategoryGap: '0%', data: ok.map((r) => ({ value: [r.date, +r.spi.toFixed(3)], itemStyle: { color: classifySPI(r.spi, dr.classes)?.color || '#999' } })) }],
    };
    const cb = chartBox(260);
    const exp = h('div');
    const last = ok.at(-1);
    const drought = ok.filter((r) => r.spi <= -1).length;
    const block = h('div', { class: 'result' }, h('h4', null, title), cb, exp,
      h('dl', { class: 'kv' },
        h('dt', null, 'Latest'), h('dd', null, `${last.date.slice(0, 7)}: ${fmt(last.spi, 2)} — ${classifySPI(last.spi, dr.classes)?.label || ''}`),
        h('dt', null, 'Months in drought (≤ −1)'), h('dd', null, `${drought} of ${ok.length} (${fmt((100 * drought) / ok.length, 1)}%)`),
        h('dt', null, 'Minimum SPI'), h('dd', null, `${fmt(Math.min(...ok.map((r) => r.spi)), 2)}`),
        h('dt', null, 'Maximum SPI'), h('dd', null, `${fmt(Math.max(...ok.map((r) => r.spi)), 2)}`)),
      table(['Class', 'Range', 'Months', '%'], freq.map((c) => [h('span', null, h('span', { class: 'sw sw-poly', style: { '--c': c.color, '--s': 'transparent' } }), ' ', c.label),
        `${Number.isFinite(c.min) ? c.min : '−∞'} … ${Number.isFinite(c.max) ? c.max : '+∞'}`, c.n, `${fmt((100 * c.n) / ok.length, 1)}%`])),
      row(btn('Download SPI CSV', () => download(`spi_${scale}.csv`, csv.map((r) => r.join(',')).join('\n'), 'text/csv'), 'btn small primary')));
    whenAttached(cb, () => { const c = makeChart(cb, option); setKids(exp, chartExport(c, title, csv)); });
    out.prepend(block);
    pushResult({ kind: 'spi', title, chart: option, table: { headers: ['Class', 'Months', '%'], rows: freq.map((c) => [c.label, c.n, +((100 * c.n) / ok.length).toFixed(1)]) } });
    addHistory('SPI', `${series.length} months`, { scale, perMonth: dr.perMonth }, title);
  });
}
