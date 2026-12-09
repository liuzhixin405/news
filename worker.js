/**
 * 寰球快讯 · Cloudflare Worker 版聚合后端（零依赖，可直接粘贴到 Workers 网页编辑器部署）
 * ------------------------------------------------------------------------------
 * 路由：
 *   GET /api/health           健康检查
 *   GET /api/categories       分类列表
 *   GET /api/news?cat=dev     某分类聚合结果（item.layout 为 image|text；无图时不返回 img）
 *   GET /api/article?url=...  正文提取（内置轻量抽取，无需 jsdom）
 *
 * /api/news 每项字段：title, link, desc, content, source, date, publishedAt,
 * hot(0-100 排序分), layout, img(仅当有图时)。
 *
 * 可选环境变量（Workers 设置 → 变量）：
 *   RSSHUB_BASE   自托管 RSSHub 地址，默认公共实例 https://rsshub.app
 *   SIXTY_BASE    60s 聚合 API，默认 https://60s.viki.moe/v2
 *   ALLOW_ORIGIN  允许跨域来源，默认 *（生产建议填你的 Pages 域名）
 */

const DEFAULTS = {
  RSSHUB_BASE: 'https://rsshub.app',
  SIXTY_BASE: 'https://60s.viki.moe/v2',
  ALLOW_ORIGIN: '*',
};
const CACHE_TTL = 5 * 60 * 1000;   // 列表缓存 5 分钟
const ART_TTL = 60 * 60 * 1000;    // 正文缓存 1 小时
const memCache = new Map();        // isolate 内存缓存

const PLATFORM = {
  '60s': '60秒读世界', weibo: '微博热搜', zhihu: '知乎热榜',
  toutiao: '今日头条', douyin: '抖音热点', baidu: '百度热搜',
  bilibili: 'B站热门',  jianshu: '简书热门',
};

