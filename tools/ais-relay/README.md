# GeoVision AIS relay (worldwide live ships)

[AISStream.io](https://aisstream.io) gives free, worldwide, real-time AIS — but it does **not** allow
browsers to connect directly (the API key would be visible to everyone). This relay holds your key on a
server and forwards the ship messages to GeoVision.

## 1 · Get a free key
Sign in at https://aisstream.io with GitHub → **API Keys** → create a key.

## 2 · Run the relay
**On your computer (test):**
```bash
cd tools/ais-relay
npm install
AISSTREAM_API_KEY=your_key node server.mjs        # Windows PowerShell: $env:AISSTREAM_API_KEY="your_key"; node server.mjs
```
Relay address: `ws://localhost:8080` (works with GeoVision opened from your computer).

**On a free host (for your published site):** Render, Railway, Fly.io, Koyeb, etc.
1. Create a new *Web Service* from this folder (or push the folder to its own GitHub repository).
2. Build command `npm install`, start command `npm start`.
3. Environment variables:
   - `AISSTREAM_API_KEY` = your key
   - `ALLOWED_ORIGINS` = `https://<your-user>.github.io` (only your site may use your key)
4. Your relay address is the service URL with `wss://`, e.g. `wss://geovision-ais.onrender.com`.

## 3 · Connect in GeoVision
Left panel → **Ships** → **Global live** → paste the relay address → choose *Map view*, *AOI* or *World* → **Connect**.

Notes
- Free hosts may sleep after inactivity; the first connection can take ~30 s.
- `MAX_CLIENTS` (default 10) limits simultaneous viewers.
- The relay accepts the browser's subscription (bounding boxes, message types) and adds the key; nothing else is stored.
