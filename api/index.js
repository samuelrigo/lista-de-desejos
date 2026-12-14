import { handleApi } from '../lib/api.js';

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const fromQuery = req.query?.path ?? url.searchParams.get('path');
  const path = (Array.isArray(fromQuery) ? fromQuery.join('/') : fromQuery) ?? url.pathname.replace(/^\/api\/?/, '');
  const result = await handleApi({
    method: req.method,
    path,
    headers: req.headers,
    body: typeof req.body === 'object' && req.body !== null ? req.body : {},
  });
  res.setHeader('Cache-Control', 'no-store');
  res.status(result.status).json(result.body);
}