function buildConfig(env) {
  const RSSHUB = (env.RSSHUB_BASE || DEFAULTS.RSSHUB_BASE).replace(/\/$/, '');
  const rh = (p) => `${RSSHUB}${p}${p.includes('?') ? '&' : '?'}mode=fulltext`;
  return {
    RSSHUB, rh,
    SIXTY: (env.SIXTY_BASE || DEFAULTS.SIXTY_BASE).replace(/\/$/, ''),
    ORIGIN: env.ALLOW_ORIGIN || DEFAULTS.ALLOW_ORIGIN,
    categories: [
      { id: 'dev',  name: '码农',   sixty: [], rss: [
        { source: '掘金·前端', url: rh('/juejin/category/frontend') },
        { source: '掘金·后端', url: rh('/juejin/category/backend') },
        { source: '少数派',    url: 'https://sspai.com/feed' },
        { source: '博客园',    url: 'https://feed.cnblogs.com/blog/sitehome/rss' },
        { source: 'V2EX',      url: 'https://www.v2ex.com/feed/tab/hot.xml' },
        { source: '开源中国',  url: rh('/oschina/news') },
        { source: '阮一峰周刊',url: rh('/ruanyifeng/weekly') },
        { source: 'IT之家',   url: 'https://www.ithome.com/rss/' },
        { source: 'InfoQ',    url: 'https://feed.infoq.com/' },
        { source: 'Solidot',  url: 'https://solidot.org/feed' },
        { source: 'GitHub Blog', url: 'https://github.blog/feed/' },
        { source: 'Smashing',  url: 'https://www.smashingmagazine.com/feed/' },
        { source: 'HackerNoon',url: 'https://hackernoon.com/feed' },
        { source: 'Cloudflare',url: 'https://blog.cloudflare.com/rss/' },
      ]},
      { id: 'tech', name: '科技IT', sixty: [], rss: [
        { source: '36氪',     url: rh('/36kr/hot-list') },
        { source: '少数派',   url: 'https://sspai.com/feed' },
        { source: 'IT之家',   url: 'https://www.ithome.com/rss/' },
        { source: '虎嗅',     url: rh('/huxiu/article') },
        { source: '极客公园', url: rh('/geekpark/breakingnews') },
        { source: '爱范儿',   url: 'https://www.ifanr.com/feed' },
        { source: '钛媒体',   url: rh('/tmtpost') },
        { source: '品玩',     url: rh('/pingwest') },
        { source: 'Linux中国',url: 'https://linux.cn/rss.xml' },
        { source: 'The Verge',url: 'https://www.theverge.com/rss/index.xml' },
        { source: 'Engadget', url: 'https://www.engadget.com/rss.xml' },
      ]},
      { id: 'world', name: '国际',   sixty: [], rss: [
        { source: 'BBC',        url: 'https://feeds.bbci.co.uk/news/rss.xml' },
        { source: 'Reuters',    url: 'https://www.reutersagency.com/feed/' },
        { source: 'Guardian',   url: 'https://www.theguardian.com/world/rss' },
        { source: 'NYT',        url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml' },
        { source: 'Hacker News',url: 'https://hnrss.org/frontpage' },
        { source: 'TechCrunch', url: 'https://techcrunch.com/feed/' },
        { source: 'Ars Technica',url: 'https://feeds.arstechnica.com/arstechnica/index' },
        { source: 'Wired',      url: 'https://www.wired.com/feed/rss' },
        { source: 'CNBC',       url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10001147' },
        { source: 'NPR',        url: 'https://feeds.npr.org/1001/rss.xml' },
        { source: 'BBC中文',    url: 'https://feeds.bbci.co.uk/zhongwen/simp/rss.xml' },
        { source: 'NYT中文',    url: 'https://cn.nytimes.com/rss/' },
      ]},
      { id: 'finance', name: '财经',   sixty: [], rss: [
        { source: '华尔街见闻', url: rh('/wallstreetcn/news/global') },
        { source: '财新网',   url: rh('/caixin/finance') },
        { source: 'FT中文网', url: rh('/ft/chinese') },
        { source: 'Bloomberg', url: 'https://www.bloomberg.com/feed/markets' },
        { source: 'CNBC',     url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10001147' },
        { source: 'MarketWatch',url: 'https://feeds.content.dowjones.io/public/rss/mw_topstories' },
        { source: 'FT',       url: 'https://www.ft.com/rss/home' },
      ]},
      // AI 分类：以国内中文 AI 媒体为主（每个源均已 curl 验证可出条目；RSSHub 的 36氪/掘金/机器之心 路由实测 403，故不采用）
      { id: 'ai', name: 'AI', sixty: [], rss: [
        { source: '量子位',    url: 'https://www.qbitai.com/feed' },
        { source: '新智元',    url: 'https://aiera.com.cn/feed/' },
        { source: '智东西',    url: 'https://www.zhidx.com/rss' },
        { source: '雷峰网',    url: 'https://www.leiphone.com/feed' },
        { source: '雷科技',    url: 'https://www.leikeji.com/rss' },
        { source: '极客公园',  url: 'https://www.geekpark.net/rss' },
        { source: 'InfoQ中文', url: 'https://www.infoq.cn/feed' },
      ]},
      { id: 'gaming', name: '游戏', sixty: [], rss: [
        { source: 'IGN',       url: 'https://www.ign.com/rss/articles/feed' },
        { source: 'Polygon',   url: 'https://www.polygon.com/rss/index.xml' },
        { source: 'Eurogamer', url: 'https://www.eurogamer.net/feed' },
        { source: 'GameSpot',  url: 'https://www.gamespot.com/feeds/mashup/' },
        { source: 'PC Gamer',  url: 'https://www.pcgamer.com/rss/' },
        { source: 'RPS',       url: 'https://www.rockpapershotgun.com/feed' },
      ]},
      { id: 'science', name: '科学', sixty: [], rss: [
        { source: 'Nature',        url: 'https://feeds.nature.com/nature/rss/current' },
        { source: 'New Scientist', url: 'https://www.newscientist.com/feed/home' },
        { source: 'LiveScience',   url: 'https://www.livescience.com/feeds/all' },
        { source: 'Space.com',     url: 'https://www.space.com/feeds/all' },
        { source: 'Phys.org',      url: 'https://phys.org/rss-feed/' },
      ]},
    ],
  };
}

/* ---------- 工具 ---------- */
const stripCDATA = (s) => (typeof s === 'string' ? s : '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
const decodeEntities = (s) => (typeof s === 'string' ? s : '')
  .replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>')
  .replace(/&quot;/gi, '"')
  .replace(/&#39;|&apos;/gi, "'")
  .replace(/&nbsp;/gi, ' ')
  .replace(/&mdash;/gi, '—')
  .replace(/&ndash;/gi, '–')
  .replace(/&hellip;/gi, '…')
  .replace(/&ldquo;|&rdquo;/gi, '"')
  .replace(/&lsquo;|&rsquo;/gi, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&amp;/gi, '&');
const stripTags = (s) => decodeEntities(stripCDATA(s)).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const sanitize = (h) => (typeof h === 'string' ? h : '')
  .replace(/<(script|style|iframe|object|embed|form|svg|math|template|noscript|frame|frameset|applet)\b[\s\S]*?<\/\1>/gi, '')
  .replace(/<(script|style|iframe|object|embed|form|svg|math|template|noscript|frame|frameset|applet|link|meta|base|input|button|textarea|select|option|source|track|canvas|video|audio)\b[^>]*\/?>/gi, '')
  .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  .replace(/\s(?:href|src|srcdoc)\s*=\s*(?:"\s*(?:javascript|data|vbscript)\s*:[^"]*"|'\s*(?:javascript|data|vbscript)\s*:[^']*'|(?:javascript|data|vbscript)\s*:[^\s>]+)/gi, '')
  .replace(/\sstyle\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
const toTs = (d) => {
  if (!d) return 0;
  const s = String(d).trim();
  if (/^\d{10}$/.test(s)) return Number(s) * 1000;   // 秒级时间戳
  if (/^\d{13}$/.test(s)) return Number(s);           // 毫秒级时间戳
  const iso = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(s) ? s.replace(/\s+/, 'T') : s;
  let t = new Date(iso).getTime();
  if (isNaN(t)) t = new Date(s).getTime();
  return isNaN(t) ? 0 : t;
};
const HOUR_MS = 3600000;
const IMG_EXT = /\.(?:jpe?g|png|gif|webp|avif|svg)(?:[?#]|$)/i;

function normalizeImageUrl(u) {
  if (typeof u !== 'string' || !u) return '';
  if (u.startsWith('//')) return 'https:' + u;
  return /^https?:\/\//i.test(u) ? u : '';
}

function extractImage(block, full) {
  const candidates = [];
  const re = /<(media:content|media:thumbnail|enclosure)\b([^>]*)>/gi;
  let m;
  while ((m = re.exec(block)) !== null) {
    const kind = m[1].toLowerCase();
    const attrs = m[2] || '';
    const url = /\b(?:url|href)=["']([^"']+)["']/i.exec(attrs) || /\b(?:url|href)=([^\s>]+)/i.exec(attrs);
    if (!url) continue;
    const type = /\btype=["']([^"']+)["']/i.exec(attrs);
    candidates.push({
      url: url[1],
      type: kind === 'media:thumbnail' ? 'image/*' : (type ? type[1] : ''),
    });
  }
  const itunes = /<itunes:image[^>]*\bhref=["']([^"']+)["']/i.exec(block);
  if (itunes) candidates.push({ url: itunes[1], type: 'image/*' });
  const img = /<img[^>]*\bsrc=["']([^"']+)["']/i.exec(full || block);
  if (img) candidates.push({ url: img[1], type: 'image/*' });
  const channel = /<image>[\s\S]*?<url>([\s\S]*?)<\/url>/i.exec(block);
  if (channel) candidates.push({ url: channel[1].trim(), type: 'image/*' });

  for (const c of candidates) {
    const type = (c.type || '').toLowerCase();
    if (type && !type.startsWith('image/')) continue; // 跳过音频/视频 enclosure
    const url = normalizeImageUrl(c.url);
    if (!url) continue;
    if (type.startsWith('image/') || IMG_EXT.test(url.split(/[?#]/)[0])) return url;
  }
  return '';
}

// RSS 没有真实热度值，用“新鲜度”代替：2 小时内约 50，24 小时衰减一半。
function recencyScore(ts) {
  if (!ts) return 0;
  const ageH = Math.max(0, Date.now() - ts) / HOUR_MS;
  return Math.round(50 * Math.pow(0.5, ageH / 24));
}

// 60s 热榜按批次最大值做对数归一化，映射到 50-100，天然排在 RSS(0-50) 之上。
function heatScore(value, max) {
  if (!value || !max) return 0;
  return Math.round(50 + 50 * Math.log10(1 + Math.max(0, value)) / Math.log10(1 + max));
}

// 排序后把原始分线性映射到 0-100，让列表第一名始终是 100，前端可直接当热度条用。
function normalizeHot(items) {
  if (!items.length) return;
  let min = Infinity; let max = -Infinity;
  for (const it of items) {
    if (it.hot < min) min = it.hot;
    if (it.hot > max) max = it.hot;
  }
  const range = max - min;
  for (const it of items) {
    it.hot = range > 0 ? Math.round(((it.hot - min) / range) * 100) : (max > 0 ? 100 : 0);
  }
}
// 同一来源连续出现时降权，避免 IT之家/MarketWatch 这类高频源刷满首屏。
const SOURCE_PENALTY = 6;

function tag(block, name) {
  const m = new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`, 'i').exec(block);
  return m ? m[1] : '';
}

async function fetchText(url, ms = 15000) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 NewsHub/CF' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.text();
  } finally { clearTimeout(id); }
}

/* ---------- RSS 解析（正则，零依赖） ---------- */
function parseRss(xml, source) {
  const blocks = xml.match(/<(item|entry)\b[\s\S]*?<\/\1>/gi) || [];
  return blocks.slice(0, 50).map((b) => {
    const title = stripTags(tag(b, 'title'));
    let link = stripTags(tag(b, 'link'));
    if (!link) { const m = /<link[^>]+href=["']([^"']+)["']/i.exec(b); if (m) link = m[1]; }
    const full = decodeEntities(stripCDATA(tag(b, 'content:encoded') || tag(b, 'content') || tag(b, 'description') || tag(b, 'summary')));
    const date = stripTags(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date'));
    const ts = toTs(date);
    const img = extractImage(b, full);
    const item = {
      title, link,
      desc: stripTags(full).slice(0, 120),
      content: sanitize(full),
      source,
      date,
      publishedAt: ts ? new Date(ts).toISOString() : '',
      hot: recencyScore(ts) + (img ? 8 : 0),
      layout: img ? 'image' : 'text',
    };
    if (img) item.img = img;
    return item;
  }).filter((i) => i.title && i.link);
}

/* ---------- 60s 平台 ---------- */
function parseHot(it) {
  if (typeof it.hot_value === 'number') return it.hot_value;
  const s = it.hot_value_desc || '';
  const m = /([\d.]+)\s*万/.exec(s);
  if (m) return Math.round(parseFloat(m[1]) * 10000);
  const n = parseFloat(s); return isNaN(n) ? 0 : n;
}
async function fetchSixty(platform, cfg) {
  try {
    const txt = await fetchText(`${cfg.SIXTY}/${platform}`);
    const j = JSON.parse(txt);
    const src = PLATFORM[platform] || platform;
    const data = j && j.data;
    if (platform === '60s' && data && Array.isArray(data.news)) {
      return data.news.map((t) => ({
        title: stripTags(t),
        link: '',
        desc: '',
        content: '',
        source: src,
        publishedAt: '',
        hot: 0,
        layout: 'text',
      })).filter((i) => i.title);
    }
    if (!Array.isArray(data)) return [];
    const raw = data.map((it) => {
      const img = normalizeImageUrl(it.cover || it.pic || '');
      const item = {
        title: stripTags(it.title),
        link: it.link || it.url || '',
        desc: stripTags(it.detail || it.desc || ''),
        content: '',
        source: src,
        publishedAt: '',
        hot: parseHot(it),
        layout: img ? 'image' : 'text',
      };
      if (img) item.img = img;
      return item;
    }).filter((i) => i.title);
    const max = raw.reduce((m, i) => Math.max(m, i.hot || 0), 0);
    return raw.map((i) => ({ ...i, hot: heatScore(i.hot, max) }));
  } catch (e) { return []; }
}
async function fetchFeed(feed) {
  try { return parseRss(await fetchText(feed.url), feed.source); } catch (e) { return []; }
}

/* ---------- 聚合 ---------- */
async function aggregate(cat, cfg, limit = 0) {
  const results = await Promise.all([
    ...cat.sixty.map((p) => fetchSixty(p, cfg)),
    ...cat.rss.map(fetchFeed),
  ]);
  const seenTitle = new Set(); const seenLink = new Set(); const items = [];
  for (const arr of results) for (const it of arr) {
    const tk = it.title.replace(/[\s\p{P}]/gu, '').toLowerCase();
    if (!tk || seenTitle.has(tk)) continue;
    let dup = false;
    if (it.link) {
      const lk = it.link.replace(/[?#].*$/, '').toLowerCase();
      if (lk && seenLink.has(lk)) dup = true;
      else if (lk) seenLink.add(lk);
    }
    if (dup) continue;
    seenTitle.add(tk); items.push(it);
  }
  items.sort((a, b) =>
    (b.hot - a.hot) ||
    (b.publishedAt || '').localeCompare(a.publishedAt || '') ||
    a.title.localeCompare(b.title));
  const seenSource = new Map();
  for (const it of items) {
    const n = seenSource.get(it.source) || 0;
    if (n) it.hot = Math.max(0, it.hot - n * SOURCE_PENALTY);
    seenSource.set(it.source, n + 1);
  }
  items.sort((a, b) =>
    (b.hot - a.hot) ||
    (b.publishedAt || '').localeCompare(a.publishedAt || '') ||
    a.title.localeCompare(b.title));
  normalizeHot(items);
  return limit > 0 ? items.slice(0, limit) : items;
}

/* ---------- 正文提取（轻量，无 jsdom） ---------- */
async function extractArticle(url) {
  const html = await fetchText(url, 15000);
  const titleM = /<title[^>]*>([^<]+)<\/title>/i.exec(html);
  const ogImg =
    /<meta[^>]+(?:property|name)=["']og:image["'][^>]*content=["']([^"']+)["']/i.exec(html) ||
    /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']og:image["']/i.exec(html);
  let body = '';
  const artM = /<article[\s\S]*?<\/article>/i.exec(html);
  if (artM && stripTags(artM[0]).length > 120) body = artM[0];
  else {
    const ps = html.match(/<(p|h2|h3|blockquote)[^>]*>[\s\S]*?<\/\1>/gi) || [];
    body = ps.filter((p) => stripTags(p).length > 24).slice(0, 60).join('\n');
  }
  body = sanitize(body).replace(/\s(class|style|id|data-[\w-]+)="[^"]*"/gi, '');
  if (stripTags(body).length < 80) throw new Error('too short');
  const image = ogImg ? normalizeImageUrl(ogImg[1]) : '';
  const result = { title: titleM ? stripTags(titleM[1]) : '', content: body, layout: image ? 'image' : 'text', url };
  if (image) result.image = image;
  return result;
}

/* ---------- HTTP ---------- */
function json(obj, cfg, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': cfg.ORIGIN,
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Cache-Control': 'public, max-age=120',
    },
  });
}

export default {
  async fetch(request, env) {
    const cfg = buildConfig(env);
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: { 'Access-Control-Allow-Origin': cfg.ORIGIN, 'Access-Control-Allow-Methods': 'GET, OPTIONS' } });
    }

    if (path === '/api/health') return json({ ok: true, time: new Date().toISOString() }, cfg);

    if (path === '/api/categories')
      return json(cfg.categories.map((c) => ({ id: c.id, name: c.name })), cfg);

    if (path === '/api/news') {
      const id = url.searchParams.get('cat') || cfg.categories[0].id;
      const force = url.searchParams.get('force') === '1';
      const limit = Math.min(parseInt(url.searchParams.get('limit') || '0', 10) || 0, 200);
      const cat = cfg.categories.find((c) => c.id === id);
      if (!cat) return json({ error: '未知分类' }, cfg, 404);
      const hit = memCache.get('news:' + id);
      if (hit && !force && Date.now() - hit.ts < CACHE_TTL) {
        const items = limit > 0 ? hit.data.items.slice(0, limit) : hit.data.items;
        return json({ ...hit.data, count: items.length, items }, cfg);
      }
      const full = await aggregate(cat, cfg, 0);
      const data = {
        cat: id,
        updated: new Date().toISOString(),
        sources: [...new Set(full.map((i) => i.source))],
        count: full.length,
        items: full,
      };
      if (full.length) memCache.set('news:' + id, { ts: Date.now(), data });
      const items = limit > 0 ? full.slice(0, limit) : full;
      return json({ ...data, count: items.length, items }, cfg);
    }

    if (path === '/api/article') {
      const target = url.searchParams.get('url');
      if (!target) return json({ error: '缺少 url' }, cfg, 400);
      const hit = memCache.get('art:' + target);
      if (hit && Date.now() - hit.ts < ART_TTL) return json(hit.data, cfg);
      try {
        const data = await extractArticle(target);
        memCache.set('art:' + target, { ts: Date.now(), data });
        return json(data, cfg);
      } catch (e) {
        return json({ error: '无法提取正文（热搜聚合页/JS渲染页/需登录）' }, cfg, 404);
      }
    }

    return json({ error: 'Not Found', routes: ['/api/health', '/api/categories', '/api/news?cat=dev', '/api/news?cat=world', '/api/news?cat=finance', '/api/news?cat=ai', '/api/news?cat=gaming', '/api/news?cat=science', '/api/article?url='] }, cfg, 404);
  },
};
