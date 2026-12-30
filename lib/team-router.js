import { request } from 'node:http';
import { isIP } from 'node:net';

// Only canonical workspace hosts may select a worker. Never use a supplied host as an upstream.
export function teamRoutes(portal, files, workspaceURL) {
  const dashboards = new URL(workspaceURL);
  const zones = [dashboards, files];
  if (zones.some(url => url.protocol !== portal.protocol || isIP(url.hostname) ||
      !/^[a-z0-9.-]+$/.test(url.hostname) || url.pathname !== '/' || url.search || url.hash || url.username || url.password) ||
      zones.some(zone => [portal, ...zones.filter(z => z !== zone)].some(url =>
        url.hostname === zone.hostname || url.hostname.endsWith(`.${zone.hostname}`)))) {
    throw new Error('Use separate DNS zones for workspaces and sites, with the portal outside both.');
  }
  const address = zone => id => `${zone.protocol}//w${id}.${zone.host}`;
  return {
    dashboard: address(dashboards),
    content: address(files),
    identify(host) {
      const match = /^w([1-9]\d*)\.(.+)$/.exec(host);
      if (!match || !zones.some(zone => zone.host === match[2])) return;
      const id = Number(match[1]);
      if (Number.isSafeInteger(id)) return id;
    },
  };
}

// Reframe each HTTP hop independently, including streaming uploads and downloads.
function headers(source) {
  const result = { ...source };
  const hop = 'connection,keep-alive,transfer-encoding,upgrade,te,trailer,proxy-authenticate,proxy-authorization';
  for (const name of `${hop},${source.connection || ''}`.split(',')) delete result[name.trim().toLowerCase()];
  return result;
}

export function forward(req, res, socketPath) {
  const outgoing = headers(req.headers);
  outgoing.host = req.headers.host;
  if (req.headers.origin) outgoing.origin = req.headers.origin;
  outgoing['x-forwarded-for'] = req.socket.remoteAddress;
  const upstream = request({ socketPath, method: req.method, path: req.originalUrl, headers: outgoing, agent: false }, response => {
    res.writeHead(response.statusCode, headers(response.headers));
    response.on('error', () => res.destroy());
    response.pipe(res);
  });
  upstream.on('error', () => {
    if (res.headersSent) res.destroy();
    else res.sendStatus(502);
  });
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}
