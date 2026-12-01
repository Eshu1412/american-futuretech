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
 *
 * Two production lessons learned here:
 *   1. The page is served with a Content-Security-Policy, and the API script has
 *      to be explicitly allowed by `script-src` (see server/server.js). When it
 *      was not, the player object was never built and every lesson video stayed
 *      black. If the script still cannot load, we now fall back to a normal
 *      embed so the student can always watch the lesson.
 *   2. `new YT.Player(div, …)` REPLACES that div with an iframe, so the React
 *      node the API is handed must belong to us, not to React's tree, and the
 *      resulting iframe has to be sized by hand.
 */

const API_SRC = 'https://www.youtube.com/iframe_api';

// Backstop only: if the iframe still has not reported itself ready by then,
// assume it will never play and switch to the plain embed instead of leaving a
// black box. The timer is cancelled as soon as the player is ready, so a slow
// lesson-page load does not knock students back to YouTube's own controls.
const API_TIMEOUT_MS = 15000;

let apiPromise = null;
function loadYouTubeApi() {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;

  apiPromise = new Promise((resolve) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previous === 'function') previous();
      resolve(window.YT || null);
    };
    let script = document.querySelector(`script[src="${API_SRC}"]`);
    if (!script) {
      script = document.createElement('script');
      script.src = API_SRC;
      script.async = true;
      // A blocked (CSP) or offline script fires `error` instead of the ready
      // callback; resolve with null so the caller can fall back.
      script.addEventListener('error', () => resolve(null));
      document.head.appendChild(script);
    }
  });
  return apiPromise;
}

const videoIdFrom = (src) => {
  const match = String(src || '').match(/\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{6,})/);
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
  const hostRef = useRef(null);
  const playerRef = useRef(null);
  const wrapperRef = useRef(null);
  const readyRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [duration, setDuration] = useState(0);
  const [current, setCurrent] = useState(0);

  // A new lesson means a new player; drop the fallback decision too.
  useEffect(() => {
    setFailed(false);
    setReady(false);
    setPlaying(false);
    readyRef.current = false;
  }, [videoId]);

  useEffect(() => {
    const host = hostRef.current;
    if (!videoId || !host) return undefined;
    let cancelled = false;
    let poll = null;
    let failsafe = null;

    // The API swaps this element for its iframe, so it must live outside
    // React's tree — otherwise React later tries to remove a node the API
    // already replaced.
    const mount = document.createElement('div');
    host.appendChild(mount);

    failsafe = window.setTimeout(() => {
      if (!cancelled && !readyRef.current) setFailed(true);
    }, API_TIMEOUT_MS);

    loadYouTubeApi().then((YT) => {
      if (cancelled) return;
      if (!YT || typeof YT.Player !== 'function') {
        // The API script itself could not load (blocked or offline).
        setFailed(true);
        return;
      }
      // The script arrived, so the only remaining wait is the iframe handshake;
      // give it a fresh, generous window instead of the load-time budget.
      if (failsafe) window.clearTimeout(failsafe);
      failsafe = window.setTimeout(() => {
        if (!cancelled && !readyRef.current) setFailed(true);
      }, API_TIMEOUT_MS);

      playerRef.current = new YT.Player(mount, {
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
            if (failsafe) window.clearTimeout(failsafe);
            readyRef.current = true;
            setReady(true);
            setDuration(event.target.getDuration() || 0);

            // The API-created iframe carries no styling of its own.
            const frame = event.target.getIframe && event.target.getIframe();
            if (frame) {
              frame.setAttribute(
                'style',
                'position:absolute;inset:0;width:100%;height:100%;border:0;pointer-events:none;'
              );
              frame.setAttribute(
                'allow',
                'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture'
              );
              frame.setAttribute('title', title || 'Lesson video');
            }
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
        if (total) setDuration((previous) => (Math.abs(total - previous) > 0.5 ? total : previous));
      }, 500);
    });

    return () => {
      cancelled = true;
      if (poll) window.clearInterval(poll);
      if (failsafe) window.clearTimeout(failsafe);
      const player = playerRef.current;
      playerRef.current = null;
      try {
        if (player && typeof player.destroy === 'function') player.destroy();
      } catch (error) {
        /* the iframe may already be gone */
      }
      // destroy() removes the iframe; the placeholder div can go with it.
      if (mount.parentNode) mount.parentNode.removeChild(mount);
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

  // The API could not be loaded: show a normal YouTube embed so the lesson is
  // still watchable. It brings YouTube's own chrome back, which is the trade-off
  // we accept rather than leaving the student with a black rectangle.
  if (failed) {
    return (
      <div className="relative h-full w-full overflow-hidden bg-black">
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${videoId}?rel=0&modestbranding=1&playsinline=1&color=white`}
          title={title || 'Lesson video'}
          className="h-full w-full border-0"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
        />
      </div>
    );
  }

  return (
    <div
      ref={wrapperRef}
      className="relative h-full w-full overflow-hidden bg-black"
      onContextMenu={(event) => event.preventDefault()}
    >
      {/* Our own node: the API replaces it with its iframe (see the comment above). */}
      <div ref={hostRef} className="absolute inset-0 h-full w-full" />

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
