import React, { useState, useEffect, useRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Maximize2,
  Minimize2,
  AlertCircle,
  Search,
  LayoutGrid,
  List,
} from 'lucide-react';
import {
  EpisodeDetails,
  VideoServer,
  ResolvedStream,
  AnimeDetails,
  AnimeEpisode,
  AnimeExtras,
  PlayerPrefs,
} from '../types/anime';
import { api, storage } from '../services/api';
import { HlsVideoPlayer } from './HlsVideoPlayer';

interface PlayerViewProps {
  episodeSlugOrUrl: string;
  onBack: () => void;
  onSelectEpisode: (slugOrUrl: string) => void;
  onOpenSeries: (seriesSlugOrUrl: string) => void;
}

function formatCountdown(seconds: number): string {
  if (seconds <= 0) return 'Airing soon';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export const PlayerView: React.FC<PlayerViewProps> = ({
  episodeSlugOrUrl,
  onBack,
  onSelectEpisode,
  onOpenSeries,
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [episodeData, setEpisodeData] = useState<EpisodeDetails | null>(null);
  const [currentServerIndex, setCurrentServerIndex] = useState(0);
  const [resolvedStream, setResolvedStream] = useState<ResolvedStream | null>(null);
  const [loadingStream, setLoadingStream] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [theaterMode, setTheaterMode] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const [seriesDetails, setSeriesDetails] = useState<AnimeDetails | null>(null);
  const [extras, setExtras] = useState<AnimeExtras | null>(null);
  const [loadingSeries, setLoadingSeries] = useState(false);

  // Image 4 controls state
  const [prefs, setPrefs] = useState<PlayerPrefs>(() => storage.getPlayerPrefs());
  const [epViewMode, setEpViewMode] = useState<'grid' | 'list'>('grid');
  const [epSearch, setEpSearch] = useState('');
  const [epRange, setEpRange] = useState(0);

  const autoFallbackTriedRef = useRef<Set<number>>(new Set());
  const RANGE_SIZE = 100;

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [episodeSlugOrUrl]);

  const togglePref = (key: keyof PlayerPrefs) => {
    setPrefs((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      storage.setPlayerPrefs(next);
      return next;
    });
  };

  // Fetch episode details & ALL servers (Omega Server, Moon Server — never removed!)
  useEffect(() => {
    let isMounted = true;
    async function loadEpisode() {
      setLoading(true);
      setError(null);
      setResolvedStream(null);
      setStreamError(null);
      autoFallbackTriedRef.current = new Set();

      try {
        const data = await api.getEpisodeDetails(episodeSlugOrUrl);
        if (!isMounted) return;
        setEpisodeData(data);
        setCurrentServerIndex(0);

        const episodeNum = data.title.match(/Episode\s+(\d+(\.\d+)?)/i)?.[1] || '';
        storage.addToHistory({
          animeSlug: data.series?.slug || '',
          animeTitle: data.series?.title || data.title.split('Episode')[0].trim(),
          poster: '',
          episodeNumber: episodeNum,
          episodeSlug: data.slug,
          episodeTitle: data.title,
        });

        // Load series episodes list & AniList next episode countdown
        if (data.series?.slug || data.series?.href) {
          setLoadingSeries(true);
          api
            .getAnimeDetails(data.series.slug || data.series.href)
            .then((s) => {
              if (!isMounted) return;
              setSeriesDetails(s);
              if (s.poster) {
                storage.addToHistory({
                  animeSlug: s.slug,
                  animeTitle: s.title,
                  poster: s.poster,
                  episodeNumber: episodeNum,
                  episodeSlug: data.slug,
                  episodeTitle: data.title,
                });
              }
              api.getAnimeExtras(s.title).then((ex) => {
                if (isMounted && ex?.found) setExtras(ex);
              });
            })
            .catch(() => {})
            .finally(() => {
              if (isMounted) setLoadingSeries(false);
            });
        }
      } catch (err: any) {
        if (!isMounted) return;
        setError(err.message || 'Failed to load video episode');
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    loadEpisode();
    return () => {
      isMounted = false;
    };
  }, [episodeSlugOrUrl]);

  // Resolve active server into direct ad-free HLS stream (keeps all existing server resolution logic)
  const activeServerObj = episodeData?.servers[currentServerIndex];
  const activeServerUrl = activeServerObj?.url || episodeData?.currentEmbed || '';
  const activeServerFallback = activeServerObj?.fallbackUrl || '';

  useEffect(() => {
    if (!activeServerUrl) {
      setResolvedStream(null);
      return;
    }

    let isMounted = true;
    setLoadingStream(true);
    setStreamError(null);

    api
      .resolveStream(activeServerUrl, activeServerFallback)
      .then((stream) => {
        if (!isMounted) return;
        setResolvedStream(stream);
        setLoadingStream(false);
      })
      .catch((err: any) => {
        if (!isMounted) return;
        const totalServers = episodeData?.servers.length || 0;
        autoFallbackTriedRef.current.add(currentServerIndex);
        if (totalServers > 1) {
          const nextIdx = (currentServerIndex + 1) % totalServers;
          if (!autoFallbackTriedRef.current.has(nextIdx)) {
            setCurrentServerIndex(nextIdx);
            return;
          }
        }
        setResolvedStream(null);
        setStreamError(err.message || 'Unable to load stream from this server.');
        setLoadingStream(false);
      });

    return () => {
      isMounted = false;
    };
  }, [activeServerUrl, activeServerFallback, reloadKey, episodeData, currentServerIndex]);

  // Jump episode range dropdown to active episode automatically
  const sortedEpisodes: AnimeEpisode[] = seriesDetails
    ? [...seriesDetails.episodes].sort((a, b) => (parseFloat(a.number) || 0) - (parseFloat(b.number) || 0))
    : [];

  useEffect(() => {
    if (!episodeData || sortedEpisodes.length === 0) return;
    const activeIdx = sortedEpisodes.findIndex(
      (ep) =>
        ep.slug === episodeData.slug ||
        ep.href === episodeData.href ||
        episodeSlugOrUrl.includes(ep.slug)
    );
    if (activeIdx >= 0) {
      setEpRange(Math.floor(activeIdx / RANGE_SIZE));
    }
  }, [episodeData?.slug, sortedEpisodes.length]);

  const handlePlayerFatalError = () => {
    const totalServers = episodeData?.servers.length || 0;
    if (totalServers > 1) {
      const nextIdx = (currentServerIndex + 1) % totalServers;
      if (!autoFallbackTriedRef.current.has(nextIdx)) {
        autoFallbackTriedRef.current.add(currentServerIndex);
        setCurrentServerIndex(nextIdx);
      }
    }
  };

  const handleVideoEnded = () => {
    if (prefs.autoNext && episodeData?.nextEpisode) {
      onSelectEpisode(episodeData.nextEpisode.slug || episodeData.nextEpisode.href);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-12 pt-24 sm:pt-28 pb-28">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 xl:col-span-9">
            <div className="relative aspect-video w-full overflow-hidden rounded-3xl border border-white/10 bg-[radial-gradient(ellipse_at_top_right,#1e4f8c_0%,#091322_45%,#05070b_100%)] flex items-center justify-center">
              <div className="flex items-center gap-3 text-white">
                <span className="text-base sm:text-lg font-bold tracking-tight">Loading</span>
                <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/80 border-t-transparent" />
              </div>
            </div>
          </div>
          <div className="lg:col-span-4 xl:col-span-3 h-96 animate-pulse rounded-3xl border border-white/10 bg-white/[0.04]" />
        </div>
      </div>
    );
  }

  if (error || !episodeData) {
    return (
      <div className="mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-12 pt-32 pb-28 flex flex-col items-center text-center">
        <AlertCircle className="mb-3 h-12 w-12 text-rose-400" />
        <h2 className="text-xl font-bold text-white mb-2">Failed to load video stream</h2>
        <p className="text-sm text-white/55 max-w-md mb-6">{error || 'Server stream unavailable'}</p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onBack}
            className="glass-btn rounded-full px-6 py-2.5 text-sm font-semibold text-white cursor-pointer"
          >
            Go Back
          </button>
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="rounded-full bg-white px-6 py-2.5 text-sm font-bold text-black hover:bg-white/90 cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const currentServer: VideoServer | undefined =
    episodeData.servers[currentServerIndex] ||
    (episodeData.currentEmbed ? { name: 'Omega Server', url: episodeData.currentEmbed } : undefined);

  const seriesTitleDisplay =
    episodeData.series?.title ||
    seriesDetails?.title ||
    episodeData.title.split('Episode')[0].trim();

  const epNumDisplay =
    episodeData.title.match(/Episode\s+(\d+(\.\d+)?)/i)?.[1] || '';

  const epHeading = epNumDisplay ? `Episode ${epNumDisplay}` : episodeData.title;

  const rangeCount = Math.max(1, Math.ceil(sortedEpisodes.length / RANGE_SIZE));
  const visibleEpisodes = epSearch.trim()
    ? sortedEpisodes.filter(
        (ep) =>
          ep.number.toLowerCase().includes(epSearch.trim().toLowerCase()) ||
          ep.title.toLowerCase().includes(epSearch.trim().toLowerCase())
      )
    : sortedEpisodes.slice(epRange * RANGE_SIZE, (epRange + 1) * RANGE_SIZE);

  return (
    <div className="mx-auto w-full max-w-[1440px] px-5 sm:px-8 lg:px-12 pt-20 sm:pt-24 pb-32">
      {/* Main Image 4 Grid: Left Player + Controls / Right Episodes Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Video Viewport + Title/Controls + Toggles + Servers */}
        <div className={theaterMode ? 'lg:col-span-12' : 'lg:col-span-8 xl:col-span-9'}>
          {/* 16:9 Video Frame matching Image 4 ambient rounded frame */}
          <div className="relative aspect-video w-full overflow-hidden rounded-[26px] border border-white/10 bg-[radial-gradient(ellipse_at_top_right,#1e4f8c_0%,#0b192d_45%,#05070b_100%)] shadow-[0_24px_80px_rgba(0,0,0,0.75)]">
            {loadingStream ? (
              <div className="flex h-full w-full flex-col items-center justify-center gap-3 text-white">
                <div className="flex items-center gap-3">
                  <span className="text-base sm:text-xl font-bold tracking-tight">
                    Connecting {currentServer?.name || 'stream'}
                  </span>
                  <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/90 border-t-transparent" />
                </div>
              </div>
            ) : resolvedStream?.type === 'hls' && resolvedStream.hlsUrl ? (
              <HlsVideoPlayer
                key={`${resolvedStream.hlsUrl}-${reloadKey}`}
                hlsUrl={resolvedStream.hlsUrl}
                tracks={resolvedStream.tracks}
                intro={resolvedStream.intro}
                outro={resolvedStream.outro}
                poster={resolvedStream.poster || extras?.bannerImage}
                autoplay={prefs.autoplay}
                autoSkip={prefs.autoSkip}
                onEnded={handleVideoEnded}
                onFatalError={handlePlayerFatalError}
              />
            ) : resolvedStream?.type === 'iframe' && resolvedStream.iframeUrl ? (
              <iframe
                key={`${resolvedStream.iframeUrl}-${reloadKey}`}
                src={resolvedStream.iframeUrl}
                title={episodeData.title}
                allowFullScreen
                scrolling="no"
                className="h-full w-full border-0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center">
                <AlertCircle className="mb-2 h-10 w-10 text-rose-400" />
                <p className="text-sm font-medium text-white/85">
                  {streamError || 'Video stream unavailable'}
                </p>
                <button
                  type="button"
                  onClick={() => setReloadKey((k) => k + 1)}
                  className="mt-4 rounded-full bg-white px-6 py-2 text-xs font-bold text-black hover:bg-white/90 cursor-pointer"
                >
                  Retry Stream
                </button>
              </div>
            )}
          </div>

          {/* Series Kicker + Episode Heading + Action Circles matching Image 4 */}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              {episodeData.series?.slug || episodeData.series?.href ? (
                <button
                  type="button"
                  onClick={() => onOpenSeries(episodeData.series!.slug || episodeData.series!.href)}
                  className="text-[11px] sm:text-xs font-bold uppercase tracking-[0.09em] text-sky-400 hover:text-sky-300 transition-colors cursor-pointer truncate max-w-full block text-left"
                >
                  {seriesTitleDisplay}
                </button>
              ) : (
                <span className="text-[11px] sm:text-xs font-bold uppercase tracking-[0.09em] text-sky-400">
                  {seriesTitleDisplay}
                </span>
              )}
              <h1 className="mt-0.5 text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                {epHeading}
              </h1>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={!episodeData.prevEpisode}
                onClick={() =>
                  episodeData.prevEpisode &&
                  onSelectEpisode(episodeData.prevEpisode.slug || episodeData.prevEpisode.href)
                }
                aria-label="Previous episode"
                title="Previous episode"
                className={`flex h-10 w-10 items-center justify-center rounded-full border transition-all ${
                  episodeData.prevEpisode
                    ? 'glass-btn text-white cursor-pointer'
                    : 'border-white/[0.06] bg-white/[0.02] text-white/25 cursor-not-allowed'
                }`}
              >
                <ChevronLeft className="h-4 w-4" />
              </button>

              <button
                type="button"
                disabled={!episodeData.nextEpisode}
                onClick={() =>
                  episodeData.nextEpisode &&
                  onSelectEpisode(episodeData.nextEpisode.slug || episodeData.nextEpisode.href)
                }
                className={`inline-flex h-10 items-center gap-1 rounded-full px-5 text-xs font-bold transition-all ${
                  episodeData.nextEpisode
                    ? 'glass-btn text-white hover:bg-white hover:text-black cursor-pointer'
                    : 'border border-white/[0.06] bg-white/[0.02] text-white/25 cursor-not-allowed'
                }`}
              >
                <span>Next</span>
                <ChevronRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => setReloadKey((k) => k + 1)}
                aria-label="Reload stream"
                title="Reload current server"
                className="glass-btn flex h-10 w-10 items-center justify-center rounded-full text-white/85 hover:text-white cursor-pointer"
              >
                <RefreshCw className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => setTheaterMode((v) => !v)}
                aria-label={theaterMode ? 'Standard view' : 'Theater view'}
                title={theaterMode ? 'Standard view' : 'Theater view'}
                className="hidden lg:flex glass-btn h-10 w-10 items-center justify-center rounded-full text-white/85 hover:text-white cursor-pointer"
              >
                {theaterMode ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {/* Green Toggle Switches Row matching Image 4: Autoplay / Auto next / Auto skip */}
          <div className="mt-4 flex flex-wrap items-center gap-5 sm:gap-6">
            {[
              { key: 'autoplay' as const, label: 'Autoplay' },
              { key: 'autoNext' as const, label: 'Auto next' },
              { key: 'autoSkip' as const, label: 'Auto skip' },
            ].map((item) => {
              const enabled = prefs[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => togglePref(item.key)}
                  role="switch"
                  aria-checked={enabled}
                  className="inline-flex items-center gap-2.5 text-xs font-semibold text-white/90 hover:text-white cursor-pointer select-none"
                >
                  <span
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 ${
                      enabled ? 'bg-emerald-500' : 'bg-white/15'
                    }`}
                  >
                    <span
                      className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform duration-200 ${
                        enabled ? 'translate-x-[22px]' : 'translate-x-[3px]'
                      }`}
                    />
                  </span>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* Server Selector Panel matching Image 4 pills — ALL backend servers preserved! */}
          <div className="mt-5 rounded-3xl border border-white/[0.08] bg-white/[0.035] p-4 sm:p-5">
            <div className="flex flex-wrap items-center gap-3">
              <span className="w-24 shrink-0 text-[11px] font-bold uppercase tracking-wider text-white/45">
                Subtitled
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {episodeData.servers.map((server, idx) => {
                  const isActive = idx === currentServerIndex;
                  return (
                    <button
                      key={`${server.name}-${idx}`}
                      type="button"
                      onClick={() => {
                        autoFallbackTriedRef.current.add(idx);
                        setCurrentServerIndex(idx);
                        setReloadKey((k) => k + 1);
                      }}
                      className={`rounded-full px-5 py-2 text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                        isActive
                          ? 'bg-white text-black shadow-[0_6px_20px_rgba(255,255,255,0.2)]'
                          : 'border border-white/10 bg-white/[0.06] text-white/80 hover:bg-white/12 hover:text-white'
                      }`}
                    >
                      {server.name}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Right Sidebar Column: Episodes Panel matching Image 4 */}
        <aside className={theaterMode ? 'lg:col-span-12' : 'lg:col-span-4 xl:col-span-3'}>
          <div className="flex flex-col rounded-3xl border border-white/10 bg-white/[0.04] p-4 max-h-[680px]">
            {/* Header: Episodes + count + List/Grid toggle */}
            <div className="flex items-start justify-between gap-2 pb-3">
              <div>
                <h2 className="text-lg font-extrabold tracking-tight text-white">Episodes</h2>
                <p className="text-[11px] font-medium text-white/45 tabular-nums">
                  {sortedEpisodes.length || episodeData.servers.length > 0 ? `${sortedEpisodes.length} total` : 'Loading'}
                </p>
              </div>
              <div className="flex items-center rounded-full border border-white/10 bg-black/30 p-0.5">
                <button
                  type="button"
                  onClick={() => setEpViewMode('list')}
                  aria-label="List view"
                  className={`flex h-7 w-8 items-center justify-center rounded-full transition-colors cursor-pointer ${
                    epViewMode === 'list' ? 'bg-white/18 text-white' : 'text-white/45 hover:text-white'
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setEpViewMode('grid')}
                  aria-label="Grid view"
                  className={`flex h-7 w-8 items-center justify-center rounded-full transition-colors cursor-pointer ${
                    epViewMode === 'grid' ? 'bg-white/18 text-white' : 'text-white/45 hover:text-white'
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Search + Range Dropdown matching Image 4 */}
            <div className="flex items-center gap-2 mb-3">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/40" />
                <input
                  type="text"
                  value={epSearch}
                  onChange={(e) => setEpSearch(e.target.value)}
                  placeholder="Find episode"
                  className="w-full rounded-full border border-white/10 bg-white/[0.05] pl-8 pr-3 py-2 text-xs text-white placeholder:text-white/40 focus:border-sky-400 focus:outline-none"
                />
              </div>
              {rangeCount > 1 && !epSearch.trim() && (
                <select
                  value={epRange}
                  onChange={(e) => setEpRange(Number(e.target.value))}
                  aria-label="Episode range"
                  className="rounded-full border border-white/10 bg-[#0d1016] px-3 py-2 text-xs font-semibold text-white focus:border-sky-400 focus:outline-none tabular-nums cursor-pointer"
                >
                  {Array.from({ length: rangeCount }).map((_, idx) => {
                    const start = idx * RANGE_SIZE + 1;
                    const end = Math.min((idx + 1) * RANGE_SIZE, sortedEpisodes.length);
                    return (
                      <option key={idx} value={idx}>
                        {start}–{end}
                      </option>
                    );
                  })}
                </select>
              )}
            </div>

            {/* Real Next Episode Countdown Bar from AniList matching Image 4 */}
            {extras?.nextAiringEpisode && (
              <div className="mb-3 flex items-center justify-between rounded-2xl border border-sky-400/20 bg-sky-500/12 px-3.5 py-2.5 text-xs font-bold">
                <span className="text-sky-400">Next episode</span>
                <span className="text-white tabular-nums">
                  {formatCountdown(extras.nextAiringEpisode.timeUntilAiring)}
                </span>
              </div>
            )}

            {/* Episode Grid / List */}
            {loadingSeries ? (
              <div className="flex flex-col items-center justify-center gap-2 py-14">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-white/75 border-t-transparent" />
                <span className="text-xs text-white/45">Loading episodes...</span>
              </div>
            ) : sortedEpisodes.length > 0 ? (
              epViewMode === 'grid' ? (
                <div className="grid grid-cols-5 gap-2 overflow-y-auto pr-1">
                  {visibleEpisodes.map((ep) => {
                    const isCurrent =
                      ep.slug === episodeData.slug ||
                      ep.href === episodeData.href ||
                      episodeSlugOrUrl.includes(ep.slug);
                    return (
                      <button
                        key={ep.slug || ep.number}
                        type="button"
                        onClick={() => onSelectEpisode(ep.slug || ep.href)}
                        title={ep.title}
                        className={`flex h-11 items-center justify-center rounded-xl text-sm font-bold tabular-nums transition-all cursor-pointer ${
                          isCurrent
                            ? 'bg-white text-black shadow-[0_6px_18px_rgba(255,255,255,0.22)]'
                            : 'bg-white/[0.06] text-white/85 hover:bg-white/15 hover:text-white'
                        }`}
                      >
                        {ep.number}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex flex-col gap-1.5 overflow-y-auto pr-1">
                  {visibleEpisodes.map((ep) => {
                    const isCurrent =
                      ep.slug === episodeData.slug ||
                      ep.href === episodeData.href ||
                      episodeSlugOrUrl.includes(ep.slug);
                    return (
                      <button
                        key={ep.slug || ep.number}
                        type="button"
                        onClick={() => onSelectEpisode(ep.slug || ep.href)}
                        className={`flex items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs transition-all cursor-pointer ${
                          isCurrent
                            ? 'bg-white text-black font-bold'
                            : 'bg-white/[0.04] text-white/80 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="shrink-0 font-mono tabular-nums opacity-70">
                            {ep.number}
                          </span>
                          <span className="truncate">{ep.title}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )
            ) : (
              <div className="py-10 text-center text-xs text-white/45">
                Use Previous and Next controls to switch episodes.
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
