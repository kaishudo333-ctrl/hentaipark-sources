/* HentaiPark v2 source — HentaiZ. Catalog and detail metadata; playback stays in the site's embedded player. */
Park.register({
  key: 'hentaiz2', name: 'HentaiZ', version: '0.1.4', minAppVersion: '0.15.0',
  type: 'video', category: 'anime', color: '#8B75D7', language: 'vi',
  description: 'Hoạt hình 2D/3D: danh sách và thông tin phim',
  homepage: 'https://hentaiz2.com',
  domains: ['hentaiz2.com', 'www.hentaiz2.com', 'storage.haiten.org', 'x.haiten.org'],
  network: { mode: 'auto', origin: 'https://hentaiz2.com', vpnHint: true },
  imageHeaders: { Referer: 'https://hentaiz2.com/', Accept: 'image/avif,image/webp,image/jpeg,image/png,*/*' },
  imageNetwork: { mode: 'browser', origin: 'https://storage.haiten.org', domains: ['storage.haiten.org'] },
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
    let v = String(id || '').trim();
    try { v = decodeURIComponent(v); } catch (_) {}
    v = v.replace(/^\/+|\/+$/g, '');
    if (!v || v.length > 300 || v.includes('..') || /[/?#]/.test(v))
      throw Park.error('NOT_FOUND', 'Slug phim không hợp lệ');
    return v;
  },
  siteUrl(value) { return !!Park.url.site(this, value); },
  async getPage(pathOrUrl) {
    const url = new URL(pathOrUrl, this.BASE).href;
    const r = await this.http.get(url, { timeout: 30000, headers: { Referer: this.BASE + '/' } });
    if (r.status === 404) throw Park.error('NOT_FOUND', 'Không tìm thấy phim');
    if (!r.ok) throw Park.error('HTTP', 'HentaiZ trả về HTTP ' + r.status, { status: r.status });
    const finalUrl = Park.url.response(this, r, url);
    if (r.body.length > 5 * 1024 * 1024) throw Park.error('PARSE', 'Trang HentaiZ quá lớn');
    return { doc: Park.html.parse(r.body), html: r.body, url: finalUrl.href };
  },
  pickCover(node) {
    const img = node?.querySelector('img');
    if (!img) return '';
    let src = img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || img.getAttribute('src') || '';
    if (!src || src.startsWith('data:')) {
      const picture = img.parentElement;
      const sources = [...(picture?.querySelectorAll('source[srcset]') || [])];
      // Prefer WebP, then AVIF; the browser image pipeline can retry through imageNetwork.
      const source = sources.find(x => /image\/webp/i.test(x.getAttribute('type') || ''))
        || sources.find(x => /image\/avif/i.test(x.getAttribute('type') || ''))
        || sources[0];
      src = source?.getAttribute('srcset')?.split(',')[0]?.trim()?.split(/\s+/)[0] || '';
    }
    try { return src ? new URL(src, this.BASE).href : ''; } catch (_) { return ''; }
  },
  cards(doc) {
    const out = [], seen = new Set();
    for (const a of doc.querySelectorAll('a[href*="/watch/"]')) {
      const href = a.getAttribute('href') || '';
      let u; try { u = new URL(href, this.BASE); } catch (_) { continue; }
      if (!this.siteUrl(u.href) || !/^\/watch\/.+/.test(u.pathname)) continue;
      let id = u.pathname.replace(/^\/watch\//, '').replace(/\/+$/, '');
      try { id = decodeURIComponent(id); } catch (_) {}
      if (!id || seen.has(id)) continue;
      const img = a.querySelector('img');
      const title = img?.getAttribute('alt')?.trim()
        || Park.html.text(a.querySelector('h2,h3,h4,[class*="title"]'))
        || a.getAttribute('aria-label')?.replace(/^Xem\s+/i,'')
        || a.getAttribute('title')?.trim()
        || '';
      let cover = this.pickCover(a);
      if (!cover) continue;
      seen.add(id);
      const text = Park.html.text(a);
      const ep = /Tập\s*(\d+)/i.exec(text)?.[1] || '';
      out.push({ id, title: title || id.replace(/-\d+$/, '').replace(/-/g, ' '), cover, coverAspect: 16/9, subtitle: ep ? 'Tập ' + ep : '' });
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
      let u; try { u = new URL(href, url); } catch (_) { continue; }
      if ((/next|tiếp|sau|›|»/i.test(label) || a.getAttribute('aria-label') === 'Next')
          && u.origin === new URL(this.BASE).origin) { next = u.href; break; }
    }
    if (!next) {
      const u = new URL(url);
      const current = Number(u.searchParams.get('page') || page);
      const hasPage = [...doc.querySelectorAll('a[href]')].some(a => {
        try { return new URL(a.getAttribute('href'), url).searchParams.get('page') === String(current + 1); }
        catch (_) { return false; }
      });
      if (hasPage) { u.searchParams.set('page', String(current + 1)); next = u.href; }
    }
    return { items: this.cards(doc), page, hasNext: !!next, cursor: next || undefined };
  },
  async feed(key, req) {
    const paths = { latest: '/browse', ranking: '/browse?sort=views_desc', '2d': '/browse/2d', '3d': '/browse/3d' };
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
    const heading = doc.querySelector('main h1, main h2, h1, h2');
    const title = heading ? Park.html.text(heading) : '';
    let cover = '';
    for (const img of doc.querySelectorAll('main img[src*="/covers/"], img[src*="/covers/"]')) {
      const src = img.getAttribute('src') || '';
      if (src && !/\/(small|medium)\//.test(src)) { cover = new URL(src, this.BASE).href; break; }
      if (!cover && src) cover = new URL(src, this.BASE).href;
    }
    if (!cover) cover = this.pickCover(doc.querySelector('main')) || '';
    if (!title) throw Park.error('PARSE', 'Không đọc được tiêu đề phim');
    const tags = [], seen = new Set();
    for (const a of doc.querySelectorAll('a[href*="/genres/"]')) {
      const name = Park.html.text(a), href = a.getAttribute('href') || '';
      if (name && href && !seen.has(href)) { seen.add(href); tags.push({ name, keyword: name }); }
    }
    const embed = /src=["'](https:\/\/x\.haiten\.org\/watch\?[^"']+)["']/i.exec(html)?.[1] || '';
    const description = doc.querySelector('meta[name="description"]')?.getAttribute('content') || '';
    return { id, title, cover, coverAspect: 16/9, url,
      description: description || Park.html.text(doc.querySelector('main p')) || '',
      tags: tags.length ? [{ namespace: 'genre', label: 'Thể loại', tags }] : [],
      externalPlayer: embed ? embed.replace(/&amp;/g, '&') : undefined };
  },
  async videos() {
    throw Park.error('UNSUPPORTED', 'HentaiZ phát bằng player nhúng; mở trang gốc để xem.');
  }
});
