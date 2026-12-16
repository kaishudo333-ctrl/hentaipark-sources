/* HentaiPark v2 — native HTML and VLStream playback. */
Park.register({
  key: 'vlxx', name: 'VLXX', version: '0.1.5', minAppVersion: '0.15.0',
  type: 'video', category: 'adult', color: '#E34B45', language: 'vi',
  description: 'Danh sách và thông tin video VLXX',
  homepage: 'https://vlxx.rich',
  domains: ['vlxx.rich', 'www.vlxx.rich', 'img.vlxx.rich', 'play.vlstream.net'],
  network: { mode: 'auto', origin: 'https://vlxx.rich', vpnHint: true },
  media: { mode: 'native', scope: 'session', origin: 'https://vlxx.rich',
    domains: ['vlxx.rich', 'play.vlstream.net', 'gooqlevideo.com', 'p16-oec-sg.ibyteimg.com'] },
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
    const v = String(id || '').replace(/^\/+|\/+$/g, '');
    if (v.length > 500 || !/^[a-z0-9-]+\/\d+$/i.test(v) || v.includes('..'))
      throw Park.error('NOT_FOUND', 'Mã video không hợp lệ');
    return v;
  },
  async getPage(pathOrUrl) {
    const target = Park.url.site(this, pathOrUrl);
    if (!target) throw Park.error('CONFIG', 'Địa chỉ VLXX không hợp lệ');
    const url = target.href;
    const r = await this.http.get(url, { timeout: 25000, headers: { Referer: this.BASE + '/' } });
    if (r.status === 404) throw Park.error('NOT_FOUND', 'Không tìm thấy nội dung');
    if (!r.ok) throw Park.error('HTTP', 'VLXX trả về HTTP ' + r.status, { status: r.status });
    const finalUrl = Park.url.response(this, r, url);
    if (r.body.length > 4 * 1024 * 1024) throw Park.error('PARSE', 'Trang VLXX quá lớn');
    return { doc: Park.html.parse(r.body), html: r.body, url: finalUrl.href };
  },
  adMarker(value) {
    return /(?:^|[\s_./-])(?:ads?|adx|advertisement|sponsored|preroll|pre-roll|midroll|popunder|vast|quang-cao)(?:$|[\s_./-])/i.test(value || '');
  },
  isAd(node) {
    for (let n = node; n && n.getAttribute; n = n.parentElement) {
      if (['class','id','rel'].some(k => this.adMarker(n.getAttribute(k))) ||
          n.getAttribute('data-ad-slot') || n.getAttribute('data-ad-client')) return true;
    }
    return false;
  },
  cards(doc) {
    const out = [], seen = new Set();
    for (const card of doc.querySelectorAll('#video-list .video-item, .video-item')) {
      const a = card.querySelector('.video-name a[href], a[href*="/video/"]');
      if (!a || this.isAd(a)) continue;
      let u; try { u = new URL(a.getAttribute('href') || '', this.BASE); } catch (_) { continue; }
      if (!this.siteUrl(u.href) || !/^\/video\/.+\/\d+\/?$/.test(u.pathname)) continue;
      const parts = u.pathname.replace(/^\/video\//, '').replace(/\/+$/,'');
      if (seen.has(parts)) continue;
      const img = card.querySelector('img.video-image, img');
      const titleLink = card.querySelector('.video-name a[href], a.video-title[href], .title a[href]')
        || [...card.querySelectorAll('a[href*="/video/"]')].find(x => {
          const t = Park.html.text(x);
          return t && !/^(vietsub|uncen|uncensored|jav|sub|hd)$/i.test(t);
        });
      const title = a.getAttribute('title')?.trim()
        || img?.getAttribute('alt')?.trim()
        || (titleLink && Park.html.text(titleLink))
        || a.getAttribute('aria-label')?.trim()
        || '';
      const idNum = parts.split('/').pop();
      let cover = img?.getAttribute('data-src') || img?.getAttribute('data-original') || img?.getAttribute('src') || '';
      if (!cover || cover.startsWith('data:')) cover = this.BASE + '/img/' + idNum + '.jpg';
      try { cover = new URL(cover, this.BASE).href; } catch (_) { continue; }
      if (!title) continue;
      seen.add(parts);
      out.push({ id: parts, title, cover, coverAspect: 4/3,
        duration: Park.html.text(card.querySelector('.duration')) || '' });
    }
    return out;
  },
  siteUrl(value) { return !!Park.url.site(this, value); },
  async listing(path, req) {
    const page = Math.max(1, Math.floor(Number(req.page) || 1));
    const target = req.cursor || (page > 1 ? path.replace(/\/$/, '') + '/page/' + page + '/' : path);
    const {doc, url} = await this.getPage(target);
    let next = '';
    for (const a of doc.querySelectorAll('.pagination a[href], .page-nav a[href], a[title*="Next"], a[rel="next"]')) {
      const label = Park.html.text(a), href = a.getAttribute('href') || '';
      const target = href && Park.url.site(this, href, url);
      if (target && target.href !== url && (a.getAttribute('rel') === 'next' || /→|›|»|next|tiếp/i.test(label + ' ' + (a.getAttribute('title') || '')))) {
        next = target.href; break;
      }
    }
    return { items: this.cards(doc), page, hasNext: !!next, cursor: next || undefined };
  },
  async feed(key, req) {
    const paths = { latest: '/', popular: '/phim-sex-hay/', vietsub: '/vietsub/', jav: '/jav/' };
    if (!paths[key]) throw Park.error('CONFIG', 'Danh mục không hợp lệ');
    return this.listing(paths[key], req);
  },
  async search(req) {
    const q = String(req.keyword || '').trim();
    if (!q) return { items: [], page: 1, hasNext: false };
    const u = new URL('/', this.BASE); u.searchParams.set('s', q);
    return this.listing(u.href, req);
  },
  async detail(id) {
    id = this.validId(id);
    const url = this.BASE + '/video/' + id + '/';
    const {doc, url: finalUrl} = await this.getPage(url);
    const title = doc.querySelector('#container h1.page-title')?.textContent?.trim()
      || doc.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
    const idNum = id.split('/').pop();
    let cover = doc.querySelector('meta[property="og:image"]')?.getAttribute('content')
      || doc.querySelector('#video img')?.getAttribute('src') || '';
    if (!cover) cover = this.BASE + '/img/' + idNum + '.jpg';
    try { cover = new URL(cover, this.BASE).href; } catch (_) {}
    if (!title) throw Park.error('PARSE', 'Không đọc được tiêu đề video');
    const tags = [], seen = new Set();
    for (const a of doc.querySelectorAll('#primary-nav a[href], .video-info a[href], .tag a[href]')) {
      const label = Park.html.text(a), href = a.getAttribute('href') || '';
      if (!label || !href || seen.has(href)) continue;
      let p; try { p = new URL(href, this.BASE); } catch (_) { continue; }
      if ((p.hostname === 'vlxx.rich' || p.hostname.endsWith('.vlxx.rich')) && /^\/(jav|vietsub|khong-che|phim-sex-hay)\//.test(p.pathname)) {
        seen.add(href); tags.push({ name: label, keyword: label });
      }
    }
    const embed = this.playerUrl(doc);
    return { id, title, cover, coverAspect: 4/3, url: finalUrl,
      description: doc.querySelector('meta[name="description"]')?.getAttribute('content') || '',
      tags: tags.length ? [{ namespace: 'category', label: 'Danh mục', tags }] : [],
      externalPlayer: embed || undefined };
  },
  playerUrl(doc) {
    for (const frame of doc.querySelectorAll('iframe, [data-original-tag="iframe"]')) {
      if (this.isAd(frame)) continue;
      const src = frame.getAttribute('data-src') || frame.getAttribute('src');
      if (!src) continue;
      const player = Park.url.site(this, src, this.BASE);
      if (player && player.origin === 'https://play.vlstream.net' && /^\/embed\/[\w-]+(?:\/[\w-]+)?\/?$/.test(player.pathname)) return player.href;
    }
    return '';
  },
  async resolvePlayer(doc, url, id) {
    const frame = this.playerUrl(doc);
    if (frame) return frame;
    const box = doc.querySelector('#video[data-id]');
    const number = box?.getAttribute('data-id');
    if (!number || number !== id.split('/')[1]) return '';
    const server = box.getAttribute('data-sv') || '1';
    if (!/^\d+$/.test(server)) return '';
    const endpoint = this.BASE + '/ajax.php';
    const response = await this.http.request({
      url: endpoint, method: 'POST', timeout: 15000,
      form: { vlxx_server: '2', id: number, server },
      headers: { Referer: url, 'X-Requested-With': 'XMLHttpRequest' }
    });
    Park.url.response(this, response, endpoint);
    if (!response.ok) throw Park.error('HTTP', 'VLXX HTTP ' + response.status, { status: response.status });
    let data;
    try { data = JSON.parse(response.body); } catch (_) { return ''; }
    return typeof data?.player === 'string' ? this.playerUrl(Park.html.parse(data.player)) : '';
  },
  async videos(id) {
    id = this.validId(id);
    const { doc, url } = await this.getPage('/video/' + id + '/');
    const tracks = [], seen = new Set();
    for (const node of doc.querySelectorAll('video[src], video source[src]')) {
      if (this.isAd(node)) continue;
      const target = Park.url.site(this, node.getAttribute('src'), url);
      if (!target || target.protocol !== 'https:' || this.adMarker(target.hostname) ||
          this.adMarker(target.pathname) || seen.has(target.href)) continue;
      const type = node.getAttribute('type') || '';
      const hls = /\.m3u8$/i.test(target.pathname) || /mpegurl/i.test(type);
      if (!hls && !/\.mp4$/i.test(target.pathname) && !/^video\/mp4\b/i.test(type)) continue;
      seen.add(target.href);
      tracks.push({
        url: target.href, quality: 0, label: node.getAttribute('label') || (hls ? 'HLS' : 'MP4'),
        format: hls ? 'hls' : 'mp4', headers: { Referer: url }
      });
    }
    if (tracks.length) return tracks;
    const player = await this.resolvePlayer(doc, url, id);
    if (player) {
      // Read the player's JSON only. Never execute page scripts or load ad tags.
      const { html } = await this.getPage(player);
      const match = /window\.__SRC\s*=\s*(\[[^;]*?\])\s*;/.exec(html);
      let sources;
      try { sources = match && JSON.parse(match[1]); } catch (_) { sources = null; }
      for (const source of Array.isArray(sources) ? sources : []) {
        if (source?.type !== 'hls' || typeof source.file !== 'string') continue;
        let media;
        try { media = new URL(source.file); } catch (_) { continue; }
        if (media.protocol !== 'https:' || media.username || media.password || media.port ||
            !media.hostname.endsWith('.gooqlevideo.com') || !/^\/manifest-s\d+\//.test(media.pathname) ||
            this.adMarker(media.pathname) || seen.has(media.href)) continue;
        seen.add(media.href);
        tracks.push({ url: media.href, label: source.label || 'HLS', quality: 0, format: 'hls' });
      }
    }
    if (!tracks.length) throw Park.error('UNSUPPORTED', 'Không có video trực tiếp');
    return tracks;
  },
  async webVideo(id) {
    id = this.validId(id);
    const { doc, url } = await this.getPage('/video/' + id + '/');
    const player = await this.resolvePlayer(doc, url, id);
    if (!player) throw Park.error('UNSUPPORTED', 'Không tìm thấy trình phát VLXX. Đã chặn tự mở trang có quảng cáo.');
    return {
      url: player, navigationDomains: ['play.vlstream.net'], frameDomains: []
    };
  }
});
