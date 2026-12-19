import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Sliders,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { formatDuration } from '../../lib/utils/format';
import { buildYouTubeWatchUrl } from '../../lib/utils/youtube';

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  getPlaybackRate: () => number;
  setPlaybackRate: (rate: number) => void;
  getAvailableQualityLevels: () => string[];
  getPlaybackQuality: () => string;
  setPlaybackQuality: (suggestedQuality: string) => void;
  destroy: () => void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    options: {
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number | undefined>;
      events?: {
        onReady?: (event: { target: YTPlayerInstance }) => void;
        onStateChange?: (event: { data: number; target: YTPlayerInstance }) => void;
        onPlaybackQualityChange?: (event: { data: string }) => void;
        onError?: (event: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
  PlayerState: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<YTNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('YouTube IFrame API requires a browser window.'));
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) {
    return ytApiPromise;
  }

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    const prevReady = window.onYouTubeIframeAPIReady;

    window.onYouTubeIframeAPIReady = () => {
      if (prevReady) prevReady();
      if (window.YT?.Player) {
        resolve(window.YT);
      } else {
        reject(new Error('YouTube IFrame API loaded without Player constructor.'));
      }
    };

    if (!existingScript) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        ytApiPromise = null;
        reject(new Error('Failed to load the YouTube IFrame Player API.'));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

const QUALITY_LABELS: Record<string, string> = {
  auto: 'Auto',
  highres: '4K+',
  hd2160: '2160p (4K)',
  hd1440: '1440p',
  hd1080: '1080p HD',
  hd720: '720p HD',
  large: '480p',
  medium: '360p',
  small: '240p',
  tiny: '144p',
};

export interface YouTubePlayerProps {
  videoId: string;
  title?: string;
  initialPosition?: number;
  previewMode?: boolean;
  onProgressUpdate?: (payload: {
    currentTime: number;
    duration: number;
    watchedPercent: number;
    event: 'play' | 'tick' | 'pause' | 'ended';
  }) => void;
}

export function YouTubePlayer({
  videoId,
  title = 'Lesson video',
  initialPosition = 0,
  previewMode = false,
  onProgressUpdate,
}: YouTubePlayerProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const onProgressRef = useRef(onProgressUpdate);
  onProgressRef.current = onProgressUpdate;
  const initialPositionRef = useRef(initialPosition);
  initialPositionRef.current = initialPosition;

  const [ready, setReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [qualityLevels, setQualityLevels] = useState<string[]>([]);
  const [currentQuality, setCurrentQuality] = useState('auto');
  const [embedErrorCode, setEmbedErrorCode] = useState<number | null>(null);
  const [apiLoadError, setApiLoadError] = useState<string | null>(null);
  const [maxReachedTime, setMaxReachedTime] = useState(0);
  const accumulatedPlaySecondsRef = useRef(0);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(document.fullscreenElement === wrapperRef.current);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    let active = true;
    setReady(false);
    setIsPlaying(false);
    setIsMuted(false);
    setCurrentTime(0);
    setDuration(0);
    setQualityLevels([]);
    setCurrentQuality('auto');
    setEmbedErrorCode(null);
    setApiLoadError(null);
    setMaxReachedTime(0);
    accumulatedPlaySecondsRef.current = 0;

    loadYouTubeIframeApi()
      .then((YT) => {
        if (!active || !hostRef.current) return;

        // Clear any prior mount node before creating a fresh YT.Player
        hostRef.current.innerHTML = '';
        const playerNode = document.createElement('div');
        hostRef.current.appendChild(playerNode);

        const resumeAt = initialPositionRef.current;
        const startSec = resumeAt > 2 ? Math.floor(resumeAt) : undefined;
        const player = new YT.Player(playerNode, {
          videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            enablejsapi: 1,
            controls: 0,
            disablekb: 1,
            fs: 0,
            iv_load_policy: 3,
            cc_load_policy: 0,
            origin: window.location.origin,
            ...(startSec !== undefined ? { start: startSec } : {}),
          },
          events: {
            onReady: (e) => {
              if (!active) return;
              playerRef.current = e.target;
              setReady(true);
              setIsMuted(Boolean(e.target.isMuted?.()));
              const dur = e.target.getDuration() || 0;
              setDuration(dur);
              const levels = e.target.getAvailableQualityLevels?.() || [];
              if (levels.length > 0) setQualityLevels(levels);
            },
            onStateChange: (e) => {
              if (!active) return;
              const dur = e.target.getDuration() || 0;
              const cur = e.target.getCurrentTime() || 0;
              if (dur > 0) setDuration(dur);
              setCurrentTime(cur);

              const levels = e.target.getAvailableQualityLevels?.() || [];
              if (levels.length > 0) setQualityLevels(levels);

              if (e.data === YT.PlayerState.PLAYING) {
                setIsPlaying(true);
                const pct =
                  dur > 0
                    ? Math.min(100, Math.floor((accumulatedPlaySecondsRef.current / dur) * 100))
                    : 0;
                onProgressRef.current?.({ currentTime: cur, duration: dur, watchedPercent: pct, event: 'play' });
              } else if (e.data === YT.PlayerState.PAUSED) {
                setIsPlaying(false);
                const pct =
                  dur > 0
                    ? Math.min(100, Math.floor((accumulatedPlaySecondsRef.current / dur) * 100))
                    : 0;
                onProgressRef.current?.({ currentTime: cur, duration: dur, watchedPercent: pct, event: 'pause' });
              } else if (e.data === YT.PlayerState.ENDED) {
                setIsPlaying(false);
                setCurrentTime(dur);
                const pct =
                  dur > 0
                    ? Math.min(100, Math.floor((accumulatedPlaySecondsRef.current / dur) * 100))
                    : 0;
                onProgressRef.current?.({
                  currentTime: dur,
                  duration: dur,
                  watchedPercent: pct,
                  event: 'ended',
                });
              } else {
                setIsPlaying(false);
              }
            },
            onPlaybackQualityChange: (e) => {
              if (active && e.data) setCurrentQuality(e.data);
            },
            onError: (e) => {
              if (!active) return;
              setIsPlaying(false);
              setEmbedErrorCode(e.data);
            },
          },
        });
        playerRef.current = player;
      })
      .catch((err) => {
        if (active) {
          setApiLoadError(err instanceof Error ? err.message : 'Unable to initialize YouTube player.');
        }
      });

    return () => {
      active = false;
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {
          // Ignore teardown race
        }
        playerRef.current = null;
      }
    };
  }, [videoId]);

  // Poll playback clock only while actively playing (tracks actual watched seconds, not seek bar jumps)
  useEffect(() => {
    if (!isPlaying || !playerRef.current) return;
    const interval = window.setInterval(() => {
      const p = playerRef.current;
      if (!p) return;
      const cur = p.getCurrentTime?.() || 0;
      const dur = p.getDuration?.() || 0;
      const rate = Math.min(2, Math.max(0.5, Number(p.getPlaybackRate?.() || 1)));
      setCurrentTime(cur);
      if (dur > 0) setDuration(dur);
      accumulatedPlaySecondsRef.current = Math.min(
        dur > 0 ? dur : Number.MAX_SAFE_INTEGER,
        accumulatedPlaySecondsRef.current + rate
      );
      setMaxReachedTime(accumulatedPlaySecondsRef.current);
      const pct = dur > 0 ? Math.min(100, Math.round((accumulatedPlaySecondsRef.current / dur) * 100)) : 0;
      onProgressRef.current?.({
        currentTime: cur,
        duration: dur,
        watchedPercent: pct,
        event: 'tick',
      });
    }, 1000);

    return () => window.clearInterval(interval);
  }, [isPlaying]);

  const togglePlayPause = () => {
    if (!playerRef.current || !ready) return;
    if (isPlaying) playerRef.current.pauseVideo();
    else playerRef.current.playVideo();
  };

  const toggleMute = () => {
    if (!playerRef.current || !ready) return;
    if (isMuted) {
      playerRef.current.unMute?.();
      setIsMuted(false);
    } else {
      playerRef.current.mute?.();
      setIsMuted(true);
    }
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement === wrapperRef.current) {
      document.exitFullscreen?.();
    } else {
      wrapperRef.current?.requestFullscreen?.();
    }
  };

  const watchUrl = buildYouTubeWatchUrl(videoId);

  if (embedErrorCode !== null || apiLoadError) {
    const isEmbedRestricted = embedErrorCode === 101 || embedErrorCode === 150;
    return (
      <div className="bg-slate-950 text-white aspect-video w-full flex flex-col items-center justify-center p-6 text-center">
        <AlertTriangle className="w-9 h-9 text-[#F59E0B] mb-3" />
        <h3 className="font-display text-base sm:text-lg font-semibold text-white">
          {isEmbedRestricted
            ? 'Embedding Disabled by Video Owner'
            : 'Unable to Play Embedded YouTube Video'}
        </h3>
        <p className="mt-2 text-xs sm:text-sm text-slate-300 max-w-md leading-relaxed">
          {apiLoadError ||
            (isEmbedRestricted
              ? 'The YouTube creator has disabled third-party website embedding for this video (YouTube Error ' +
                embedErrorCode +
                ').'
              : 'This YouTube video may be private, removed, or unavailable for embedding (Error ' +
                embedErrorCode +
                ').')}
        </p>
        {watchUrl && (
          <a
            href={watchUrl}
            target="_blank"
            rel="noreferrer"
            className="mt-4 px-4 py-2 text-xs font-semibold text-[#0F172A] bg-[#F59E0B] rounded-lg hover:bg-amber-400 inline-flex items-center gap-1.5"
          >
            Watch on YouTube
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        )}
      </div>
    );
  }

  return (
    <div ref={wrapperRef} className="bg-black w-full overflow-hidden flex flex-col">
      <div className={`relative w-full bg-black ${isFullscreen ? 'flex-1' : 'aspect-video'}`}>
        <div
          ref={hostRef}
          aria-label={title}
          className="absolute inset-0 w-full h-full pointer-events-none [&_iframe]:w-full [&_iframe]:h-full [&_iframe]:pointer-events-none"
        />

        {/* Interactive Overlay: handles Play/Pause & Fullscreen without exposing native YouTube bar/links */}
        <button
          type="button"
          onClick={togglePlayPause}
          onDoubleClick={toggleFullscreen}
          aria-label={isPlaying ? 'Pause video' : 'Play video'}
          className="absolute inset-0 z-10 w-full h-full flex items-center justify-center focus:outline-none group"
        >
          {ready && !isPlaying && (
            <span className="w-14 h-14 rounded-full bg-[#0B7A82]/95 text-white shadow-lg flex items-center justify-center group-hover:scale-105 transition-transform">
              <Play className="w-6 h-6 fill-current ml-0.5" />
            </span>
          )}
        </button>

        {!ready && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950 text-xs text-slate-300">
            Loading video player...
          </div>
        )}
      </div>

      {/* Waxbaro Custom Controls */}
      <div className="bg-slate-950 border-t border-slate-800/80">
        {duration > 0 && (
          <div className="px-3.5 pt-2 flex items-center gap-2.5 text-[11px] text-slate-300 tabular-nums">
            <span className="w-10 text-right shrink-0">{formatDuration(Math.floor(currentTime))}</span>
            <input
              type="range"
              aria-label="Seek video position"
              min={0}
              max={Math.floor(duration)}
              value={Math.floor(currentTime)}
              onChange={(e) => {
                const targetSec = Number(e.target.value);
                setCurrentTime(targetSec);
                playerRef.current?.seekTo(targetSec, true);
              }}
              className="flex-1 accent-[#0B7A82] h-1 cursor-pointer"
            />
            <span className="w-10 shrink-0">{formatDuration(Math.floor(duration))}</span>
          </div>
        )}

        <div className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!ready}
              onClick={togglePlayPause}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-[#0B7A82] disabled:opacity-50 text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {isPlaying ? 'Pause' : 'Play'}
            </button>

            <button
              type="button"
              disabled={!ready}
              onClick={toggleMute}
              aria-label={isMuted ? 'Unmute video' : 'Mute video'}
              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white inline-flex items-center transition-colors"
            >
              {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>

            <select
              aria-label="Playback speed"
              disabled={!ready}
              value={playbackRate}
              onChange={(e) => {
                const rate = Number(e.target.value);
                setPlaybackRate(rate);
                playerRef.current?.setPlaybackRate?.(rate);
              }}
              className="px-2 py-1 rounded bg-slate-900 text-slate-200 border border-slate-700 tabular-nums focus:outline-none"
            >
              {[0.75, 1, 1.25, 1.5, 2].map((r) => (
                <option key={r} value={r}>
                  {r}x
                </option>
              ))}
            </select>

            {qualityLevels.length > 0 && (
              <label className="inline-flex items-center gap-1 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-slate-200">
                <Sliders className="w-3 h-3 text-slate-400" />
                <select
                  aria-label="Video quality"
                  value={currentQuality}
                  onChange={(e) => {
                    const q = e.target.value;
                    setCurrentQuality(q);
                    playerRef.current?.setPlaybackQuality?.(q);
                  }}
                  className="bg-transparent text-slate-200 focus:outline-none"
                >
                  {qualityLevels.map((lvl) => (
                    <option key={lvl} value={lvl} className="bg-slate-900">
                      {QUALITY_LABELS[lvl] || lvl}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div className="flex items-center gap-3">
            {duration > 0 && !previewMode && maxReachedTime > 0 && (
              <span className="text-[11px] text-slate-400 tabular-nums hidden sm:inline">
                Watched {Math.min(100, Math.round((maxReachedTime / duration) * 100))}%
              </span>
            )}
            <button
              type="button"
              onClick={toggleFullscreen}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-white inline-flex items-center gap-1 whitespace-nowrap"
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
