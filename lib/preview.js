import { cleanUrl, cleanPrice } from './clean.js';

const NAMED_ENTITIES = {
  quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…',
  ordf: 'ª', ordm: 'º', deg: '°', reg: '®', trade: '™', copy: '©', middot: '·', times: '×',
};

const COMBINING_MARKS = { acute: '́', grave: '̀', circ: '̂', tilde: '̃', uml: '̈', cedil: '̧' };

function decodeEntities(s) {
  return s
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&([a-z])(acute|grave|circ|tilde|uml|cedil);/gi, (_, letter, mark) => (letter + COMBINING_MARKS[mark.toLowerCase()]).normalize('NFC'))
    .replace(/&([a-z]+);/gi, (whole, name) => NAMED_ENTITIES[name.toLowerCase()] ?? (name.toLowerCase() === 'amp' ? '&' : whole));
}

function itempropName(html) {
  const m = html.match(/<h1[^>]*itemprop=["']name["'][^>]*>([\s\S]*?)<\/h1>/i);
  return m ? decodeEntities(m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ')).trim() : '';
}

function productCodeImage(html, url) {
  const codes = (new URL(url).pathname.match(/\d{5,}/g) || []).sort((a, b) => b.length - a.length);
  for (const code of codes) {
    const re = new RegExp(`https://[^"'\\s)]+${code}[^"'\\s)]*\\.(?:jpe?g|png|webp)(?:\\?[^"'\\s)]*)?`, 'i');
    const m = html.match(re);
    if (m) return decodeEntities(m[0]).replace(/([?&])sw=\d+/, '$1sw=800').replace(/([?&])sh=\d+/, '$1sh=1200');
  }
  return '';
}

function itempropImage(html) {
  const m = html.match(/<(?:img|meta|link)[^>]+itemprop=["']image["'][^>]+(?:src|content|href)=["'](https?:[^"']+)["']/i)
    || html.match(/<link[^>]+rel=["']image_src["'][^>]+href=["'](https?:[^"']+)["']/i);
  return m ? decodeEntities(m[1]) : '';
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

function positive(p) {
  return p !== null && p > 0 ? p : null;
}

function priceFromHtml(html) {
  const meta = positive(cleanPrice(metaContent(html, ['product:price:amount', 'og:price:amount', 'price'])));
  if (meta !== null) return meta;
  const ld = priceFromJsonLd(html);
  if (ld !== null) return ld;
  const loose = html.match(/"(?:price|salePrice|lowPrice|priceAmount)"\s*:\s*"?(\d+(?:[.,]\d+)?)"?/);
  const fromJson = loose ? positive(cleanPrice(loose[1])) : null;
  if (fromJson !== null) return fromJson;
  const shown = html.match(/class="a-offscreen">\s*R\$\s*([\d.,]+)/);
  return shown ? positive(cleanPrice(shown[1])) : null;
}

function isAmazon(host) {
  return /(^|\.)amazon\.[a-z.]+$/.test(host);
}

function amazonTitle(html) {
  const m = html.match(/id="productTitle"[^>]*>([\s\S]*?)<\/span>/);
  return m ? decodeEntities(m[1].replace(/\s+/g, ' ')).trim() : '';
}

function amazonImage(html) {
  const direct = html.match(/data-old-hires="(https:[^"]+)"/) || html.match(/"hiRes":"(https:[^"]+)"/);
  if (direct) return direct[1];
  const dynamic = html.match(/data-a-dynamic-image="\{&quot;(https:[^&]+)&quot;/);
  if (dynamic) return dynamic[1];
  const landing = html.match(/id="landingImage"[^>]*src="(https:[^"]+)"/);
  return landing ? landing[1] : '';
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function slugWords(segment) {
  return segment
    .replace(/\.html?$/i, '')
    .replace(/^MLB-?\d+-?/i, '')
    .replace(/-?_JM.*$/i, '')
    .replace(/-(?:p|cat)-\d+.*$/i, '')
    .replace(/-p?\d{8,}$/i, '');
}

function titleFromSlug(url) {
  const slugs = new URL(url).pathname
    .split('/')
    .map((segment) => {
      const raw = safeDecode(segment);
      return { words: slugWords(raw), hasProductId: /-p?\d{8,}(?:\.html?)?$/i.test(raw) };
    })
    .filter(({ words, hasProductId }) => /[a-z]/i.test(words) && (hasProductId || words.includes('-')) && !/^MLB/i.test(words))
    .sort((a, b) => b.hasProductId - a.hasProductId || b.words.length - a.words.length);
  if (!slugs.length) return '';
  const title = slugs[0].words.replace(/-+/g, ' ').trim();
  return title.charAt(0).toUpperCase() + title.slice(1);
}

function isBlockPage(res, html) {
  return [401, 403, 429, 503].includes(res.status)
    || /http-equiv=["']refresh["'][^>]*bm-verify=/i.test(html)
    || /<title[^>]*>\s*(?:Attention Required!|Just a moment|Access Denied)/i.test(html);
}

function blockedTarget(finalUrl) {
  const u = new URL(finalUrl);
  if (!/challenge|captcha|verification/i.test(u.pathname)) return null;
  const target = u.searchParams.get('redirection') || u.searchParams.get('redirect') || u.searchParams.get('go');
  return target && cleanUrl(target) ? target : null;
}

const GENERIC_TITLES = /^(mercado (libre|livre)|amazon\.com\.br|robot check|captcha|account verification|verifica)/i;

export async function fetchPreview(rawUrl) {
  const url = cleanUrl(rawUrl);
  if (!url) return null;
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
    const finalUrl = res.url || url;
    const host = new URL(finalUrl).hostname;
    const html = (await res.text()).slice(0, 3_000_000);
    if (isBlockPage(res, html)) {
      return { title: titleFromSlug(url) || titleFromSlug(finalUrl), image: '', price: priceFromAliExpressUrl(url) };
    }
    const titleTag = html.match(/<title[^>]*>([^<]*)<\/title>/i);
    let title = (isAmazon(host) && amazonTitle(html))
      || metaContent(html, ['og:title', 'twitter:title'])
      || itempropName(html)
      || (titleTag ? decodeEntities(titleTag[1]).trim() : '');
    const target = blockedTarget(finalUrl);
    if (target) title = '';
    if (!title || GENERIC_TITLES.test(title)) title = (target && titleFromSlug(target)) || titleFromSlug(url) || titleFromSlug(finalUrl);
    const imageRaw = metaContent(html, ['og:image', 'og:image:secure_url', 'twitter:image', 'image'])
      || (isAmazon(host) ? amazonImage(html) : '')
      || itempropImage(html)
      || productCodeImage(html, finalUrl)
      || productCodeImage(html, url);
    let image = '';
    if (imageRaw) {
      try {
        image = cleanUrl(new URL(imageRaw, finalUrl).href);
      } catch {}
    }
    const price = priceFromHtml(html) ?? priceFromAliExpressUrl(url);
    title = title.replace(/\s+[-|]\s+(AliExpress|Amazon\.com\.br|Mercado Livre|Cotton On)\b.*$/i, '').trim();
    return { title: title.slice(0, 200), image, price };
  } catch {
    return { title: titleFromSlug(url), image: '', price: priceFromAliExpressUrl(url) };
  } finally {
    clearTimeout(timer);
  }
}
