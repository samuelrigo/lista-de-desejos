import { createClient } from '@supabase/supabase-js';
import { text, cleanUrl, cleanPrice, cleanPriority } from './clean.js';
import { fetchPreview } from './preview.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

let adminClient;

function db() {
  if (adminClient) return adminClient;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new HttpError(500, 'Supabase não configurado no servidor');
  adminClient = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return adminClient;
}

function allowedEmails() {
  return (process.env.ALLOWED_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function unwrap({ data, error }) {
  if (error) {
    console.error(error);
    throw new HttpError(500, 'Erro no banco de dados');
  }
  return data;
}

async function authenticate(headers) {
  const match = String(headers.authorization || '').match(/^Bearer (.+)$/);
  if (!match) throw new HttpError(401, 'Faça login');
  const { data, error } = await db().auth.getUser(match[1]);
  if (error || !data?.user) throw new HttpError(401, 'Sessão expirada, entre de novo');
  const email = (data.user.email || '').toLowerCase();
  const allowed = allowedEmails();
  const accessEmail = [email, data.user.app_metadata?.access_email].find((e) => allowed.includes(e));
  if (allowed.length && !accessEmail) throw new HttpError(403, 'Este e-mail não tem acesso a esta lista');
  return { id: data.user.id, email, accessEmail };
}

async function requireProfile(user) {
  const profile = unwrap(await db().from('profiles').select('id, name').eq('id', user.id).maybeSingle());
  if (!profile) throw new HttpError(409, 'Escolha seu nome antes de continuar');
  return profile;
}

function toItem(row, me) {
  const item = {
    id: row.id,
    owner: row.owner,
    title: row.title,
    url: row.url,
    image: row.image,
    note: row.note,
    price: row.price === null ? null : Number(row.price),
    priority: row.priority,
    received: row.received,
    createdAt: row.created_at,
  };
  if (row.owner !== me) item.reservedBy = row.reserved_by;
  return item;
}

function itemFields(body, partial) {
  const out = {};
  if (!partial || 'title' in body) out.title = text(body.title, 200);
  if (!partial || 'url' in body) out.url = cleanUrl(body.url);
  if (!partial || 'image' in body) out.image = cleanUrl(body.image);
  if (!partial || 'note' in body) out.note = text(body.note, 1000);
  if (!partial || 'price' in body) out.price = cleanPrice(body.price);
  if (!partial || 'priority' in body) out.priority = cleanPriority(body.priority);
  return out;
}

async function findItem(id, { includeDeleted = false } = {}) {
  if (!/^[0-9a-f-]{36}$/i.test(id || '')) throw new HttpError(404, 'Item não encontrado');
  let query = db().from('items').select('*').eq('id', id);
  if (!includeDeleted) query = query.is('deleted_at', null);
  const row = unwrap(await query.maybeSingle());
  if (!row) throw new HttpError(404, 'Item não encontrado');
  return row;
}

function requireOwner(row, me) {
  if (row.owner !== me) throw new HttpError(403, 'Só o dono da lista pode mudar este item');
}

async function updateItem(id, patch, me) {
  const row = unwrap(await db().from('items').update(patch).eq('id', id).select('*').single());
  return toItem(row, me);
}

const PHOTO_BUCKET = 'fotos';
const PHOTO_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const PHOTO_MAX_BYTES = 2_500_000;
let bucketReady = null;

function ensureBucket() {
  bucketReady ??= (async () => {
    const { data } = await db().storage.getBucket(PHOTO_BUCKET);
    if (data) return;
    const { error } = await db().storage.createBucket(PHOTO_BUCKET, {
      public: true,
      fileSizeLimit: PHOTO_MAX_BYTES,
      allowedMimeTypes: Object.keys(PHOTO_TYPES),
    });
    if (error && !/already exists/i.test(error.message)) throw error;
  })().catch((err) => {
    bucketReady = null;
    console.error(err);
    throw new HttpError(500, 'Não consegui preparar o armazenamento de fotos');
  });
  return bucketReady;
}

async function uploadPhoto(user, body) {
  const ext = PHOTO_TYPES[body.type];
  if (!ext || typeof body.data !== 'string') throw new HttpError(400, 'Envie uma imagem JPG, PNG ou WebP');
  const bytes = Buffer.from(body.data, 'base64');
  if (!bytes.length || bytes.length > PHOTO_MAX_BYTES) throw new HttpError(413, 'A foto precisa ter até 2,5 MB');
  await ensureBucket();
  const path = `${user.id}/${crypto.randomUUID()}.${ext}`;
  unwrap(await db().storage.from(PHOTO_BUCKET).upload(path, bytes, { contentType: body.type, upsert: false }));
  return { url: db().storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl };
}

const routes = {
  'POST upload': async ({ user, body }) => {
    await requireProfile(user);
    return uploadPhoto(user, body);
  },

  'GET config': async () => ({
    supabaseUrl: process.env.SUPABASE_URL || '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
  }),

  'GET me': async ({ user }) => {
    const profile = unwrap(await db().from('profiles').select('id, name').eq('id', user.id).maybeSingle());
    return { id: user.id, email: user.email, name: profile?.name ?? null };
  },

  'POST me': async ({ user, body }) => {
    const name = text(body.name, 40);
    if (!name) throw new HttpError(400, 'Informe um nome');
    const profile = unwrap(await db().from('profiles').upsert({ id: user.id, name }).select('id, name').single());
    return { id: user.id, email: user.email, name: profile.name };
  },

  'POST me/keep-access': async ({ user }) => {
    if (user.accessEmail) {
      const { error } = await db().auth.admin.updateUserById(user.id, { app_metadata: { access_email: user.accessEmail } });
      if (error) {
        console.error(error);
        throw new HttpError(500, 'Não consegui preparar a troca de e-mail');
      }
    }
    return { ok: true };
  },

  'GET people': async ({ user }) => {
    await requireProfile(user);
    return unwrap(await db().from('profiles').select('id, name').order('created_at'));
  },

  'POST preview': async ({ user, body }) => {
    await requireProfile(user);
    const preview = await fetchPreview(body.url);
    if (!preview) throw new HttpError(400, 'Link inválido');
    return preview;
  },

  'GET items': async ({ user }) => {
    await requireProfile(user);
    const rows = unwrap(await db().from('items').select('*').is('deleted_at', null).order('created_at', { ascending: false }));
    return rows.map((r) => toItem(r, user.id));
  },

  'POST items': async ({ user, body }) => {
    await requireProfile(user);
    const fields = itemFields(body, false);
    if (!fields.title && !fields.url) throw new HttpError(400, 'Informe um link ou um nome');
    if (!fields.title) fields.title = new URL(fields.url).hostname.replace(/^www\./, '');
    const row = unwrap(await db().from('items').insert({ ...fields, owner: user.id }).select('*').single());
    return toItem(row, user.id);
  },

  'PATCH items/:id': async ({ user, params, body }) => {
    const row = await findItem(params.id);
    requireOwner(row, user.id);
    const patch = itemFields(body, true);
    if ('title' in patch && !patch.title) delete patch.title;
    if ('received' in body) patch.received = Boolean(body.received);
    patch.updated_at = new Date().toISOString();
    return updateItem(row.id, patch, user.id);
  },

  'DELETE items/:id': async ({ user, params }) => {
    const row = await findItem(params.id);
    requireOwner(row, user.id);
    return updateItem(row.id, { deleted_at: new Date().toISOString() }, user.id);
  },

  'POST items/:id/restore': async ({ user, params }) => {
    const row = await findItem(params.id, { includeDeleted: true });
    requireOwner(row, user.id);
    return updateItem(row.id, { deleted_at: null }, user.id);
  },

  'POST items/:id/reserve': async ({ user, params }) => {
    await requireProfile(user);
    const row = await findItem(params.id);
    if (row.owner === user.id) throw new HttpError(400, 'Não dá pra reservar o próprio presente');
    if (row.reserved_by && row.reserved_by !== user.id) throw new HttpError(409, 'Alguém já reservou');
    const updated = unwrap(
      await db().from('items').update({ reserved_by: user.id }).eq('id', row.id).is('reserved_by', null).select('*'),
    );
    if (!updated.length && row.reserved_by !== user.id) throw new HttpError(409, 'Alguém já reservou');
    return toItem(updated[0] ?? row, user.id);
  },

  'DELETE items/:id/reserve': async ({ user, params }) => {
    const row = await findItem(params.id);
    if (row.reserved_by !== user.id) throw new HttpError(403, 'Só quem reservou pode liberar');
    return updateItem(row.id, { reserved_by: null }, user.id);
  },
};

const PUBLIC_ROUTES = new Set(['GET config']);

function matchRoute(method, path) {
  const segments = path.split('/').filter(Boolean);
  for (const [key, handler] of Object.entries(routes)) {
    const [routeMethod, pattern] = key.split(' ');
    if (routeMethod !== method) continue;
    const parts = pattern.split('/');
    if (parts.length !== segments.length) continue;
    const params = {};
    const ok = parts.every((p, i) => {
      if (p.startsWith(':')) {
        params[p.slice(1)] = segments[i];
        return true;
      }
      return p === segments[i];
    });
    if (ok) return { key, handler, params };
  }
  return null;
}

export async function handleApi({ method, path, headers, body }) {
  try {
    const route = matchRoute(method, path);
    if (!route) throw new HttpError(404, `Rota não encontrada: ${method} /${path}`);
    const user = PUBLIC_ROUTES.has(route.key) ? null : await authenticate(headers);
    const result = await route.handler({ user, params: route.params, body: body ?? {} });
    return { status: 200, body: result };
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500 && !(err instanceof HttpError)) console.error(err);
    return { status, body: { error: status === 500 && !(err instanceof HttpError) ? 'Erro interno' : err.message } };
  }
}
