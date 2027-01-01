// Local Bluetooth helper for the Mac. READ-ONLY: it scans, connects, reads, and listens.
// The one write endpoint only accepts two fixed JBD "read" request frames (allowlist below);
// anything else is refused. Only reachable from this machine and only by pages
// served from the same origin (checked on every request).
import { Buffer } from 'node:buffer';

let noble;
let ready;
async function ble() {
  if (!noble) {
    try {
      noble = (await import('@stoprocent/noble')).default;
    } catch (e) {
      throw new Error('The Mac Bluetooth helper is not installed. Run: npm install');
    }
  }
  ready ??= noble.waitForPoweredOnAsync(8000).then(() => true, () => false);
  if (!(await ready)) throw new Error('Bluetooth is off, or this app is not allowed to use it (System Settings → Privacy & Security → Bluetooth).');
  return noble;
}

// Exact frames that may ever be sent: JBD/Xiaoxiang READ (0xA5) of basic info and of cell voltages.
const ALLOWED_WRITES = new Set(['dda50300fffd77', 'dda50400fffc77']);

const clients = new Set();
const push = (ev) => {
  const line = `data: ${JSON.stringify(ev)}\n\n`;
  for (const res of clients) res.write(line);
};
const seen = new Map(); // id -> peripheral
const conns = new Map(); // id -> { p, chars: Map<"svc/char", characteristic> }
let scanning = false;
const uuid128 = (u) => {
  const s = u.toLowerCase().replace(/-/g, '');
  if (s.length === 4) return `0000${s}-0000-1000-8000-00805f9b34fb`;
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
};
const short = (u) => u.replace(/-/g, '').toLowerCase().replace(/^0000([0-9a-f]{4})00001000800000805f9b34fb$/, '$1');

const body = (req) =>
  new Promise((resolve, reject) => {
    let d = '';
    req.on('data', (c) => { d += c; if (d.length > 1e5) reject(new Error('too large')); });
    req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch (e) { reject(e); } });
  });

function sameOrigin(req, port) {
  const host = req.headers.host;
  if (host !== `localhost:${port}` && host !== `127.0.0.1:${port}`) return false; // blocks DNS rebinding
  const origin = req.headers.origin;
  return !origin || origin === `http://${host}`; // blocks other websites
}

export async function handleBridge(req, res, port) {
  const url = new URL(req.url, 'http://x');
  if (!url.pathname.startsWith('/ble/')) return false;
  const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
  if (!sameOrigin(req, port)) { json(403, { error: 'forbidden' }); return true; }

  try {
    if (url.pathname === '/ble/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(': ok\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return true;
    }
    if (url.pathname === '/ble/status') {
      let ok = false, reason;
      try { await ble(); ok = true; } catch (e) { reason = e.message; }
      json(200, { ok, reason, readOnly: true });
      return true;
    }
    if (req.method !== 'POST') { json(405, { error: 'POST only' }); return true; }
    const b = await body(req);
    const n = await ble();

    if (url.pathname === '/ble/scan') {
      if (!scanning) {
        n.on('discover', (p) => {
          // names often arrive in a second advertisement: report again when a name first appears
          const prev = seen.get(p.id);
          const name = p.advertisement.localName;
          seen.set(p.id, p);
          if (prev && (prev.advertisement.localName || !name)) return;
          push({ type: 'device', id: p.id, name: p.advertisement.localName, rssi: p.rssi, services: (p.advertisement.serviceUuids ?? []).map(uuid128) });
        });
        scanning = 'listening';
      }
      await n.startScanningAsync([], true);
      setTimeout(() => n.stopScanningAsync().catch(() => {}), Math.min(60, b.seconds ?? 20) * 1000);
      json(200, { ok: true });
    } else if (url.pathname === '/ble/stop') {
      await n.stopScanningAsync().catch(() => {});
      json(200, { ok: true });
    } else if (url.pathname === '/ble/connect') {
      const p = seen.get(b.id);
      if (!p) throw new Error('Device not seen yet. Scan again.');
      await n.stopScanningAsync().catch(() => {});
      await p.connectAsync();
      const { services, characteristics } = await p.discoverAllServicesAndCharacteristicsAsync();
      const chars = new Map();
      for (const c of characteristics) {
        const svc = services.find((s) => s.characteristics.includes(c));
        chars.set(`${short(svc.uuid)}/${short(c.uuid)}`, c);
      }
      conns.set(p.id, { p, chars });
      p.once('disconnect', () => { conns.delete(p.id); push({ type: 'disconnect', id: p.id }); });
      json(200, { services: services.map((s) => ({ uuid: uuid128(s.uuid), characteristics: s.characteristics.map((c) => ({ uuid: uuid128(c.uuid), properties: c.properties })) })) });
    } else if (url.pathname === '/ble/read' || url.pathname === '/ble/subscribe') {
      const c = conns.get(b.id)?.chars.get(`${short(b.service)}/${short(b.characteristic)}`);
      if (!c) throw new Error('Not connected to that characteristic.');
      if (url.pathname === '/ble/read') {
        const v = await c.readAsync();
        json(200, { hex: Buffer.from(v).toString('hex') });
      } else {
        c.removeAllListeners('data');
        c.on('data', (d) => push({ type: 'notify', id: b.id, service: b.service, characteristic: b.characteristic, hex: Buffer.from(d).toString('hex') }));
        await c.subscribeAsync();
        json(200, { ok: true });
      }
    } else if (url.pathname === '/ble/write') {
      const hex = String(b.hex ?? '').toLowerCase();
      if (!ALLOWED_WRITES.has(hex)) { json(403, { error: 'Refused: this helper only sends fixed read requests.' }); return true; }
      const c = conns.get(b.id)?.chars.get(`${short(b.service)}/${short(b.characteristic)}`);
      if (!c) throw new Error('Not connected to that characteristic.');
      await c.writeAsync(Buffer.from(hex, 'hex'), !c.properties.includes('write'));
      json(200, { ok: true });
    } else if (url.pathname === '/ble/disconnect') {
      await conns.get(b.id)?.p.disconnectAsync().catch(() => {});
      json(200, { ok: true });
    } else {
      json(404, { error: 'unknown endpoint' });
    }
  } catch (e) {
    json(500, { error: e.message });
  }
  return true;
}
