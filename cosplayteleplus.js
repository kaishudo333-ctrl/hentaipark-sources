/* CosplayTele Plus — separate work IDs keep photo and video progress independent. */
Park.register({
  key: 'cosplayteleplus', name: 'CosplayTele Plus', version: '0.1.0', minAppVersion: '0.15.0',
  type: 'video', category: 'gallery', language: 'vi', color: '#CE457E',
  description: 'Video và ảnh cosplay trong cùng bộ',
  homepage: 'https://cosplaytele.com', domains: ['cosplaytele.com'],
  network: {mode: 'auto', origin: 'https://cosplaytele.com', vpnHint: true},
  imageHeaders: {Referer: 'https://cosplaytele.com/'},
  defaultFeed: 'videos',
  feeds: [{key: 'videos', label: 'Video'}, {key: 'photos', label: 'Album ảnh'}],
  settings: [{key: 'blockAI', type: 'switch', label: 'Ẩn ảnh AI', default: true}],
  searchHint: 'Tìm bộ ảnh hoặc video',
  BASE: 'https://cosplaytele.com',

  async posts(params) {
    const url = this.BASE + '/wp-json/wp/v2/posts';
    const response = await this.http.get(url, {
      params: {...params, _fields: 'id,link,title,content,categories,date'},
      headers: {Accept: 'application/json'}, timeout: 20000
    });
    if (Park.url.response(this, response, url).origin !== this.BASE) throw Park.error('BLOCKED', 'Địa chỉ không hợp lệ');
    if (response.status === 400 && response.json()?.code === 'rest_post_invalid_page_number') return {rows: [], last: 0};
    this.http.ensureOk(response);
    const rows = response.json();
    if (!Array.isArray(rows)) throw Park.error('PARSE', 'Không đọc được danh sách');
    const total = Object.entries(response.headers || {}).find(([k]) => k.toLowerCase() === 'x-wp-totalpages');
    return {rows, last: Number(total?.[1])};
  },

  parsePost(post) {
    const cats = post?.categories;
    if (!Number.isSafeInteger(post?.id) || post.id < 1 || !Array.isArray(cats) ||
        !cats.some(c => c === 193 || c === 194) || (this.config.blockAI && cats.includes(589)) ||
        post.content?.protected || !post.content?.rendered) return null;
    if (typeof post.link !== 'string') return null;
    const link = Park.url.site(this, post.link);
    if (link?.origin !== this.BASE || link.pathname === '/' || link.search) return null;
    const doc = Park.html.parse(post.content.rendered);
    const pages = [], seen = new Set();
    for (const img of doc.querySelectorAll('img')) {
      const target = Park.url.site(this, img.getAttribute('data-src') || img.getAttribute('src'), link.href);
      if (!target || !/^\/wp-content\/uploads\/.+\.(?:webp|jpe?g|png|gif)$/i.test(target.pathname) ||
          seen.has(target.href)) continue;
      const width = Number(img.getAttribute('width')), height = Number(img.getAttribute('height'));
      if (width && height && Math.max(width, height) < 500) continue;
      seen.add(target.href);
      pages.push({url: target.href});
    }
    const hasVideo = [...doc.querySelectorAll('iframe, [data-original-tag="iframe"]')].some(frame => {
      const src = frame.getAttribute('data-src') || frame.getAttribute('src');
      const u = Park.url.parse(src, link.href, ['cossora.stream']);
      return u?.hostname === 'cossora.stream' && /^\/embed\/[a-z0-9_-]+\/?$/i.test(u.pathname);
    });
    const title = Park.html.unescape(post.title?.rendered || '').trim();
    if (!title || (!pages.length && !hasVideo)) return null;
    return {id: post.id, title, url: link.href, uploaded: post.date, pages, hasVideo};
  },

  card(set, video) {
    return {
      id: (video ? 'v-' : 'p-') + set.id, mediaKind: video ? 'video' : 'comic',
      title: (video ? '[Video] ' : '[Ảnh] ') + set.title, cover: set.pages[0]?.url || '',
      uploaded: set.uploaded, subtitle: set.pages.length + ' ảnh' + (set.hasVideo ? ' · Video' : ''),
      ...(!video ? {pages: set.pages.length} : {})
    };
  },

  async list(mode, req) {
    const page = Math.max(1, Math.floor(Number(req.page) || 1));
    const {rows, last} = await this.posts({
      page, per_page: 20, categories: mode === 'videos' ? '850' : '193,194',
      ...(this.config.blockAI ? {categories_exclude: '589'} : {}),
      ...(mode === 'search' ? {search: String(req.keyword || '').trim()} : {})
    });
    const items = [];
    for (const row of rows) {
      const set = this.parsePost(row);
      if (!set) continue;
      if (mode !== 'photos' && set.hasVideo) items.push(this.card(set, true));
      if (mode !== 'videos' && set.pages.length) items.push(this.card(set, false));
    }
    return {items, page, hasNext: Number.isFinite(last) ? page < last : rows.length === 20};
  },

  feed(key, req = {}) { return this.list(key, req); },
  search(req = {}) { return this.list('search', req); },

  async load(id) {
    const match = /^([vp])-([1-9]\d{0,14})$/.exec(id);
    if (!match) throw Park.error('NOT_FOUND', 'Mã bộ không hợp lệ');
    const {rows} = await this.posts({include: match[2], per_page: 1});
    const set = this.parsePost(rows.find(row => String(row.id) === match[2]));
    const video = match[1] === 'v';
    if (!set || !(video ? set.hasVideo : set.pages.length)) throw Park.error('NOT_FOUND', 'Không tìm thấy nội dung');
    return {set, video};
  },

  async detail(id) {
    const {set, video} = await this.load(id);
    const paired = video ? set.pages.length : set.hasVideo;
    return {...this.card(set, video), url: set.url, chapters: null,
      ...(video ? {
        singleChapterId: '_',
        description: 'Nếu trình phát không tải được, mở menu ⋯ và chọn mở trang gốc.'
      } : {thumbnails: set.pages.map(p => p.url)}),
      relatedSections: paired ? [{title: video ? 'Ảnh cùng bộ' : 'Video cùng bộ', items: [this.card(set, !video)]}] : []
    };
  },

  async chapter(id) {
    const {set, video} = await this.load(id);
    if (video) throw Park.error('UNSUPPORTED', 'Chọn album ảnh');
    return {pages: set.pages};
  },

  async webVideo(id) {
    const {set, video} = await this.load(id);
    if (!video) throw Park.error('UNSUPPORTED', 'Chọn video cùng bộ');
    // The embedded player requires the original post as its referring page.
    return {url: set.url + '#post-' + set.id, navigationDomains: ['cosplaytele.com'], frameDomains: ['cossora.stream']};
  }
});
