// Shows the running development site to a phone on the same Wi-Fi: `npm run dev` in one window, `npm run dev:phone` in another.
// https, because browsers refuse parts of the page (booking, camera, location) on plain http away from localhost.
// For your own network only: everybody on it can open the site while this runs.
import { createServer } from 'node:https';
import { request } from 'node:http';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { getCertificate } from '@vitejs/plugin-basic-ssl';
import QRCode from 'qrcode';

const PORT = Number(process.env.PHONE_PORT ?? 4443), SITE = { host: 'localhost', port: 4300 }, ORIGIN = `http://${SITE.host}:${SITE.port}`;
const addresses = Object.values(networkInterfaces()).flat().filter((a) => a?.family === 'IPv4' && !a.internal).map((a) => a.address);
// The home network first; virtual adapters (Docker, WSL) are often 172.x.
addresses.sort((a, b) => Number(b.startsWith('192.168.')) - Number(a.startsWith('192.168.')));
if (!addresses.length) { console.error('This computer is not on a network.'); process.exit(1); }

/** The API accepts only its own site: a request that came from this address is passed on as one from there. */
const options = (req) => {
  const headers = { ...req.headers, host: `${SITE.host}:${SITE.port}` };
  if (headers.origin === `https://${req.headers.host}`) headers.origin = ORIGIN;
  return { ...SITE, method: req.method, path: req.url, headers };
};
const pem = await getCertificate(join('node_modules', '.cache', 'phone-certificate'), 'phone', addresses);
const server = createServer({ key: pem, cert: pem }, (req, res) => {
  const on = request(options(req), (answer) => { res.writeHead(answer.statusCode, answer.headers); answer.pipe(res); });
  on.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' }); res.end('Start the site first: npm run dev'); });
  res.on('close', () => on.destroy());
  req.pipe(on);
});
// Reloads the page on the phone after a change.
server.on('upgrade', (req, socket, head) => {
  const on = request(options(req));
  socket.on('error', () => on.destroy());
  on.on('error', () => socket.destroy());
  on.on('response', () => socket.destroy());
  on.on('upgrade', (answer, other, first) => {
    other.on('error', () => socket.destroy());
    socket.on('error', () => other.destroy());
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(answer.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
    if (first.length) socket.write(first);
    if (head.length) other.write(head);
    other.pipe(socket).pipe(other);
  });
  on.end();
});
server.on('error', (e) => { console.error(e.message); process.exit(1); });
server.listen(PORT, async () => {
  const site = `https://${addresses[0]}:${PORT}`, page = `${site}/c/${process.argv[2] ?? 'demo'}`;
  console.log(await QRCode.toString(page, { type: 'terminal', small: true }));
  console.log(`Scan it with a phone on the same Wi-Fi: ${page}\nThe phone warns about the certificate, which this computer made itself: choose Advanced, then go on.\nPoster with a code that works on the phone: open ${site}/settings/poster on this computer.`);
  if (addresses.length > 1) console.log(`Other addresses of this computer: ${addresses.slice(1).join(', ')}`);
  console.log('Ctrl+C ends it.');
});
