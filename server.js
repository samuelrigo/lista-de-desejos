import http from 'node:http';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'db.json');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

let db = { people: [], items: [] };
let writeQueue = Promise.resolve();
const listeners = new Set();

async function loadDb() {
  await mkdir(DATA_DIR, { recursive: true });
  if (!existsSync(DATA_FILE)) return;
  const parsed = JSON.parse(await readFile(DATA_FILE, 'utf8'));
  db = { people: parsed.people ?? [], items: parsed.items ?? [] };
}

function persist() {
  const snapshot = JSON.stringify(db, null, 2);
  writeQueue = writeQueue.then(async () => {
    const tmp = DATA_FILE + '.tmp';
    await writeFile(tmp, snapshot);
    await rename(tmp, DATA_FILE);
  });
  broadcast();
  return writeQueue;
}

function broadcast() {
  for (const res of listeners) res.write('data: change\n\n');
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 100_000) throw new HttpError(413, 'Corpo muito grande');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'JSON inválido');
  }
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function cleanUrl(v) {
  const s = text(v, 2000);
  if (!s) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
  } catch {
    return '';
  }
}

function cleanPrice(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

function cleanPriority(v) {
  const n = Number(v);
  return [1, 2, 3].includes(n) ? n : 2;
}

function requirePerson(name) {
  const person = db.people.find((p) => p === name);
  if (!person) throw new HttpError(400, 'Pessoa desconhecida');
  return person;
}

function viewFor(item, me) {
  if (item.owner !== me) return item;
  const { reservedBy, ...rest } = item;
  return rest;
}

function pickItemFields(body, partial) {
  const out = {};
  if (!partial || 'title' in body) out.title = text(body.title, 200);
  if (!partial || 'url' in body) out.url = cleanUrl(body.url);
  if (!partial || 'image' in body) out.image = cleanUrl(body.image);
  if (!partial || 'note' in body) out.note = text(body.note, 1000);
  if (!partial || 'price' in body) out.price = cleanPrice(body.price);
  if (!partial || 'priority' in body) out.priority = cleanPriority(body.priority);
  return out;
}

function decodeEntities(s) {
  return s
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function metaContent(html, keys) {
  for (const key of keys) {
    const patterns = [
      new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${key}["'][^>]*content=["']([^"']+)["']`, 'i'),
      new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name|itemprop)=["']${key}["']`, 'i'),
    ];
    for (const re of patterns) {
      const m = html.match(re);
      if (m) return decodeEntities(m[1]).trim();
    }
  }
  return '';
}

function findOfferPrice(node) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const p = findOfferPrice(child);
      if (p !== null) return p;
    }
    return null;
  }
  for (const key of ['price', 'lowPrice']) {
    const p = cleanPrice(node[key]);
    if (p !== null && p > 0) return p;
  }
  for (const key of ['offers', 'priceSpecification', '@graph', 'mainEntity']) {
    const p = findOfferPrice(node[key]);
    if (p !== null) return p;
  }
  return null;
}

function priceFromJsonLd(html) {
  const blocks = html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const [, raw] of blocks) {
    try {
      const p = findOfferPrice(JSON.parse(raw.trim()));
      if (p !== null) return p;
    } catch {}
  }
  return null;
}

function priceFromAliExpressUrl(url) {
  const npi = new URL(url).searchParams.get('pdp_npi');
  if (!npi) return null;
  const fields = npi.split('!');
  const currency = fields.findIndex((f) => /^[A-Z]{3}$/.test(f));
  if (currency < 0 || fields[currency] !== 'BRL') return null;
  const prices = fields.slice(currency + 1, currency + 3).map(cleanPrice).filter((p) => p !== null && p > 0);
  return prices.length ? Math.min(...prices) : null;
}

function priceFromHtml(html) {
  const meta = cleanPrice(metaContent(html, ['product:price:amount', 'og:price:amount', 'price']));
  if (meta !== null && meta > 0) return meta;
  const ld = priceFromJsonLd(html);
  if (ld !== null) return ld;
  const loose = html.match(/"(?:price|salePrice|lowPrice)"\s*:\s*"?(\d+(?:[.,]\d+)?)"?/);
  const p = loose ? cleanPrice(loose[1]) : null;
  return p !== null && p > 0 ? p : null;
}

