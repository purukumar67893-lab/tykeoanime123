import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Subtitles, Settings, FastForward, AlertCircle } from 'lucide-react';
import { SubtitleTrack } from '../types/anime';

interface HlsVideoPlayerProps {
  hlsUrl: string;
  streamType?: 'hls' | 'mp4';
  tracks?: SubtitleTrack[];
  intro?: { start: number; end: number } | null;
  outro?: { start: number; end: number } | null;
  poster?: string;
  autoplay?: boolean;
  autoSkip?: boolean;
  initialTime?: number;
  onProgress?: (currentTime: number, duration: number) => void;
  onEnded?: () => void;
  onFatalError?: (reason?: string) => void;
  onRetry?: () => void;
  alternativeServerName?: string;
  onSwitchServer?: () => void;
  errorNote?: string | null;
}

interface QualityLevel {
  index: number;
  label: string;
}

const INITIAL_LOAD_TIMEOUT_MS = 15000;
const STALL_TIMEOUT_MS = 18000;
const MAX_NETWORK_RETRIES = 2;
const MAX_MEDIA_RETRIES = 2;

export const HlsVideoPlayer: React.FC<HlsVideoPlayerProps> = ({
  hlsUrl,
  streamType = 'hls',
  tracks = [],
  intro,
  outro,
  poster,
  autoplay = true,
  autoSkip = false,
  initialTime = 0,
  onProgress,
  onEnded,
  onFatalError,
  onRetry,
  alternativeServerName,
  onSwitchServer,
  errorNote,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const autoSkippedIntroRef = useRef(false);
  const autoSkippedOutroRef = useRef(false);
  const appliedInitialTimeRef = useRef(false);
  const lastProgressSavedRef = useRef(0);
  const loadTimerRef = useRef<number | null>(null);
  const stallTimerRef = useRef<number | null>(null);
  const fatalReportedRef = useRef(false);
  const isReadyRef = useRef(false);

  // Keep dynamic props in refs so toggling Autoplay/AutoSkip never tears down the HLS player
  const autoplayRef = useRef(autoplay);
  const autoSkipRef = useRef(autoSkip);
  const initialTimeRef = useRef(initialTime);
  const onProgressRef = useRef(onProgress);
  const onEndedRef = useRef(onEnded);
  const onFatalErrorRef = useRef(onFatalError);

  useEffect(() => {
    autoplayRef.current = autoplay;
  }, [autoplay]);

  useEffect(() => {
    autoSkipRef.current = autoSkip;
  }, [autoSkip]);

  useEffect(() => {
    initialTimeRef.current = initialTime;
  }, [initialTime]);

  useEffect(() => {
    onProgressRef.current = onProgress;
  }, [onProgress]);

  useEffect(() => {
    onEndedRef.current = onEnded;
  }, [onEnded]);

  useEffect(() => {
    onFatalErrorRef.current = onFatalError;
  }, [onFatalError]);

  const [levels, setLevels] = useState<QualityLevel[]>([]);
  const [currentLevel, setCurrentLevel] = useState<number>(-1);
  const [selectedSubtitle, setSelectedSubtitle] = useState<number>(-1);
  const [currentTime, setCurrentTime] = useState(0);
  const [isBuffering, setIsBuffering] = useState(true);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [showSubMenu, setShowSubMenu] = useState(false);

  const captionTracks = tracks.filter(
    (t) => t.file && t.kind !== 'thumbnails' && !t.file.includes('sprite')
  );

  const clearTimers = () => {
    if (loadTimerRef.current !== null) {
      window.clearTimeout(loadTimerRef.current);
      loadTimerRef.current = null;
    }
    if (stallTimerRef.current !== null) {
      window.clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  };

  const cleanupMediaElement = (video: HTMLVideoElement | null) => {
    if (hlsRef.current) {
      try {
        hlsRef.current.stopLoad();
        hlsRef.current.destroy();
      } catch {
        // ignore cleanup error
      }
      hlsRef.current = null;
    }
    if (video) {
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore cleanup error
      }
    }
  };

  const failPlayback = (message: string) => {
    if (fatalReportedRef.current) return;
    fatalReportedRef.current = true;
    clearTimers();
    cleanupMediaElement(videoRef.current);
    setIsBuffering(false);
    setPlaybackError(message);
    onFatalErrorRef.current?.(message);
  };

  // Pick default English subtitle if available
  useEffect(() => {
    if (captionTracks.length === 0) {
      setSelectedSubtitle(-1);
      return;
    }
    const defaultIdx = captionTracks.findIndex(
      (t) => t.default || t.label.toLowerCase().includes('english')
    );
    setSelectedSubtitle(defaultIdx >= 0 ? defaultIdx : 0);
  }, [hlsUrl, captionTracks.length]);

  // Reset auto-skip flags per stream
  useEffect(() => {
    autoSkippedIntroRef.current = false;
    autoSkippedOutroRef.current = false;
  }, [hlsUrl]);

  // Attach HLS or direct MP4 stream to native HTML5 <video>
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !hlsUrl) return;

    fatalReportedRef.current = false;
    isReadyRef.current = false;
    appliedInitialTimeRef.current = false;
    lastProgressSavedRef.current = 0;
    clearTimers();
    cleanupMediaElement(video);

    setIsBuffering(true);
    setPlaybackError(null);
    setLevels([]);
    setCurrentLevel(-1);
    setCurrentTime(0);

    // Hard timeout so the player can never spin forever
    loadTimerRef.current = window.setTimeout(() => {
      if (!isReadyRef.current && !fatalReportedRef.current) {
        failPlayback('Video loading timed out. Try retrying or switching servers.');
      }
    }, INITIAL_LOAD_TIMEOUT_MS);

    const markReady = () => {
      isReadyRef.current = true;
      if (loadTimerRef.current !== null) {
        window.clearTimeout(loadTimerRef.current);
        loadTimerRef.current = null;
      }
      if (stallTimerRef.current !== null) {
        window.clearTimeout(stallTimerRef.current);
        stallTimerRef.current = null;
      }
      setIsBuffering(false);
    };

    const isDirectMp4 =
      streamType === 'mp4' || hlsUrl.toLowerCase().split('?')[0].endsWith('.mp4');

    if (isDirectMp4) {
      video.src = hlsUrl;
      video.load();
      if (autoplayRef.current) {
        video.play().catch(() => {
          // Autoplay blocked by browser policy; user can press play
        });
      }
      return () => {
        clearTimers();
        cleanupMediaElement(video);
      };
    }

    let networkRetries = 0;
    let mediaRetries = 0;

    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 30,
        maxMaxBufferLength: 60,
        startLevel: -1,
        manifestLoadingTimeOut: 10000,
        manifestLoadingMaxRetry: 1,
        levelLoadingTimeOut: 10000,
        levelLoadingMaxRetry: 1,
        fragLoadingTimeOut: 15000,
        fragLoadingMaxRetry: 2,
      });
      hlsRef.current = hls;

      hls.loadSource(hlsUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
        if (fatalReportedRef.current) return;
        markReady();
        const parsedLevels: QualityLevel[] = data.levels
          .map((lvl, idx) => ({
            index: idx,
            label: lvl.height ? `${lvl.height}p` : `Level ${idx + 1}`,
          }))
          .sort((a, b) => {
            const ah = parseInt(a.label, 10) || 0;
            const bh = parseInt(b.label, 10) || 0;
            return bh - ah;
          });
        setLevels(parsedLevels);
        if (autoplayRef.current) {
          video.play().catch(() => {
            // Autoplay blocked by browser policy; user can press play
          });
        }
      });

      hls.on(Hls.Events.FRAG_BUFFERED, () => {
        if (!fatalReportedRef.current) markReady();
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (fatalReportedRef.current || !data.fatal) return;

        const httpStatus = data.response?.code;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          // Do not retry permanent HTTP errors (403/404/410)
          if (httpStatus && (httpStatus === 403 || httpStatus === 404 || httpStatus === 410)) {
            failPlayback(`Video stream unavailable (HTTP ${httpStatus}).`);
            return;
          }
          if (networkRetries < MAX_NETWORK_RETRIES) {
            networkRetries += 1;
            hls.startLoad();
            return;
          }
          failPlayback('Network error while loading the video stream.');
          return;
        }

        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          if (mediaRetries < MAX_MEDIA_RETRIES) {
            mediaRetries += 1;
            hls.recoverMediaError();
            return;
          }
          failPlayback('Video playback failed due to a media decoding error.');
          return;
        }

        failPlayback('Stream interrupted. Try retrying or switching servers.');
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = hlsUrl;
      video.load();
      const onLoaded = () => {
        if (fatalReportedRef.current) return;
        markReady();
        if (autoplayRef.current) video.play().catch(() => {});
      };
      video.addEventListener('loadedmetadata', onLoaded);
      return () => {
        video.removeEventListener('loadedmetadata', onLoaded);
        clearTimers();
        cleanupMediaElement(video);
      };
    } else {
      failPlayback('HLS playback is not supported in this browser.');
    }

    return () => {
      clearTimers();
      cleanupMediaElement(video);
    };
  }, [hlsUrl, streamType]);

  // Sync active subtitle track with <video> textTracks
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const textTracks = video.textTracks;
    for (let i = 0; i < textTracks.length; i++) {
      textTracks[i].mode = i === selectedSubtitle ? 'showing' : 'disabled';
    }
  }, [selectedSubtitle, hlsUrl, captionTracks.length]);

  const handleQualityChange = (levelIdx: number) => {
    setCurrentLevel(levelIdx);
    setShowQualityMenu(false);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = levelIdx;
    }
  };

  const handleTimeUpdate = (t: number) => {
    setCurrentTime(t);
    if (stallTimerRef.current !== null) {
      window.clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
    const video = videoRef.current;
    if (!video) return;

    // Throttled progress persistence for Resume Watching (~every 5s)
    if (onProgressRef.current && video.duration > 0 && Math.abs(t - lastProgressSavedRef.current) >= 5) {
      lastProgressSavedRef.current = t;
      onProgressRef.current(t, video.duration);
    }

    if (!autoSkipRef.current) return;

    if (
      intro &&
      intro.end > intro.start &&
      t >= intro.start &&
      t < intro.end - 1 &&
      !autoSkippedIntroRef.current
    ) {
      autoSkippedIntroRef.current = true;
      video.currentTime = intro.end;
    } else if (
      outro &&
      outro.end > outro.start &&
      t >= outro.start &&
      t < outro.end - 1 &&
      !autoSkippedOutroRef.current
    ) {
      autoSkippedOutroRef.current = true;
      video.currentTime = outro.end;
    }
  };

  const handleBufferingStart = () => {
    if (fatalReportedRef.current) return;
    setIsBuffering(true);
    if (isReadyRef.current && stallTimerRef.current === null) {
      stallTimerRef.current = window.setTimeout(() => {
        if (!fatalReportedRef.current && videoRef.current && !videoRef.current.paused) {
          failPlayback('Video playback stalled. Please retry or switch servers.');
        }
      }, STALL_TIMEOUT_MS);
    }
  };

  const handlePlaybackReady = () => {
    if (fatalReportedRef.current) return;
    isReadyRef.current = true;
    clearTimers();
    setIsBuffering(false);
    const video = videoRef.current;
    if (
      video &&
      !appliedInitialTimeRef.current &&
      initialTimeRef.current > 5 &&
      Number.isFinite(video.duration) &&
      initialTimeRef.current < video.duration - 15
    ) {
      appliedInitialTimeRef.current = true;
      try {
        video.currentTime = initialTimeRef.current;
      } catch {
        // ignore seek before ready
      }
    }
  };

  const handleVideoError = () => {
    if (fatalReportedRef.current) return;
    const mediaErr = videoRef.current?.error;
    // Ignore abort errors caused by switching sources
    if (mediaErr?.code === MediaError.MEDIA_ERR_ABORTED) return;
    const msg =
      mediaErr?.code === MediaError.MEDIA_ERR_NETWORK
        ? 'Network error while downloading the video.'
        : mediaErr?.code === MediaError.MEDIA_ERR_DECODE
          ? 'Video decoding failed for this stream.'
          : mediaErr?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
            ? 'This video format or source is not supported or unavailable.'
            : 'Unable to play this video stream.';
    failPlayback(msg);
  };

  const inIntro =
    intro &&
    intro.end > intro.start &&
    currentTime >= intro.start &&
    currentTime < intro.end - 1;

  const inOutro =
    outro &&
    outro.end > outro.start &&
    currentTime >= outro.start &&
    currentTime < outro.end - 1;

  const activeQualityLabel =
    currentLevel === -1
      ? 'Auto'
      : levels.find((l) => l.index === currentLevel)?.label || 'Auto';

  return (
    <div className="relative h-full w-full bg-black select-none group">
      <video
        ref={videoRef}
        controls
        playsInline
        crossOrigin={captionTracks.length > 0 ? 'anonymous' : undefined}
        poster={poster}
        onWaiting={handleBufferingStart}
        onStalled={handleBufferingStart}
        onPlaying={handlePlaybackReady}
        onCanPlay={handlePlaybackReady}
        onLoadedData={handlePlaybackReady}
        onPause={() => {
          if (stallTimerRef.current !== null) {
            window.clearTimeout(stallTimerRef.current);
            stallTimerRef.current = null;
          }
        }}
        onError={handleVideoError}
        onTimeUpdate={(e) => handleTimeUpdate(e.currentTarget.currentTime)}
        onEnded={() => onEndedRef.current?.()}
        className="h-full w-full bg-black object-contain"
      >
        {captionTracks.map((track, idx) => (
          <track
            key={`${track.file}-${idx}`}
            kind="subtitles"
            src={track.file}
            label={track.label || `Subtitle ${idx + 1}`}
            default={idx === selectedSubtitle}
          />
        ))}
      </video>

      {/* Buffering spinner matching Image 4 aesthetic */}
      {isBuffering && !playbackError && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/35 backdrop-blur-[2px]">
          <div className="h-9 w-9 animate-spin rounded-full border-2 border-white/85 border-t-transparent" />
        </div>
      )}

      {/* Playback error overlay */}
      {playbackError && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/85 p-6 text-center">
          <AlertCircle className="mb-2 h-10 w-10 text-rose-400" />
          <p className="text-sm font-medium text-white/85 max-w-md">{playbackError}</p>
          {errorNote && (
            <p className="mt-1.5 text-xs text-white/50 max-w-md">{errorNote}</p>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="rounded-full bg-white px-6 py-2 text-xs font-bold text-black hover:bg-white/90 cursor-pointer"
              >
                Retry Stream
              </button>
            )}
            {alternativeServerName && onSwitchServer && (
              <button
                type="button"
                onClick={onSwitchServer}
                className="rounded-full border border-white/15 bg-white/10 px-5 py-2 text-xs font-bold text-white hover:bg-white/20 cursor-pointer"
              >
                Switch to {alternativeServerName}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Top-right Quality & Subtitle Controls */}
      <div className="absolute top-3 right-3 z-20 flex items-center gap-2 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
        {captionTracks.length > 0 && (
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowSubMenu((v) => !v);
                setShowQualityMenu(false);
              }}
              className="flex items-center gap-1.5 rounded-full bg-black/75 border border-white/15 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-md hover:bg-black/90 cursor-pointer"
              title="Subtitles"
            >
              <Subtitles className="h-3.5 w-3.5 text-sky-400" />
              <span>{selectedSubtitle >= 0 ? 'CC On' : 'CC Off'}</span>
            </button>

            {showSubMenu && (
              <div className="absolute right-0 mt-1.5 w-44 max-h-56 overflow-y-auto rounded-2xl border border-white/15 bg-[#0a0d14]/95 p-1.5 shadow-2xl backdrop-blur-xl">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSubtitle(-1);
                    setShowSubMenu(false);
                  }}
                  className={`w-full rounded-xl px-3 py-1.5 text-left text-xs font-semibold cursor-pointer ${
                    selectedSubtitle === -1
                      ? 'bg-white text-black'
                      : 'text-white/75 hover:bg-white/10'
                  }`}
                >
                  Off
                </button>
                {captionTracks.map((t, idx) => (
                  <button
                    key={`${t.label}-${idx}`}
                    type="button"
                    onClick={() => {
                      setSelectedSubtitle(idx);
                      setShowSubMenu(false);
                    }}
                    className={`w-full truncate rounded-xl px-3 py-1.5 text-left text-xs font-semibold cursor-pointer ${
                      selectedSubtitle === idx
                        ? 'bg-white text-black'
                        : 'text-white/75 hover:bg-white/10'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {levels.length > 0 && (
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowQualityMenu((v) => !v);
                setShowSubMenu(false);
              }}
              className="flex items-center gap-1.5 rounded-full bg-black/75 border border-white/15 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-md hover:bg-black/90 cursor-pointer"
              title="Video Quality"
            >
              <Settings className="h-3.5 w-3.5 text-sky-400" />
              <span>{activeQualityLabel}</span>
            </button>

            {showQualityMenu && (
              <div className="absolute right-0 mt-1.5 w-32 rounded-2xl border border-white/15 bg-[#0a0d14]/95 p-1.5 shadow-2xl backdrop-blur-xl">
                <button
                  type="button"
                  onClick={() => handleQualityChange(-1)}
                  className={`w-full rounded-xl px-3 py-1.5 text-left text-xs font-semibold cursor-pointer ${
                    currentLevel === -1
                      ? 'bg-white text-black'
                      : 'text-white/75 hover:bg-white/10'
                  }`}
                >
                  Auto
                </button>
                {levels.map((lvl) => (
                  <button
                    key={lvl.index}
                    type="button"
                    onClick={() => handleQualityChange(lvl.index)}
                    className={`w-full rounded-xl px-3 py-1.5 text-left text-xs font-semibold cursor-pointer ${
                      currentLevel === lvl.index
                        ? 'bg-white text-black'
                        : 'text-white/75 hover:bg-white/10'
                    }`}
                  >
                    {lvl.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Skip Intro / Skip Outro button */}
      {(inIntro || inOutro) && (
        <button
          type="button"
          onClick={() => {
            if (videoRef.current) {
              videoRef.current.currentTime = inIntro ? intro!.end : outro!.end;
            }
          }}
          className="absolute bottom-14 right-4 z-20 flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-bold text-black shadow-xl hover:bg-white/90 transition-all cursor-pointer"
        >
          <FastForward className="h-3.5 w-3.5 fill-black" />
          <span>{inIntro ? 'Skip Intro' : 'Skip Outro'}</span>
        </button>
      )}
    </div>
  );
};
