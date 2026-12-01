import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize, Pause, Play, Volume2, VolumeX } from 'lucide-react';

/*
 * YouTube lessons with OUR controls, not YouTube's.
 *
 * The client's complaint: hovering a lesson video showed YouTube's own chrome —
 * the video URL with a "copy link" button at the bottom-left and the settings
 * (gear) menu — so the recording's link could be lifted straight off the page.
 * Those overlays live inside YouTube's iframe and cannot be styled away.
 *
 * So the iframe is mounted with `controls=0` and `pointer-events: none`: it is a
 * pure picture surface that cannot receive a hover, a click or a context menu,
 * which means YouTube never draws its title bar, copy-link button or settings
 * menu. Playback is driven through the IFrame Player API from a small control bar
 * rendered by us, outside the iframe.
 */

const API_SRC = 'https://www.youtube.com/iframe_api';

let apiPromise = null;
function loadYouTubeApi() {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;

  apiPromise = new Promise((resolve) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previous === 'function') previous();
      resolve(window.YT);
    };
    if (!document.querySelector(`script[src="${API_SRC}"]`)) {
      const script = document.createElement('script');
      script.src = API_SRC;
      script.async = true;
      document.head.appendChild(script);
    }
  });
  return apiPromise;
}

const videoIdFrom = (src) => {
  const match = String(src || '').match(/\/embed\/([A-Za-z0-9_-]{6,})/);
  return match ? match[1] : '';
};

const formatTime = (seconds) => {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
};

export default function YouTubePlayer({ src, title }) {
  const videoId = videoIdFrom(src);
  const mountRef = useRef(null);
  const playerRef = useRef(null);
  const wrapperRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [duration, setDuration] = useState(0);
  const [current, setCurrent] = useState(0);

  useEffect(() => {
    if (!videoId || !mountRef.current) return undefined;
    let cancelled = false;
    let poll = null;

    loadYouTubeApi().then((YT) => {
      if (cancelled || !YT || !mountRef.current) return;
      playerRef.current = new YT.Player(mountRef.current, {
        videoId,
        playerVars: {
          controls: 0,
          modestbranding: 1,
          rel: 0,
          playsinline: 1,
          iv_load_policy: 3,
          disablekb: 1,
          fs: 0,
          origin: window.location.origin,
        },
        events: {
          onReady: (event) => {
            if (cancelled) return;
            setReady(true);
            setDuration(event.target.getDuration() || 0);
          },
          onStateChange: (event) => {
            if (cancelled) return;
            const state = event.data;
            setPlaying(state === 1);
            if (state === 1) setDuration(event.target.getDuration() || 0);
          },
        },
      });

      poll = window.setInterval(() => {
        const player = playerRef.current;
        if (!player || typeof player.getCurrentTime !== 'function') return;
        setCurrent(player.getCurrentTime() || 0);
        const total = player.getDuration() || 0;
        if (total && Math.abs(total - duration) > 0.5) setDuration(total);
      }, 500);
    });

    return () => {
      cancelled = true;
      if (poll) window.clearInterval(poll);
      const player = playerRef.current;
      playerRef.current = null;
      try {
        if (player && typeof player.destroy === 'function') player.destroy();
      } catch (error) {
        /* the iframe may already be gone */
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId]);

  const togglePlay = useCallback(() => {
    const player = playerRef.current;
    if (!player) return;
    if (player.getPlayerState && player.getPlayerState() === 1) player.pauseVideo();
    else player.playVideo();
  }, []);

  const seek = (event) => {
    const player = playerRef.current;
    const next = Number(event.target.value);
    if (!player || !Number.isFinite(next)) return;
    player.seekTo(next, true);
    setCurrent(next);
  };

  const toggleMute = () => {
    const player = playerRef.current;
    if (!player) return;
    if (player.isMuted && player.isMuted()) {
      player.unMute();
      setMuted(false);
    } else {
      player.mute();
      setMuted(true);
    }
  };

  const goFullscreen = () => {
    const node = wrapperRef.current;
    if (!node) return;
    if (document.fullscreenElement) document.exitFullscreen?.();
    else node.requestFullscreen?.();
  };

  if (!videoId) return null;

  return (
    <div
      ref={wrapperRef}
      className="relative h-full w-full overflow-hidden bg-black"
      onContextMenu={(event) => event.preventDefault()}
    >
      {/* The API replaces this div with its iframe. */}
      <div ref={mountRef} className="pointer-events-none absolute inset-0 h-full w-full [&>iframe]:h-full [&>iframe]:w-full" />

      {/* Transparent click target: it swallows every pointer event before the
          iframe could see it, so YouTube's hover overlays never appear. */}
      <button
        type="button"
        onClick={togglePlay}
        aria-label={playing ? 'Pause video' : 'Play video'}
        className="absolute inset-0 h-full w-full cursor-pointer bg-transparent"
      />

      {!playing && ready && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="grid h-16 w-16 place-items-center rounded-full bg-white/95 text-[rgb(var(--tw-ink-900))] shadow-2xl">
            <Play className="h-7 w-7 fill-current" />
          </span>
        </span>
      )}

      <div className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3 pb-2 pt-6">
        <input
          type="range"
          min="0"
          max={duration || 0}
          step="0.5"
          value={Math.min(current, duration || 0)}
          onChange={seek}
          aria-label="Seek video"
          className="h-1 w-full cursor-pointer accent-white"
        />
        <div className="mt-1.5 flex items-center gap-3 text-white">
          <button type="button" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'} className="cursor-pointer">
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>
          <span className="font-mono text-[11px] tabular-nums">
            {formatTime(current)} / {formatTime(duration)}
          </span>
          <span className="ml-auto max-w-[45%] truncate text-[11px] text-white/80">{title}</span>
          <button type="button" onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'} className="cursor-pointer">
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <button type="button" onClick={goFullscreen} aria-label="Full screen" className="cursor-pointer">
            <Maximize className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
