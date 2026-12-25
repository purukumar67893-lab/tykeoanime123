import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import * as cheerio from 'cheerio';
import dotenv from 'dotenv';
import {
  getProvidersStatus,
  resolveAuthorizedProviderSource,
  type VideoProviderType,
} from './server/videoProviders.ts';
import {
  buildAuthorizedServerPayload,
  deleteEpisodeSource,
  findEpisodeRecordBySlug,
  findSourceById,
  getAnimeRecord,
  getCatalogSummary,
  parseProviderPointerUrl,
  upsertAnimeRecord,
  upsertEpisodeRecord,
  upsertEpisodeSource,
  type AudioLanguage,
  type ServerSlot,
  type SubtitleType,
} from './server/catalogDb.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProd = process.env.NODE_ENV === 'production';
const isVercel = Boolean(process.env.VERCEL);
const PORT = Number(process.env.PORT) || 3000;
const GOGO_BASE = 'https://gogoanime.or.at';

const app = express();
app.use(express.json());

// In-memory cache for ultra-fast response & reduced source load
const cache = new Map<string, { data: any; expiry: number }>();
function getCached<T>(key: string): T | null {
  const cached = cache.get(key);
  if (!cached) return null;
  if (Date.now() > cached.expiry) {
    cache.delete(key);
    return null;
  }
  return cached.data as T;
}
function setCached(key: string, data: any, ttlSec: number = 300) {
  cache.set(key, { data, expiry: Date.now() + ttlSec * 1000 });
}

