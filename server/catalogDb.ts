import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { SubtitleTrackInput, VideoProviderType } from './videoProviders.ts';

export type AudioLanguage = 'sub' | 'dub';
export type SubtitleType = 'softsub' | 'hardsub' | 'none';
export type ServerSlot = 'omega' | 'moon' | 'extra';

export interface CatalogVideoSource {
  id: string;
  serverSlot: ServerSlot;
  label: string;
  name: string;
  audioLanguage: AudioLanguage;
  subtitleType: SubtitleType;
  provider: VideoProviderType;
  assetId: string;
  playbackId?: string;
  streamType?: 'hls' | 'mp4' | 'iframe';
  tracks?: SubtitleTrackInput[];
  intro?: { start: number; end: number } | null;
  outro?: { start: number; end: number } | null;
  poster?: string;
  enabled: boolean;
  updatedAt: string;
}

export interface CatalogEpisode {
  slug: string;
  seasonNumber: number;
  episodeNumber: string;
  title: string;
  date?: string;
  sources: CatalogVideoSource[];
}

export interface CatalogSeason {
  seasonNumber: number;
  title: string;
  episodes: CatalogEpisode[];
}

export interface CatalogAnime {
  slug: string;
  title: string;
  poster?: string;
  synopsis?: string;
  genres?: string[];
  status?: string;
  studio?: string;
  released?: string;
  type?: string;
  duration?: string;
  seasons: CatalogSeason[];
  updatedAt: string;
}

export interface CatalogDatabase {
  version: number;
  updatedAt: string;
  animes: CatalogAnime[];
}

export interface ResolvedCatalogEpisodeLookup {
  anime: CatalogAnime;
  season: CatalogSeason;
  episode: CatalogEpisode;
  prevEpisode: { href: string; slug: string } | null;
  nextEpisode: { href: string; slug: string } | null;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const CATALOG_PATH = path.join(DATA_DIR, 'video-catalog.json');

function createEmptyCatalog(): CatalogDatabase {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    animes: [],
  };
}

function ensureCatalogFile(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(CATALOG_PATH)) {
    fs.writeFileSync(CATALOG_PATH, JSON.stringify(createEmptyCatalog(), null, 2), 'utf8');
  }
}

export function loadCatalog(): CatalogDatabase {
  try {
    ensureCatalogFile();
    const raw = fs.readFileSync(CATALOG_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.animes)) {
      return parsed as CatalogDatabase;
    }
  } catch {
    // Fall back safely if file is unreadable or malformed
  }
  return createEmptyCatalog();
}

