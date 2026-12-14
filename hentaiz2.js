/* HentaiPark v2 source — HentaiZ. Catalog metadata and first-party embedded player. */
Park.register({
  key: 'hentaiz2', name: 'HentaiZ', version: '0.1.7', minAppVersion: '0.15.0',
  type: 'video', category: 'anime', color: '#8B75D7', language: 'vi',
  description: 'Hoạt hình 2D/3D: danh sách và thông tin phim',
  homepage: 'https://hentaiz2.com',
  domains: ['hentaiz2.com', 'haiten.org'],
  network: { mode: 'auto', origin: 'https://hentaiz2.com', vpnHint: true },
  imageHeaders: { Referer: 'https://hentaiz2.com/', Accept: 'image/avif,image/webp,image/jpeg,image/png,*/*' },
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
    let value = String(id || '').trim();
    try { value = decodeURIComponent(value); } catch (_) {}
    value = value.replace(/^\/+|\/+$/g, '');
    if (!value || value.length > 300 || value.includes('..') || /[/?#]/.test(value)) {
      throw Park.error('NOT_FOUND', 'Slug phim không hợp lệ');
    }
    return value;
  },

  siteUrl(value) {
    return !!Park.url.site(this, value);
  },

  async getPage(pathOrUrl) {
    const target = new URL(pathOrUrl, this.BASE);
    if (!this.siteUrl(target.href) || target.protocol !== 'https:') {
      throw Park.error('CONFIG', 'Địa chỉ HentaiZ không hợp lệ');
    }

    const response = await this.http.get(target.href, {
      timeout: 30000,
      headers: { Referer: this.BASE + '/' }
    });

    if (response.status === 404) {
      throw Park.error('NOT_FOUND', 'Nội dung không tồn tại trên HentaiZ');
    }
    if (!response.ok) {
      throw Park.error('HTTP', 'HentaiZ trả về HTTP {status}', {
        status: response.status,
        params: { status: response.status }
      });
    }

    const finalUrl = Park.url.response(this, response, target.href);
    if (response.body.length > 5 * 1024 * 1024) {
      throw Park.error('PARSE', 'Trang HentaiZ vượt quá giới hạn kích thước');
    }

    return {
      doc: Park.html.parse(response.body),
      html: response.body,
      url: finalUrl.href
    };
  },

  imageUrl(value) {
    try {
      const url = new URL(value, this.BASE);
      if (url.protocol !== 'https:' || url.hostname !== 'storage.haiten.org' || url.port) return '';
      return url.href;
    } catch (_) {
      return '';
    }
  },

  pickCover(node) {
    const img = node?.querySelector('img');
    if (!img) return '';

    const fromSrcset = value => {
      const candidates = String(value || '').split(',')
        .map(part => {
          const bits = part.trim().split(/\s+/);
          const url = bits[0] || '';
          const descriptor = bits[1] || '';
          const width = /^(\d+)w$/.exec(descriptor);
          const density = /^(\d+(?:\.\d+)?)x$/.exec(descriptor);
          return { url, score: width ? Number(width[1]) : density ? Number(density[1]) * 1000 : 0 };
        })
        .filter(item => item.url && !/^data:/i.test(item.url))
        .sort((a, b) => b.score - a.score);
      return candidates[0]?.url || '';
    };

    // HentaiZ renders cover images in <picture> with AVIF/WebP srcsets.
    const picture = img.parentElement;
    const sources = [...(picture?.querySelectorAll('source[srcset], source[data-srcset]') || [])];
    const preferred = sources.find(item => /image\/webp/i.test(item.getAttribute('type') || ''))
      || sources.find(item => /image\/avif/i.test(item.getAttribute('type') || ''))
      || sources[0];
    const candidates = [
      fromSrcset(preferred?.getAttribute('srcset') || preferred?.getAttribute('data-srcset')),
      fromSrcset(img.getAttribute('data-srcset') || img.getAttribute('srcset')),
      img.getAttribute('data-src'),
      img.getAttribute('data-lazy-src'),
      img.getAttribute('data-original'),
      img.getAttribute('src')
    ];

    for (const candidate of candidates) {
      if (!candidate || /^data:/i.test(candidate)) continue;
      const url = this.imageUrl(candidate);
      if (url) return url;
    }
    return '';
  },

  idFromLink(anchor, baseUrl) {
    const href = anchor?.getAttribute('href') || '';
    let parsed;
    try { parsed = new URL(href, baseUrl || this.BASE); } catch (_) { return ''; }

    // Validate the canonical site host directly. The listing parser must not
    // discard valid absolute /watch/ links because of a runtime URL helper.
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== 'https:' || parsed.port || parsed.username || parsed.password
        || !(host === 'hentaiz2.com' || host.endsWith('.hentaiz2.com'))) return '';

    const match = /^\/watch\/([^/]+)\/?$/.exec(parsed.pathname);
    if (!match) return '';
    try { return decodeURIComponent(match[1]); } catch (_) { return match[1]; }
  },

  watchAnchors(doc) {
    // Iterate all anchors and validate their URLs in JS. This is more tolerant
    // of DOM selector implementations than relying on a substring selector.
    const anchors = [];
    for (const anchor of doc.querySelectorAll('a[href]')) {
      if (this.idFromLink(anchor, this.BASE)) anchors.push(anchor);
    }
    return anchors;
  },

  cards(doc) {
    const items = [];
    const seen = new Set();

    for (const anchor of this.watchAnchors(doc)) {
      const id = this.idFromLink(anchor, this.BASE);
      if (!id || seen.has(id)) continue;

      const image = anchor.querySelector('img');
      const title = image?.getAttribute('alt')?.trim()
        || Park.html.text(anchor.querySelector('h2,h3,h4,[class*="title"]'))
        || anchor.getAttribute('aria-label')?.replace(/^Xem\s+/i, '')
        || anchor.getAttribute('title')?.trim()
        || '';
      const cover = this.pickCover(anchor);
      const cardText = Park.html.text(anchor);
      const episode = /Tập\s*(\d+)/i.exec(cardText)?.[1] || '';

      seen.add(id);
      items.push({
        id,
        title: title || id.replace(/-\d+$/, '').replace(/-/g, ' '),
        cover,
        coverAspect: 16 / 9,
        subtitle: episode ? 'Tập ' + episode : ''
      });
    }
    return items;
  },

  async listing(path, request, allowEmpty) {
    const page = Math.max(1, Math.floor(Number(request.page) || 1));
    let target = request.cursor || path;
    if (!request.cursor && page > 1) {
      const url = new URL(target, this.BASE);
      url.searchParams.set('page', String(page));
      target = url.href;
    }

    const { doc, url } = await this.getPage(target);
    const items = this.cards(doc);
    if (!items.length && !allowEmpty) {
      throw Park.error('PARSE', 'HentaiZ đã tải trang nhưng không tìm thấy thẻ phim trong danh sách. Có thể cấu trúc HTML của trang đã thay đổi.');
    }

    let next = '';
    for (const anchor of doc.querySelectorAll('a[href]')) {
      const href = anchor.getAttribute('href') || '';
      const label = Park.html.text(anchor);
      let candidate;
      try { candidate = new URL(href, url); } catch (_) { continue; }
      if ((/next|tiếp|sau|›|»/i.test(label) || anchor.getAttribute('aria-label') === 'Next')
          && candidate.protocol === 'https:' && candidate.hostname === 'hentaiz2.com') {
        next = candidate.href;
        break;
      }
    }

    if (!next) {
      const currentUrl = new URL(url);
      const currentPage = Number(currentUrl.searchParams.get('page') || page);
      const hasNextPage = [...doc.querySelectorAll('a[href]')].some(anchor => {
        try {
          const candidate = new URL(anchor.getAttribute('href'), url);
          return candidate.hostname === 'hentaiz2.com'
            && candidate.searchParams.get('page') === String(currentPage + 1);
        } catch (_) {
          return false;
        }
      });
      if (hasNextPage) {
        currentUrl.searchParams.set('page', String(currentPage + 1));
        next = currentUrl.href;
      }
    }

    return {
      items,
      page,
      hasNext: !!next,
      cursor: next || undefined
    };
  },

  async feed(key, request) {
    const paths = {
      latest: '/browse',
      ranking: '/browse?sort=views_desc',
      '2d': '/browse/2d',
      '3d': '/browse/3d'
    };
    if (!paths[key]) throw Park.error('CONFIG', 'Danh mục HentaiZ không hợp lệ');
    return this.listing(paths[key], request || {}, false);
  },

  async search(request) {
    const keyword = String(request?.keyword || '').trim();
    if (!keyword) return { items: [], page: 1, hasNext: false };

    const url = new URL('/browse', this.BASE);
    url.searchParams.set('q', keyword);
    return this.listing(url.href, request || {}, true);
  },

  episodeBase(id) {
    return String(id || '').replace(/-\d+$/, '');
  },

  episodeList(doc, currentId, pageUrl, baseTitle) {
    const heading = [...doc.querySelectorAll('h3')]
      .find(node => Park.html.text(node).trim() === 'Các tập khác');
    const container = heading?.parentElement?.parentElement;
    if (!container) return [];

    const base = this.episodeBase(currentId);
    const found = new Map();
    for (const anchor of container.querySelectorAll('a[href]')) {
      const id = this.idFromLink(anchor, pageUrl);
      if (!id || this.episodeBase(id) !== base) continue;

      const episodeText = Park.html.text(anchor.querySelector('span')).trim();
      const number = /Tập\s*(\d+)/i.exec(episodeText)?.[1]
        || /-(\d+)$/.exec(id)?.[1]
        || '';
      const title = number ? 'Tập ' + number : (Park.html.text(anchor.querySelector('h4')) || baseTitle);
      found.set(id, { id, title, number: Number(number) || Number.MAX_SAFE_INTEGER });
    }

    if (!found.has(currentId)) {
      const number = /-(\d+)$/.exec(currentId)?.[1] || '';
      found.set(currentId, {
        id: currentId,
        title: number ? 'Tập ' + number : baseTitle,
        number: Number(number) || Number.MAX_SAFE_INTEGER
      });
    }

    return [...found.values()]
      .sort((a, b) => a.number - b.number)
      .map(({ id, title }) => ({ id, title }));
  },

  embeddedPlayer(doc, html) {
    let source = doc.querySelector('iframe[src*="x.haiten.org/watch"], [data-original-tag="iframe"][src*="x.haiten.org/watch"]')
      ?.getAttribute('src') || '';

    if (!source) {
      const match = /(?:src|data-src)=["'](https:\/\/x\.haiten\.org\/watch\?[^"']+)["']/i.exec(html || '');
      source = match?.[1] || '';
    }
    if (!source) return '';

    try {
      const url = new URL(source.replace(/&amp;/g, '&'), this.BASE);
      if (url.protocol !== 'https:' || url.hostname !== 'x.haiten.org' || url.port
          || url.pathname !== '/watch' || !this.siteUrl(url.href)) return '';
      return url.href;
    } catch (_) {
      return '';
    }
  },

  async detail(id) {
    id = this.validId(id);
    const { doc, html, url } = await this.getPage('/watch/' + encodeURIComponent(id));
    const heading = doc.querySelector('main h1, main h2, h1, h2');
    const headingText = heading ? Park.html.text(heading).trim() : '';
    const title = headingText.replace(/\s*[-–]\s*Tập\s*\d+\s*$/i, '').trim();
    if (!title) {
      throw Park.error('PARSE', 'Trang HentaiZ đã tải nhưng không tìm thấy tiêu đề phim');
    }

    const episodeAnchor = this.watchAnchors(doc)
      .find(anchor => this.idFromLink(anchor, url) === id);
    let cover = this.pickCover(episodeAnchor);
    if (!cover) {
      cover = this.imageUrl(doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || '');
    }
    if (!cover) cover = this.pickCover(doc.querySelector('main'));

    const descriptionLine = [...doc.querySelectorAll('main .text-muted-foreground')]
      .find(node => /lượt xem.*cập nhật/i.test(Park.html.text(node)));
    const descriptionNode = descriptionLine?.parentElement?.querySelector('p');
    const description = Park.html.text(descriptionNode)
      || doc.querySelector('meta[name="description"]')?.getAttribute('content')
      || '';

    const tags = [];
    const seenTags = new Set();
    for (const anchor of doc.querySelectorAll('a[href]')) {
      const href = anchor.getAttribute('href') || '';
      if (!href.includes('/genres/')) continue;
      const name = Park.html.text(anchor).trim();
      if (!name || seenTags.has(href)) continue;
      seenTags.add(href);
      tags.push({ name, keyword: name });
    }

    const chapters = this.episodeList(doc, id, url, title);
    const hasMultipleEpisodes = chapters.length > 1;
    return {
      id,
      title,
      cover,
      coverAspect: 16 / 9,
      url,
      description,
      tags: tags.length ? [{ namespace: 'genre', label: 'Thể loại', tags }] : [],
      chapters: hasMultipleEpisodes ? chapters : null,
      singleChapterId: hasMultipleEpisodes ? undefined : id
    };
  },

  async webVideo(id, episodeId) {
    id = this.validId(id);
    const selectedId = episodeId && episodeId !== '_' ? this.validId(episodeId) : id;
    if (this.episodeBase(selectedId) !== this.episodeBase(id)) {
      throw Park.error('NOT_FOUND', 'Tập phim không thuộc nội dung này');
    }

    const { doc, html } = await this.getPage('/watch/' + encodeURIComponent(selectedId));
    const embeddedUrl = this.embeddedPlayer(doc, html);
    if (!embeddedUrl) {
      throw Park.error('UNSUPPORTED', 'Trang này chưa cung cấp player nhúng khả dụng');
    }

    const playerUrl = new URL(embeddedUrl);
    playerUrl.searchParams.set('autoplay', '1');
    return {
      url: playerUrl.href,
      navigationDomains: ['x.haiten.org'],
      frameDomains: []
    };
  }
});
