/* HentaiPark source: HentaiZ2. Catalog/search/detail support; playback is hosted in a separate Bunny player iframe. */
Park.register({
  key: 'hentaiz2', name: 'HentaiZ', version: '0.1.0', minAppVersion: '0.15.0',
  type: 'video', category: 'anime', color: '#8B75D7', language: 'vi',
  description: 'Hoạt hình 2D/3D: duyệt, tìm kiếm và xem thông tin tập phim',
  homepage: 'https://hentaiz2.com', domains: ['hentaiz2.com', 'www.hentaiz2.com'],
  network: { mode: 'auto', origin: 'https://hentaiz2.com', vpnHint: true },
  imageHeaders: { Referer: 'https://hentaiz2.com/' },
  linkPatterns: ['hentaiz2\\.com/watch/([^?#]+)'],
  defaultFeed: 'latest',
  feeds: [
    { key: 'latest', label: 'Mới cập nhật' },
    { key: 'ranking', label: 'Bảng xếp hạng' },
    { key: '2d', label: 'Hoạt hình 2D' },
    { key: '3d', label: 'Hoạt hình 3D' }
  ],
  searchHint: 'Tìm tên phim hoặc tập',
  BASE: 'https://hentaiz2.com',
  validId(id) {
    const v = String(id || '');
    if (v.length > 300 || !/^[\p{L}\p{N}._~-]+(?:-[\p{L}\p{N}._~-]+)*$/u.test(v) || v.includes('..')) throw Park.error('NOT_FOUND', 'Slug phim không hợp lệ');
    return v;
  },
  siteUrl(value) { return !!Park.url.site(this, value); },
  async getPage(pathOrUrl) {
    const url = new URL(pathOrUrl, this.BASE).href;
    const r = await this.http.get(url, { timeout: 30000, headers: { 'Referer': this.BASE + '/' } });
    if (r.status === 404) throw Park.error('NOT_FOUND', 'Không tìm thấy phim');
    if (!r.ok) throw Park.error('HTTP', 'HentaiZ trả về HTTP ' + r.status, { status: r.status });
    const finalUrl = Park.url.response(this, r, url);
    if (r.body.length > 5 * 1024 * 1024) throw Park.error('PARSE', 'Trang HentaiZ quá lớn');
    return { doc: Park.html.parse(r.body), html: r.body, url: finalUrl.href };
  },
  cards(doc) {
    const out = [], seen = new Set();
    for (const a of doc.querySelectorAll('a[href*="/watch/"]')) {
      const href = a.getAttribute('href') || '';
      let u; try { u = new URL(href, this.BASE); } catch (_) { continue; }
      if (!this.siteUrl(u.href) || !/^\/watch\/.+/.test(u.pathname)) continue;
      const id = u.pathname.replace(/^\/watch\//, '').replace(/\/$/, '');
      if (!id || seen.has(id)) continue;
      const img = a.querySelector('img');
      const title = Park.html.text(a.querySelector('h2,h3,h4,[class*="title"]')) || img?.getAttribute('alt') || Park.html.text(a);
      const cover = img?.getAttribute('src') || img?.getAttribute('data-src') || img?.getAttribute('data-lazy-src') || '';
      if (!title || !/^https:\/\//i.test(cover)) continue;
      seen.add(id);
      const text = Park.html.text(a);
      const year = /\b(19\d{2}|20\d{2})\b/.exec(text)?.[1] || '';
      out.push({ id, title, cover, coverAspect: 16/9, subtitle: year });
    }
    return out;
  },
  async listing(path, req) {
    const page = Math.max(1, Math.floor(Number(req.page) || 1));
    let target = req.cursor || path;
    if (!req.cursor && page > 1) {
      const u = new URL(target, this.BASE); u.searchParams.set('page', String(page)); target = u.href;
    }
    const {doc, url} = await this.getPage(target);
    let next = '';
    for (const a of doc.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href') || '', label = Park.html.text(a);
      const u = new URL(href, url);
      if ((/next|tiếp|sau/i.test(label) || a.getAttribute('aria-label') === 'Next') && u.origin === new URL(this.BASE).origin) { next = u.href; break; }
    }
    if (!next) {
      const u = new URL(url);
      const current = Number(u.searchParams.get('page') || page);
      const hasPage = [...doc.querySelectorAll('a[href]')].some(a => new URL(a.getAttribute('href'), url).searchParams.get('page') === String(current + 1));
      if (hasPage) { u.searchParams.set('page', String(current + 1)); next = u.href; }
    }
    return { items: this.cards(doc), page, hasNext: !!next, cursor: next || undefined };
  },
  async feed(key, req) {
    const paths = { latest: '/browse', ranking: '/ranking', '2d': '/browse/2d', '3d': '/browse/3d' };
    if (!paths[key]) throw Park.error('CONFIG', 'Danh mục không hợp lệ');
    return this.listing(paths[key], req);
  },
  async search(req) {
    const q = String(req.keyword || '').trim();
    if (!q) return { items: [], page: 1, hasNext: false };
    const u = new URL('/browse', this.BASE); u.searchParams.set('q', q);
    return this.listing(u.href, req);
  },
  async detail(id) {
    id = this.validId(id);
    const {doc, html, url} = await this.getPage('/watch/' + encodeURIComponent(id));
    const title = doc.querySelector('meta[property="og:title"]')?.getAttribute('content')?.replace(/\s*[-|].*$/, '') || doc.querySelector('h1,h2')?.textContent?.trim() || '';
    const cover = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || doc.querySelector('video[poster]')?.getAttribute('poster') || doc.querySelector('img[alt]')?.getAttribute('src') || '';
    if (!title) throw Park.error('PARSE', 'Không đọc được thông tin phim');
    const tags = [], seen = new Set();
    for (const a of doc.querySelectorAll('a[href*="/genres/"]')) {
      const name = Park.html.text(a), href = a.getAttribute('href') || '';
      if (name && href && !seen.has(href)) { seen.add(href); tags.push({ name, keyword: name }); }
    }
    const embed = /<iframe[^>]+src=["']([^"']*x\.haiten\.org\/watch\?[^"']+)["']/i.exec(html)?.[1] || '';
    const description = doc.querySelector('meta[name="description"]')?.getAttribute('content') || '';
    return { id, title, cover, coverAspect: 16/9, url, description, tags: tags.length ? [{ namespace: 'genre', label: 'Thể loại', tags }] : [], externalPlayer: embed ? new URL(embed.replace(/&amp;/g, '&'), this.BASE).href : undefined };
  },
  async videos() {
    throw Park.error('UNSUPPORTED', 'HentaiZ phát qua Bunny Player iframe ở máy chủ x.haiten.org; chưa có luồng MP4/HLS tĩnh để phát native. Mở trang gốc để xem.');
  }
});
