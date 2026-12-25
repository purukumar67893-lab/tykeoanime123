import React, { useState, useEffect } from 'react';
import { Play, Info, ChevronLeft, ChevronRight, Tv } from 'lucide-react';
import { AnimeCardItem, AnimeExtras, TitleLanguage } from '../types/anime';
import { api } from '../services/api';

interface HeroSpotlightProps {
  items: AnimeCardItem[];
  titleLang: TitleLanguage;
  onPlay: (item: AnimeCardItem) => void;
  onOpenDetails: (item: AnimeCardItem) => void;
}

export const HeroSpotlight: React.FC<HeroSpotlightProps> = ({
  items,
  titleLang,
  onPlay,
  onOpenDetails,
}) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [extrasMap, setExtrasMap] = useState<Record<string, AnimeExtras>>({});

  // Auto-advance spotlight carousel
  useEffect(() => {
    if (items.length <= 1 || isPaused) return;
    const timer = setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % items.length);
    }, 8000);
    return () => clearInterval(timer);
  }, [items.length, isPaused]);

  // Fetch AniList widescreen banner, synopsis & JP/EN titles for active item (and preload next)
  useEffect(() => {
    if (items.length === 0) return;
    const toFetch = [items[activeIndex], items[(activeIndex + 1) % items.length]].filter(Boolean);

    toFetch.forEach((item) => {
      if (!item || extrasMap[item.slug] !== undefined) return;
      // Mark as loading with found:false placeholder to avoid duplicate fetches
      setExtrasMap((prev) => (prev[item.slug] ? prev : { ...prev, [item.slug]: { found: false } }));
      api.getAnimeExtras(item.title).then((data) => {
        setExtrasMap((prev) => ({ ...prev, [item.slug]: data }));
      });
    });
  }, [activeIndex, items]);

  if (!items || items.length === 0) return null;

  const current = items[activeIndex];
  const extras = extrasMap[current.slug];

  const displayTitle =
    titleLang === 'ja' && extras?.titleNative
      ? extras.titleNative
      : extras?.titleEnglish || current.title;

  const backdropSrc = extras?.bannerImage || extras?.coverImage || current.image;
  const synopsis =
    extras?.description ||
    `Stream ${current.title} in high definition on TokyoAnime with fast ad-free Omega and Moon HD servers and complete episode tracking.`;

  const episodeLabel = extras?.episodes
    ? `${extras.episodes} episodes`
    : current.episode || 'Ongoing';

  const formatLabel = (extras?.format || current.type || 'TV').replace(/_/g, ' ');
  const durationLabel = extras?.duration || '24m';
  const yearLabel = extras?.airedFrom || (extras?.year ? String(extras.year) : '');

  const handlePrev = () => {
    setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
  };

  const handleNext = () => {
    setActiveIndex((prev) => (prev + 1) % items.length);
  };

  return (
    <section
      className="relative w-full min-h-[78vh] sm:min-h-[84vh] flex items-end overflow-hidden bg-[#05070b]"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
    >
      {/* Full-bleed background artwork matching Image 1 */}
      <div className="absolute inset-0">
        {backdropSrc ? (
          <img
            key={backdropSrc}
            src={backdropSrc}
            alt={displayTitle}
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover object-center sm:object-[center_22%] transition-opacity duration-700"
          />
        ) : (
          <div className="h-full w-full bg-gradient-to-br from-slate-900 via-[#070b14] to-[#05070b]" />
        )}

        {/* Cinematic dark obsidian gradient scrims fading seamlessly left & bottom */}
        <div className="absolute inset-0 bg-gradient-to-r from-[#05070b] via-[#05070b]/75 to-transparent" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#05070b] via-[#05070b]/25 to-black/45" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,transparent_0%,rgba(5,7,11,0.55)_75%)]" />
      </div>

      {/* Left/Right subtle hover arrows */}
      {items.length > 1 && (
        <>
          <button
            type="button"
            onClick={handlePrev}
            aria-label="Previous spotlight"
            className="hidden lg:flex absolute left-4 top-1/2 -translate-y-1/2 z-20 h-10 w-10 items-center justify-center rounded-full glass-btn text-white/75 hover:text-white opacity-0 hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={handleNext}
            aria-label="Next spotlight"
            className="hidden lg:flex absolute right-4 top-1/2 -translate-y-1/2 z-20 h-10 w-10 items-center justify-center rounded-full glass-btn text-white/75 hover:text-white opacity-0 hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </>
      )}

      {/* Content Container matching Image 1 */}
      <div className="relative z-10 mx-auto w-full max-w-[1440px] px-5 sm:px-8 lg:px-12 pb-28 sm:pb-32 pt-28 flex flex-col md:flex-row md:items-end justify-between gap-8">
        <div className="max-w-xl flex flex-col items-start">
          {/* Eyebrow: SPOTLIGHT #N · TV */}
          <div className="flex items-center gap-2 text-xs font-bold tracking-[0.09em] uppercase mb-3">
            <span className="text-sky-400">Spotlight #{activeIndex + 1}</span>
            <span className="text-white/40" aria-hidden="true">·</span>
            <span className="text-white/75">{formatLabel}</span>
          </div>

          {/* Giant Display Title */}
          <h1
            className="text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-white leading-[1.03] drop-shadow-[0_4px_24px_rgba(0,0,0,0.5)]"
            style={{ textWrap: 'balance' }}
          >
            {displayTitle}
          </h1>

          {/* Metadata Row: HD · N episodes · 24m · Year */}
          <div className="mt-4 flex flex-wrap items-center gap-2.5 text-xs sm:text-[13px] font-medium text-white/80 tabular-nums">
            <span className="inline-flex items-center rounded-md border border-white/25 bg-black/35 px-2 py-0.5 text-[11px] font-bold text-white tracking-wide">
              HD
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[11px] font-semibold text-white/90">
              <Tv className="h-3 w-3 text-white/70" />
              {episodeLabel}
            </span>
            <span className="text-white/75">{durationLabel}</span>
            {yearLabel && (
              <>
                <span className="text-white/35" aria-hidden="true">·</span>
                <span className="text-white/75">{yearLabel}</span>
              </>
            )}
          </div>

          {/* Synopsis */}
          <p className="mt-4 text-sm sm:text-[15px] leading-relaxed text-white/70 line-clamp-3 max-w-lg">
            {synopsis}
          </p>

          {/* Primary Actions: solid white Play pill + translucent glass Details pill */}
          <div className="mt-7 flex items-center gap-3">
            <button
              type="button"
              onClick={() => onPlay(current)}
              className="inline-flex items-center gap-2.5 rounded-full bg-white px-7 py-3 text-sm font-bold text-black shadow-[0_8px_30px_rgba(255,255,255,0.18)] hover:bg-white/90 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
            >
              <Play className="h-4 w-4 fill-black text-black" />
              <span>Play</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenDetails(current)}
              className="glass-btn inline-flex items-center gap-2 rounded-full px-6 py-3 text-sm font-semibold text-white active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
            >
              <Info className="h-4 w-4 text-white/85" />
              <span>Details</span>
            </button>
          </div>
        </div>

        {/* Bottom-right Carousel Indicators matching Image 1 */}
        {items.length > 1 && (
          <div className="flex items-center gap-2 shrink-0 self-start md:self-end md:mb-2">
            {items.map((it, idx) => (
              <button
                key={`${it.slug}-${idx}`}
                type="button"
                onClick={() => setActiveIndex(idx)}
                aria-label={`Spotlight slide ${idx + 1}`}
                className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer ${
                  idx === activeIndex
                    ? 'w-7 bg-white shadow-[0_0_12px_rgba(255,255,255,0.5)]'
                    : 'w-1.5 bg-white/30 hover:bg-white/60'
                }`}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
