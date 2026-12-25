import React, { useState } from 'react';
import { Play, Bookmark, Film } from 'lucide-react';
import { AnimeCardItem } from '../types/anime';

interface AnimeCardProps {
  item: AnimeCardItem;
  onSelect: (item: AnimeCardItem) => void;
  isBookmarked?: boolean;
  onToggleBookmark?: (item: AnimeCardItem) => void;
}

export const AnimeCard: React.FC<AnimeCardProps> = ({
  item,
  onSelect,
  isBookmarked = false,
  onToggleBookmark,
}) => {
  const [imgError, setImgError] = useState(false);

  const imageUrl = item.image || '';
  const hasImage = Boolean(imageUrl) && !imgError;

  return (
    <article
      onClick={() => onSelect(item)}
      className="group relative flex flex-col cursor-pointer select-none"
    >
      {/* Rounded Poster Frame */}
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-2xl bg-white/[0.04] ring-1 ring-white/[0.08] transition-all duration-200 group-hover:ring-white/25 group-hover:-translate-y-1">
        {hasImage ? (
          <img
            src={imageUrl}
            alt={item.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-slate-900 to-[#090c12] p-4 text-center">
            <Film className="mb-2 h-8 w-8 text-white/25" />
            <span className="line-clamp-3 text-xs font-semibold text-white/60">{item.title}</span>
          </div>
        )}

        {/* Subtle bottom scrim for hover play & bookmark */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-200" />

        {/* Bookmark button on hover or when saved */}
        {onToggleBookmark && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleBookmark(item);
            }}
            aria-label={isBookmarked ? 'Remove from watchlist' : 'Add to watchlist'}
            className={`absolute top-2.5 right-2.5 flex h-8 w-8 items-center justify-center rounded-full backdrop-blur-md transition-all cursor-pointer ${
              isBookmarked
                ? 'bg-sky-400 text-black opacity-100'
                : 'bg-black/60 text-white/85 opacity-0 group-hover:opacity-100 hover:bg-black/80 hover:text-white'
            }`}
          >
            <Bookmark className={`h-3.5 w-3.5 ${isBookmarked ? 'fill-black' : ''}`} />
          </button>
        )}

        {/* Center Play overlay on hover */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-black shadow-xl">
            <Play className="h-5 w-5 fill-black ml-0.5" />
          </div>
        </div>
      </div>

      {/* Clean unboxed title + typographic metadata */}
      <div className="mt-2.5 px-0.5">
        <h3 className="line-clamp-1 text-[13px] sm:text-sm font-semibold text-white/95 group-hover:text-sky-400 transition-colors">
          {item.title}
        </h3>
        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] sm:text-xs text-white/50 truncate tabular-nums">
          <span>{item.type || 'TV'}</span>
          {item.episode && (
            <>
              <span aria-hidden="true">·</span>
              <span className="truncate">{item.episode}</span>
            </>
          )}
          {item.subType && (
            <>
              <span aria-hidden="true">·</span>
              <span>{item.subType}</span>
            </>
          )}
        </div>
      </div>
    </article>
  );
};
