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

function getPlayableServers(data: EpisodeDetails | null): VideoServer[] {
  if (!data) return [];
  const groups = data.serverGroups;
  if (groups) {
    const grouped = [
      ...(groups.sub || []),
      ...(groups.dub || []),
      ...(groups.hardSub || []),
    ];
    if (grouped.length > 0) return grouped;
  }
  return data.servers || [];
}

function getServerDisplayName(server: VideoServer | undefined): string {
  if (!server) return 'this server';
  if (server.label) {
    const prefix =
      server.category === 'dub'
        ? 'Dubbed'
        : server.category === 'hardsub'
          ? 'Hard Sub'
          : server.category === 'sub'
            ? 'Subtitled'
            : '';
    return prefix ? `${prefix} ${server.label}` : server.label;
  }
  return server.name;
}

function getDefaultServerIndex(data: EpisodeDetails, list: VideoServer[]): number {
  const preferredCat = data.subType === 'dub' ? 'dub' : 'sub';
  const catIdx = list.findIndex((s) => s.category === preferredCat);
  if (catIdx >= 0) return catIdx;
  const hardSubIdx = list.findIndex((s) => s.category === 'hardsub');
  if (hardSubIdx >= 0) return hardSubIdx;
  return 0;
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
  const [episodeRetryKey, setEpisodeRetryKey] = useState(0);

  const [currentServerIndex, setCurrentServerIndex] = useState(0);
  const [resolvedStream, setResolvedStream] = useState<ResolvedStream | null>(null);
  const [loadingStream, setLoadingStream] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [altCheckState, setAltCheckState] = useState<'idle' | 'checking' | 'available' | 'unavailable'>('idle');
  const [altCheckReason, setAltCheckReason] = useState<string | null>(null);
  const [initialResumeTime, setInitialResumeTime] = useState(0);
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

  const streamAbortRef = useRef<AbortController | null>(null);
  const altCheckAbortRef = useRef<AbortController | null>(null);
  const streamReqIdRef = useRef(0);
  const hlsFallbackTriedRef = useRef(false);
  const isManualRetryRef = useRef(false);
  const isAutoSelectAllowedRef = useRef(true);
  const preResolvedRef = useRef<{ index: number; slug: string; stream: ResolvedStream } | null>(null);
  const preferredServerRef = useRef<{ category?: string; label?: string; name: string } | null>(null);
  const seriesSlugLoadedRef = useRef<string | null>(null);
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

  // Abort any in-flight stream & fallback-check requests immediately
  const abortStreamRequest = () => {
    streamReqIdRef.current += 1;
    if (streamAbortRef.current) {
      streamAbortRef.current.abort();
      streamAbortRef.current = null;
    }
    if (altCheckAbortRef.current) {
      altCheckAbortRef.current.abort();
      altCheckAbortRef.current = null;
    }
  };

  // Probe the alternative distinct server once when the current server fails (never bounces automatically)
  const checkAlternativeServer = (altServer: VideoServer | undefined, reqId: number) => {
    if (altCheckAbortRef.current) {
      altCheckAbortRef.current.abort();
      altCheckAbortRef.current = null;
    }
    if (!altServer || altServer.isDistinct === false) {
      setAltCheckState('unavailable');
      setAltCheckReason(null);
      return;
    }

    const controller = new AbortController();
    altCheckAbortRef.current = controller;
    setAltCheckState('checking');
    setAltCheckReason(null);

    api
      .resolveStream(altServer.url, {
        allowFallback: false,
        signal: controller.signal,
        timeoutMs: 9000,
      })
      .then((res) => {
        if (controller.signal.aborted || reqId !== streamReqIdRef.current) return;
        const altLabel = getServerDisplayName(altServer);
        // If direct stream had an upstream 403 block on server pre-flight, report truthfully
        if (res.streamMode === 'direct' && res.upstreamStatus === 403) {
          setAltCheckState('unavailable');
          setAltCheckReason(`${altLabel} also returned HTTP 403 from the video host.`);
          return;
        }
        setAltCheckState('available');
        setAltCheckReason(`${altLabel} responded and is available for this episode.`);
      })
      .catch((err: any) => {
        if (controller.signal.aborted || reqId !== streamReqIdRef.current || err?.name === 'AbortError') {
          return;
        }
        const altLabel = getServerDisplayName(altServer);
        setAltCheckState('unavailable');
        setAltCheckReason(err?.message || `${altLabel} is also unavailable for this episode.`);
      });
  };

  // Fetch episode details & ALL servers (Omega Server, Moon Server — never removed!)
  useEffect(() => {
    const controller = new AbortController();
    let isMounted = true;

    async function loadEpisode() {
      abortStreamRequest();
      setLoading(true);
      setError(null);
      setEpisodeData(null);
      setResolvedStream(null);
      setStreamError(null);
      setAltCheckState('idle');
      setAltCheckReason(null);
      setLoadingStream(false);
      hlsFallbackTriedRef.current = false;

      try {
        const data = await api.getEpisodeDetails(episodeSlugOrUrl, controller.signal);
        if (!isMounted) return;
        setEpisodeData(data);

        // Allow automatic verified-server selection on initial episode load
        isAutoSelectAllowedRef.current = true;
        preResolvedRef.current = null;

        // Preserve user's chosen server row & slot when moving across episodes
        const playable = getPlayableServers(data);
        const preferred = preferredServerRef.current;
        let preservedIdx = -1;
        if (preferred) {
          if (preferred.category && preferred.label) {
            preservedIdx = playable.findIndex(
              (s) => s.category === preferred.category && s.label === preferred.label
            );
          }
          if (preservedIdx < 0 && preferred.category) {
            preservedIdx = playable.findIndex((s) => s.category === preferred.category);
          }
          if (preservedIdx < 0) {
            preservedIdx = playable.findIndex((s) => s.name === preferred.name);
          }
        }
        setCurrentServerIndex(preservedIdx >= 0 ? preservedIdx : getDefaultServerIndex(data, playable));

        const savedProgress = storage.getProgress(data.slug);
        setInitialResumeTime(savedProgress?.currentTime || 0);

        const episodeNum =
          data.episodeNumber || data.title.match(/Episode\s+(\d+(?:\.\d+)?)/i)?.[1] || '';
        storage.addToHistory({
          animeSlug: data.series?.slug || '',
          animeTitle: data.series?.title || data.title.split('Episode')[0].trim(),
          poster: '',
          episodeNumber: episodeNum,
          episodeSlug: data.slug,
          episodeTitle: data.title,
        });

        // Load series episodes list & AniList next episode countdown (skip re-fetch when already loaded for same anime)
        const nextSeriesKey = data.series?.slug || data.series?.href || '';
        if (nextSeriesKey && nextSeriesKey !== seriesSlugLoadedRef.current) {
          seriesSlugLoadedRef.current = nextSeriesKey;
          if (data.sourceOrigin === 'authorized_provider' && data.catalogEpisodes?.length) {
            setSeriesDetails({
              title: data.series?.title || data.title,
              slug: nextSeriesKey,
              href: data.series?.href || `/anime/${nextSeriesKey}/`,
              poster: '',
              synopsis: '',
              genres: [],
              status: 'Unknown',
              studio: 'Unknown',
              released: 'Unknown',
              type: 'TV',
              totalEpisodes: data.catalogEpisodes.length,
              episodes: data.catalogEpisodes,
            });
            setLoadingSeries(false);
          } else {
            setSeriesDetails(null);
            setExtras(null);
            setLoadingSeries(true);
            api
              .getAnimeDetails(nextSeriesKey)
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
              .catch(() => {
                if (isMounted) seriesSlugLoadedRef.current = null;
              })
              .finally(() => {
                if (isMounted) setLoadingSeries(false);
              });
          }
        }
      } catch (err: any) {
        if (!isMounted || err?.name === 'AbortError') return;
        setError(err.message || 'Failed to load video episode');
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    loadEpisode();
    return () => {
      isMounted = false;
      controller.abort();
      abortStreamRequest();
    };
  }, [episodeSlugOrUrl, episodeRetryKey]);

  const playableServers = getPlayableServers(episodeData);
  const activeServerObj = playableServers[currentServerIndex];
  const activeServerUrl = activeServerObj?.url || episodeData?.currentEmbed || '';
  const activeEpisodeSlug = episodeData?.slug || '';

  const findAlternativeServer = (
    list: VideoServer[],
    activeIdx: number,
    options?: { sameLanguageOnly?: boolean; preferHardSub?: boolean }
  ) => {
    if (!list.length) return { index: -1, server: undefined as VideoServer | undefined };
    const active = list[activeIdx];
    const activeUrl = active?.url;
    const isSameLanguage = (s: VideoServer) => {
      if (!active?.category || !s.category) return true;
      if (s.category === 'hardsub' || active.category === 'hardsub') return true;
      return s.category === active.category;
    };

    const candidates = list
      .map((s, i) => ({ server: s, index: i }))
      .filter(
        ({ server, index }) =>
          index !== activeIdx &&
          server.url !== activeUrl &&
          server.isDistinct !== false &&
          (!options?.sameLanguageOnly || isSameLanguage(server))
      );

    if (!candidates.length) return { index: -1, server: undefined as VideoServer | undefined };

    if (options?.preferHardSub) {
      const hardSubCandidate = candidates.find((c) => c.server.category === 'hardsub');
      if (hardSubCandidate) return hardSubCandidate;
    }

    const sameLangCandidate = candidates.find((c) => isSameLanguage(c.server));
    return sameLangCandidate || candidates[0];
  };

  const getAutoPickCandidates = (list: VideoServer[], activeIdx: number) => {
    const active = list[activeIdx];
    const activeUrl = active?.url;
    const isSameLanguage = (s: VideoServer) => {
      if (!active?.category || !s.category) return true;
      if (s.category === 'hardsub') return true;
      if (active.category === 'hardsub') return s.category === (episodeData?.subType === 'dub' ? 'dub' : 'sub');
      return s.category === active.category;
    };

    return list
      .map((server, index) => ({ server, index }))
      .filter(
        ({ server, index }) =>
          index !== activeIdx &&
          server.url !== activeUrl &&
          server.isDistinct !== false &&
          isSameLanguage(server)
      )
      .sort((a, b) => {
        const aScore = a.server.category === 'hardsub' ? 0 : 1;
        const bScore = b.server.category === 'hardsub' ? 0 : 1;
        return aScore - bScore;
      });
  };

  // Resolve the selected server (and on initial load only, auto-pick the verified alternative if default returned HTTP 403)
  useEffect(() => {
    if (!activeEpisodeSlug || !activeServerUrl) {
      setResolvedStream(null);
      setLoadingStream(false);
      return;
    }

    // Consume pre-verified stream passed from automatic initial server selection (avoids duplicate request)
    if (
      preResolvedRef.current &&
      preResolvedRef.current.slug === activeEpisodeSlug &&
      preResolvedRef.current.index === currentServerIndex
    ) {
      const pre = preResolvedRef.current.stream;
      preResolvedRef.current = null;
      hlsFallbackTriedRef.current = false;
      setResolvedStream(pre);
      setStreamError(null);
      setAltCheckState('idle');
      setAltCheckReason(null);
      setLoadingStream(false);
      return;
    }

    abortStreamRequest();
    const controller = new AbortController();
    streamAbortRef.current = controller;
    const reqId = streamReqIdRef.current;
    const forceFresh = isManualRetryRef.current;
    const allowAutoPick = isAutoSelectAllowedRef.current;
    isManualRetryRef.current = false;
    isAutoSelectAllowedRef.current = false;

    // Immediately stop & clear old player before connecting the selected server
    hlsFallbackTriedRef.current = false;
    setResolvedStream(null);
    setStreamError(null);
    setAltCheckState('idle');
    setAltCheckReason(null);
    setLoadingStream(true);

    const { server: altServer } = findAlternativeServer(playableServers, currentServerIndex, {
      preferHardSub: true,
    });
    const autoPickCandidates = getAutoPickCandidates(playableServers, currentServerIndex);

    api
      .resolveStream(activeServerUrl, {
        allowFallback: false,
        fresh: forceFresh,
        signal: controller.signal,
        timeoutMs: 15000,
      })
      .then(async (stream) => {
        if (controller.signal.aborted || reqId !== streamReqIdRef.current) return;

        // On initial load, if the default server is blocked by upstream HTTP 403,
        // probe distinct same-language / hard-sub mirrors and auto-select ONLY if verified playable.
        if (
          allowAutoPick &&
          !stream.verifiedPlayable &&
          stream.streamMode === 'direct' &&
          stream.upstreamStatus === 403 &&
          autoPickCandidates.length > 0
        ) {
          for (const candidate of autoPickCandidates) {
            try {
              const altStream = await api.resolveStream(candidate.server.url, {
                allowFallback: false,
                signal: controller.signal,
                timeoutMs: 10000,
              });
              if (controller.signal.aborted || reqId !== streamReqIdRef.current) return;
              if (altStream.verifiedPlayable) {
                preResolvedRef.current = {
                  index: candidate.index,
                  slug: activeEpisodeSlug,
                  stream: altStream,
                };
                setCurrentServerIndex(candidate.index);
                return;
              }
            } catch {
              if (controller.signal.aborted || reqId !== streamReqIdRef.current) return;
            }
          }
        }

        setResolvedStream(stream);
        setStreamError(null);
        setLoadingStream(false);
      })
      .catch(async (err: any) => {
        if (controller.signal.aborted || reqId !== streamReqIdRef.current || err?.name === 'AbortError') {
          return;
        }

        // On initial load failure, try verified same-language / hard-sub alternatives automatically before showing error
        if (allowAutoPick && autoPickCandidates.length > 0) {
          let fallbackNote: { state: 'available' | 'unavailable'; reason: string } | null = null;
          for (const candidate of autoPickCandidates) {
            const candidateLabel = getServerDisplayName(candidate.server);
            try {
              const altStream = await api.resolveStream(candidate.server.url, {
                allowFallback: false,
                signal: controller.signal,
                timeoutMs: 10000,
              });
              if (controller.signal.aborted || reqId !== streamReqIdRef.current) return;
              if (altStream.verifiedPlayable) {
                preResolvedRef.current = {
                  index: candidate.index,
                  slug: activeEpisodeSlug,
                  stream: altStream,
                };
                setCurrentServerIndex(candidate.index);
                return;
              }
              if (!fallbackNote) {
                if (altStream.streamMode === 'direct' && altStream.upstreamStatus === 403) {
                  fallbackNote = {
                    state: 'unavailable',
                    reason: `${candidateLabel} also returned HTTP 403 from the video host.`,
                  };
                } else {
                  fallbackNote = {
                    state: 'available',
                    reason: `${candidateLabel} responded and may work directly in your browser.`,
                  };
                }
              }
            } catch (altErr: any) {
              if (controller.signal.aborted || reqId !== streamReqIdRef.current || altErr?.name === 'AbortError') {
                return;
              }
              if (!fallbackNote) {
                fallbackNote = {
                  state: 'unavailable',
                  reason: altErr?.message || `${candidateLabel} is also unavailable for this episode.`,
                };
              }
            }
          }
          setResolvedStream(null);
          setStreamError(err.message || 'Unable to load stream from this server.');
          setLoadingStream(false);
          if (fallbackNote) {
            setAltCheckState(fallbackNote.state);
            setAltCheckReason(fallbackNote.reason);
          }
          return;
        }

        const formattedErr = err?.remediation
          ? `${err.message || 'Unable to load stream from this server.'} ${err.remediation}`
          : err.message || 'Unable to load stream from this server.';
        setResolvedStream(null);
        setStreamError(formattedErr);
        setLoadingStream(false);
        checkAlternativeServer(altServer, reqId);
      });

    return () => {
      controller.abort();
      if (streamAbortRef.current === controller) {
        streamAbortRef.current = null;
      }
      if (altCheckAbortRef.current) {
        altCheckAbortRef.current.abort();
        altCheckAbortRef.current = null;
      }
    };
  }, [activeEpisodeSlug, activeServerUrl, currentServerIndex, reloadKey]);

  // Complete ascending sorted episode list (multi-season safe, never loses episodes)
  const rawEpisodes: AnimeEpisode[] =
    seriesDetails?.episodes || episodeData?.catalogEpisodes || [];
  const sortedEpisodes: AnimeEpisode[] = [...rawEpisodes].sort((a, b) => {
    const sa = a.seasonNumber ?? 1;
    const sb = b.seasonNumber ?? 1;
    if (sa !== sb) return sa - sb;
    const na = parseFloat(a.number);
    const nb = parseFloat(b.number);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return 0;
  });

  const activeEpIdx = episodeData
    ? sortedEpisodes.findIndex(
        (ep) =>
          ep.slug === episodeData.slug ||
          ep.href === episodeData.href ||
          episodeSlugOrUrl === ep.slug ||
          episodeSlugOrUrl === ep.href
      )
    : -1;

  // Derive Previous / Next episode fallback from the full episode list if HTML rel links are missing
  const resolvedPrevEpisode =
    episodeData?.prevEpisode ||
    (activeEpIdx > 0
      ? {
          href: sortedEpisodes[activeEpIdx - 1].href,
          slug: sortedEpisodes[activeEpIdx - 1].slug,
        }
      : null);

  const resolvedNextEpisode =
    episodeData?.nextEpisode ||
    (activeEpIdx >= 0 && activeEpIdx < sortedEpisodes.length - 1
      ? {
          href: sortedEpisodes[activeEpIdx + 1].href,
          slug: sortedEpisodes[activeEpIdx + 1].slug,
        }
      : null);

  useEffect(() => {
    if (activeEpIdx >= 0) {
      setEpRange(Math.floor(activeEpIdx / RANGE_SIZE));
    }
  }, [activeEpIdx]);

  const handleSelectServer = (idx: number) => {
    const target = playableServers[idx];
    if (!episodeData || !target) return;
    preferredServerRef.current = {
      category: target.category,
      label: target.label,
      name: target.name,
    };
    isAutoSelectAllowedRef.current = false;
    preResolvedRef.current = null;
    abortStreamRequest();
    hlsFallbackTriedRef.current = false;
    setResolvedStream(null);
    setStreamError(null);
    setAltCheckState('idle');
    setAltCheckReason(null);
    setLoadingStream(true);

    if (idx === currentServerIndex) {
      isManualRetryRef.current = true;
      setReloadKey((k) => k + 1);
    } else {
      setCurrentServerIndex(idx);
    }
  };

  const handleRetryStream = () => {
    isAutoSelectAllowedRef.current = false;
    preResolvedRef.current = null;
    abortStreamRequest();
    hlsFallbackTriedRef.current = false;
    isManualRetryRef.current = true;
    setResolvedStream(null);
    setStreamError(null);
    setAltCheckState('idle');
    setAltCheckReason(null);
    setLoadingStream(true);
    setReloadKey((k) => k + 1);
  };

  const handlePlayerFatalError = (reason?: string) => {
    // If server provided a verified alternate delivery mode (proxy <-> direct) for the SAME server, try it once
    if (
      resolvedStream?.type === 'hls' &&
      resolvedStream.fallbackHlsUrl &&
      !hlsFallbackTriedRef.current
    ) {
      hlsFallbackTriedRef.current = true;
      setResolvedStream({
        ...resolvedStream,
        hlsUrl: resolvedStream.fallbackHlsUrl,
        fallbackHlsUrl: undefined,
      });
      return;
    }

    // Stop spinner, report error honestly, and check whether the alternative server is actually available
    setResolvedStream(null);
    setStreamError(reason || 'Playback failed on this server. Please retry or switch servers.');
    setLoadingStream(false);
    const { server: altServer } = findAlternativeServer(playableServers, currentServerIndex, {
      preferHardSub: true,
    });
    checkAlternativeServer(altServer, streamReqIdRef.current);
  };

  const handleProgressSave = (currentTime: number, duration: number) => {
    if (episodeData?.slug) {
      storage.saveProgress(episodeData.slug, currentTime, duration);
    }
  };

  const handleVideoEnded = () => {
    if (prefs.autoNext && resolvedNextEpisode) {
      onSelectEpisode(resolvedNextEpisode.slug || resolvedNextEpisode.href);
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
            onClick={() => setEpisodeRetryKey((k) => k + 1)}
            className="rounded-full bg-white px-6 py-2.5 text-sm font-bold text-black hover:bg-white/90 cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const currentServer: VideoServer | undefined =
    playableServers[currentServerIndex] ||
    (episodeData.currentEmbed ? { name: 'Server 1', label: 'Server 1', url: episodeData.currentEmbed } : undefined);
  const currentServerLabel = getServerDisplayName(currentServer);

  const { index: alternativeServerIndex, server: alternativeServer } = findAlternativeServer(
    playableServers,
    currentServerIndex,
    { preferHardSub: true }
  );
  const alternativeServerLabel = getServerDisplayName(alternativeServer);

  const showAltButton = Boolean(alternativeServer && altCheckState !== 'unavailable');
  const altStatusNote =
    altCheckState === 'checking'
      ? `Checking ${alternativeServerLabel}...`
      : altCheckState === 'unavailable' && alternativeServer
        ? `Both ${currentServerLabel} and ${alternativeServerLabel} are unavailable for this episode.`
        : altCheckReason;

  const seriesTitleDisplay =
    episodeData.series?.title ||
    seriesDetails?.title ||
    episodeData.title.split('Episode')[0].trim();

  const epNumDisplay =
    episodeData.episodeNumber ||
    episodeData.title.match(/Episode\s+(\d+(?:\.\d+)?)/i)?.[1] ||
    '';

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
                    Connecting {currentServerLabel}
                  </span>
                  <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/90 border-t-transparent" />
                </div>
              </div>
            ) : resolvedStream?.type === 'hls' && resolvedStream.hlsUrl ? (
              <HlsVideoPlayer
                key={`${activeEpisodeSlug}-${currentServerIndex}-${resolvedStream.hlsUrl}-${reloadKey}`}
                hlsUrl={resolvedStream.hlsUrl}
                streamType="hls"
                tracks={resolvedStream.tracks}
                intro={resolvedStream.intro}
                outro={resolvedStream.outro}
                poster={resolvedStream.poster || extras?.bannerImage}
                autoplay={prefs.autoplay}
                autoSkip={prefs.autoSkip}
                initialTime={initialResumeTime}
                onProgress={handleProgressSave}
                onEnded={handleVideoEnded}
                onFatalError={handlePlayerFatalError}
                onRetry={handleRetryStream}
                alternativeServerName={showAltButton ? alternativeServerLabel : undefined}
                onSwitchServer={
                  showAltButton ? () => handleSelectServer(alternativeServerIndex) : undefined
                }
                errorNote={altStatusNote}
              />
            ) : resolvedStream?.type === 'mp4' && resolvedStream.videoUrl ? (
              <HlsVideoPlayer
                key={`${activeEpisodeSlug}-${currentServerIndex}-${resolvedStream.videoUrl}-${reloadKey}`}
                hlsUrl={resolvedStream.videoUrl}
                streamType="mp4"
                tracks={resolvedStream.tracks}
                intro={resolvedStream.intro}
                outro={resolvedStream.outro}
                poster={resolvedStream.poster || extras?.bannerImage}
                autoplay={prefs.autoplay}
                autoSkip={prefs.autoSkip}
                initialTime={initialResumeTime}
                onProgress={handleProgressSave}
                onEnded={handleVideoEnded}
                onFatalError={handlePlayerFatalError}
                onRetry={handleRetryStream}
                alternativeServerName={showAltButton ? alternativeServerLabel : undefined}
                onSwitchServer={
                  showAltButton ? () => handleSelectServer(alternativeServerIndex) : undefined
                }
                errorNote={altStatusNote}
              />
            ) : resolvedStream?.type === 'iframe' && resolvedStream.iframeUrl ? (
              <iframe
                key={`${activeEpisodeSlug}-${resolvedStream.iframeUrl}-${reloadKey}`}
                src={resolvedStream.iframeUrl}
                title={episodeData.title}
                allowFullScreen
                scrolling="no"
                referrerPolicy="origin"
                className="h-full w-full border-0 bg-black"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center">
                <AlertCircle className="mb-2 h-10 w-10 text-rose-400" />
                <p className="text-sm font-medium text-white/85 max-w-md">
                  {streamError || `${currentServerLabel} is currently unavailable.`}
                </p>
                {altStatusNote && (
                  <p className="mt-1.5 text-xs text-white/50 max-w-md">{altStatusNote}</p>
                )}
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleRetryStream}
                    className="rounded-full bg-white px-6 py-2 text-xs font-bold text-black hover:bg-white/90 cursor-pointer"
                  >
                    Retry Stream
                  </button>
                  {showAltButton && alternativeServer && (
                    <button
                      type="button"
                      onClick={() => handleSelectServer(alternativeServerIndex)}
                      className="rounded-full border border-white/15 bg-white/10 px-5 py-2 text-xs font-bold text-white hover:bg-white/20 cursor-pointer"
                    >
                      Switch to {alternativeServerLabel}
                    </button>
                  )}
                </div>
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
                disabled={!resolvedPrevEpisode}
                onClick={() =>
                  resolvedPrevEpisode &&
                  onSelectEpisode(resolvedPrevEpisode.slug || resolvedPrevEpisode.href)
                }
                aria-label="Previous episode"
                title="Previous episode"
                className={`flex h-10 w-10 items-center justify-center rounded-full border transition-all ${
                  resolvedPrevEpisode
                    ? 'glass-btn text-white cursor-pointer'
                    : 'border-white/[0.06] bg-white/[0.02] text-white/25 cursor-not-allowed'
                }`}
              >
                <ChevronLeft className="h-4 w-4" />
              </button>

              <button
                type="button"
                disabled={!resolvedNextEpisode}
                onClick={() =>
                  resolvedNextEpisode &&
                  onSelectEpisode(resolvedNextEpisode.slug || resolvedNextEpisode.href)
                }
                className={`inline-flex h-10 items-center gap-1 rounded-full px-5 text-xs font-bold transition-all ${
                  resolvedNextEpisode
                    ? 'glass-btn text-white hover:bg-white hover:text-black cursor-pointer'
                    : 'border border-white/[0.06] bg-white/[0.02] text-white/25 cursor-not-allowed'
                }`}
              >
                <span>Next</span>
                <ChevronRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={handleRetryStream}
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

          {/* Server Selector Panel matching SUBTITLED / DUBBED / HARD SUB layout with real available mirrors */}
          <div className="mt-5 rounded-3xl border border-white/[0.08] bg-white/[0.035] p-4 sm:p-5 space-y-3">
            {(() => {
              const hasGroups =
                Boolean(episodeData.serverGroups) &&
                ((episodeData.serverGroups?.sub.length || 0) > 0 ||
                  (episodeData.serverGroups?.dub.length || 0) > 0 ||
                  (episodeData.serverGroups?.hardSub.length || 0) > 0);

              if (!hasGroups) {
                return (
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="w-24 shrink-0 text-[11px] font-bold uppercase tracking-wider text-white/45">
                      {episodeData.subType === 'dub' ? 'Dubbed' : 'Subtitled'}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {playableServers.map((server, idx) => {
                        const isActive = idx === currentServerIndex;
                        return (
                          <button
                            key={server.id || `${server.name}-${idx}`}
                            type="button"
                            onClick={() => handleSelectServer(idx)}
                            title={server.name}
                            aria-pressed={isActive}
                            className={`rounded-full px-5 py-2 text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                              isActive
                                ? 'bg-white text-black shadow-[0_6px_20px_rgba(255,255,255,0.2)]'
                                : 'border border-white/10 bg-white/[0.06] text-white/80 hover:bg-white/12 hover:text-white'
                            }`}
                          >
                            {server.label || server.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              }

              const rows = [
                {
                  key: 'sub',
                  title: 'Subtitled',
                  items: episodeData.serverGroups?.sub || [],
                },
                {
                  key: 'dub',
                  title: 'Dubbed',
                  items: episodeData.serverGroups?.dub || [],
                },
                {
                  key: 'hardsub',
                  title: 'Hard Sub',
                  items: episodeData.serverGroups?.hardSub || [],
                },
              ].filter((row) => row.items.length > 0);

              let offset = 0;
              return rows.map((row) => {
                const startIdx = offset;
                offset += row.items.length;
                return (
                  <div key={row.key} className="flex flex-wrap items-center gap-3">
                    <span className="w-24 shrink-0 text-[11px] font-bold uppercase tracking-wider text-white/45">
                      {row.title}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {row.items.map((server, localIdx) => {
                        const flatIdx = startIdx + localIdx;
                        const isActive = flatIdx === currentServerIndex;
                        return (
                          <button
                            key={server.id || `${row.key}-${localIdx}`}
                            type="button"
                            onClick={() => handleSelectServer(flatIdx)}
                            title={server.name}
                            aria-pressed={isActive}
                            className={`rounded-full px-5 py-2 text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                              isActive
                                ? 'bg-white text-black shadow-[0_6px_20px_rgba(255,255,255,0.2)]'
                                : 'border border-white/10 bg-white/[0.06] text-white/80 hover:bg-white/12 hover:text-white'
                            }`}
                          >
                            {server.label || `Server ${localIdx + 1}`}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              });
            })()}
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
                      episodeSlugOrUrl === ep.slug ||
                      episodeSlugOrUrl === ep.href;
                    return (
                      <button
                        key={`${ep.slug || ep.href}-${ep.number}`}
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
                      episodeSlugOrUrl === ep.slug ||
                      episodeSlugOrUrl === ep.href;
                    return (
                      <button
                        key={`${ep.slug || ep.href}-${ep.number}`}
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