// Outbound fetch helper with AbortController timeout so requests never hang forever
async function fetchWithTimeout(
  targetUrl: string,
  options: RequestInit = {},
  timeoutMs = 10000
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(targetUrl, {
      ...options,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

// Request helper with headers
async function fetchHtml(targetUrl: string): Promise<string> {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Referer': GOGO_BASE,
  };

  const res = await fetchWithTimeout(targetUrl, { headers }, 12000);
  if (!res.ok) {
    const err: any = new Error(`Fetch failed with status ${res.status} for ${targetUrl}`);
    err.status = res.status;
    throw err;
  }
  return await res.text();
}

// Helper to extract clean slug from URL
function extractSlug(url: string, prefix = ''): string {
  if (!url) return '';
  const clean = url.replace(GOGO_BASE, '').replace(/^\/+|\/+$/g, '');
  if (prefix && clean.startsWith(prefix)) {
    return clean.slice(prefix.length).replace(/^\/+|\/+$/g, '');
  }
  return clean;
}

// Parse anime cards from .bsx elements
function parseAnimeCards($: cheerio.CheerioAPI, selector = '.bsx'): any[] {
  const items: any[] = [];
  $(selector).each((_, el) => {
    const a = $(el).find('a').first();
    const href = a.attr('href') || '';
    if (!href) return;

    const title = $(el).find('.tt h2').text().trim() || $(el).find('.tt').text().trim();
    const episode = $(el).find('.bt .epx').text().trim();
    const subType = $(el).find('.bt .sb').text().trim() || 'Sub';
    const type = $(el).find('.typez').text().trim() || 'TV';
    const image = $(el).find('img').attr('src') || $(el).find('img').attr('data-src') || '';
    const rating = $(el).find('.rating strong, .num').text().trim();

    const isEpisode = href.includes('-episode-') && !href.includes('/anime/');
    const slug = isEpisode ? extractSlug(href) : extractSlug(href, 'anime');

    items.push({
      title,
      slug,
      href,
      episode,
      subType,
      type,
      image,
      rating: rating || undefined,
      isEpisode,
    });
  });
  return items;
}

// 1. Recent episode updates
app.get('/api/anime/recent', async (req: Request, res: Response) => {
  try {
    const page = parseInt(req.query.page as string, 10) || 1;
    const cacheKey = `recent_page_${page}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const targetUrl = page > 1 ? `${GOGO_BASE}/page/${page}/` : `${GOGO_BASE}/`;
    const html = await fetchHtml(targetUrl);
    const $ = cheerio.load(html);

    const items = parseAnimeCards($, '.bsx');

    // Check pagination
    const hasNext = $('.hpage a.r, .pagination a.next, .pagination .next').length > 0;
    const result = { items, page, hasNext };
    setCached(cacheKey, result, 180); // cache for 3 mins
    return res.json(result);
  } catch (error: any) {
    console.error('Error fetching recent anime:', error.message);
    return res.status(500).json({ error: 'Failed to fetch recent episodes', message: error.message, items: [] });
  }
});

// 2. Popular anime series
app.get('/api/anime/popular', async (req: Request, res: Response) => {
  try {
    const page = parseInt(req.query.page as string, 10) || 1;
    const cacheKey = `popular_page_${page}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const targetUrl = `${GOGO_BASE}/anime/?page=${page}&order=popular`;
    const html = await fetchHtml(targetUrl);
    const $ = cheerio.load(html);

    const items = parseAnimeCards($, '.bsx');
    const hasNext = $('.hpage a.r, .pagination a.next').length > 0;
    const result = { items, page, hasNext };
    setCached(cacheKey, result, 600); // 10 mins cache
    return res.json(result);
  } catch (error: any) {
    console.error('Error fetching popular anime:', error.message);
    return res.status(500).json({ error: 'Failed to fetch popular anime', message: error.message, items: [] });
  }
});

// 3. Directory / Catalog with multi-filters
app.get('/api/anime/directory', async (req: Request, res: Response) => {
  try {
    const page = parseInt(req.query.page as string, 10) || 1;
    const order = (req.query.order as string) || 'popular'; // popular, update, latest, rating, title, titlereverse
    const status = (req.query.status as string) || ''; // ongoing, completed, upcoming, hiatus
    const type = (req.query.type as string) || ''; // tv, movie, ova, special, ona, bd
    const sub = (req.query.sub as string) || ''; // sub, dub, raw
    const genre = (req.query.genre as string) || '';

    const cacheKey = `dir_${page}_${order}_${status}_${type}_${sub}_${genre}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const params = new URLSearchParams();
    if (page > 1) params.append('page', page.toString());
    if (order) params.append('order', order);
    if (status) params.append('status', status);
    if (type) params.append('type', type);
    if (sub) params.append('sub', sub);
    if (genre) params.append('genre[]', genre);

    const targetUrl = `${GOGO_BASE}/anime/?${params.toString()}`;
    const html = await fetchHtml(targetUrl);
    const $ = cheerio.load(html);

    const items = parseAnimeCards($, '.bsx');
    const hasNext = $('.hpage a.r, .pagination a.next').length > 0;

    const result = { items, page, hasNext, filters: { order, status, type, sub, genre } };
    setCached(cacheKey, result, 300);
    return res.json(result);
  } catch (error: any) {
    console.error('Error fetching directory:', error.message);
    return res.status(500).json({ error: 'Failed to fetch directory', message: error.message, items: [] });
  }
});

// 4. Search anime
app.get('/api/anime/search', async (req: Request, res: Response) => {
  try {
    const q = (req.query.q as string || '').trim();
    const page = parseInt(req.query.page as string, 10) || 1;
    if (!q) {
      return res.json({ items: [], page: 1, hasNext: false });
    }

    const cacheKey = `search_${q.toLowerCase()}_${page}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const targetUrl = page > 1 
      ? `${GOGO_BASE}/page/${page}/?s=${encodeURIComponent(q)}`
      : `${GOGO_BASE}/?s=${encodeURIComponent(q)}`;

    const html = await fetchHtml(targetUrl);
    const $ = cheerio.load(html);

    const items = parseAnimeCards($, '.bsx');
    const hasNext = $('.hpage a.r, .pagination a.next').length > 0;

    const result = { items, page, query: q, hasNext };
    setCached(cacheKey, result, 300);
    return res.json(result);
  } catch (error: any) {
    console.error('Error searching anime:', error.message);
    return res.status(500).json({ error: 'Failed to search anime', message: error.message, items: [] });
  }
});

// 5. Anime series details & full episode list
app.get('/api/anime/details', async (req: Request, res: Response) => {
  try {
    let slug = (req.query.slug as string || '').trim();
    const url = (req.query.url as string || '').trim();

    if (!slug && !url) {
      return res.status(400).json({ error: 'slug or url required' });
    }

    let targetUrl = '';
    if (url && url.startsWith('http')) {
      targetUrl = url;
      slug = extractSlug(url, 'anime');
    } else {
      // Clean slug
      slug = slug.replace(/^\/+|\/+$/g, '').replace(/^anime\//, '');
      targetUrl = `${GOGO_BASE}/anime/${slug}/`;
    }

    // Check authorized catalog database first (supports multi-season, complete episode lists)
    const catalogAnime = getAnimeRecord(slug);
    if (catalogAnime) {
      const sortedSeasons = [...catalogAnime.seasons].sort(
        (a, b) => a.seasonNumber - b.seasonNumber
      );
      const allEpisodes = sortedSeasons.flatMap((season) =>
        [...season.episodes]
          .sort((a, b) => {
            const na = parseFloat(a.episodeNumber);
            const nb = parseFloat(b.episodeNumber);
            if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
            return a.slug.localeCompare(b.slug);
          })
          .map((ep) => ({
            number: ep.episodeNumber,
            title: ep.title,
            date: ep.date,
            sub: ep.sources.some((s) => s.enabled && s.audioLanguage === 'dub')
              ? 'Sub/Dub'
              : 'Sub',
            href: `/${ep.slug}/`,
            slug: ep.slug,
            seasonNumber: season.seasonNumber,
          }))
      );
      return res.json({
        title: catalogAnime.title,
        slug: catalogAnime.slug,
        href: `/anime/${catalogAnime.slug}/`,
        poster: catalogAnime.poster || '',
        synopsis: catalogAnime.synopsis || '',
        genres: catalogAnime.genres || [],
        status: catalogAnime.status || 'Unknown',
        studio: catalogAnime.studio || 'Unknown',
        released: catalogAnime.released || 'Unknown',
        type: catalogAnime.type || 'TV',
        duration: catalogAnime.duration || '24 min',
        totalEpisodes: allEpisodes.length,
        seasons: sortedSeasons.map((s) => ({
          seasonNumber: s.seasonNumber,
          title: s.title,
          episodeCount: s.episodes.length,
        })),
        episodes: allEpisodes,
        sourceOrigin: 'authorized_provider',
      });
    }

    const cacheKey = `details_${slug}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const html = await fetchHtml(targetUrl);
    const $ = cheerio.load(html);

    const title = ($('h1.entry-title').text().trim() || $('title').text()).replace(/\s*[-–|]?\s*gogoanime(\.or\.at)?/gi, '').trim();
    const poster = $('.thumb img').attr('src') || $('.infox img').attr('src') || $('img.wp-post-image').attr('src') || '';
    const synopsis = $('.entry-content[itemprop="description"] p').text().trim() || $('.entry-content p').text().trim();
    
    // Rating
    const ratingText = $('.rating strong, .num').first().text().trim();
    const rating = ratingText.replace(/[^0-9.]/g, '') || undefined;

    // Genres
    const genres: string[] = [];
    $('.genxed a').each((_, el) => {
      const g = $(el).text().trim();
      if (g && !genres.includes(g)) genres.push(g);
    });

    // Metadata specs (Status, Studio, Season, Type, Released, etc.)
    const metadata: Record<string, string> = {};
    $('.spe span').each((_, el) => {
      const text = $(el).text();
      const parts = text.split(':');
      if (parts.length >= 2) {
        const key = parts[0].trim().toLowerCase();
        const value = parts.slice(1).join(':').trim();
        metadata[key] = value;
      }
    });

    // Episodes list (deduplicated, sorted ascending so all available episodes map accurately)
    const seenEpSlugs = new Set<string>();
    const episodes: any[] = [];
    $('.eplister ul li').each((_, el) => {
      const a = $(el).find('a');
      const href = (a.attr('href') || '').trim();
      const num = $(el).find('.epl-num').text().trim();
      const epTitle = $(el).find('.epl-title').text().trim();
      const date = $(el).find('.epl-date').text().trim();
      const sub = $(el).find('.epl-sub').text().trim() || (slug.includes('-dub') ? 'Dub' : 'Sub');
      const epSlug = extractSlug(href);

      if (href && epSlug && !seenEpSlugs.has(epSlug)) {
        seenEpSlugs.add(epSlug);
        episodes.push({
          number: num || epSlug.match(/-episode-(\d+(?:\.\d+)?)/i)?.[1] || String(episodes.length + 1),
          title: epTitle || `Episode ${num}`,
          date,
          sub,
          href,
          slug: epSlug,
        });
      }
    });

    episodes.sort((a, b) => {
      const na = parseFloat(a.number);
      const nb = parseFloat(b.number);
      if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
      return 0;
    });

    const result = {
      title,
      slug,
      href: targetUrl,
      poster,
      synopsis,
      rating,
      genres,
      status: metadata['status'] || 'Unknown',
      studio: metadata['studio'] || metadata['studios'] || 'Unknown',
      released: metadata['released'] || metadata['released on'] || metadata['season'] || 'Unknown',
      type: metadata['type'] || 'TV',
      duration: metadata['duration'] || '24 min',
      season: metadata['season'] || undefined,
      totalEpisodes: episodes.length,
      episodes,
    };

    setCached(cacheKey, result, 600); // 10 min cache
    return res.json(result);
  } catch (error: any) {
    console.error('Error fetching anime details:', error.message);
    const status = error?.status === 404 ? 404 : error?.name === 'AbortError' ? 504 : 500;
    return res.status(status).json({
      error: status === 404 ? 'Anime not found' : status === 504 ? 'Request timed out while loading anime details' : 'Failed to fetch anime details',
      message: error.message,
    });
  }
});

// 6. Episode details & stream servers
app.get('/api/anime/episode', async (req: Request, res: Response) => {
  try {
    let slug = (req.query.slug as string || '').trim();
    const url = (req.query.url as string || '').trim();

    if (!slug && !url) {
      return res.status(400).json({ error: 'slug or url required' });
    }

    let targetUrl = '';
    if (url && url.startsWith('http')) {
      targetUrl = url;
      slug = extractSlug(url);
    } else {
      slug = slug.replace(/^\/+|\/+$/g, '');
      targetUrl = `${GOGO_BASE}/${slug}/`;
    }

    // Check authorized catalog database first (Anime -> Seasons -> Episodes -> Omega/Moon/SUB/DUB/HARDSUB)
    const catalogLookup = findEpisodeRecordBySlug(slug);
    if (catalogLookup && catalogLookup.episode.sources.some((s) => s.enabled)) {
      return res.json(buildAuthorizedServerPayload(catalogLookup));
    }

    const cacheKey = `ep_${slug}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const html = await fetchHtml(targetUrl);
    const $ = cheerio.load(html);

    const title = ($('h1.entry-title').text().trim() || $('title').text()).replace(/\s*[-–|]?\s*gogoanime(\.or\.at)?/gi, '').trim();

    const normalizeEmbedUrl = (rawUrl: string): string => {
      let cleaned = rawUrl.trim().replace(/&amp;/g, '&');
      if (cleaned.startsWith('//')) {
        cleaned = `https:${cleaned}`;
      }
      return cleaned;
    };

    const rawDefaultEmbed = $('#pembed iframe').attr('src') || '';
    const defaultEmbed = rawDefaultEmbed ? normalizeEmbedUrl(rawDefaultEmbed) : '';

    // Extract native sources from https://gogoanime.or.at/
    const rawServers: { name: string; url: string }[] = [];
    $('select.mirror option').each((_, opt) => {
      const val = $(opt).attr('value');
      const name = $(opt).text().trim();
      if (!val) return;
      try {
        const decoded = Buffer.from(val, 'base64').toString('utf-8');
        const match = decoded.match(/src=["']([^"']+)["']/i);
        if (match && match[1]) {
          const embedUrl = normalizeEmbedUrl(match[1]);
          if (embedUrl) {
            rawServers.push({ name: name || `Server ${rawServers.length + 1}`, url: embedUrl });
          }
        }
      } catch {
        // ignore invalid base64 option
      }
    });

    // Extract MAL ID, episode number, and dub status from gogoanime.or.at HTML
    const malMatch =
      html.match(/var\s+malId\s*=\s*['"](\d+)['"]/i) ||
      html.match(/mal_id[=:]\s*['"]?(\d+)['"]?/i) ||
      defaultEmbed.match(/mal_id=(\d+)/i);
    const malId = malMatch?.[1] || '';

    const epMatch =
      html.match(/var\s+ep\s*=\s*['"](\d+(?:\.\d+)?)['"]/i) ||
      slug.match(/-episode-(\d+(?:\.\d+)?)/i) ||
      title.match(/Episode\s+(\d+(?:\.\d+)?)/i) ||
      defaultEmbed.match(/ep=(\d+)/i);
    const epNum = epMatch?.[1] || '1';

    const isDub =
      slug.includes('-dub-') ||
      slug.endsWith('-dub') ||
      title.toLowerCase().includes('(dub)') ||
      defaultEmbed.includes('category=dub');
    const category = isDub ? 'dub' : 'sub';

    // Classify GogoAnime's native sources
    const gogoPrimary =
      (defaultEmbed.includes('newplayer.php') && !defaultEmbed.includes('type=hd-2') ? defaultEmbed : '') ||
      rawServers.find((s) => s.url.includes('newplayer.php') && !s.url.includes('type=hd-2'))?.url ||
      '';
    const gogoHd2 =
      rawServers.find((s) => s.url.includes('type=hd-2'))?.url || '';
    const gogoAnimeId =
      rawServers.find((s) => s.url.includes('newplayer.php?anime-id='))?.url || '';
    const nativeVidmoly =
      (defaultEmbed.includes('vidmoly') ? defaultEmbed : '') ||
      rawServers.find((s) => s.name.toLowerCase().includes('omega') || s.url.includes('vidmoly'))?.url ||
      '';
    const nativeVidstreaming =
      rawServers.find((s) => s.name.toLowerCase().includes('vidstreaming') || s.url.includes('player.php?m3u8='))?.url ||
      '';
    const nativeMoonEmbed =
      rawServers.find(
        (s) =>
          s.name.toLowerCase().includes('moon') ||
          s.url.includes('bysesayeveum') ||
          s.url.includes('filemoon')
      )?.url || '';
    const gogoMalFallback = malId
      ? `https://gogoanime.me.uk/newplayer.php?mal_id=${malId}&ep=${epNum}&category=${category}`
      : '';

    // 1. Omega Server
    const omegaUrl =
      gogoPrimary || gogoMalFallback || gogoAnimeId || nativeVidmoly || nativeVidstreaming || defaultEmbed;
    const omegaFallback =
      [gogoPrimary, gogoMalFallback, gogoHd2, gogoAnimeId, nativeVidmoly, defaultEmbed].find(
        (u) => u && u !== omegaUrl
      ) || '';

    // 2. Moon Server (Independent mirror with automatic verified fallback)
    let moonUrl = '';
    if (nativeVidmoly && nativeVidmoly !== omegaUrl) {
      moonUrl = nativeVidmoly;
    } else if (gogoHd2 && gogoHd2 !== omegaUrl) {
      moonUrl = gogoHd2;
    } else if (gogoAnimeId && gogoAnimeId !== omegaUrl) {
      moonUrl = gogoAnimeId;
    } else if (nativeVidstreaming && nativeVidstreaming !== omegaUrl && !nativeVidstreaming.includes('lightningflash')) {
      moonUrl = nativeVidstreaming;
    } else if (nativeMoonEmbed && nativeMoonEmbed !== omegaUrl) {
      moonUrl = nativeMoonEmbed;
    } else if (gogoMalFallback && gogoMalFallback !== omegaUrl) {
      moonUrl = gogoMalFallback;
    } else if (omegaUrl) {
      moonUrl = omegaUrl;
    }
    const moonFallback = omegaUrl && omegaUrl !== moonUrl ? omegaUrl : gogoMalFallback || '';

    // Helper to collect unique mirrors from an episode HTML page (skips known-401 s3taku)
    const collectMirrors = (pageHtml: string) => {
      const $$ = cheerio.load(pageHtml);
      const list: { name: string; url: string }[] = [];
      const seen = new Set<string>();
      const push = (name: string, raw: string) => {
        if (!raw) return;
        const clean = normalizeEmbedUrl(raw);
        if (!clean || !isSafeExternalUrl(clean) || seen.has(clean)) return;
        if (clean.includes('s3taku.com')) return;
        seen.add(clean);
        list.push({ name: name || `Server ${list.length + 1}`, url: clean });
      };

      const def = $$('#pembed iframe').attr('src') || '';
      if (def) push('HD-1', def);

      $$('select.mirror option').each((_, opt) => {
        const val = $$(opt).attr('value');
        const label = $$(opt).text().trim();
        if (!val) return;
        try {
          const decoded = Buffer.from(val, 'base64').toString('utf-8');
          const match = decoded.match(/src=["']([^"']+)["']/i);
          if (match && match[1]) push(label, match[1]);
        } catch {
          // ignore invalid base64 option
        }
      });
      return list;
    };

    const currentMirrors = collectMirrors(html);

    // Check real counterpart audio page (sub <-> dub) with short timeout; never fabricate missing versions
    const counterpartSlug = isDub
      ? slug.replace(/-dub-episode-/i, '-episode-')
      : slug.replace(/-episode-/i, '-dub-episode-');
    let counterpartMirrors: { name: string; url: string }[] = [];
    let resolvedCounterpartSlug: string | undefined;

    if (counterpartSlug && counterpartSlug !== slug) {
      const cpCacheKey = `cp_mirrors_${counterpartSlug}`;
      const cachedCp = getCached<{ exists: boolean; mirrors: { name: string; url: string }[] }>(cpCacheKey);
      if (cachedCp) {
        if (cachedCp.exists) {
          counterpartMirrors = cachedCp.mirrors;
          resolvedCounterpartSlug = counterpartSlug;
        }
      } else {
        try {
          const cpRes = await fetchWithTimeout(
            `${GOGO_BASE}/${counterpartSlug}/`,
            {
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                Referer: GOGO_BASE,
              },
            },
            4000
          );
          if (cpRes.ok) {
            const cpHtml = await cpRes.text();
            const extracted = collectMirrors(cpHtml);
            const hasRealCounterpart = extracted.length > 0 && cpHtml.includes('pembed');
            setCached(cpCacheKey, { exists: hasRealCounterpart, mirrors: extracted }, 600);
            if (hasRealCounterpart) {
              counterpartMirrors = extracted;
              resolvedCounterpartSlug = counterpartSlug;
            }
          } else {
            setCached(cpCacheKey, { exists: false, mirrors: [] }, 600);
          }
        } catch {
          // counterpart check timed out or unavailable; skip gracefully
        }
      }
    }

    const toGroupItems = (
      mirrors: { name: string; url: string }[],
      cat: 'sub' | 'dub' | 'hardsub',
      epSlug: string,
      onlyDirect?: (u: string, n: string) => boolean
    ) => {
      const filtered = mirrors.filter((m) => {
        if (m.url.includes('bysesayeveum') || m.url.includes('filemoon')) return false;
        return onlyDirect ? onlyDirect(m.url, m.name) : true;
      });
      return filtered.map((m, idx) => ({
        id: `${cat}-${idx + 1}`,
        label: `Server ${idx + 1}`,
        name: m.name || `Server ${idx + 1}`,
        category: cat,
        url: m.url,
        episodeSlug: epSlug,
        isDistinct: true,
      }));
    };

    const isHardSubMirror = (u: string) =>
      u.includes('vidmoly') || u.includes('player.php?m3u8=');

    const subSourceMirrors = isDub ? counterpartMirrors : currentMirrors;
    const subSourceSlug = isDub ? (resolvedCounterpartSlug || slug) : slug;
    const dubSourceMirrors = isDub ? currentMirrors : counterpartMirrors;
    const dubSourceSlug = isDub ? slug : (resolvedCounterpartSlug || slug);

    const subGroup = toGroupItems(subSourceMirrors, 'sub', subSourceSlug, (u) => !isHardSubMirror(u));
    const dubGroup = toGroupItems(dubSourceMirrors, 'dub', dubSourceSlug, (u) => !isHardSubMirror(u));
    const hardSubGroup = toGroupItems(currentMirrors, 'hardsub', slug, (u) => isHardSubMirror(u));

    // Keep ONLY Omega Server and Moon Server in `servers` for backward compatibility
    const servers: {
      id: 'omega' | 'moon';
      name: string;
      url: string;
      fallbackUrl?: string;
      isDefault?: boolean;
      isDistinct: boolean;
    }[] = [];
    if (omegaUrl) {
      servers.push({
        id: 'omega',
        name: 'Omega Server',
        url: omegaUrl,
        ...(omegaFallback ? { fallbackUrl: omegaFallback } : {}),
        isDefault: true,
        isDistinct: true,
      });
    }
    if (moonUrl) {
      servers.push({
        id: 'moon',
        name: 'Moon Server',
        url: moonUrl,
        ...(moonFallback ? { fallbackUrl: moonFallback } : {}),
        isDistinct: !omegaUrl || moonUrl !== omegaUrl,
      });
    }

    // Navigation links
    const prevEpUrl = $('a[rel="prev"]').attr('href') || null;
    const nextEpUrl = $('a[rel="next"]').attr('href') || null;
    const allEpisodesUrl = $('.naveps .nvsc a').attr('href') || null;

    // Series title from breadcrumb or navigation
    const seriesTitle = $('.ts-breadcrumb li:nth-child(2) a').text().trim() ||
                        $('.naveps .nvsc a').attr('aria-label') ||
                        '';

    const seriesSlug = allEpisodesUrl ? extractSlug(allEpisodesUrl, 'anime') : '';

    const result = {
      title,
      slug,
      episodeId: slug,
      animeId: seriesSlug || undefined,
      episodeNumber: epNum,
      subType: category,
      ...(resolvedCounterpartSlug ? { counterpartSlug: resolvedCounterpartSlug } : {}),
      href: targetUrl,
      currentEmbed: omegaUrl || moonUrl || '',
      servers,
      serverGroups: {
        sub: subGroup,
        dub: dubGroup,
        hardSub: hardSubGroup,
      },
      prevEpisode: prevEpUrl ? { href: prevEpUrl, slug: extractSlug(prevEpUrl) } : null,
      nextEpisode: nextEpUrl ? { href: nextEpUrl, slug: extractSlug(nextEpUrl) } : null,
      series: allEpisodesUrl ? { href: allEpisodesUrl, slug: seriesSlug, title: seriesTitle } : null,
    };

    setCached(cacheKey, result, 600);
    return res.json(result);
  } catch (error: any) {
    console.error('Error fetching episode:', error.message);
    const status = error?.status === 404 ? 404 : error?.name === 'AbortError' ? 504 : 500;
    return res.status(status).json({
      error: status === 404 ? 'Episode not found' : status === 504 ? 'Request timed out while loading episode' : 'Failed to fetch episode details',
      message: error.message,
      servers: [],
    });
  }
});

// Helper: validate external HTTP(S) URLs to prevent SSRF against local/private networks
function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

// Decrypt MegaPlay encrypted source payload (AES-256-CBC) to direct ad-free HLS m3u8 URL
function decryptMegaPlayEnc(enc: string): { file: string } | null {
  try {
    const key = Buffer.alloc(32);
    Buffer.from('i?LMTAx0Q6,:}50U', 'utf8').copy(key);
    const iv = Buffer.alloc(16);
    Buffer.from("W0;27ToaUpl_P%'c", 'utf8').copy(iv);

    let b64 = String(enc).replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';

    const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(b64, 'base64')),
      decipher.final(),
    ]);
    const parsed = JSON.parse(decrypted.toString('utf8'));
    if (parsed && typeof parsed.file === 'string') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function buildHlsProxyUrl(targetUrl: string, referer: string): string {
  return `/api/proxy/hls?url=${encodeURIComponent(targetUrl)}&ref=${encodeURIComponent(referer)}`;
}

// Verify an HLS stream end-to-end: master playlist -> variant playlist -> first segment headers
async function verifyHlsPlayable(
  m3u8Url: string,
  referer: string,
  ua: string,
  timeoutMs = 4500
): Promise<{
  ok: boolean;
  stage: 'master' | 'playlist' | 'segment';
  status?: number;
  cdnHost?: string;
}> {
  let origin = '';
  try {
    origin = new URL(referer).origin;
  } catch {
    return { ok: false, stage: 'master' };
  }
  const reqHeaders = {
    'User-Agent': ua,
    Referer: `${origin}/`,
    Origin: origin,
    Accept: '*/*',
  };

  const firstMediaLine = (text: string, baseUrl: string): string | null => {
    const lines = text.split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      try {
        return new URL(line, baseUrl).toString();
      } catch {
        continue;
      }
    }
    return null;
  };

  try {
    const masterRes = await fetchWithTimeout(m3u8Url, { headers: reqHeaders }, timeoutMs);
    if (!masterRes.ok) {
      return { ok: false, stage: 'master', status: masterRes.status, cdnHost: new URL(m3u8Url).host };
    }
    const masterText = (await masterRes.text()).trimStart();
    if (!masterText.startsWith('#EXTM3U')) {
      return { ok: false, stage: 'master', status: masterRes.status, cdnHost: new URL(m3u8Url).host };
    }

    const nextUrl = firstMediaLine(masterText, m3u8Url);
    if (!nextUrl || !isSafeExternalUrl(nextUrl)) {
      return { ok: false, stage: 'master', status: masterRes.status, cdnHost: new URL(m3u8Url).host };
    }

    let segmentUrl = nextUrl;
    const isVariantPlaylist =
      masterText.includes('#EXT-X-STREAM-INF') || nextUrl.toLowerCase().split('?')[0].endsWith('.m3u8');

    if (isVariantPlaylist) {
      const childRes = await fetchWithTimeout(nextUrl, { headers: reqHeaders }, timeoutMs);
      if (!childRes.ok) {
        return { ok: false, stage: 'playlist', status: childRes.status, cdnHost: new URL(nextUrl).host };
      }
      const childText = (await childRes.text()).trimStart();
      if (!childText.startsWith('#EXTM3U')) {
        return { ok: false, stage: 'playlist', status: childRes.status, cdnHost: new URL(nextUrl).host };
      }
      const seg = firstMediaLine(childText, nextUrl);
      if (!seg || !isSafeExternalUrl(seg)) {
        return { ok: false, stage: 'playlist', status: childRes.status, cdnHost: new URL(nextUrl).host };
      }
      segmentUrl = seg;
    }

    // Probe the first media segment headers (abort body immediately after status arrives)
    const segController = new AbortController();
    const segTimeout = setTimeout(() => segController.abort(), timeoutMs);
    try {
      const segRes = await fetch(segmentUrl, {
        headers: reqHeaders,
        signal: segController.signal,
      });
      const ok = segRes.ok || segRes.status === 206;
      const cdnHost = new URL(segmentUrl).host;
      segController.abort();
      return { ok, stage: 'segment', status: segRes.status, cdnHost };
    } finally {
      clearTimeout(segTimeout);
    }
  } catch {
    return { ok: false, stage: 'master' };
  }
}

// Keep lightweight alias for master-only checks
async function verifyM3u8Reachable(
  m3u8Url: string,
  referer: string,
  ua: string,
  timeoutMs = 4000
): Promise<{ ok: boolean; status?: number }> {
  const res = await verifyHlsPlayable(m3u8Url, referer, ua, timeoutMs);
  return { ok: res.ok, status: res.status };
}

type StreamResolveResult =
  | { ok: true; stream: any }
  | { ok: false; status: number; code: string; error: string };

async function resolveSingleStream(rawUrl: string, ua: string): Promise<StreamResolveResult> {
  if (!rawUrl || !isSafeExternalUrl(rawUrl)) {
    return { ok: false, status: 400, code: 'INVALID_URL', error: 'Invalid server stream URL.' };
  }

  // Case 0: Direct MP4 or direct HLS (.m3u8) URL
  const lowerRaw = rawUrl.toLowerCase().split('?')[0];
  if (lowerRaw.endsWith('.mp4')) {
    return {
      ok: true,
      stream: {
        type: 'mp4' as const,
        videoUrl: rawUrl,
        streamMode: 'direct' as const,
        tracks: [],
      },
    };
  }
  if (lowerRaw.endsWith('.m3u8')) {
    const ref = `${new URL(rawUrl).origin}/`;
    const check = await verifyM3u8Reachable(rawUrl, ref, ua);
    const proxyUrl = buildHlsProxyUrl(rawUrl, ref);
    return {
      ok: true,
      stream: {
        type: 'hls' as const,
        hlsUrl: check.ok ? proxyUrl : rawUrl,
        ...(check.ok ? { fallbackHlsUrl: rawUrl } : {}),
        streamMode: check.ok ? ('proxy' as const) : ('direct' as const),
        proxyReachable: check.ok,
        tracks: [],
      },
    };
  }

  // Case 1: Direct Vidstreaming player.php?m3u8=... -> always native HLS (never sandboxed iframe)
  if (rawUrl.includes('player.php') && rawUrl.includes('m3u8=')) {
    const parsed = new URL(rawUrl);
    const m3u8 = parsed.searchParams.get('m3u8') || '';
    const subtitle = parsed.searchParams.get('subtitle') || '';
    if (m3u8 && isSafeExternalUrl(m3u8)) {
      const ref = `${parsed.origin}/`;
      const check = await verifyM3u8Reachable(m3u8, ref, ua);
      const tracks =
        subtitle && isSafeExternalUrl(subtitle)
          ? [{ file: buildHlsProxyUrl(subtitle, ref), label: 'English', kind: 'captions', default: true }]
          : [];
      return {
        ok: true,
        stream: {
          type: 'hls' as const,
          hlsUrl: check.ok ? buildHlsProxyUrl(m3u8, ref) : m3u8,
          ...(check.ok ? { fallbackHlsUrl: m3u8 } : {}),
          streamMode: check.ok ? ('proxy' as const) : ('direct' as const),
          proxyReachable: check.ok,
          tracks,
        },
      };
    }
    return { ok: false, status: 502, code: 'NO_STREAM', error: 'No playable HLS source found on this mirror.' };
  }

  // Case 2: Vidmoly -> extract direct m3u8 and retry edge check once (never fall back to sandboxed iframe)
  if (rawUrl.includes('vidmoly')) {
    try {
      const vmRes = await fetchWithTimeout(
        rawUrl,
        { headers: { 'User-Agent': ua, Referer: `${GOGO_BASE}/` } },
        9000
      );
      if (!vmRes.ok) {
        return {
          ok: false,
          status: 502,
          code: 'UPSTREAM_ERROR',
          error: `Moon server mirror returned HTTP ${vmRes.status}.`,
        };
      }
      const vmHtml = await vmRes.text();
      const m3u8Match = vmHtml.match(/https?:\/\/[^"'\s\\]+\.m3u8[^"'\s\\]*/i);
      const mp4Match = vmHtml.match(/https?:\/\/[^"'\s\\]+\.mp4[^"'\s\\]*/i);
      const posterMatch = vmHtml.match(/image\s*:\s*["'](https?:\/\/[^"']+)["']/i);
      const ref = `${new URL(rawUrl).origin}/`;

      if (m3u8Match && m3u8Match[0] && isSafeExternalUrl(m3u8Match[0])) {
        let check = await verifyHlsPlayable(m3u8Match[0], ref, ua, 4500);
        if (!check.ok && check.stage === 'master' && check.status !== 403) {
          check = await verifyHlsPlayable(m3u8Match[0], ref, ua, 4500);
        }
        if (check.ok) {
          return {
            ok: true,
            stream: {
              type: 'hls' as const,
              hlsUrl: buildHlsProxyUrl(m3u8Match[0], ref),
              fallbackHlsUrl: m3u8Match[0],
              streamMode: 'proxy' as const,
              proxyReachable: true,
              verifiedPlayable: true,
              tracks: [],
              poster: posterMatch?.[1] || undefined,
            },
          };
        }
        const stageLabel =
          check.stage === 'segment'
            ? 'video segments were'
            : check.stage === 'playlist'
              ? 'variant playlist was'
              : 'stream playlist was';
        return {
          ok: false,
          status: 502,
          code: check.status === 403 ? 'CDN_FORBIDDEN' : 'CDN_UNREACHABLE',
          error: check.status
            ? `Moon Server ${stageLabel} rejected by ${check.cdnHost || 'the video host'} (HTTP ${check.status}).`
            : 'Moon Server stream playlist is temporarily unreachable.',
        };
      }

      if (mp4Match && mp4Match[0] && isSafeExternalUrl(mp4Match[0])) {
        return {
          ok: true,
          stream: {
            type: 'mp4' as const,
            videoUrl: mp4Match[0],
            streamMode: 'direct' as const,
            tracks: [],
            poster: posterMatch?.[1] || undefined,
          },
        };
      }

      return {
        ok: false,
        status: 502,
        code: 'NO_STREAM',
        error: 'No compatible HLS or MP4 video source was found on this mirror.',
      };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return { ok: false, status: 504, code: 'TIMEOUT', error: 'Server timed out while loading the video source.' };
      }
      return { ok: false, status: 502, code: 'NETWORK_ERROR', error: 'Could not reach the video mirror server.' };
    }
  }

  // Case 3: newplayer.php / megaplay.buzz -> unwrap & decrypt direct ad-free HLS + VTT subtitles (100% sandbox-free)
  if (rawUrl.includes('newplayer.php') || rawUrl.includes('megaplay.buzz')) {
    let playerUrl = rawUrl;
    let playerReferer = `${GOGO_BASE}/`;

    try {
      if (rawUrl.includes('newplayer.php')) {
        const npRes = await fetchWithTimeout(
          rawUrl,
          { headers: { 'User-Agent': ua, Referer: `${GOGO_BASE}/` } },
          8000
        );
        if (!npRes.ok) {
          return {
            ok: false,
            status: 502,
            code: 'UPSTREAM_ERROR',
            error: `Video server returned HTTP ${npRes.status}.`,
          };
        }
        const npHtml = await npRes.text();
        const innerMatch = npHtml.match(/<iframe[^>]*src=["']([^"']+)["']/i);
        if (!innerMatch || !innerMatch[1]) {
          return {
            ok: false,
            status: 502,
            code: 'NO_STREAM',
            error: 'No video player source was provided for this episode on this server.',
          };
        }
        playerUrl = innerMatch[1].replace(/&amp;/g, '&');
        playerReferer = `${new URL(rawUrl).origin}/`;
      }

      if (!isSafeExternalUrl(playerUrl)) {
        return { ok: false, status: 502, code: 'INVALID_URL', error: 'Mirror returned an invalid player URL.' };
      }

      if (!playerUrl.includes('megaplay.buzz')) {
        return {
          ok: false,
          status: 502,
          code: 'UNSUPPORTED_HOST',
          error: 'This server mirror is unavailable for direct playback on this episode.',
        };
      }

      const mpRes = await fetchWithTimeout(
        playerUrl,
        { headers: { 'User-Agent': ua, Referer: playerReferer } },
        8000
      );
      if (!mpRes.ok) {
        return {
          ok: false,
          status: 502,
          code: 'UPSTREAM_ERROR',
          error: `Video host returned HTTP ${mpRes.status}.`,
        };
      }
      const mpHtml = await mpRes.text();
      const dataIdMatch = mpHtml.match(/data-id=["'](\d+)["']/i);
      if (!dataIdMatch || !dataIdMatch[1]) {
        return {
          ok: false,
          status: 502,
          code: 'NO_STREAM',
          error: 'Video source ID could not be found for this episode.',
        };
      }

      const hostOrigin = new URL(playerUrl).origin;
      const sourcesRes = await fetchWithTimeout(
        `${hostOrigin}/stream/getSources?id=${encodeURIComponent(dataIdMatch[1])}`,
        {
          headers: {
            'User-Agent': ua,
            Referer: `${hostOrigin}/`,
            'X-Requested-With': 'XMLHttpRequest',
          },
        },
        8000
      );

      if (!sourcesRes.ok) {
        return {
          ok: false,
          status: 502,
          code: 'UPSTREAM_ERROR',
          error: `Stream source endpoint returned HTTP ${sourcesRes.status}.`,
        };
      }

      const data: any = await sourcesRes.json();
      let mediaUrl = '';
      if (data.enc) {
        const decrypted = decryptMegaPlayEnc(data.enc);
        if (decrypted?.file) mediaUrl = decrypted.file;
      } else if (Array.isArray(data.sources) && data.sources[0]?.file) {
        mediaUrl = data.sources[0].file;
      } else if (data.sources?.file) {
        mediaUrl = data.sources.file;
      }

      if (!mediaUrl || !isSafeExternalUrl(mediaUrl)) {
        return {
          ok: false,
          status: 502,
          code: 'NO_STREAM',
          error: 'Video server did not return a playable media URL.',
        };
      }

      const ref = `${hostOrigin}/`;
      const poster = typeof data.image === 'string' ? data.image : undefined;
      const tracks = Array.isArray(data.tracks)
        ? data.tracks
            .filter(
              (t: any) =>
                t &&
                typeof t.file === 'string' &&
                t.kind !== 'thumbnails' &&
                isSafeExternalUrl(t.file)
            )
            .map((t: any) => ({
              file: buildHlsProxyUrl(t.file, ref),
              label: t.label || 'Subtitle',
              kind: t.kind || 'captions',
              default: Boolean(t.default),
            }))
        : [];

      if (mediaUrl.toLowerCase().split('?')[0].endsWith('.mp4')) {
        return {
          ok: true,
          stream: {
            type: 'mp4' as const,
            videoUrl: mediaUrl,
            streamMode: 'direct' as const,
            tracks,
            intro: data.intro || null,
            outro: data.outro || null,
            poster,
          },
        };
      }

      const proxyUrl = buildHlsProxyUrl(mediaUrl, ref);
      // Verify whether server proxy can fetch the full HLS chain (master -> playlist -> segment);
      // if blocked by upstream CDN (e.g. HTTP 403), return the direct ACAO:* m3u8 URL without advertising a broken proxy fallback.
      const check = await verifyHlsPlayable(mediaUrl, ref, ua, 4000);

      return {
        ok: true,
        stream: {
          type: 'hls' as const,
          hlsUrl: check.ok ? proxyUrl : mediaUrl,
          ...(check.ok ? { fallbackHlsUrl: mediaUrl } : {}),
          streamMode: check.ok ? ('proxy' as const) : ('direct' as const),
          proxyReachable: check.ok,
          verifiedPlayable: check.ok,
          ...(check.status && !check.ok ? { upstreamStatus: check.status } : {}),
          tracks,
          intro: data.intro || null,
          outro: data.outro || null,
          poster,
        },
      };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return { ok: false, status: 504, code: 'TIMEOUT', error: 'Server timed out while resolving the video stream.' };
      }
      return { ok: false, status: 502, code: 'NETWORK_ERROR', error: 'Network error while connecting to the video server.' };
    }
  }

  return {
    ok: false,
    status: 502,
    code: 'UNSUPPORTED_HOST',
    error: 'This server mirror format is not supported for direct playback.',
  };
}

// 6b. Resolve server URL (authorized provider asset OR direct HTTPS URL)
app.get('/api/anime/stream', async (req: Request, res: Response) => {
  const rawUrl = ((req.query.url as string) || '').trim();
  const queryEpSlug = ((req.query.episodeSlug as string) || '').trim();
  const querySourceId = ((req.query.sourceId as string) || '').trim();
  const fallbackUrl = ((req.query.fallback as string) || '').trim();
  const allowFallback = req.query.allowFallback === 'true';
  const skipCache = req.query.fresh === 'true';

  // Authorized provider pointer resolution (supports fresh signed URL regeneration on retry)
  const pointer =
    parseProviderPointerUrl(rawUrl) ||
    (queryEpSlug && querySourceId
      ? { episodeSlug: queryEpSlug, sourceId: querySourceId }
      : null);

  if (pointer) {
    const found = findSourceById(pointer.episodeSlug, pointer.sourceId);
    if (!found) {
      return res.status(404).json({
        error: `No authorized video source "${pointer.sourceId}" is mapped to episode "${pointer.episodeSlug}".`,
        code: 'ASSET_NOT_FOUND',
        remediation: 'Verify the episode slug and source mapping in your catalog database.',
      });
    }

    const authCacheKey = `auth_stream_${pointer.episodeSlug}_${pointer.sourceId}`;
    if (!skipCache) {
      const cached = getCached(authCacheKey);
      if (cached) return res.json(cached);
    }

    try {
      const resolved = await resolveAuthorizedProviderSource(found.source);
      if (!resolved.ok) {
        return res.status(resolved.status).json({
          error: resolved.error,
          code: resolved.code,
          provider: resolved.provider,
          ...(resolved.missingEnvVars ? { missingEnvVars: resolved.missingEnvVars } : {}),
          ...(resolved.remediation ? { remediation: resolved.remediation } : {}),
        });
      }

      if (resolved.stream.verifiedPlayable) {
        setCached(authCacheKey, resolved.stream, 60);
      }
      return res.json(resolved.stream);
    } catch (err: any) {
      console.error('Error resolving authorized provider stream:', err?.message || err);
      return res.status(500).json({
        error: 'Failed to resolve authorized video stream.',
        code: 'INTERNAL_ERROR',
      });
    }
  }

  if (!rawUrl || !isSafeExternalUrl(rawUrl)) {
    return res.status(400).json({ error: 'Valid stream URL required', code: 'INVALID_URL' });
  }

  const cacheKey = `stream_v5_${allowFallback ? 'fb' : 'strict'}_${rawUrl}_${allowFallback ? fallbackUrl : ''}`;
  if (!skipCache) {
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);
  }

  const ua =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

  try {
    let result = await resolveSingleStream(rawUrl, ua);
    if (
      !result.ok &&
      allowFallback &&
      fallbackUrl &&
      fallbackUrl !== rawUrl &&
      isSafeExternalUrl(fallbackUrl)
    ) {
      result = await resolveSingleStream(fallbackUrl, ua);
    }

    if (!result.ok) {
      return res.status(result.status).json({
        error: result.error,
        code: result.code,
      });
    }

    // Only cache short-lived verified streams (prevents serving expired signed URLs)
    setCached(cacheKey, result.stream, 120);
    return res.json(result.stream);
  } catch (err: any) {
    console.error('Error resolving stream:', err.message);
    return res.status(500).json({ error: 'Failed to resolve video stream', code: 'INTERNAL_ERROR' });
  }
});

// 6b-2. Authorized Video Provider Status & Catalog Management Endpoints
const VALID_PROVIDERS = new Set<VideoProviderType>([
  'mux',
  'cloudflare_stream',
  'cloudfront_s3',
  'custom_hls',
  'direct',
]);
const VALID_SLOTS = new Set<ServerSlot>(['omega', 'moon', 'extra']);
const VALID_AUDIO = new Set<AudioLanguage>(['sub', 'dub']);
const VALID_SUBTYPES = new Set<SubtitleType>(['softsub', 'hardsub', 'none']);

function requireCatalogAdmin(req: Request, res: Response, next: any) {
  const configuredToken = (process.env.CATALOG_ADMIN_TOKEN || '').trim();
  if (configuredToken) {
    const header = String(req.headers.authorization || '');
    const provided = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(configuredToken, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(401).json({
        error: 'Unauthorized. Valid CATALOG_ADMIN_TOKEN Bearer header required.',
        code: 'UNAUTHORIZED',
      });
    }
    return next();
  }

  // Without CATALOG_ADMIN_TOKEN, allow mutations only from loopback addresses in dev
  const remoteIp = (req.socket?.remoteAddress || '').replace('::ffff:', '');
  const isLoopback = remoteIp === '127.0.0.1' || remoteIp === '::1';
  if (!isProd && isLoopback) {
    return next();
  }
  return res.status(403).json({
    error: 'Catalog modifications require CATALOG_ADMIN_TOKEN to be configured.',
    code: 'ADMIN_TOKEN_REQUIRED',
  });
}

app.get('/api/providers/status', (_req: Request, res: Response) => {
  const providers = getProvidersStatus();
  const anyExternalConfigured = providers.some(
    (p) => p.provider !== 'direct' && p.configured
  );
  return res.json({
    anyExternalProviderConfigured: anyExternalConfigured,
    adminTokenConfigured: Boolean((process.env.CATALOG_ADMIN_TOKEN || '').trim()),
    providers,
  });
});

app.get('/api/providers/catalog', (_req: Request, res: Response) => {
  return res.json(getCatalogSummary());
});

app.get('/api/providers/catalog/:animeSlug', (req: Request, res: Response) => {
  const anime = getAnimeRecord(String(req.params.animeSlug || ''));
  if (!anime) {
    return res.status(404).json({ error: 'Anime not found in authorized catalog.' });
  }
  return res.json(anime);
});

app.post('/api/providers/catalog/anime', requireCatalogAdmin, (req: Request, res: Response) => {
  const { slug, title, poster, synopsis, genres, status, studio, released, type, duration } =
    req.body || {};
  if (typeof slug !== 'string' || !slug.trim() || typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ error: 'Both "slug" and "title" strings are required.' });
  }
  const saved = upsertAnimeRecord({
    slug,
    title,
    poster,
    synopsis,
    genres,
    status,
    studio,
    released,
    type,
    duration,
  });
  return res.status(201).json(saved);
});

app.post(
  '/api/providers/catalog/:animeSlug/episodes',
  requireCatalogAdmin,
  (req: Request, res: Response) => {
    const animeSlug = String(req.params.animeSlug || '').trim();
    const { seasonNumber, seasonTitle, episodeNumber, slug, title, date } = req.body || {};
    if (
      typeof slug !== 'string' ||
      !slug.trim() ||
      (typeof episodeNumber !== 'string' && typeof episodeNumber !== 'number')
    ) {
      return res
        .status(400)
        .json({ error: 'Both "slug" and "episodeNumber" are required.' });
    }
    const saved = upsertEpisodeRecord(animeSlug, {
      seasonNumber: Number(seasonNumber) || 1,
      seasonTitle,
      episodeNumber: String(episodeNumber),
      slug,
      title,
      date,
    });
    if (!saved) {
      return res.status(404).json({
        error: `Anime "${animeSlug}" not found in catalog. Create the anime record first.`,
      });
    }
    return res.status(201).json(saved);
  }
);

app.post(
  '/api/providers/episodes/:episodeSlug/sources',
  requireCatalogAdmin,
  (req: Request, res: Response) => {
    const episodeSlug = String(req.params.episodeSlug || '').trim();
    const {
      id,
      serverSlot,
      label,
      name,
      audioLanguage,
      subtitleType,
      provider,
      assetId,
      playbackId,
      streamType,
      tracks,
      intro,
      outro,
      poster,
      enabled,
    } = req.body || {};

    if (!VALID_PROVIDERS.has(provider)) {
      return res.status(400).json({
        error:
          'Invalid "provider". Allowed values: mux, cloudflare_stream, cloudfront_s3, custom_hls, direct.',
      });
    }
    if (!VALID_SLOTS.has(serverSlot)) {
      return res.status(400).json({
        error: 'Invalid "serverSlot". Allowed values: omega, moon, extra.',
      });
    }
    if (!VALID_AUDIO.has(audioLanguage)) {
      return res.status(400).json({
        error: 'Invalid "audioLanguage". Allowed values: sub, dub.',
      });
    }
    if (!VALID_SUBTYPES.has(subtitleType)) {
      return res.status(400).json({
        error: 'Invalid "subtitleType". Allowed values: softsub, hardsub, none.',
      });
    }
    if (typeof assetId !== 'string' || !assetId.trim()) {
      return res.status(400).json({ error: '"assetId" string is required.' });
    }
    if (provider === 'direct' && !isSafeExternalUrl(assetId.trim())) {
      return res.status(400).json({
        error: 'Direct provider assetId must be a valid public HTTP(S) URL.',
      });
    }

    const saved = upsertEpisodeSource(episodeSlug, {
      id,
      serverSlot,
      label,
      name,
      audioLanguage,
      subtitleType,
      provider,
      assetId,
      playbackId,
      streamType,
      tracks,
      intro,
      outro,
      poster,
      enabled,
    });
    if (!saved) {
      return res.status(404).json({
        error: `Episode "${episodeSlug}" not found in catalog. Create the episode record first.`,
      });
    }
    return res.status(201).json(saved);
  }
);

app.delete(
  '/api/providers/episodes/:episodeSlug/sources/:sourceId',
  requireCatalogAdmin,
  (req: Request, res: Response) => {
    const ok = deleteEpisodeSource(
      String(req.params.episodeSlug || ''),
      String(req.params.sourceId || '')
    );
    if (!ok) {
      return res.status(404).json({ error: 'Episode or source not found.' });
    }
    return res.json({ deleted: true });
  }
);

app.get('/api/providers/validate', async (req: Request, res: Response) => {
  const episodeSlug = String(req.query.episodeSlug || '').trim();
  const sourceId = String(req.query.sourceId || '').trim();
  if (!episodeSlug || !sourceId) {
    return res.status(400).json({ error: 'episodeSlug and sourceId query params required.' });
  }
  const found = findSourceById(episodeSlug, sourceId);
  if (!found) {
    return res.status(404).json({ error: 'Source mapping not found.', code: 'ASSET_NOT_FOUND' });
  }
  const resolved = await resolveAuthorizedProviderSource(found.source);
  if (!resolved.ok) {
    return res.status(resolved.status).json(resolved);
  }
  return res.json({
    ok: true,
    episodeSlug,
    sourceId,
    provider: resolved.stream.provider,
    type: resolved.stream.type,
    verifiedPlayable: resolved.stream.verifiedPlayable,
    upstreamStatus: resolved.stream.upstreamStatus,
    expiresAt: resolved.stream.expiresAt,
  });
});

// 6c. HLS Playlist, MPEG-TS Segment, and VTT Subtitle Proxy (eliminates CORS/Referer blocks & ads)
app.get('/api/proxy/hls', async (req: Request, res: Response) => {
  const targetUrl = ((req.query.url as string) || '').trim();
  const ref = ((req.query.ref as string) || 'https://megaplay.buzz/').trim();

  if (!targetUrl || !isSafeExternalUrl(targetUrl)) {
    return res.status(400).send('Invalid URL');
  }

  let originHeader = 'https://megaplay.buzz';
  try {
    if (isSafeExternalUrl(ref)) {
      originHeader = new URL(ref).origin;
    }
  } catch {
    // keep default
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);
  const abortOnClientClose = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  res.on('close', abortOnClientClose);

  res.setHeader('Access-Control-Allow-Origin', '*');

  try {
    const upstreamHeaders: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      Referer: `${originHeader}/`,
      Origin: originHeader,
      Accept: '*/*',
    };
    if (typeof req.headers.range === 'string' && req.headers.range) {
      upstreamHeaders.Range = req.headers.range;
    }

    const upstream = await fetch(targetUrl, {
      headers: upstreamHeaders,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!upstream.ok && upstream.status !== 206) {
      return res.status(upstream.status).send('Upstream media fetch failed');
    }

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    const isPlaylist =
      targetUrl.includes('.m3u8') ||
      contentType.includes('mpegurl') ||
      contentType.includes('m3u');

    res.setHeader('Access-Control-Allow-Origin', '*');
    if (upstream.status === 206) {
      res.status(206);
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
    }
    const acceptRanges = upstream.headers.get('accept-ranges');
    if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);

    if (isPlaylist) {
      const text = await upstream.text();
      if (text.trimStart().startsWith('#EXTM3U')) {
        const rewritten = text
          .split(/\r?\n/)
          .map((line) => {
            const trimmed = line.trim();
            if (!trimmed) return line;
            if (trimmed.startsWith('#')) {
              return line.replace(/URI="([^"]+)"/gi, (_m, uri) => {
                try {
                  const abs = new URL(uri, targetUrl).toString();
                  return `URI="${buildHlsProxyUrl(abs, originHeader + '/')}"`;
                } catch {
                  return `URI="${uri}"`;
                }
              });
            }
            try {
              const abs = new URL(trimmed, targetUrl).toString();
              return buildHlsProxyUrl(abs, originHeader + '/');
            } catch {
              return line;
            }
          })
          .join('\n');

        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        return res.send(rewritten);
      }
      return res.send(text);
    }

    // Subtitles (.vtt)
    if (targetUrl.includes('.vtt') || contentType.includes('vtt')) {
      const vttText = await upstream.text();
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.send(vttText);
    }

    // Binary video segments (.ts / disguised .jpg MPEG-TS / .m4s / keys) — stream to reduce memory & latency
    if (upstream.body) {
      const reader = upstream.body.getReader();
      let clientClosed = false;
      const onClose = () => {
        if (!res.writableEnded) {
          clientClosed = true;
          reader.cancel().catch(() => {});
        }
      };
      res.on('close', onClose);

      try {
        const first = await reader.read();
        if (first.done || !first.value) {
          res.setHeader('Content-Type', contentType || 'application/octet-stream');
          return res.end();
        }
        const firstChunk = Buffer.from(first.value);
        const outContentType =
          firstChunk.length > 0 && firstChunk[0] === 0x47
            ? 'video/mp2t'
            : contentType || 'application/octet-stream';
        res.setHeader('Content-Type', outContentType);
        res.setHeader('Cache-Control', 'public, max-age=3600');
        if (!clientClosed) res.write(firstChunk);

        while (!clientClosed) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && !clientClosed) {
            const canContinue = res.write(Buffer.from(value));
            if (!canContinue) {
              await new Promise<void>((resolve) => {
                const doneDrain = () => {
                  res.off('drain', doneDrain);
                  res.off('close', doneDrain);
                  resolve();
                };
                res.once('drain', doneDrain);
                res.once('close', doneDrain);
              });
            }
          }
        }
        return res.end();
      } finally {
        res.off('close', onClose);
      }
    }

    const buffer = Buffer.from(await upstream.arrayBuffer());
    const outContentType =
      buffer.length > 0 && buffer[0] === 0x47
        ? 'video/mp2t'
        : contentType || 'application/octet-stream';
    res.setHeader('Content-Type', outContentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.send(buffer);
  } catch (err: any) {
    clearTimeout(timeoutId);
    if (res.headersSent) return res.end();
    if (err?.name === 'AbortError') {
      return res.status(504).send('Media proxy timed out');
    }
    return res.status(502).send('Media proxy error');
  } finally {
    res.off('close', abortOnClientClose);
  }
});

// 7. Genre metadata list
app.get('/api/anime/genres', (_req: Request, res: Response) => {
  const genres = [
    { slug: 'action', name: 'Action' },
    { slug: 'adventure', name: 'Adventure' },
    { slug: 'comedy', name: 'Comedy' },
    { slug: 'drama', name: 'Drama' },
    { slug: 'fantasy', name: 'Fantasy' },
    { slug: 'sci-fi', name: 'Sci-Fi' },
    { slug: 'romance', name: 'Romance' },
    { slug: 'mystery', name: 'Mystery' },
    { slug: 'supernatural', name: 'Supernatural' },
    { slug: 'shounen', name: 'Shounen' },
    { slug: 'sports', name: 'Sports' },
    { slug: 'thriller', name: 'Thriller' },
    { slug: 'slice-of-life', name: 'Slice of Life' },
    { slug: 'isekai', name: 'Isekai' },
    { slug: 'psychological', name: 'Psychological' },
    { slug: 'horror', name: 'Horror' },
    { slug: 'magic', name: 'Magic' },
    { slug: 'mecha', name: 'Mecha' },
  ];
  return res.json({ genres });
});

// 7b. Real metadata enrichment from AniList (banner, JP/EN titles, cast & VAs, relations, next episode countdown)
app.get('/api/anime/extras', async (req: Request, res: Response) => {
  const title = ((req.query.title as string) || '').trim();
  if (!title) {
    return res.status(400).json({ error: 'title required' });
  }

  // Strip common suffixes like "(Dub)", "Sub", "Episode 12" for accurate AniList matching
  const cleanTitle = title
    .replace(/\s*\((dub|sub|tv|uncensored)\)\s*/gi, ' ')
    .replace(/\s*episode\s+\d+.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  const cacheKey = `extras_${cleanTitle.toLowerCase()}`;
  const cached = getCached(cacheKey);
  if (cached) return res.json(cached);

  const query = `
    query ($search: String) {
      Media(search: $search, type: ANIME, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
        id
        idMal
        title {
          english
          romaji
          native
        }
        synonyms
        description(asHtml: false)
        bannerImage
        coverImage {
          extraLarge
          large
        }
        format
        status
        episodes
        duration
        season
        seasonYear
        startDate { year month day }
        endDate { year month day }
        averageScore
        genres
        studios(isMain: true) {
          nodes { name }
        }
        nextAiringEpisode {
          airingAt
          timeUntilAiring
          episode
        }
        relations {
          edges {
            relationType
            node {
              id
              title { english romaji native }
              format
              type
              coverImage { large }
              seasonYear
              episodes
            }
          }
        }
        characters(perPage: 16, sort: [ROLE, RELEVANCE]) {
          edges {
            role
            node {
              id
              name { full }
              image { medium large }
            }
            voiceActors(language: JAPANESE, sort: [RELEVANCE]) {
              id
              name { full }
              image { medium large }
            }
          }
        }
      }
    }
  `;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ query, variables: { search: cleanTitle } }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!response.ok) {
      return res.json({ found: false });
    }

    const json: any = await response.json();
    const media = json?.data?.Media;
    if (!media) {
      setCached(cacheKey, { found: false }, 600);
      return res.json({ found: false });
    }

    const cleanDescription = typeof media.description === 'string'
      ? media.description.replace(/<[^>]+>/g, '').replace(/\s+\n/g, '\n').trim()
      : '';

    const fmtDate = (d: any) => {
      if (!d?.year) return '';
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      if (d.month && d.day) return `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
      if (d.month) return `${months[d.month - 1]} ${d.year}`;
      return String(d.year);
    };

    const result = {
      found: true,
      id: media.id,
      malId: media.idMal || undefined,
      titleEnglish: media.title?.english || media.title?.romaji || cleanTitle,
      titleRomaji: media.title?.romaji || cleanTitle,
      titleNative: media.title?.native || media.title?.romaji || cleanTitle,
      synonyms: Array.isArray(media.synonyms) ? media.synonyms.slice(0, 4) : [],
      description: cleanDescription,
      bannerImage: media.bannerImage || '',
      coverImage: media.coverImage?.extraLarge || media.coverImage?.large || '',
      format: media.format || '',
      status: media.status || '',
      episodes: media.episodes || undefined,
      duration: media.duration ? `${media.duration}m` : undefined,
      season: media.season || '',
      year: media.seasonYear || media.startDate?.year || undefined,
      airedFrom: fmtDate(media.startDate),
      airedTo: fmtDate(media.endDate),
      score: typeof media.averageScore === 'number' ? (media.averageScore / 10).toFixed(1) : undefined,
      genres: Array.isArray(media.genres) ? media.genres : [],
      studios: Array.isArray(media.studios?.nodes) ? media.studios.nodes.map((s: any) => s.name) : [],
      nextAiringEpisode: media.nextAiringEpisode
        ? {
            airingAt: media.nextAiringEpisode.airingAt,
            timeUntilAiring: media.nextAiringEpisode.timeUntilAiring,
            episode: media.nextAiringEpisode.episode,
          }
        : null,
      relations: Array.isArray(media.relations?.edges)
        ? media.relations.edges
            .filter((e: any) => e?.node?.type === 'ANIME' && e.node.title)
            .slice(0, 10)
            .map((e: any) => ({
              title: e.node.title.english || e.node.title.romaji || '',
              titleNative: e.node.title.native || e.node.title.romaji || '',
              relationType: (e.relationType || '').replace(/_/g, ' '),
              format: e.node.format || 'TV',
              image: e.node.coverImage?.large || '',
              year: e.node.seasonYear || undefined,
              episodes: e.node.episodes || undefined,
            }))
        : [],
      characters: Array.isArray(media.characters?.edges)
        ? media.characters.edges
            .filter((e: any) => e?.node?.name?.full)
            .map((e: any) => ({
              id: e.node.id,
              name: e.node.name.full,
              image: e.node.image?.large || e.node.image?.medium || '',
              role: e.role || '',
              voiceActor: e.voiceActors?.[0]?.name?.full || '',
              voiceActorImage: e.voiceActors?.[0]?.image?.medium || '',
            }))
        : [],
    };

    setCached(cacheKey, result, 1800);
    return res.json(result);
  } catch {
    clearTimeout(timeoutId);
    return res.json({ found: false });
  }
});

// 8. Image Proxy to prevent hotlinking or referrer blocks
app.get('/api/proxy-image', async (req: Request, res: Response) => {
  const imageUrl = ((req.query.url as string) || '').trim();
  if (!imageUrl || !isSafeExternalUrl(imageUrl)) {
    return res.status(400).send('Valid URL required');
  }

  try {
    const response = await fetchWithTimeout(
      imageUrl,
      {
        headers: {
          'Referer': GOGO_BASE,
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)',
        },
      },
      8000
    );

    if (!response.ok) {
      return res.status(response.status).send('Failed to fetch image');
    }

    const contentType = response.headers.get('content-type') || 'image/jpeg';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');

    const buffer = await response.arrayBuffer();
    return res.send(Buffer.from(buffer));
  } catch (err: any) {
    return res.status(500).send('Image proxy error');
  }
});

// Global Express error handler so API errors never crash the server
app.use((err: any, _req: Request, res: Response, _next: any) => {
  console.error('Server error:', err?.message || err);
  if (res.headersSent) return;
  return res.status(500).json({ error: 'Internal server error' });
});

// Mount Vite middleware in development or serve static in production
async function startServer() {
  if (!isProd) {
    // Prevent @vite/client from opening a failing HMR WebSocket in proxied dev environments
    // while preserving all runtime exports (including CSS style injection).
    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      return res.send(`
const sheets = new Map();
export function updateStyle(id, content) {
  let style = sheets.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheets.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = sheets.get(id);
  if (style) {
    style.remove();
    sheets.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    decline() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

// Export Express app for Vercel serverless functions
export default app;

// Only bind a TCP port when running outside Vercel serverless runtime
if (!isVercel) {
  startServer();
}
