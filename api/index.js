import { handleApi } from '../lib/api.js';

function firstValue(v) {
  return Array.isArray(v) ? v.join('/') : v;
}

function routeFromMatches(header) {
  if (!header) return null;
  return new URLSearchParams(String(header)).get('route');
}

function resolvePath(req) {
  const url = new URL(req.url, 'http://localhost');
  const candidates = [
    firstValue(req.query?.route),
    url.searchParams.get('route'),
    routeFromMatches(req.headers['x-now-route-matches']),
    url.pathname.replace(/^\/api\/?/, ''),
  ];
  return candidates.find((c) => typeof c === 'string' && c !== '' && c !== 'index') ?? '';
}

export default async function handler(req, res) {
  const path = resolvePath(req);
  const result = await handleApi({
    method: req.method,
    path,
    headers: req.headers,
    body: typeof req.body === 'object' && req.body !== null ? req.body : {},
  });
  if (result.status === 404) {
    result.body.debug = { url: req.url, query: req.query, matches: req.headers['x-now-route-matches'] ?? null };
  }
  res.setHeader('Cache-Control', 'no-store');
  res.status(result.status).json(result.body);
}
