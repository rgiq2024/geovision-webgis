// Chart helpers (Apache ECharts) with PNG/SVG/CSV export.
import { h, download, toCSV, slug, dataURLtoBlob } from './util.js';
import { btn } from './ui.js';

const css = (v) => getComputedStyle(document.body).getPropertyValue(v).trim();

export function chartBox(height = 220) {
  return h('div', { class: 'chart', style: { height: `${height}px` } });
}

export function makeChart(el, option) {
  const ink = css('--ink') || '#1b2830', line = css('--line') || '#ccc';
  const c = echarts.init(el, null, { renderer: 'canvas' });
  c.setOption({
    animation: false,
    textStyle: { fontFamily: '"Source Sans 3", system-ui, sans-serif', color: ink },
    grid: { left: 52, right: 18, top: 30, bottom: 40, containLabel: false },
    tooltip: { trigger: 'axis' },
    xAxis: { axisLine: { lineStyle: { color: line } }, axisLabel: { color: ink }, splitLine: { show: false } },
    yAxis: { axisLine: { lineStyle: { color: line } }, axisLabel: { color: ink }, splitLine: { lineStyle: { color: line, opacity: 0.5 } } },
    ...option,
  });
  new ResizeObserver(() => c.resize()).observe(el);
  el._chart = c;
  return c;
}

export function histogramChart(el, hist, { title = 'Histogram', color = '#1d5fa8', xName = 'Value' } = {}) {
  const labels = hist.edges.map((e) => +(e + hist.width / 2).toPrecision(3));
  return makeChart(el, {
    title: { text: `${title} · pixels per bin`, textStyle: { fontSize: 12 }, left: 0, top: 0 },
    xAxis: { type: 'category', data: labels, name: xName, nameLocation: 'middle', nameGap: 26, axisLabel: { interval: Math.ceil(labels.length / 8) - 1 } },
    yAxis: { type: 'value' },
    series: [{ type: 'bar', data: hist.counts, barCategoryGap: '4%', itemStyle: { color } }],
  });
}

export function chartExport(c, name, csvRows) {
  return h('div', { class: 'row wrap' },
    btn('PNG', () => download(`${slug(name)}.png`, dataURLtoBlob(c.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#ffffff' }))), 'btn small'),
    btn('SVG', () => {
      const tmp = h('div', { style: { width: `${c.getWidth()}px`, height: `${c.getHeight()}px`, position: 'fixed', left: '-9999px' } });
      document.body.append(tmp);
      const s = echarts.init(tmp, null, { renderer: 'svg' });
      s.setOption(c.getOption());
      download(`${slug(name)}.svg`, s.renderToSVGString(), 'image/svg+xml');
      s.dispose(); tmp.remove();
    }, 'btn small'),
    csvRows ? btn('CSV', () => download(`${slug(name)}.csv`, toCSV(csvRows), 'text/csv'), 'btn small') : null,
    csvRows ? btn('Excel', () => download(`${slug(name)}.xls`, excelXML(csvRows, name), 'application/vnd.ms-excel'), 'btn small') : null);
}

/** SpreadsheetML 2003 — opens in Excel/LibreOffice without extra libraries. */
export function excelXML(rows, name = 'Sheet1') {
  const esc = (s) => String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const cell = (v) => (typeof v === 'number' && Number.isFinite(v) ? `<Cell><Data ss:Type="Number">${v}</Data></Cell>` : `<Cell><Data ss:Type="String">${esc(v)}</Data></Cell>`);
  return `<?xml version="1.0"?>\n<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="${esc(name).slice(0, 30)}"><Table>${rows.map((r) => `<Row>${r.map(cell).join('')}</Row>`).join('')}</Table></Worksheet></Workbook>`;
}
