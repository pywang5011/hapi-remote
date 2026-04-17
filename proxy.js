import http from 'node:http';
import httpProxy from 'http-proxy';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── Config ──
const PROXY_PORT = Number(process.env.PROXY_PORT || 3006);
const PROXY_HOST = process.env.PROXY_HOST || '0.0.0.0';
const HUB_PORT = Number(process.env.HUB_PORT || 3016);
const HUB_HOST = process.env.HUB_HOST || '127.0.0.1';

const HUB_TARGET = `http://${HUB_HOST}:${HUB_PORT}`;

// ── Injection snippet ──
const INJECT_TAG = '<script src="/__hapi_quote/quote-inject.js"></script>';

// ── Load static files ──
const staticFiles = {
  '/__hapi_quote/quote-inject.js': {
    content: readFileSync(join(__dirname, 'public', 'quote-inject.js')),
    type: 'application/javascript; charset=utf-8',
  },
};

// ── Proxy ──
const proxy = httpProxy.createProxyServer({
  target: HUB_TARGET,
  ws: true,
  selfHandleResponse: false,
});

proxy.on('error', (err, req, res) => {
  console.error('[proxy] error:', err.message);
  if (res.writeHead) {
    res.writeHead(502, { 'Content-Type': 'text/plain' });
    res.end('Bad Gateway: HAPI hub unreachable');
  }
});

const server = http.createServer((req, res) => {
  // Serve injected static files
  if (staticFiles[req.url]) {
    const f = staticFiles[req.url];
    res.writeHead(200, {
      'Content-Type': f.type,
      'Cache-Control': 'public, max-age=3600',
    });
    res.end(f.content);
    return;
  }

  // Check if this is likely the HTML page request (initial page load)
  const accept = req.headers.accept || '';
  const isPageRequest =
    req.method === 'GET' &&
    (req.url === '/' || req.url.startsWith('/?')) &&
    accept.includes('text/html');

  if (!isPageRequest) {
    // Pass through directly — no response modification
    proxy.web(req, res);
    return;
  }

  // For page requests: intercept response to inject our script
  // We need selfHandleResponse for this specific request
  const proxyReq = http.request(
    {
      hostname: HUB_HOST,
      port: HUB_PORT,
      path: req.url,
      method: req.method,
      headers: req.headers,
    },
    (proxyRes) => {
      const chunks = [];
      proxyRes.on('data', (chunk) => chunks.push(chunk));
      proxyRes.on('end', () => {
        let body = Buffer.concat(chunks).toString('utf8');

        // Inject before </head>
        body = body.replace('</head>', `${INJECT_TAG}\n</head>`);

        // Forward headers, fix content-length
        const headers = { ...proxyRes.headers };
        headers['content-length'] = Buffer.byteLength(body);
        delete headers['content-encoding']; // we decoded it

        res.writeHead(proxyRes.statusCode, headers);
        res.end(body);
      });
    }
  );

  proxyReq.on('error', (err) => {
    console.error('[proxy] upstream error:', err.message);
    res.writeHead(502, { 'Content-Type': 'text/plain' });
    res.end('Bad Gateway');
  });

  req.pipe(proxyReq);
});

// WebSocket upgrade — pass through directly
server.on('upgrade', (req, socket, head) => {
  proxy.ws(req, socket, head);
});

server.listen(PROXY_PORT, PROXY_HOST, () => {
  console.log(`[proxy] listening on http://${PROXY_HOST}:${PROXY_PORT}`);
  console.log(`[proxy] forwarding to ${HUB_TARGET}`);
  console.log(`[proxy] quote-inject.js will be injected into HTML responses`);
});
