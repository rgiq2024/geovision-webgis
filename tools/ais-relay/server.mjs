// GeoVision AIS relay — connects browsers to AISStream.io without exposing your API key.
// AISStream does not accept direct browser connections; this tiny server holds the key,
// opens the upstream stream for each visitor and forwards the messages.
//
//   AISSTREAM_API_KEY=xxxx ALLOWED_ORIGINS=https://rahulwebgis.github.io node server.mjs
//
// Environment:
//   AISSTREAM_API_KEY  (required) your key from https://aisstream.io
//   ALLOWED_ORIGINS    comma-separated web origins allowed to connect (recommended), e.g.
//                      https://rahulwebgis.github.io,http://localhost:8000   (empty = any)
//   MAX_CLIENTS        simultaneous browser connections (default 10)
//   PORT               listening port (default 8080; most hosts set it)
// Created for GeoVision by Rahul Gawai, Geospatial Analyst.
import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';

const KEY = process.env.AISSTREAM_API_KEY;
const ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
const MAX = +process.env.MAX_CLIENTS || 10;
const PORT = +process.env.PORT || 8080;
const UPSTREAM = 'wss://stream.aisstream.io/v0/stream';
const TYPES = new Set(['PositionReport', 'StandardClassBPositionReport', 'ExtendedClassBPositionReport', 'ShipStaticData', 'StaticDataReport', 'ShipStaticData', 'LongRangeAisBroadcastMessage']);
if (!KEY) { console.error('Set AISSTREAM_API_KEY (get one free at https://aisstream.io).'); process.exit(1); }

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
  res.end(`GeoVision AIS relay is running. Connect with a WebSocket to this address (wss://…). Clients: ${wss.clients.size}/${MAX}\n`);
});
const wss = new WebSocketServer({ server, maxPayload: 64 * 1024 });

wss.on('connection', (client, req) => {
  const origin = req.headers.origin || '';
  if (ORIGINS.length && !ORIGINS.includes(origin)) { client.close(1008, 'Origin not allowed'); return; }
  if (wss.clients.size > MAX) { client.close(1013, 'Relay busy — try again later'); return; }
  let upstream = null;
  const timer = setTimeout(() => client.close(1008, 'Send a subscription within 10 s'), 10000);
  client.once('message', (data) => {
    clearTimeout(timer);
    let sub;
    try { sub = JSON.parse(data.toString()); } catch { client.close(1007, 'Subscription must be JSON'); return; }
    const boxes = Array.isArray(sub.BoundingBoxes) ? sub.BoundingBoxes.slice(0, 5) : [[[-90, -180], [90, 180]]];
    const ok = boxes.every((b) => Array.isArray(b) && b.length === 2 && b.flat().every((v) => Number.isFinite(+v)));
    if (!ok) { client.close(1007, 'Bad BoundingBoxes'); return; }
    const filter = (sub.FilterMessageTypes || []).filter((t) => TYPES.has(t));
    upstream = new WebSocket(UPSTREAM, { perMessageDeflate: true });
    upstream.on('open', () => upstream.send(JSON.stringify({ APIKey: KEY, BoundingBoxes: boxes, ...(filter.length ? { FilterMessageTypes: filter } : {}), ...(Array.isArray(sub.FiltersShipMMSI) ? { FiltersShipMMSI: sub.FiltersShipMMSI.slice(0, 50).map(String) } : {}) })));
    upstream.on('message', (msg) => { if (client.readyState === WebSocket.OPEN && client.bufferedAmount < 4e6) client.send(msg.toString()); });
    upstream.on('close', (code, reason) => { if (client.readyState === WebSocket.OPEN) client.close(1011, `Upstream closed ${code} ${reason}`.slice(0, 120)); });
    upstream.on('error', (e) => { if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify({ error: `AISStream: ${e.message}` })); });
  });
  client.on('close', () => { clearTimeout(timer); upstream?.close(); });
});
server.listen(PORT, () => console.log(`GeoVision AIS relay on :${PORT} — origins: ${ORIGINS.join(', ') || 'any'}`));
