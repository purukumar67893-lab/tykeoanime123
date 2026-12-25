import React, { useState, useEffect, useRef } from 'react';
import {
  Play,
  Bookmark,
  Heart,
  Share2,
  Check,
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  Search,
  AlertCircle,
} from 'lucide-react';
import { AnimeDetails, AnimeExtras, TitleLanguage } from '../types/anime';
import { api, storage } from '../services/api';

interface AnimeDetailViewProps {
  slugOrUrl: string;
  titleLang: TitleLanguage;
  onBack: () => void;
  onSelectEpisode: (episodeSlugOrUrl: string) => void;
  onSelectGenre: (genreSlug: string) => void;
  onSearchTitle: (title: string) => void;
  onToggleBookmark: (item: {
    slug: string;
    title: string;
    poster?: string;
    type?: string;
  }) => void;
  isBookmarked: boolean;
}

export const AnimeDetailView: React.FC<AnimeDetailViewProps> = ({
  slugOrUrl,
  titleLang,
  onBack,
  onSelectEpisode,
  onSelectGenre,
  onSearchTitle,
  onToggleBookmark,
  isBookmarked,
}) => {
  const [details, setDetails] = useState<AnimeDetails | null>(null);
  const [extras, setExtras] = useState<AnimeExtras | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [synopsisExpanded, setSynopsisExpanded] = useState(false);
  const [isFavorite, setIsFavorite] = useState(false);
  const [copied, setCopied] = useState(false);
  const [epSearch, setEpSearch] = useState('');
  const [epRange, setEpRange] = useState(0);

  const seasonsRef = useRef<HTMLDivElement>(null);
  const castRef = useRef<HTMLDivElement>(null);
  const episodesSectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let isMounted = true;
    setLoading(true);
    setError(null);
    setExtras(null);
    setSynopsisExpanded(false);
    setEpSearch('');
    setEpRange(0);
    window.scrollTo({ top: 0, behavior: 'smooth' });

    api
      .getAnimeDetails(slugOrUrl)
      .then((data) => {
        if (!isMounted) return;
        setDetails(data);
        setIsFavorite(storage.isFavorite(data.slug));
        // Fetch rich AniList metadata (banner, JP/EN titles, cast & voice actors, relations)
        api.getAnimeExtras(data.title).then((ex) => {
          if (isMounted && ex?.found) setExtras(ex);
        });
      })
      .catch((err) => {
        if (!isMounted) return;
        setError(err.message || 'Failed to load anime details');
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [slugOrUrl]);

  const scrollRow = (ref: React.RefObject<HTMLDivElement | null>, dir: -1 | 1) => {
    ref.current?.scrollBy({ left: dir * 420, behavior: 'smooth' });
  };

  const handleToggleFavorite = () => {
    if (!details) return;
    const next = storage.toggleFavorite({
      slug: details.slug,
      title: details.title,
      poster: details.poster || extras?.coverImage || '',
      type: details.type,
    });
    setIsFavorite(next);
  };

  const handleShare = () => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(window.location.href).catch(() => {});
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-12 pt-28 pb-24">
        <div className="flex flex-col md:flex-row gap-8 lg:gap-12 animate-pulse">
          <div className="w-56 sm:w-64 lg:w-72 shrink-0 aspect-[2/3] rounded-3xl bg-white/[0.06]" />
          <div className="flex-1 flex flex-col gap-4 pt-6">
            <div className="h-4 w-40 rounded bg-white/[0.06]" />
            <div className="h-14 w-3/4 rounded-lg bg-white/[0.08]" />
            <div className="h-6 w-48 rounded bg-white/[0.05]" />
            <div className="flex gap-3 pt-2">
              <div className="h-12 w-32 rounded-full bg-white/[0.1]" />
              <div className="h-12 w-12 rounded-full bg-white/[0.06]" />
              <div className="h-12 w-12 rounded-full bg-white/[0.06]" />
            </div>
            <div className="h-24 w-full max-w-2xl rounded-xl bg-white/[0.05] mt-2" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !details) {
    return (
      <div className="mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-12 pt-32 pb-24 flex flex-col items-center text-center">
        <AlertCircle className="h-12 w-12 text-rose-400 mb-3" />
        <h2 className="text-xl font-bold text-white mb-2">Unable to load anime</h2>
        <p className="text-sm text-white/55 max-w-md mb-6">{error || 'Anime details unavailable.'}</p>
        <button
          type="button"
          onClick={onBack}
          className="rounded-full bg-white px-6 py-2.5 text-sm font-bold text-black hover:bg-white/90 cursor-pointer"
        >
          Go Back
        </button>
      </div>
    );
  }

  const displayTitle =
    titleLang === 'ja' && extras?.titleNative
      ? extras.titleNative
      : extras?.titleEnglish || details.title;

  const posterSrc = extras?.coverImage || details.poster;
  const ambientSrc = extras?.bannerImage || posterSrc;
  const synopsis = extras?.description || details.synopsis || 'No synopsis available.';
  const genres = details.genres.length > 0 ? details.genres : extras?.genres || [];

  const statusRaw = details.status || extras?.status || 'Unknown';
  const statusLabel = statusRaw.replace(/_/g, ' ').toUpperCase();
  const formatLabel = (details.type || extras?.format || 'TV').replace(/_/g, ' ').toUpperCase();
  const yearDisplay = extras?.year || details.released;
  const durationDisplay = extras?.duration || details.duration || '24m';
  const scoreDisplay = extras?.score || details.rating;

  // Sort episodes ascending so Episode 1 is first for Play & grid
  const sortedEpisodes = [...details.episodes].sort((a, b) => {
    const na = parseFloat(a.number) || 0;
    const nb = parseFloat(b.number) || 0;
    return na - nb;
  });

  const firstEpisode = sortedEpisodes[0] || details.episodes[0];
  const RANGE_SIZE = 100;
  const rangeCount = Math.max(1, Math.ceil(sortedEpisodes.length / RANGE_SIZE));

  const filteredEpisodes = epSearch.trim()
    ? sortedEpisodes.filter(
        (ep) =>
          ep.number.toLowerCase().includes(epSearch.trim().toLowerCase()) ||
          ep.title.toLowerCase().includes(epSearch.trim().toLowerCase())
      )
    : sortedEpisodes.slice(epRange * RANGE_SIZE, (epRange + 1) * RANGE_SIZE);

  const relations = extras?.relations || [];
  const characters = extras?.characters || [];

  const normalizeGenreSlug = (g: string) =>
    g.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  return (
    <div className="relative min-h-screen w-full overflow-hidden bg-[#05070b]">
      {/* Ambient Blurred Backdrop matching Image 2 */}
      <div className="pointer-events-none absolute top-0 left-0 right-0 h-[78vh] overflow-hidden">
        {ambientSrc && (
          <img
            src={ambientSrc}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover opacity-30 blur-[60px] scale-110"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-[#05070b]/40 via-[#05070b]/65 to-[#05070b]" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#05070b]/85 via-transparent to-[#05070b]/60" />
      </div>

      {/* Main Content */}
      <div className="relative z-10 mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-12 pt-20 sm:pt-24 pb-32">
        {/* Back link */}
        <button
          type="button"
          onClick={onBack}
          className="mb-6 inline-flex items-center gap-2 rounded-full glass-btn px-4 py-2 text-xs font-semibold text-white/85 hover:text-white transition-all cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back</span>
        </button>

        {/* Image 2 Hero Split: Large Poster Left + Editorial Details Right */}
        <section className="flex flex-col md:flex-row gap-8 lg:gap-12 items-start">
          {/* Vertical Poster Card */}
          <div className="w-48 sm:w-60 lg:w-72 shrink-0 self-center md:self-start">
            <div className="overflow-hidden rounded-[22px] bg-white/[0.05] shadow-[0_28px_70px_rgba(0,0,0,0.75)] ring-1 ring-white/15">
              {posterSrc ? (
                <img
                  src={posterSrc}
                  alt={displayTitle}
                  referrerPolicy="no-referrer"
                  className="aspect-[2/3] w-full object-cover"
                />
              ) : (
                <div className="aspect-[2/3] w-full bg-slate-900" />
              )}
            </div>
          </div>

          {/* Right Info Column */}
          <div className="flex-1 min-w-0 flex flex-col items-start md:pt-4">
            {/* Eyebrow: TV · CURRENTLY AIRING */}
            <div className="flex flex-wrap items-center gap-2.5 text-xs font-bold tracking-[0.09em] uppercase">
              <span className="text-sky-400">{formatLabel}</span>
              <span className="text-white/60">{statusLabel}</span>
            </div>

            {/* Huge Display Title */}
            <h1
              className="mt-2 text-4xl sm:text-5xl lg:text-6xl font-extrabold uppercase tracking-tight text-white leading-[1.03]"
              style={{ textWrap: 'balance' }}
            >
              {displayTitle}
            </h1>

            {/* Metadata Pills Row */}
            <div className="mt-4 flex flex-wrap items-center gap-2.5 text-xs sm:text-[13px] font-semibold text-white/75 tabular-nums">
              {scoreDisplay && (
                <span className="rounded-md border border-white/25 bg-black/40 px-2 py-0.5 text-[11px] text-white">
                  ★ {scoreDisplay}
                </span>
              )}
              <span className="rounded-md border border-white/25 bg-black/40 px-2 py-0.5 text-[11px] text-white">
                HD
              </span>
              {yearDisplay && <span>{yearDisplay}</span>}
              {durationDisplay && (
                <>
                  <span className="text-white/35" aria-hidden="true">·</span>
                  <span>{durationDisplay}</span>
                </>
              )}
              {sortedEpisodes.length > 0 && (
                <>
                  <span className="text-white/35" aria-hidden="true">·</span>
                  <span>{sortedEpisodes.length} eps</span>
                </>
              )}
            </div>

            {/* Primary Actions matching Image 2: White Play Pill + 3 Circular Labeled Buttons */}
            <div className="mt-7 flex flex-wrap items-start gap-4 sm:gap-5">
              <button
                type="button"
                disabled={!firstEpisode}
                onClick={() => firstEpisode && onSelectEpisode(firstEpisode.slug || firstEpisode.href)}
                className="inline-flex h-12 sm:h-13 items-center gap-2.5 rounded-full bg-white px-8 text-sm font-bold text-black shadow-[0_10px_30px_rgba(255,255,255,0.2)] hover:bg-white/90 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
              >
                <Play className="h-4 w-4 fill-black text-black" />
                <span>Play</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  onToggleBookmark({
                    slug: details.slug,
                    title: details.title,
                    poster: posterSrc,
                    type: details.type,
                  })
                }
                className="group flex flex-col items-center gap-1.5 cursor-pointer"
              >
                <span
                  className={`flex h-12 w-12 sm:h-13 sm:w-13 items-center justify-center rounded-full border transition-all ${
                    isBookmarked
                      ? 'bg-sky-400 border-sky-400 text-black'
                      : 'glass-btn text-white/90 group-hover:text-white'
                  }`}
                >
                  <Bookmark className={`h-5 w-5 ${isBookmarked ? 'fill-black' : ''}`} />
                </span>
                <span className="text-[11px] font-medium text-white/70 group-hover:text-white">
                  Watchlist
                </span>
              </button>

              <button
                type="button"
                onClick={handleToggleFavorite}
                className="group flex flex-col items-center gap-1.5 cursor-pointer"
              >
                <span
                  className={`flex h-12 w-12 sm:h-13 sm:w-13 items-center justify-center rounded-full border transition-all ${
                    isFavorite
                      ? 'bg-rose-500 border-rose-500 text-white'
                      : 'glass-btn text-white/90 group-hover:text-white'
                  }`}
                >
                  <Heart className={`h-5 w-5 ${isFavorite ? 'fill-white' : ''}`} />
                </span>
                <span className="text-[11px] font-medium text-white/70 group-hover:text-white">
                  Favorite
                </span>
              </button>

              <button
                type="button"
                onClick={handleShare}
                className="group flex flex-col items-center gap-1.5 cursor-pointer"
              >
                <span className="glass-btn flex h-12 w-12 sm:h-13 sm:w-13 items-center justify-center rounded-full text-white/90 group-hover:text-white transition-all">
                  {copied ? <Check className="h-5 w-5 text-emerald-400" /> : <Share2 className="h-5 w-5" />}
                </span>
                <span className="text-[11px] font-medium text-white/70 group-hover:text-white">
                  {copied ? 'Copied' : 'Share'}
                </span>
              </button>
            </div>

            {/* Synopsis with MORE / LESS toggle */}
            <div className="mt-7 max-w-2xl">
              <p
                className={`text-sm sm:text-[15px] leading-relaxed text-white/70 whitespace-pre-line ${
                  synopsisExpanded ? '' : 'line-clamp-4'
                }`}
              >
                {synopsis}
              </p>
              {synopsis.length > 220 && (
                <button
                  type="button"
                  onClick={() => setSynopsisExpanded((v) => !v)}
                  className="mt-2 text-xs font-extrabold uppercase tracking-wider text-white hover:text-sky-400 transition-colors cursor-pointer"
                >
                  {synopsisExpanded ? 'LESS' : 'MORE'}
                </button>
              )}
            </div>

            {/* Genre Pills matching Image 2 */}
            {genres.length > 0 && (
              <div className="mt-6 flex flex-wrap gap-2">
                {genres.map((genre) => (
                  <button
                    key={genre}
                    type="button"
                    onClick={() => onSelectGenre(normalizeGenreSlug(genre))}
                    className="rounded-full border border-white/15 bg-white/[0.06] px-4 py-1.5 text-xs font-semibold text-white/90 hover:bg-white hover:text-black transition-all cursor-pointer"
                  >
                    {genre}
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Image 3 Section: Seasons / Related */}
        {relations.length > 0 && (
          <section className="mt-14">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">Seasons</h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => scrollRow(seasonsRef, -1)}
                  aria-label="Scroll seasons left"
                  className="glass-btn flex h-8 w-8 items-center justify-center rounded-full text-white/75 hover:text-white cursor-pointer"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => scrollRow(seasonsRef, 1)}
                  aria-label="Scroll seasons right"
                  className="glass-btn flex h-8 w-8 items-center justify-center rounded-full text-white/75 hover:text-white cursor-pointer"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div
              ref={seasonsRef}
              className="flex gap-3.5 overflow-x-auto no-scrollbar pb-2"
            >
              {/* Current anime highlighted card with "Now" badge matching Image 3 */}
              <button
                type="button"
                onClick={() => episodesSectionRef.current?.scrollIntoView({ behavior: 'smooth' })}
                className="relative flex h-28 w-56 shrink-0 flex-col justify-end rounded-2xl border-2 border-white bg-white/[0.07] p-4 text-left overflow-hidden cursor-pointer"
              >
                <span className="absolute top-3 right-3 rounded-md bg-white px-2 py-0.5 text-[10px] font-extrabold text-black">
                  Now
                </span>
                <span className="line-clamp-2 text-sm font-extrabold uppercase tracking-tight text-white">
                  {displayTitle}
                </span>
              </button>

              {relations.map((rel, idx) => (
                <button
                  key={`${rel.title}-${idx}`}
                  type="button"
                  onClick={() => onSearchTitle(rel.title)}
                  className="group relative flex h-28 w-56 shrink-0 flex-col justify-end rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left overflow-hidden hover:border-white/30 transition-all cursor-pointer"
                >
                  {rel.image && (
                    <>
                      <img
                        src={rel.image}
                        alt=""
                        aria-hidden="true"
                        referrerPolicy="no-referrer"
                        className="absolute inset-0 h-full w-full object-cover opacity-25 transition-opacity group-hover:opacity-40"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/55 to-black/30" />
                    </>
                  )}
                  <span className="relative z-10 text-[10px] font-bold uppercase tracking-wider text-sky-400/90 mb-0.5">
                    {rel.relationType || rel.format}
                  </span>
                  <span className="relative z-10 line-clamp-2 text-xs sm:text-sm font-bold text-white group-hover:text-sky-300 transition-colors">
                    {titleLang === 'ja' && rel.titleNative ? rel.titleNative : rel.title}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Image 3 Section: Cast & Characters with REAL AniList Portraits & VAs */}
        {characters.length > 0 && (
          <section className="mt-14">
            <div className="mb-5 flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                  Cast &amp; Characters
                </h2>
                <ChevronRight className="h-5 w-5 text-white/40" />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => scrollRow(castRef, -1)}
                  aria-label="Scroll cast left"
                  className="glass-btn flex h-8 w-8 items-center justify-center rounded-full text-white/75 hover:text-white cursor-pointer"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => scrollRow(castRef, 1)}
                  aria-label="Scroll cast right"
                  className="glass-btn flex h-8 w-8 items-center justify-center rounded-full text-white/75 hover:text-white cursor-pointer"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div
              ref={castRef}
              className="flex gap-5 overflow-x-auto no-scrollbar pb-2"
            >
              {characters.map((char) => (
                <div
                  key={char.id}
                  className="flex w-28 shrink-0 flex-col items-center text-center"
                >
                  <div className="relative h-24 w-24">
                    <div className="h-24 w-24 overflow-hidden rounded-full bg-white/[0.06] ring-1 ring-white/10">
                      {char.image && (
                        <img
                          src={char.image}
                          alt={char.name}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover object-top"
                        />
                      )}
                    </div>
                    {char.voiceActorImage && (
                      <div
                        className="absolute -bottom-0.5 -right-0.5 h-9 w-9 overflow-hidden rounded-full bg-[#05070b] ring-2 ring-[#05070b]"
                        title={char.voiceActor}
                      >
                        <img
                          src={char.voiceActorImage}
                          alt={char.voiceActor}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover object-top"
                        />
                      </div>
                    )}
                  </div>
                  <p className="mt-2.5 w-full truncate text-xs font-bold text-white">
                    {char.name}
                  </p>
                  {char.voiceActor && (
                    <p className="mt-0.5 w-full truncate text-[11px] text-white/50">
                      {char.voiceActor}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Image 3 Section: Information Grid */}
        <section className="mt-14">
          <h2 className="mb-4 text-xl sm:text-2xl font-bold tracking-tight text-white">
            Information
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 rounded-3xl border border-white/[0.08] bg-white/[0.03] p-6 sm:p-7">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-white/40">
                Synonyms
              </p>
              <p className="mt-1.5 text-xs sm:text-sm font-semibold text-white/90">
                {extras?.synonyms && extras.synonyms.length > 0
                  ? extras.synonyms.slice(0, 2).join(', ')
                  : extras?.titleNative || details.title}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-white/40">
                Aired
              </p>
              <p className="mt-1.5 text-xs sm:text-sm font-semibold text-white/90 tabular-nums">
                {extras?.airedFrom || details.released}
                {extras?.airedTo ? ` – ${extras.airedTo}` : ''}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-white/40">
                Studios
              </p>
              <p className="mt-1.5 text-xs sm:text-sm font-semibold text-white/90">
                {details.studio !== 'Unknown'
                  ? details.studio
                  : extras?.studios?.join(', ') || 'Unknown'}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-white/40">
                Status
              </p>
              <p className="mt-1.5 text-xs sm:text-sm font-semibold text-white/90">
                {details.status}
              </p>
            </div>
          </div>
        </section>

        {/* Full Episode Grid inside Detail Page */}
        <section ref={episodesSectionRef} className="mt-14">
          <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-baseline gap-2.5">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                Episodes
              </h2>
              <span className="text-xs font-semibold text-white/45 tabular-nums">
                {sortedEpisodes.length} total
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/40" />
                <input
                  type="text"
                  value={epSearch}
                  onChange={(e) => setEpSearch(e.target.value)}
                  placeholder="Find episode"
                  className="w-40 sm:w-48 rounded-full border border-white/12 bg-white/[0.05] pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-white/40 focus:border-sky-400 focus:outline-none"
                />
              </div>

              {rangeCount > 1 && !epSearch.trim() && (
                <select
                  value={epRange}
                  onChange={(e) => setEpRange(Number(e.target.value))}
                  className="rounded-full border border-white/12 bg-[#0d1016] px-3 py-1.5 text-xs font-semibold text-white focus:border-sky-400 focus:outline-none tabular-nums cursor-pointer"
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
          </div>

          {sortedEpisodes.length === 0 ? (
            <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-12 text-center text-sm text-white/50">
              No episodes listed yet.
            </div>
          ) : (
            <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 xl:grid-cols-12 gap-2">
              {filteredEpisodes.map((ep) => (
                <button
                  key={ep.slug || ep.number}
                  type="button"
                  onClick={() => onSelectEpisode(ep.slug || ep.href)}
                  title={ep.title}
                  className="flex h-11 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-sm font-bold text-white/90 hover:bg-white hover:text-black hover:border-white transition-all tabular-nums cursor-pointer"
                >
                  {ep.number}
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