async function fetchPreview(rawUrl) {
  const url = cleanUrl(rawUrl);
  if (!url) throw new HttpError(400, 'Link inválido');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
        Accept: 'text/html,application/xhtml+xml',
      },
    });
    const html = (await res.text()).slice(0, 1_500_000);
    const titleTag = html.match(/<title[^>]*>([^<]*)<\/title>/i);
    const title = metaContent(html, ['og:title', 'twitter:title']) || (titleTag ? decodeEntities(titleTag[1]).trim() : '');
    const imageRaw = metaContent(html, ['og:image', 'og:image:secure_url', 'twitter:image', 'image']);
    let image = '';
    if (imageRaw) {
      try {
        image = cleanUrl(new URL(imageRaw, res.url || url).href);
      } catch {}
    }
    const price = priceFromHtml(html) ?? priceFromAliExpressUrl(url);
    return { title: title.slice(0, 200), image, price };
  } catch (err) {
    if (err instanceof HttpError) throw err;
    return { title: '', image: '', price: priceFromAliExpressUrl(url) };
  } finally {
    clearTimeout(timer);
  }
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1);
  const me = url.searchParams.get('me') ?? '';

  if (parts[0] === 'events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write('retry: 3000\n\n');
    listeners.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(ping);
      listeners.delete(res);
    });
    return;
  }

  if (parts[0] === 'people' && parts.length === 1) {
    if (req.method === 'GET') return send(res, 200, db.people);
    if (req.method === 'POST') {
      const name = text((await readBody(req)).name, 40);
      if (!name) throw new HttpError(400, 'Informe um nome');
      const existing = db.people.find((p) => p.toLowerCase() === name.toLowerCase());
      if (existing) return send(res, 200, { name: existing });
      db.people.push(name);
      await persist();
      return send(res, 201, { name });
    }
  }

  if (parts[0] === 'preview' && req.method === 'POST') {
    return send(res, 200, await fetchPreview((await readBody(req)).url));
  }

  if (parts[0] === 'items') {
    if (parts.length === 1 && req.method === 'GET') {
      return send(res, 200, db.items.map((i) => viewFor(i, me)));
    }

    if (parts.length === 1 && req.method === 'POST') {
      const body = await readBody(req);
      const owner = requirePerson(text(body.owner, 40));
      const fields = pickItemFields(body, false);
      if (!fields.title && !fields.url) throw new HttpError(400, 'Informe um link ou um nome');
      if (!fields.title) fields.title = new URL(fields.url).hostname.replace(/^www\./, '');
      const item = {
        id: randomUUID(),
        owner,
        ...fields,
        received: false,
        reservedBy: null,
        createdAt: new Date().toISOString(),
      };
      db.items.push(item);
      await persist();
      return send(res, 201, viewFor(item, me));
    }

    const item = db.items.find((i) => i.id === parts[1]);
    if (!item) throw new HttpError(404, 'Item não encontrado');

    if (parts.length === 2 && req.method === 'PATCH') {
      const body = await readBody(req);
      const fields = pickItemFields(body, true);
      if ('title' in fields && !fields.title) delete fields.title;
      if ('received' in body) fields.received = Boolean(body.received);
      Object.assign(item, fields, { updatedAt: new Date().toISOString() });
      await persist();
      return send(res, 200, viewFor(item, me));
    }

    if (parts.length === 2 && req.method === 'DELETE') {
      db.items = db.items.filter((i) => i.id !== item.id);
      await persist();
      return send(res, 200, item);
    }

    if (parts[2] === 'reserve' && req.method === 'POST') {
      const person = requirePerson(me);
      if (item.owner === person) throw new HttpError(400, 'Não dá pra reservar o próprio presente');
      if (item.reservedBy && item.reservedBy !== person) throw new HttpError(409, 'Alguém já reservou');
      item.reservedBy = person;
      await persist();
      return send(res, 200, item);
    }

    if (parts[2] === 'reserve' && req.method === 'DELETE') {
      const person = requirePerson(me);
      if (item.reservedBy !== person) throw new HttpError(403, 'Só quem reservou pode liberar');
      item.reservedBy = null;
      await persist();
      return send(res, 200, item);
    }
  }

  throw new HttpError(404, 'Rota não encontrada');
}

async function handleRestore(req, res) {
  const body = await readBody(req);
  if (!body || typeof body.id !== 'string' || db.items.some((i) => i.id === body.id)) {
    throw new HttpError(400, 'Nada para restaurar');
  }
  const owner = requirePerson(text(body.owner, 40));
  db.items.push({
    id: body.id,
    owner,
    ...pickItemFields(body, false),
    received: Boolean(body.received),
    reservedBy: typeof body.reservedBy === 'string' && db.people.includes(body.reservedBy) ? body.reservedBy : null,
    createdAt: typeof body.createdAt === 'string' ? body.createdAt : new Date().toISOString(),
  });
  await persist();
  send(res, 201, { ok: true });
}

async function serveStatic(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, { error: 'Proibido' });
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    res.end(data);
  } catch {
    send(res, 404, { error: 'Não encontrado' });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
  try {
    if (url.pathname === '/api/restore' && req.method === 'POST') return await handleRestore(req, res);
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET') return send(res, 405, { error: 'Método não permitido' });
    await serveStatic(res, url.pathname);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error(err);
    if (!res.headersSent) send(res, status, { error: status === 500 ? 'Erro interno' : err.message });
  }
});

await loadDb();
server.listen(PORT, HOST, () => {
  console.log(`Lista de desejos rodando em http://localhost:${PORT}`);
});
