/* HentaiPark source: VLXX. Metadata/list/search/detail only; the site currently serves an embedded third-party player. */
Park.register({
  key: 'vlxx', name: 'VLXX', version: '0.1.0', minAppVersion: '0.15.0',
  type: 'video', category: 'adult', color: '#E34B45', language: 'vi',
  description: 'Video listing, search and details from VLXX',
  homepage: 'https://vlxx.rich', domains: ['vlxx.rich', 'www.vlxx.rich'],
  network: { mode: 'auto', origin: 'https://vlxx.rich', vpnHint: true },
  imageHeaders: { Referer: 'https://vlxx.rich/' },
  linkPatterns: ['vlxx\\.rich/video/([^?#]+/\\d+)/?'],
  defaultFeed: 'latest',
  feeds: [
    { key: 'latest', label: 'Mới nhất' },
    { key: 'popular', label: 'Phim hay' },
    { key: 'vietsub', label: 'Vietsub' },
    { key: 'jav', label: 'JAV' }
  ],
  searchHint: 'Tìm tên phim, diễn viên hoặc mã phim',
  BASE: 'https://vlxx.rich',
  validId(id) {
    const v = String(id || '');
    if (v.length > 500 || !/^[a-z0-9-]+\/\d+\/?$/i.test(v) || v.includes('..')) throw Park.error('NOT_FOUND', 'Mã video không hợp lệ');
    return v.replace(/^\/+|\/+$/g, '');
  },
  siteUrl(value) { return !!Park.url.site(this, value); },
  async getPage(pathOrUrl) {
    const url = new URL(pathOrUrl, this.BASE).href;
    const r = await this.http.get(url, { timeout: 25000, headers: { 'Referer': this.BASE + '/' } });
    if (r.status === 404) throw Park.error('NOT_FOUND', 'Không tìm thấy nội dung');
    if (!r.ok) throw Park.error('HTTP', 'VLXX trả về HTTP ' + r.status, { status: r.status });
    const finalUrl = Park.url.response(this, r, url);
    if (r.body.length > 4 * 1024 * 1024) throw Park.error('PARSE', 'Trang VLXX quá lớn');
    return { doc: Park.html.parse(r.body), html: r.body, url: finalUrl.href };
  },
  cards(doc) {
    const out = [], seen = new Set();
    for (const card of doc.querySelectorAll('#video-list .video-item, .video-item')) {
      const a = card.querySelector('.video-name a[href], a[href*="/video/"]');
      const img = card.querySelector('img');
      if (!a || !img) continue;
      const href = a.getAttribute('href') || '';
      let u; try { u = new URL(href, this.BASE); } catch (_) { continue; }
      if (!this.siteUrl(u.href) || !/^\/video\/.+\/\d+\/?$/.test(u.pathname)) continue;
      const id = u.pathname.replace(/^\/video\//, '').replace(/^\/+|\/+$/g, '');
      if (seen.has(id)) continue;
      const title = Park.html.text(a) || img.getAttribute('alt') || '';
      const cover = img.getAttribute('data-src') || img.getAttribute('src') || '';
      if (!title || !/^https:\/\//i.test(cover)) continue;
      seen.add(id);
      out.push({ id, title, cover, coverAspect: 4/3, duration: Park.html.text(card.querySelector('.duration')) || '' });
    }
    return out;
  },
  async listing(path, req) {
    const page = Math.max(1, Math.floor(Number(req.page) || 1));
    const target = req.cursor || (page > 1 ? path.replace(/\/$/, '') + '/' + page + '/' : path);
    const {doc, url} = await this.getPage(target);
    let next = '';
    for (const a of doc.querySelectorAll('.pagination a[href], .page-nav a[href], a[title*="Next"]')) {
      const label = Park.html.text(a), href = a.getAttribute('href') || '';
      if (label.includes('→') || /next|tiếp/i.test(a.getAttribute('title') || '')) { next = new URL(href, url).href; break; }
    }
    return { items: this.cards(doc), page, hasNext: !!next, cursor: next || undefined };
  },
  async feed(key, req) {
    const paths = { latest: '/new/', popular: '/phim-sex-hay/', vietsub: '/vietsub/', jav: '/jav/' };
    if (!paths[key]) throw Park.error('CONFIG', 'Danh mục không hợp lệ');
    return this.listing(paths[key], req);
  },
  async search(req) {
    const q = String(req.keyword || '').trim();
    if (!q) return { items: [], page: 1, hasNext: false };
    const slug = q.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!slug) return { items: [], page: 1, hasNext: false };
    return this.listing('/search/' + encodeURIComponent(slug) + '/', req);
  },
  async detail(id) {
    id = this.validId(id);
    const url = this.BASE + '/video/' + id + '/';
    const {doc, html, url: finalUrl} = await this.getPage(url);
    const title = doc.querySelector('h1.page-title')?.textContent?.trim() || doc.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
    const cover = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || doc.querySelector('#video img')?.getAttribute('src') || '';
    if (!title) throw Park.error('PARSE', 'Không đọc được tiêu đề video');
    const tags = [], seen = new Set();
    for (const a of doc.querySelectorAll('#primary-nav a[href], .video-info a[href], .tag a[href]')) {
      const label = Park.html.text(a), href = a.getAttribute('href') || '';
      if (!label || !href || seen.has(href) || !new URL(href, this.BASE).hostname.endsWith('vlxx.rich')) continue;
      if (/^\/(?:jav|vietsub|khong-che|phim-sex-hay)\//.test(new URL(href, this.BASE).pathname)) { seen.add(href); tags.push({ name: label, keyword: label }); }
    }
    const embed = /(?:src|data-src)=["'](https?:\/\/[^"']+\/embed\/[^"']+)["']/i.exec(html)?.[1] || '';
    return { id, title, cover, coverAspect: 4/3, url: finalUrl, description: doc.querySelector('meta[name="description"]')?.getAttribute('content') || '', tags: tags.length ? [{ namespace: 'category', label: 'Danh mục', tags }] : [], externalPlayer: embed || undefined };
  },
  async videos() {
    throw Park.error('UNSUPPORTED', 'VLXX hiện dùng player nhúng bên thứ ba; nguồn này chưa lấy được MP4/HLS trực tiếp. Mở trang gốc để phát.');
  }
});
