export function captureProduct(appUrl) {
  const fromMachine = (v) => {
    const raw = String(v ?? '').trim();
    const n = raw.includes(',') ? fromBrazilian(raw) : Number(raw);
    return n > 0 ? n : null;
  };
  const fromBrazilian = (v) => {
    const n = Number(String(v).replace(/[^\d.,]/g, '').replace(/\./g, '').replace(',', '.'));
    return n > 0 ? n : null;
  };
  const meta = (...names) => {
    for (const name of names) {
      const el = document.querySelector(`meta[property="${name}"],meta[name="${name}"],meta[itemprop="${name}"]`);
      if (el?.content?.trim()) return el.content.trim();
    }
    return '';
  };
  const visible = (el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  };
  const crossedOut = (el) => {
    for (let node = el, i = 0; node && i < 4; node = node.parentElement, i++) {
      if (/^(S|DEL)$/.test(node.tagName) || getComputedStyle(node).textDecorationLine.includes('line-through')) return true;
    }
    return false;
  };
  const findProduct = (node) => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = findProduct(child);
        if (found) return found;
      }
      return null;
    }
    if ([node['@type']].flat().some((t) => /^(Product|ProductGroup|Vehicle|Car)$/.test(t))) return node;
    return findProduct(node['@graph']) || findProduct(node.mainEntity);
  };
  const structuredProduct = () => {
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const found = findProduct(JSON.parse(script.textContent));
        if (found) return found;
      } catch {}
    }
    return null;
  };
  const offerPrice = (product) => {
    const offers = [product?.offers, [product?.hasVariant].flat().map((v) => v?.offers)].flat(2).filter(Boolean);
    for (const offer of offers) {
      const spec = [offer.priceSpecification].flat()[0];
      const currency = offer.priceCurrency || spec?.priceCurrency;
      if (currency && currency !== 'BRL') continue;
      const price = fromMachine(offer.price ?? offer.lowPrice ?? spec?.price);
      if (price) return price;
    }
    return null;
  };
  const metaPrice = () => {
    const currency = meta('product:price:currency', 'og:price:currency', 'priceCurrency');
    if (currency && currency !== 'BRL') return null;
    return fromMachine(meta('product:price:amount', 'og:price:amount', 'price'));
  };
  const shownPrice = () => {
    let best = null;
    for (const el of document.querySelectorAll('span,div,p,strong,b,h2,h3,ins')) {
      if (el.childElementCount > 6) continue;
      const label = el.textContent.replace(/\s+/g, ' ').trim();
      if (!/^R\$ ?\d{1,3}(\.?\d{3})*(,\d{2})?$/.test(label) || !visible(el) || crossedOut(el)) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (!best || size > best.size) best = { size, price: fromBrazilian(label) };
    }
    return best?.price ?? null;
  };
  const absolute = (src) => {
    try {
      const url = new URL(src, location.href);
      return /^https?:$/.test(url.protocol) ? url.href : '';
    } catch {
      return '';
    }
  };
  const structuredImage = (product) => {
    const first = [product?.image].flat()[0];
    const src = typeof first === 'string' ? first : first?.url || first?.contentUrl;
    return src ? absolute(src) : '';
  };
  const largestImage = () => {
    let best = null;
    for (const img of document.images) {
      const src = absolute(img.currentSrc || img.src);
      const box = img.getBoundingClientRect();
      const area = box.width * box.height;
      if (!src || !visible(img) || box.top > innerHeight * 1.5 || box.width < 150 || box.height < 150) continue;
      if (!best || area > best.area) best = { area, src };
    }
    return best?.src || '';
  };

  const product = structuredProduct();
  const heading = [...document.querySelectorAll('h1')].find((h) => h.textContent.trim())?.textContent;
  const metaImage = meta('og:image', 'og:image:secure_url', 'twitter:image');
  const data = {
    url: location.href.length > 1500 ? location.origin + location.pathname : location.href,
    title: String(product?.name || heading || meta('og:title') || document.title).replace(/\s+/g, ' ').trim().slice(0, 200),
    price: offerPrice(product) ?? metaPrice() ?? shownPrice(),
    image: structuredImage(product) || (metaImage && absolute(metaImage)) || largestImage(),
  };
  const target = `${appUrl}/#produto=${encodeURIComponent(JSON.stringify(data))}`;
  const opened = window.open(target, '_blank');
  if (!opened) location.href = target;
}

export function bookmarkletHref(appUrl) {
  return `javascript:${encodeURIComponent(`(${captureProduct})(${JSON.stringify(appUrl)});void 0`)}`;
}

export function readCapturedProduct(hash) {
  const match = /^#produto=(.+)$/.exec(hash);
  if (!match) return null;
  try {
    const raw = JSON.parse(decodeURIComponent(match[1]));
    const link = (v) => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v.slice(0, 2000) : '');
    return {
      url: link(raw.url),
      title: typeof raw.title === 'string' ? raw.title.slice(0, 200) : '',
      price: typeof raw.price === 'number' && raw.price > 0 ? raw.price : null,
      image: link(raw.image),
    };
  } catch {
    return null;
  }
}