export function saveCatalog(db: CatalogDatabase): void {
  ensureCatalogFile();
  db.updatedAt = new Date().toISOString();
  const tmpPath = `${CATALOG_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpPath, CATALOG_PATH);
}

export function getCatalogSummary() {
  const db = loadCatalog();
  return {
    version: db.version,
    updatedAt: db.updatedAt,
    totalAnime: db.animes.length,
    animes: db.animes.map((a) => ({
      slug: a.slug,
      title: a.title,
      status: a.status || 'Unknown',
      seasonCount: a.seasons.length,
      episodeCount: a.seasons.reduce((acc, s) => acc + s.episodes.length, 0),
      sourceCount: a.seasons.reduce(
        (acc, s) => acc + s.episodes.reduce((ea, e) => ea + e.sources.filter((x) => x.enabled).length, 0),
        0
      ),
      updatedAt: a.updatedAt,
    })),
  };
}

export function getAnimeRecord(animeSlug: string): CatalogAnime | null {
  const clean = animeSlug.trim().toLowerCase();
  if (!clean) return null;
  const db = loadCatalog();
  return db.animes.find((a) => a.slug.toLowerCase() === clean) || null;
}

function getSortedAllEpisodes(anime: CatalogAnime): { season: CatalogSeason; episode: CatalogEpisode }[] {
  const sortedSeasons = [...anime.seasons].sort((a, b) => a.seasonNumber - b.seasonNumber);
  const flat: { season: CatalogSeason; episode: CatalogEpisode }[] = [];
  for (const season of sortedSeasons) {
    const sortedEps = [...season.episodes].sort((a, b) => {
      const na = parseFloat(a.episodeNumber);
      const nb = parseFloat(b.episodeNumber);
      if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
      return a.slug.localeCompare(b.slug);
    });
    for (const episode of sortedEps) {
      flat.push({ season, episode });
    }
  }
  return flat;
}

export function findEpisodeRecordBySlug(episodeSlug: string): ResolvedCatalogEpisodeLookup | null {
  const clean = episodeSlug.trim().toLowerCase();
  if (!clean) return null;
  const db = loadCatalog();
  for (const anime of db.animes) {
    const flat = getSortedAllEpisodes(anime);
    const idx = flat.findIndex((item) => item.episode.slug.toLowerCase() === clean);
    if (idx >= 0) {
      const prev = idx > 0 ? flat[idx - 1].episode : null;
      const next = idx < flat.length - 1 ? flat[idx + 1].episode : null;
      return {
        anime,
        season: flat[idx].season,
        episode: flat[idx].episode,
        prevEpisode: prev ? { href: `/${prev.slug}/`, slug: prev.slug } : null,
        nextEpisode: next ? { href: `/${next.slug}/`, slug: next.slug } : null,
      };
    }
  }
  return null;
}

export function findSourceById(
  episodeSlug: string,
  sourceId: string
): { lookup: ResolvedCatalogEpisodeLookup; source: CatalogVideoSource } | null {
  const lookup = findEpisodeRecordBySlug(episodeSlug);
  if (!lookup) return null;
  const source = lookup.episode.sources.find((s) => s.id === sourceId && s.enabled);
  if (!source) return null;
  return { lookup, source };
}

export function upsertAnimeRecord(input: {
  slug: string;
  title: string;
  poster?: string;
  synopsis?: string;
  genres?: string[];
  status?: string;
  studio?: string;
  released?: string;
  type?: string;
  duration?: string;
}): CatalogAnime {
  const slug = input.slug.trim().replace(/^\/+|\/+$/g, '');
  const db = loadCatalog();
  let anime = db.animes.find((a) => a.slug === slug);
  if (!anime) {
    anime = {
      slug,
      title: input.title.trim(),
      poster: input.poster?.trim(),
      synopsis: input.synopsis?.trim(),
      genres: Array.isArray(input.genres) ? input.genres : [],
      status: input.status?.trim() || 'Ongoing',
      studio: input.studio?.trim() || 'Unknown',
      released: input.released?.trim() || 'Unknown',
      type: input.type?.trim() || 'TV',
      duration: input.duration?.trim() || '24 min',
      seasons: [],
      updatedAt: new Date().toISOString(),
    };
    db.animes.push(anime);
  } else {
    anime.title = input.title.trim() || anime.title;
    if (input.poster !== undefined) anime.poster = input.poster.trim();
    if (input.synopsis !== undefined) anime.synopsis = input.synopsis.trim();
    if (Array.isArray(input.genres)) anime.genres = input.genres;
    if (input.status !== undefined) anime.status = input.status.trim();
    if (input.studio !== undefined) anime.studio = input.studio.trim();
    if (input.released !== undefined) anime.released = input.released.trim();
    if (input.type !== undefined) anime.type = input.type.trim();
    if (input.duration !== undefined) anime.duration = input.duration.trim();
    anime.updatedAt = new Date().toISOString();
  }
  saveCatalog(db);
  return anime;
}

export function upsertEpisodeRecord(
  animeSlug: string,
  input: {
    seasonNumber?: number;
    seasonTitle?: string;
    episodeNumber: string;
    slug: string;
    title?: string;
    date?: string;
  }
): CatalogEpisode | null {
  const db = loadCatalog();
  const anime = db.animes.find((a) => a.slug === animeSlug.trim());
  if (!anime) return null;

  const seasonNumber = Math.max(1, Number(input.seasonNumber) || 1);
  let season = anime.seasons.find((s) => s.seasonNumber === seasonNumber);
  if (!season) {
    season = {
      seasonNumber,
      title: input.seasonTitle?.trim() || `Season ${seasonNumber}`,
      episodes: [],
    };
    anime.seasons.push(season);
    anime.seasons.sort((a, b) => a.seasonNumber - b.seasonNumber);
  }

  const epSlug = input.slug.trim().replace(/^\/+|\/+$/g, '');
  let episode = season.episodes.find((e) => e.slug === epSlug);
  if (!episode) {
    episode = {
      slug: epSlug,
      seasonNumber,
      episodeNumber: String(input.episodeNumber).trim(),
      title: input.title?.trim() || `Episode ${input.episodeNumber}`,
      date: input.date?.trim(),
      sources: [],
    };
    season.episodes.push(episode);
  } else {
    episode.episodeNumber = String(input.episodeNumber).trim() || episode.episodeNumber;
    if (input.title !== undefined) episode.title = input.title.trim();
    if (input.date !== undefined) episode.date = input.date.trim();
  }

  season.episodes.sort((a, b) => {
    const na = parseFloat(a.episodeNumber);
    const nb = parseFloat(b.episodeNumber);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return a.slug.localeCompare(b.slug);
  });

  anime.updatedAt = new Date().toISOString();
  saveCatalog(db);
  return episode;
}

export function upsertEpisodeSource(
  episodeSlug: string,
  input: {
    id?: string;
    serverSlot: ServerSlot;
    label?: string;
    name?: string;
    audioLanguage: AudioLanguage;
    subtitleType: SubtitleType;
    provider: VideoProviderType;
    assetId: string;
    playbackId?: string;
    streamType?: 'hls' | 'mp4' | 'iframe';
    tracks?: SubtitleTrackInput[];
    intro?: { start: number; end: number } | null;
    outro?: { start: number; end: number } | null;
    poster?: string;
    enabled?: boolean;
  }
): CatalogVideoSource | null {
  const db = loadCatalog();
  const cleanEp = episodeSlug.trim().toLowerCase();

  for (const anime of db.animes) {
    for (const season of anime.seasons) {
      const episode = season.episodes.find((e) => e.slug.toLowerCase() === cleanEp);
      if (!episode) continue;

      const sourceId =
        input.id?.trim() ||
        `src_${crypto.randomBytes(6).toString('hex')}`;
      const defaultName =
        input.serverSlot === 'omega'
          ? 'Omega Server'
          : input.serverSlot === 'moon'
            ? 'Moon Server'
            : input.label?.trim() || 'Authorized Server';

      let existing = episode.sources.find((s) => s.id === sourceId);
      const record: CatalogVideoSource = {
        id: sourceId,
        serverSlot: input.serverSlot,
        label: input.label?.trim() || defaultName,
        name: input.name?.trim() || defaultName,
        audioLanguage: input.audioLanguage,
        subtitleType: input.subtitleType,
        provider: input.provider,
        assetId: input.assetId.trim(),
        ...(input.playbackId ? { playbackId: input.playbackId.trim() } : {}),
        ...(input.streamType ? { streamType: input.streamType } : {}),
        ...(Array.isArray(input.tracks) ? { tracks: input.tracks } : {}),
        intro: input.intro ?? null,
        outro: input.outro ?? null,
        ...(input.poster ? { poster: input.poster.trim() } : {}),
        enabled: input.enabled !== false,
        updatedAt: new Date().toISOString(),
      };

      if (existing) {
        Object.assign(existing, record);
      } else {
        episode.sources.push(record);
      }

      anime.updatedAt = new Date().toISOString();
      saveCatalog(db);
      return record;
    }
  }
  return null;
}

export function deleteEpisodeSource(episodeSlug: string, sourceId: string): boolean {
  const db = loadCatalog();
  const cleanEp = episodeSlug.trim().toLowerCase();
  for (const anime of db.animes) {
    for (const season of anime.seasons) {
      const episode = season.episodes.find((e) => e.slug.toLowerCase() === cleanEp);
      if (!episode) continue;
      const before = episode.sources.length;
      episode.sources = episode.sources.filter((s) => s.id !== sourceId);
      if (episode.sources.length !== before) {
        anime.updatedAt = new Date().toISOString();
        saveCatalog(db);
        return true;
      }
      return false;
    }
  }
  return false;
}

export function buildProviderPointerUrl(episodeSlug: string, sourceId: string): string {
  return `provider://${encodeURIComponent(sourceId)}?ep=${encodeURIComponent(episodeSlug)}`;
}

