import { cleanUrl, cleanPrice } from './clean.js';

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
  } catch {
    return { title: '', image: '', price: priceFromAliExpressUrl(url) };
  } finally {
    clearTimeout(timer);
  }
}
