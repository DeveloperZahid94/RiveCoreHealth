// The provider's name server refuses Neon addresses: for *.neon.tech this process asks a public one. The certificate is still checked.
import dns from 'node:dns';
const r = new dns.Resolver(); r.setServers(['1.1.1.1', '8.8.8.8']); const old = dns.lookup;
dns.lookup = (host, opts, cb) => { if (typeof opts === 'function') { cb = opts; opts = {}; } if (!String(host).endsWith('.neon.tech')) return old(host, opts, cb);
  r.resolve4(host, (e, a) => (e ? cb(e) : opts?.all ? cb(null, a.map((address) => ({ address, family: 4 }))) : cb(null, a[0], 4))); };
import { syncBuiltinESMExports } from 'node:module'; syncBuiltinESMExports();