export function parseProviderPointerUrl(
  rawUrl: string
): { sourceId: string; episodeSlug: string } | null {
  if (!rawUrl.startsWith('provider://')) return null;
  try {
    const parsed = new URL(rawUrl);
    const sourceId = decodeURIComponent(parsed.hostname || parsed.pathname.replace(/^\/+/, ''));
    const episodeSlug = (parsed.searchParams.get('ep') || '').trim();
    if (!sourceId || !episodeSlug) return null;
    return { sourceId, episodeSlug };
  } catch {
    return null;
  }
}

export function buildAuthorizedServerPayload(lookup: ResolvedCatalogEpisodeLookup) {
  const enabledSources = lookup.episode.sources.filter((s) => s.enabled);

  const toItem = (
    src: CatalogVideoSource,
    category: 'sub' | 'dub' | 'hardsub',
    idx: number
  ) => ({
    id: src.id,
    label: `Server ${idx + 1}`,
    name: src.name,
    category,
    serverSlot: src.serverSlot,
    audioLanguage: src.audioLanguage,
    subtitleType: src.subtitleType,
    provider: src.provider,
    assetId: src.assetId,
    seasonNumber: lookup.season.seasonNumber,
    episodeSlug: lookup.episode.slug,
    url: buildProviderPointerUrl(lookup.episode.slug, src.id),
    isDistinct: true,
  });

  const subSources = enabledSources.filter(
    (s) => s.audioLanguage === 'sub' && s.subtitleType !== 'hardsub'
  );
  const dubSources = enabledSources.filter((s) => s.audioLanguage === 'dub');
  const hardSubSources = enabledSources.filter((s) => s.subtitleType === 'hardsub');

  const subGroup = subSources.map((s, i) => toItem(s, 'sub', i));
  const dubGroup = dubSources.map((s, i) => toItem(s, 'dub', i));
  const hardSubGroup = hardSubSources.map((s, i) => toItem(s, 'hardsub', i));

  // Build independent Omega / Moon server entries for compatibility
  const omegaSource =
    enabledSources.find((s) => s.serverSlot === 'omega') || enabledSources[0];
  const moonSource =
    enabledSources.find(
      (s) => s.serverSlot === 'moon' && (!omegaSource || s.id !== omegaSource.id)
    ) ||
    enabledSources.find((s) => omegaSource && s.id !== omegaSource.id);

  const servers = [
    ...(omegaSource
      ? [
          {
            id: 'omega' as const,
            name: omegaSource.name || 'Omega Server',
            provider: omegaSource.provider,
            assetId: omegaSource.assetId,
            serverSlot: omegaSource.serverSlot,
            audioLanguage: omegaSource.audioLanguage,
            subtitleType: omegaSource.subtitleType,
            url: buildProviderPointerUrl(lookup.episode.slug, omegaSource.id),
            isDefault: true,
            isDistinct: true,
          },
        ]
      : []),
    ...(moonSource
      ? [
          {
            id: 'moon' as const,
            name: moonSource.name || 'Moon Server',
            provider: moonSource.provider,
            assetId: moonSource.assetId,
            serverSlot: moonSource.serverSlot,
            audioLanguage: moonSource.audioLanguage,
            subtitleType: moonSource.subtitleType,
            url: buildProviderPointerUrl(lookup.episode.slug, moonSource.id),
            isDistinct: true,
          },
        ]
      : []),
  ];

  const allEpisodes = getSortedAllEpisodes(lookup.anime).map((item) => ({
    number: item.episode.episodeNumber,
    title: item.episode.title,
    date: item.episode.date,
    sub: item.episode.sources.some((s) => s.enabled && s.audioLanguage === 'dub')
      ? 'Sub/Dub'
      : 'Sub',
    href: `/${item.episode.slug}/`,
    slug: item.episode.slug,
  }));

  return {
    title: `${lookup.anime.title} ${lookup.episode.title}`.trim(),
    slug: lookup.episode.slug,
    episodeId: lookup.episode.slug,
    animeId: lookup.anime.slug,
    seasonNumber: lookup.season.seasonNumber,
    episodeNumber: lookup.episode.episodeNumber,
    subType: dubGroup.length > 0 && subGroup.length === 0 ? 'dub' : 'sub',
    sourceOrigin: 'authorized_provider' as const,
    providerConfigured: true,
    href: `/${lookup.episode.slug}/`,
    currentEmbed: servers[0]?.url || '',
    servers,
    serverGroups: {
      sub: subGroup,
      dub: dubGroup,
      hardSub: hardSubGroup,
    },
    prevEpisode: lookup.prevEpisode,
    nextEpisode: lookup.nextEpisode,
    series: {
      href: `/anime/${lookup.anime.slug}/`,
      slug: lookup.anime.slug,
      title: lookup.anime.title,
    },
    catalogEpisodes: allEpisodes,
  };
}
