import React from 'react';
import { Shuffle, User } from 'lucide-react';
import { TitleLanguage } from '../types/anime';

interface NavbarProps {
  onGoHome: () => void;
  onShuffle: () => void;
  titleLang: TitleLanguage;
  onChangeLang: (lang: TitleLanguage) => void;
  onOpenLibrary: () => void;
  bookmarkCount: number;
  shuffling?: boolean;
  solid?: boolean;
}

export const Navbar: React.FC<NavbarProps> = ({
  onGoHome,
  onShuffle,
  titleLang,
  onChangeLang,
  onOpenLibrary,
  bookmarkCount,
  shuffling = false,
  solid = false,
}) => {
  return (
    <header
      className={`fixed top-0 left-0 right-0 z-40 transition-colors duration-200 ${
        solid
          ? 'bg-[#05070b]/80 backdrop-blur-xl border-b border-white/[0.06]'
          : 'bg-gradient-to-b from-black/70 via-black/30 to-transparent'
      }`}
    >
      <div className="mx-auto flex h-16 sm:h-[72px] max-w-[1440px] items-center justify-between gap-4 px-5 sm:px-8 lg:px-12">
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          onClick={onGoHome}
          className="group flex items-center gap-2 whitespace-nowrap shrink-0 focus:outline-none cursor-pointer"
          aria-label="TokyoAnime Home"
        >
          <span className="text-xl sm:text-2xl font-extrabold tracking-tight text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.6)]">
            TOKYO<span className="text-sky-400">ANIME</span>
          </span>
        </button>

        {/* Zone 2: Minimal Utility Controls matching Image 1 & 4 */}
        <div className="flex items-center gap-2.5 shrink-0">
          {/* Random / Shuffle Anime */}
          <button
            type="button"
            onClick={onShuffle}
            disabled={shuffling}
            title="Play random anime"
            aria-label="Shuffle random anime"
            className="glass-btn flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full text-white/90 hover:text-white transition-all active:scale-95 cursor-pointer disabled:opacity-60"
          >
            <Shuffle className={`h-4 w-4 ${shuffling ? 'animate-spin' : ''}`} />
          </button>

          {/* Language toggle (EN | 日本語) */}
          <div
            className="glass-btn flex h-9 sm:h-10 items-center rounded-full p-1 text-xs font-semibold"
            role="group"
            aria-label="Title language"
          >
            <button
              type="button"
              onClick={() => onChangeLang('en')}
              className={`h-full rounded-full px-3 transition-all cursor-pointer whitespace-nowrap ${
                titleLang === 'en'
                  ? 'bg-white/22 text-white shadow-sm'
                  : 'text-white/65 hover:text-white'
              }`}
            >
              EN
            </button>
            <button
              type="button"
              onClick={() => onChangeLang('ja')}
              className={`h-full rounded-full px-3 transition-all cursor-pointer whitespace-nowrap ${
                titleLang === 'ja'
                  ? 'bg-white/22 text-white shadow-sm'
                  : 'text-white/65 hover:text-white'
              }`}
            >
              日本
            </button>
          </div>

          {/* Profile / Library shortcut */}
          <button
            type="button"
            onClick={onOpenLibrary}
            title="Open Library & Watchlist"
            aria-label="Open Library"
            className="glass-btn relative flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full text-white/90 hover:text-white transition-all active:scale-95 cursor-pointer"
          >
            <User className="h-4 w-4" />
            {bookmarkCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-sky-400 px-1 text-[9px] font-bold text-black tabular-nums">
                {bookmarkCount > 99 ? '99+' : bookmarkCount}
              </span>
            )}
          </button>
        </div>
      </div>
    </header>
  );
};
