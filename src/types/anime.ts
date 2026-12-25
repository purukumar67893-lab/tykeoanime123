export interface AnimeCardItem {
  title: string;
  slug: string;
  href: string;
  episode?: string;
  subType?: 'Sub' | 'Dub' | string;
  type?: string;
  image: string;
  rating?: string;
  isEpisode?: boolean;
}

export interface AnimeEpisode {
  number: string;
  title: string;
  date?: string;
  sub?: string;
  href: string;
  slug: string;
  seasonNumber?: number;
}

export interface AnimeDetails {
  title: string;
  slug: string;
  href: string;
  poster: string;
  synopsis: string;
  rating?: string;
  genres: string[];
  status: string;
  studio: string;
  released: string;
  type: string;
  duration?: string;
  season?: string;
  totalEpisodes: number;
  episodes: AnimeEpisode[];
}

export interface VideoServer {
  id?: string;
  label?: string;
  name: string;
  category?: 'sub' | 'dub' | 'hardsub';
  serverSlot?: 'omega' | 'moon' | 'extra';
  audioLanguage?: 'sub' | 'dub';
  subtitleType?: 'softsub' | 'hardsub' | 'none';
  provider?: 'mux' | 'cloudflare_stream' | 'cloudfront_s3' | 'custom_hls' | 'direct';
  assetId?: string;
  seasonNumber?: number;
  url: string;
  episodeSlug?: string;
  fallbackUrl?: string;
  isDefault?: boolean;
  isDistinct?: boolean;
}

export interface ServerGroups {
  sub: VideoServer[];
  dub: VideoServer[];
  hardSub: VideoServer[];
}

export interface SubtitleTrack {
  file: string;
  label: string;
  kind?: string;
  default?: boolean;
}

export interface ResolvedStream {
  type: 'hls' | 'mp4' | 'iframe';
  hlsUrl?: string;
  fallbackHlsUrl?: string;
  videoUrl?: string;
  iframeUrl?: string;
  streamMode?: 'proxy' | 'direct';
  proxyReachable?: boolean;
  verifiedPlayable?: boolean;
  upstreamStatus?: number;
  provider?: 'mux' | 'cloudflare_stream' | 'cloudfront_s3' | 'custom_hls' | 'direct';
  assetId?: string;
  expiresAt?: string;
  tracks?: SubtitleTrack[];
  intro?: { start: number; end: number } | null;
  outro?: { start: number; end: number } | null;
  poster?: string;
}

export interface EpisodeDetails {
  title: string;
  slug: string;
  episodeId?: string;
  animeId?: string;
  seasonNumber?: number;
  episodeNumber?: string;
  subType?: 'sub' | 'dub' | string;
  sourceOrigin?: 'authorized_provider' | 'upstream_mirror';
  providerConfigured?: boolean;
  counterpartSlug?: string;
  href: string;
  currentEmbed: string;
  servers: VideoServer[];
  serverGroups?: ServerGroups;
  catalogEpisodes?: AnimeEpisode[];
  prevEpisode: { href: string; slug: string } | null;
  nextEpisode: { href: string; slug: string } | null;
  series: { href: string; slug: string; title: string } | null;
}

export interface WatchHistoryItem {
  animeSlug: string;
  animeTitle: string;
  poster: string;
  episodeNumber: string;
  episodeSlug: string;
  episodeTitle: string;
  watchedAt: number; // timestamp
  progressPercent?: number;
  progressSeconds?: number;
  durationSeconds?: number;
}

export interface BookmarkItem {
  slug: string;
  title: string;
  poster: string;
  subType?: string;
  type?: string;
  totalEpisodes?: number;
  addedAt: number;
}

export interface DirectoryFilters {
  page: number;
  order: 'popular' | 'update' | 'latest' | 'rating' | 'title' | 'titlereverse';
  status: '' | 'ongoing' | 'completed' | 'upcoming';
  type: '' | 'tv' | 'movie' | 'ova' | 'special';
  sub: '' | 'sub' | 'dub';
  genre: string;
}

export interface AnimeCharacter {
  id: number;
  name: string;
  image: string;
  role: string;
  voiceActor: string;
  voiceActorImage?: string;
}

export interface AnimeRelation {
  title: string;
  titleNative?: string;
  relationType: string;
  format: string;
  image: string;
  year?: number;
  episodes?: number;
}

export interface AnimeExtras {
  found: boolean;
  id?: number;
  malId?: number;
  titleEnglish?: string;
  titleRomaji?: string;
  titleNative?: string;
  synonyms?: string[];
  description?: string;
  bannerImage?: string;
  coverImage?: string;
  format?: string;
  status?: string;
  episodes?: number;
  duration?: string;
  season?: string;
  year?: number;
  airedFrom?: string;
  airedTo?: string;
  score?: string;
  genres?: string[];
  studios?: string[];
  nextAiringEpisode?: {
    airingAt: number;
    timeUntilAiring: number;
    episode: number;
  } | null;
  relations?: AnimeRelation[];
  characters?: AnimeCharacter[];
}

export interface PlayerPrefs {
  autoplay: boolean;
  autoNext: boolean;
  autoSkip: boolean;
}

export type TitleLanguage = 'en' | 'ja';
export type NavTab = 'home' | 'movies' | 'tv' | 'browse' | 'library';
