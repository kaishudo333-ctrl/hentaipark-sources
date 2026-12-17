/* HentaiPark v2 — direct HTML video with web fallback. */
Park.register({
  key: 'hentaiz2', name: 'HentaiZ', version: '0.1.18', minAppVersion: '0.15.0',
  type: 'video', category: 'anime', color: '#8B75D7', language: 'vi',
  description: 'Hoạt hình 2D/3D: danh sách và thông tin phim',
  homepage: 'https://hentaiz2.com',
  domains: ['hentaiz2.com', 'haiten.org', 'media-v2.animez.top'],
  network: { mode: 'auto', origin: 'https://hentaiz2.com' },
  settings: [{ key: 'playback', type: 'select', label: 'Cách phát video', default: '480', options: [
    { value: '480', label: 'Ưu tiên 480p (tự đổi khi lỗi)' },
    { value: '720', label: '720p' },
    { value: 'all', label: 'Tất cả độ phân giải' },
    { value: 'web', label: 'Trình phát web' }
  ] }, {
    key: 'useWatchPage', type: 'switch', label: 'Dùng trang gốc khi phát web (có quảng cáo)', default: false
  }],
  media: { mode: 'native', scope: 'session', origin: 'https://hentaiz2.com' },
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
    if (!value) return '';
    try {
      const url = new URL(value, this.BASE);
      if (url.protocol !== 'https:' || !this.siteUrl(url.href) || url.port) return '';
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

  decodeHtml(value) {
    return String(value || '')
      .replace(/&nbsp;|&#160;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
      .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
  },

  htmlText(value) {
    return this.decodeHtml(String(value || '')
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')).trim();
  },

  attr(tag, name) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = new RegExp("(?:^|\\s)" + escaped + "\\s*=\\s*([\"'])([\\s\\S]*?)\\1", "i").exec(tag || '');
    return match ? this.decodeHtml(match[2]) : '';
  },

  adMarker(value) {
    return /(?:^|[\s_./-])(?:ads?|advert(?:isement|ising)?|sponsored|preroll|pre-roll|midroll|popunder|adslot|adserver|adbanner|vast)(?:$|[\s_./-])/i.test(value || '');
  },

  adNode(node) {
    for (let n = node; n && n.getAttribute; n = n.parentElement) {
      if (this.adMarker(n.getAttribute('class')) || this.adMarker(n.getAttribute('id')) ||
          n.getAttribute('data-ad-slot') || n.getAttribute('data-ad-client')) return true;
    }
    return false;
  },

  cardsFromHtml(html) {
    const items = [];
    const seen = new Set();
    // Parse the server-rendered anchor markup directly. This avoids relying on
    // selector support in the app's lightweight HTML parser.
    const markup = String(html || '').replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
    const anchors = markup.match(/<a\b[^>]*>[\s\S]*?<\/a\s*>/gi) || [];
    for (const anchor of anchors) {
      const tag = anchor.match(/^<a\b[^>]*>/i)?.[0] || anchor;
      if (['class', 'id', 'rel'].some(name => this.adMarker(this.attr(tag, name)))) continue;
      const href = this.attr(tag, 'href');
      const id = this.idFromLink({ getAttribute: name => name === 'href' ? href : '' }, this.BASE);
      if (!id || seen.has(id)) continue;

      const imgTag = anchor.match(/<img\b[^>]*>/i)?.[0] || '';
      const alt = this.attr(imgTag, 'alt');
      const heading = anchor.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]\s*>/i)?.[1] || '';
      const aria = this.attr(anchor.match(/^<a\b[^>]*>/i)?.[0] || anchor, 'aria-label').replace(/^Xem\s+/i, '');
      const title = alt.trim() || this.htmlText(heading) || aria.trim() || id.replace(/-\d+$/, '').replace(/-/g, ' ');

      let cover = '';
      const sourceTags = anchor.match(/<source\b[^>]*>/gi) || [];
      const orderedSources = sourceTags.sort((a, b) => {
        const at = this.attr(a, 'type');
        const bt = this.attr(b, 'type');
        return (/image\/webp/i.test(bt) ? 2 : /image\/avif/i.test(bt) ? 1 : 0)
          - (/image\/webp/i.test(at) ? 2 : /image\/avif/i.test(at) ? 1 : 0);
      });
      const imageTags = [...orderedSources, imgTag];
      for (const tag of imageTags) {
        const srcset = this.attr(tag, 'srcset') || this.attr(tag, 'data-srcset');
        const candidates = srcset ? srcset.split(',').map(part => { const bits = part.trim().split(/\s+/); const width = /^(\d+)w$/.exec(bits[1] || ''); return { url: bits[0], score: width ? Number(width[1]) : 0 }; }).sort((a, b) => b.score - a.score).map(item => item.url) : [];
        candidates.push(this.attr(tag, 'data-src'), this.attr(tag, 'data-lazy-src'), this.attr(tag, 'data-original'), this.attr(tag, 'src'));
        for (const candidate of candidates) {
          if (!candidate || /^data:/i.test(candidate)) continue;
          cover = this.imageUrl(candidate);
          if (cover) break;
        }
        if (cover) break;
      }

      const text = this.htmlText(anchor);
      const episode = /Tập\s*(\d+)/i.exec(text)?.[1] || '';
      seen.add(id);
      items.push({ id, title, cover, coverAspect: 16 / 9, subtitle: episode ? 'Tập ' + episode : '' });
    }
    return items;
  },

  async routeData(url, field, timeout = 30000) {
    // SvelteKit serializes each route as a table of indexed values.
    const endpoint = new URL(url);
    if (endpoint.origin !== this.BASE || !/^\/(?:browse(?:\/(?:2d|3d))?|watch\/[^/]+)\/?$/.test(endpoint.pathname)) return null;
    const path = endpoint.pathname.replace(/\/$/, '');
    const response = await this.http.get(this.BASE + path + '/__data.json' + endpoint.search, {
      timeout, headers: { Referer: url, Accept: 'application/json' }
    });
    Park.url.response(this, response, url);
    if (!response.ok || response.body.length > 5242880) return null;
    let payload;
    try { payload = JSON.parse(response.body); } catch (_) { return null; }
    if (!Array.isArray(payload?.nodes)) return null;
    for (const node of payload.nodes) {
      const table = node?.data;
      if (!Array.isArray(table)) continue;
      const read = i => Number.isInteger(i) && i >= 0 ? table[i] : undefined;
      const root = table[0];
      if (root && read(root[field])) return { read, root };
    }
    return null;
  },

  dataCover(read, row) {
    for (const image of [row.backdropImage, row.posterImage]) {
      const file = read(read(image)?.filePath);
      if (typeof file === 'string' && /^\/[^/]/.test(file)) return this.imageUrl('https://storage.haiten.org' + file);
    }
    return '';
  },

  async dataListing(url, page) {
      const route = await this.routeData(url, 'episodes');
      if (!route) return null;
      const { read, root } = route;
      const rows = read(root.episodes);
      if (!Array.isArray(rows)) return null;
      const endpoint = new URL(url);
      const items = [], seen = new Set();
      for (const index of rows) {
        const row = read(index);
        const id = read(row?.slug), title = read(row?.title);
        if (typeof id !== 'string' || !id || /[/?#]/.test(id) || id.includes('..') ||
            typeof title !== 'string' || !title.trim() || seen.has(id)) continue;
        const cover = this.dataCover(read, row);
        const episode = read(row.episodeNumber);
        items.push({ id, title, cover, coverAspect: 16 / 9, subtitle: episode ? 'Tập ' + episode : '' });
        seen.add(id);
      }
      if (!items.length && rows.length) return null;
      const current = Number(read(read(root.searchParams)?.page)) || page;
      const hasNext = current >= page && current < Number(read(root.totalPages));
      endpoint.searchParams.set('page', String(current + 1));
      return { items, page, hasNext, cursor: hasNext ? endpoint.href : undefined };
  },

  async listing(path, request, allowEmpty) {
    const page = Math.max(1, Math.floor(Number(request.page) || 1));
    let target = request.cursor || path;
    if (!request.cursor && page > 1) {
      const url = new URL(target, this.BASE);
      url.searchParams.set('page', String(page));
      target = url.href;
    }

    const { doc, html, url } = await this.getPage(target);
    const items = this.cardsFromHtml(html);
    if (!items.length) {
      const data = await this.dataListing(url, page);
      if (data && (data.items.length || allowEmpty)) return data;
    }
    if (!items.length && !allowEmpty) {
      throw Park.error('PARSE', 'HentaiZ đã tải trang nhưng không tìm thấy thẻ phim trong danh sách. Có thể cấu trúc HTML của trang đã thay đổi.');
    }

    let next = '';
    for (const anchor of doc.querySelectorAll('a[href]')) {
      const href = anchor.getAttribute('href') || '';
      const label = Park.html.text(anchor);
      let candidate;
      try { candidate = new URL(href, url); } catch (_) { continue; }
      if (candidate.href !== url && !this.idFromLink(anchor, url) && (anchor.getAttribute('rel') === 'next' || /next|tiếp|sau|›|»/i.test(label) || anchor.getAttribute('aria-label') === 'Next')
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

  async embeddedPlayer(url) {
    // The watch page loads the player on demand. Resolve it without running
    // the page's banner and overlay scripts in the playback WebView.
    const route = await this.routeData(url, 'episode', 5000);
    if (!route) return null;
    const { read, root } = route;
    const episode = read(root.episode);
    if (read(episode?.hasEmbed) !== true || read(episode.slug) !== decodeURIComponent(url.slice(url.lastIndexOf('/') + 1))) return null;
    const id = read(episode.id);
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return null;

    // SvelteKit remote queries use a base64url-encoded table of arguments.
    const args = JSON.stringify([['__skrao', 1], { episodeId: 2 }, id]);
    const payload = btoa(args).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const endpoint = this.BASE + '/_app/remote/1edhnia/getEpisodeEmbedUrl?payload=' + payload;
    const response = await this.http.get(endpoint, {
      timeout: 5000, followRedirects: false, headers: { Referer: url, Accept: 'application/json' }
    });
    if (!response.ok || response.body.length > 65536) return null;
    if (Park.url.response(this, response, endpoint).origin !== this.BASE) return null;
    const result = response.json();
    if (result?.type !== 'result' || typeof result.data !== 'string') return null;
    let table;
    try { table = JSON.parse(result.data); } catch (_) { return null; }
    if (!Array.isArray(table)) return null;
    const at = i => Number.isInteger(i) && i >= 0 ? table[i] : undefined;
    const data = at(table[0]?._);
    const raw = at(data?.embedUrl);
    if (typeof raw !== 'string' || !raw.startsWith('https://x.haiten.org/watch?')) return null;
    const player = Park.url.site(this, raw);
    const video = player?.searchParams.get('v');
    if (!video?.trim()) return null;
    return 'https://x.haiten.org/watch?v=' + encodeURIComponent(video) + '&shutup=1';
  },

  descriptionText(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    const text = Park.html.unescape(value);
    if (!/<[a-z][^>]*>/i.test(text)) return text.trim();
    const body = Park.html.parse('<body>' + text + '</body>').body;
    return Park.html.paragraphs(body).join('\n');
  },

  async detail(id) {
    id = this.validId(id);
    const { doc, html, url } = await this.getPage('/watch/' + encodeURIComponent(id));
    const heading = doc.querySelector('main h1, main h2, h1, h2');
    const headingText = heading ? Park.html.text(heading).trim() : '';
    let title = headingText.replace(/\s*[-–]\s*Tập\s*\d+\s*$/i, '').trim();
    let dataCover = '', dataDescription = '';
    if (/\bepisode:\{id:/.test(html)) {
      const route = await this.routeData(url, 'episode');
      if (route) {
        const { read, root } = route;
        const row = read(root.episode);
        if (read(row.slug) === id) {
          title = read(row.title) || title;
          dataCover = this.dataCover(read, row);
          dataDescription = read(row.description) || '';
        }
      }
    }
    if (!title) {
      throw Park.error('PARSE', 'Trang HentaiZ đã tải nhưng không tìm thấy tiêu đề phim');
    }

    const episodeAnchor = this.watchAnchors(doc)
      .find(anchor => this.idFromLink(anchor, url) === id);
    let cover = dataCover || this.pickCover(episodeAnchor);
    if (!cover) {
      cover = this.imageUrl(doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || '');
    }
    if (!cover) cover = this.pickCover(doc.querySelector('main'));

    const descriptionLine = [...doc.querySelectorAll('main .text-muted-foreground')]
      .find(node => /lượt xem.*cập nhật/i.test(Park.html.text(node)));
    const descriptionNode = descriptionLine?.parentElement?.querySelector('p');
    const description = this.descriptionText(dataDescription)
      || this.descriptionText(Park.html.text(descriptionNode))
      || this.descriptionText(doc.querySelector('meta[name="description"]')?.getAttribute('content'));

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

  episodeUrl(id, episodeId) {
    id = this.validId(id);
    const selectedId = episodeId && episodeId !== '_' ? this.validId(episodeId) : id;
    if (this.episodeBase(selectedId) !== this.episodeBase(id)) {
      throw Park.error('NOT_FOUND', 'Tập phim không thuộc nội dung này');
    }

    return this.BASE + '/watch/' + encodeURIComponent(selectedId);
  },

  async checkFragment(uri, base, headers, firstSegment) {
    const target = uri && Park.url.site(this, uri, base.href);
    if (!target || target.origin !== base.origin) return false;
    const result = await this.http.get(target.href, {
      mode: 'native', timeout: 6000, responseType: 'base64', followRedirects: false,
      headers: firstSegment ? { ...headers, Range: 'bytes=0-63' } : headers
    });
    if (result.status !== 200 && !(firstSegment && result.status === 206)) return false;
    if (!result.body || /^(?:text\/|application\/json)/i.test(result.headers?.['content-type'] || '')) return false;
    const box = atob(result.body.slice(0, 12)).slice(4, 8);
    return firstSegment ? ['styp', 'moof', 'sidx', 'emsg', 'prft', 'ftyp'].includes(box)
      : ['ftyp', 'moov'].includes(box);
  },

  async preparePlaylist(track) {
    // Match the native player. A browser-only success can hide a rejected stream.
    const response = await this.http.get(track.url, {
      mode: 'native', headers: track.headers, timeout: 10000
    });
    if (!response.ok) return null;
    const finalUrl = Park.url.response(this, response, track.url);
    if (finalUrl.origin !== new URL(track.url).origin) return null;
    const manifest = response.body.trim();
    if (!manifest.startsWith('#EXTM3U') || !manifest.includes('#EXTINF:') ||
        !manifest.includes('#EXT-X-ENDLIST') || manifest.length > 2097152) return null;
    // Fragmented MP4 requires a small initialization file before playback.
    const map = /^#EXT-X-MAP:([^\r\n]*)/m.exec(manifest);
    if (map && !map[1].includes('BYTERANGE=')) {
      const uri = /(?:^|,)\s*URI="([^"]+)"/.exec(map[1]);
      if (!await this.checkFragment(uri?.[1], finalUrl, track.headers, false)) return null;
      if (!manifest.includes('#EXT-X-BYTERANGE:') && !manifest.includes('#EXT-X-KEY:')) {
        const first = manifest.split(/\r?\n/).find(line => line.trim() && !line.trim().startsWith('#'));
        if (!await this.checkFragment(first?.trim(), finalUrl, track.headers, true)) return null;
      }
    }
    return { ...track, url: finalUrl.href, hls: { manifest, keys: {} } };
  },

  async videos(id, episodeId) {
    const url = this.episodeUrl(id, episodeId);
    const mode = this.config?.playback || '480';
    if (mode === 'web') throw Park.error('UNSUPPORTED', 'Đã chọn trình phát web');
    const tracks = [], seen = new Set();
    {
      const route = await this.routeData(url, 'livexPlayback');
      if (route) {
        const { read, root } = route;
        const playback = read(root.livexPlayback);
        const options = read(playback.options);
        const defaults = read(playback.renditions);
        const choices = [...(Array.isArray(options) ? options : []), defaults?.h264, defaults?.hevc];
        // Only use URLs supplied for this session. Prefer AVC for Android compatibility.
        for (const codec of ['h264', 'hevc']) {
          for (const index of choices) {
            const entry = read(index);
            if (!entry || read(entry.codec) !== codec) continue;
            const link = read(entry.playlistUrl);
            if (typeof link !== 'string' || !link.startsWith('https://')) continue;
            const target = Park.url.site(this, link, url);
            if (!target || target.hostname !== 'media-v2.animez.top' || target.port ||
                !/\.m3u8$/i.test(target.pathname) || seen.has(target.href)) continue;
            const quality = Number(read(entry.resolution)) || 0;
            seen.add(target.href);
            tracks.push({ url: target.href, quality, format: 'hls',
              label: (quality ? quality + 'p ' : '') + (codec === 'h264' ? 'H.264' : 'HEVC'),
              headers: { Origin: this.BASE, Referer: this.BASE + '/' } });
          }
          if (tracks.length) break;
        }
      }
    }
    if (tracks.length) {
      const limit = Number(mode) || 480;
      tracks.sort((a, b) => a.quality - b.quality);
      const ordered = [...tracks.filter(t => t.quality <= limit).reverse(), ...tracks.filter(t => t.quality > limit)];
      const ready = [];
      for (const track of ordered) {
        let prepared;
        try { prepared = await this.preparePlaylist(track); }
        catch (error) {
          if (!['HTTP', 'NETWORK', 'TIMEOUT'].includes(error.code)) throw error;
        }
        if (!prepared) continue;
        ready.push(prepared);
        if (mode !== 'all') break;
      }
      if (ready.length) return ready;
      // HentaiPark switches to webVideo only on UNSUPPORTED.
      throw Park.error('UNSUPPORTED', 'Không tải được luồng HLS. Chuyển sang trình phát web.');
    }
    const { doc } = await this.getPage(url);
    for (const node of doc.querySelectorAll('video[src], video source[src]')) {
      if (this.adNode(node)) continue;
      const target = Park.url.site(this, node.getAttribute('src'), url);
      if (!target || target.protocol !== 'https:' || seen.has(target.href) ||
          this.adMarker(target.pathname) || this.adMarker(target.hostname)) continue;
      const type = node.getAttribute('type') || '';
      const hls = /\.m3u8$/i.test(target.pathname) || /mpegurl/i.test(type);
      if (!hls && !/\.mp4$/i.test(target.pathname) && !/^video\/mp4\b/i.test(type)) continue;
      seen.add(target.href);
      tracks.push({
        url: target.href, quality: 0, label: node.getAttribute('label') || (hls ? 'HLS' : 'MP4'),
        format: hls ? 'hls' : 'mp4', headers: { Referer: url }
      });
    }
    if (!tracks.length) throw Park.error('UNSUPPORTED', 'Không có video trực tiếp');
    return tracks;
  },

  async webVideo(id, episodeId) {
    const url = this.episodeUrl(id, episodeId);
    const watchPage = { url, navigationDomains: ['hentaiz2.com'], frameDomains: ['x.haiten.org'] };
    if (this.config?.useWatchPage) return watchPage;
    try {
      const player = await this.embeddedPlayer(url);
      if (player) return { url: player, navigationDomains: ['x.haiten.org'], frameDomains: [] };
    } catch (error) {
      if (!['HTTP', 'NETWORK', 'TIMEOUT', 'PARSE'].includes(error.code)) throw error;
    }
    return watchPage;
  }
});

// 0.15.x appends __park_refresh even to prepared playlists. HentaiZ
// returns 404 for that URL. Register only the web player on old runtimes.
// API v2 exposes no app version. The built-in siteUserAgent setting and
// support for reusing prepared HLS on Android both shipped in 0.16.1.
if (!Park.manifest('hentaiz2').settings.some(setting => setting.key === 'siteUserAgent')) {
  delete Park.__pending.videos;
  Park.__pending.settings = Park.__pending.settings.filter(setting => setting.key !== 'playback');
}
