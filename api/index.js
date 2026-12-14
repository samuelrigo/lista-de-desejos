import { handleApi } from '../lib/api.js';

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const path = url.searchParams.get('path') ?? url.pathname.replace(/^\/api\/?/, '');
  const result = await handleApi({
    method: req.method,
    path,
    headers: req.headers,
    body: typeof req.body === 'object' && req.body !== null ? req.body : {},
  });
  res.setHeader('Cache-Control', 'no-store');
  res.status(result.status).json(result.body);
}
