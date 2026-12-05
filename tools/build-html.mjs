// Builds the single-file HTML versions of GeoVision into dist/:
//   dist/GeoVision.html           — the whole app in one file (opens from disk, no web server)
//   dist/GeoVision-Railway.html   — stand-alone Railway app (data embedded)
// Usage:  cd tools && npm install && node build-html.mjs
// Libraries (MapLibre, Turf, GeoTIFF…) still load from the jsDelivr CDN, so an internet
// connection is needed, exactly like the hosted site.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'dist');
fs.mkdirSync(OUT, { recursive: true });
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const put = (tpl, key, val) => tpl.split(key).join(val); // literal replace (no $-patterns)
const safeScript = (js) => js.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
const embed = (files) => files.map((p) => `<script type="application/json" data-path="${p}">${read(p).replace(/<\//g, '<\\/')}</script>`).join('\n');
const version = /version:\s*'([^']+)'/.exec(read('js/config.js'))[1];

/** fetch() of embedded relative paths → embedded text; other relative paths → the published site (if set) or 404. */
const SHIM = `<script>
window.GV_SINGLE_FILE = true;
(function () {
  var of = window.fetch.bind(window);
  var base = location.href.split('#')[0].split('?')[0].replace(/[^/]*$/, '');
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || String(input);
    var abs; try { abs = new URL(url, location.href).href; } catch (e) { return of(input, init); }
    if (abs.indexOf(base) !== 0) return of(input, init);
    var rel = abs.slice(base.length).split(/[?#]/)[0];
    var el = document.querySelector('script[data-path="' + rel + '"]');
    if (el) return Promise.resolve(new Response(el.textContent, { status: 200, headers: { 'Content-Type': /json$/.test(rel) ? 'application/json' : 'text/plain' } }));
    var pub = null; try { pub = localStorage.getItem('gv-public-url'); } catch (e) {}
    if (pub && /^https?:/.test(pub)) return of(new URL(rel, pub).href, init);
    return Promise.resolve(new Response('Not included in the single-file version: ' + rel, { status: 404, statusText: 'Not in single file' }));
  };
})();
</script>`;

async function bundle(entry, plugins = []) {
  const r = await build({ entryPoints: [path.join(ROOT, entry)], bundle: true, format: 'esm', write: false, minify: true, target: 'es2022', charset: 'utf8', legalComments: 'none', plugins, logLevel: 'warning' });
  return r.outputFiles[0].text;
}

// ------------------------------------------------------------------ 1) GeoVision.html
{
  const main = await bundle('js/main.js');
  // mobile collector, embedded for the phone preview in the form designer (iframe srcdoc)
  const collectJs = await bundle('js/collect-app.js');
  let collectHtml = read('collect.html')
    .replace(/<link rel="manifest"[^>]*>\s*/, '')
    .replace('<script type="module" src="js/collect-app.js"></script>', '<script>window.GV_COLLECT_PREVIEW = true;</script><script type="module">__COLLECT__</script>');
  collectHtml = put(collectHtml, '__COLLECT__', safeScript(collectJs));
  const demo = fs.readdirSync(path.join(ROOT, 'data/demo')).map((f) => `data/demo/${f}`);
  let html = read('index.html');
  html = html.replace('<link rel="stylesheet" href="css/style.css">', () => `<style>\n${read('css/style.css')}\n</style>`);
  const tail = [
    embed([...demo, 'models/models.json', 'data/railway/india-trains.json', ...fs.readdirSync(path.join(ROOT, 'data/politics')).filter((f) => f.endsWith('.json')).map((f) => `data/politics/${f}`)]),
    SHIM,
    `<script>window.GV_COLLECT_SRCDOC = ${safeScript(JSON.stringify(collectHtml))};</script>`,
    `<script type="module">\n${safeScript(main)}\n</script>`,
  ].join('\n');
  html = html.replace('<script type="module" src="js/main.js"></script>', () => tail);
  html = html.replace('<title>', `<!-- GeoVision ${version} — single-file edition, built ${new Date().toISOString().slice(0, 10)}. Created by Rahul Gawai, Geospatial Analyst. -->\n  <title>`);
  fs.writeFileSync(path.join(OUT, 'GeoVision.html'), html);
  console.log('dist/GeoVision.html', (html.length / 1e6).toFixed(1), 'MB');
}

// ------------------------------------------------------------------ 2) GeoVision-Railway.html
{
  const swap = { '/map.js': 'tools/html/rail-map.js', '/ui.js': 'tools/html/rail-ui.js', '/layers.js': 'tools/html/rail-ui.js', '/project.js': 'tools/html/rail-ui.js' };
  const shimPlugin = {
    name: 'rail-shims',
    setup(b) {
      b.onResolve({ filter: /\.\/(map|ui|layers|project)\.js$/ }, (args) => {
        if (!/railway\.js$/.test(args.importer)) return null;
        const k = Object.keys(swap).find((x) => args.path.endsWith(x));
        return { path: path.join(ROOT, swap[k]) };
      });
    },
  };
  const js = await bundle('tools/html/rail-app.js', [shimPlugin]);
  const css = read('css/style.css');
  const tokens = css.slice(css.indexOf(':root {'), css.indexOf('*, *::before, *::after'));
  const railCss = css.slice(css.indexOf('/* ===================================================================== v2.9 — Railway tab */'));
  let html = read('tools/html/rail-template.html');
  html = put(html, '/*__TOKENS__*/', tokens);
  html = put(html, '/*__RAILCSS__*/', railCss);
  html = put(html, '<!--__EMBED__-->', embed(['data/railway/india-trains.json']));
  html = put(html, '<!--__SHIM__-->', SHIM);
  html = put(html, '/*__BUNDLE__*/', safeScript(js));
  fs.writeFileSync(path.join(OUT, 'GeoVision-Railway.html'), html);
  console.log('dist/GeoVision-Railway.html', (html.length / 1e6).toFixed(1), 'MB');
}

// ------------------------------------------------------------------ 3) GeoVision-whats-new.html (release notes, images embedded)
{
  let html = read('tools/html/whats-new.html');
  html = put(html, '__VERSION__', version);
  html = html.replace(/__IMG_([a-z0-9]+)__/g, (m, k) => `data:image/jpeg;base64,${fs.readFileSync(path.join(ROOT, `docs/img/${k}.jpg`)).toString('base64')}`);
  fs.writeFileSync(path.join(OUT, 'GeoVision-whats-new.html'), html);
  fs.writeFileSync(path.join(ROOT, 'docs/whats-new.html'), html);
  console.log('dist/GeoVision-whats-new.html', (html.length / 1e6).toFixed(1), 'MB (also docs/whats-new.html)');
}
