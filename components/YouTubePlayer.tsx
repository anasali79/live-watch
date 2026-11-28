'use client';

import { useEffect, useRef } from 'react';

declare global {
  interface Window {
    YT?: {
      Player: new (
        element: HTMLElement | string,
        options: {
          videoId: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (event: { target: YTPlayer }) => void;
            onStateChange?: (event: { data: number; target: YTPlayer }) => void;
          };
        }
      ) => YTPlayer;
      PlayerState?: {
        ENDED: number;
        PLAYING: number;
        PAUSED: number;
        BUFFERING: number;
        CUED: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

export interface YTPlayer {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  setVolume: (volume: number) => void;
  mute: () => void;
  unMute: () => void;
  destroy: () => void;
}

interface YouTubePlayerProps {
  videoId: string;
  onPlayerReady: (player: YTPlayer) => void;
  onPlay: (currentTime: number) => void;
  onPause: (currentTime: number) => void;
  onSeek: (currentTime: number) => void;
  isUpdatingRef: React.MutableRefObject<boolean>;
}

export default function YouTubePlayer({
  videoId,
  onPlayerReady,
  onPlay,
  onPause,
  onSeek,
  isUpdatingRef,
}: YouTubePlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const lastTimeRef = useRef<number>(0);

  // Keep latest callbacks in refs to avoid re-initializing player
  const callbacksRef = useRef({ onPlayerReady, onPlay, onPause, onSeek });
  callbacksRef.current = { onPlayerReady, onPlay, onPause, onSeek };

  useEffect(() => {
    let mounted = true;
    let seekInterval: ReturnType<typeof setInterval> | null = null;

    const initPlayer = () => {
      if (!mounted || !containerRef.current || !window.YT?.Player) return;

      // Clear previous container contents
      containerRef.current.innerHTML = '';
      const targetDiv = document.createElement('div');
      targetDiv.style.width = '100%';
      targetDiv.style.height = '100%';
      containerRef.current.appendChild(targetDiv);

      const player = new window.YT.Player(targetDiv, {
        videoId,
        playerVars: {
          autoplay: 0,
          controls: 1,
          rel: 0,
          modestbranding: 1,
          fs: 1,
          playsinline: 1,
          enablejsapi: 1,
        },
        events: {
          onReady: (e) => {
            if (!mounted) return;
            playerRef.current = e.target;
            lastTimeRef.current = e.target.getCurrentTime() || 0;
            callbacksRef.current.onPlayerReady(e.target);

            // Detect manual seeking via time jump polling
            seekInterval = setInterval(() => {
              if (!playerRef.current || isUpdatingRef.current) return;
              try {
                const now = playerRef.current.getCurrentTime();
                const diff = Math.abs(now - lastTimeRef.current);
                // If time jumped more than 2.2s in a 500ms tick, user seeked
                if (diff > 2.2) {
                  callbacksRef.current.onSeek(now);
                }
                lastTimeRef.current = now;
              } catch {
                // ignore if player destroyed
              }
            }, 500);
          },
          onStateChange: (e) => {
            if (!mounted || isUpdatingRef.current) return;
            const YTState = window.YT?.PlayerState;
            const currentTime = e.target.getCurrentTime() || 0;
            lastTimeRef.current = currentTime;

            if (e.data === (YTState?.PLAYING ?? 1)) {
              callbacksRef.current.onPlay(currentTime);
            } else if (e.data === (YTState?.PAUSED ?? 2)) {
              callbacksRef.current.onPause(currentTime);
            }
          },
        },
      });

      playerRef.current = player;
    };

    if (window.YT?.Player) {
      initPlayer();
    } else {
      const existingScript = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
      if (!existingScript) {
        const tag = document.createElement('script');
        tag.src = 'https://www.youtube.com/iframe_api';
        document.head.appendChild(tag);
      }
      const prevCallback = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        if (prevCallback) prevCallback();
        initPlayer();
      };
    }

    return () => {
      mounted = false;
      if (seekInterval) clearInterval(seekInterval);
      try {
        playerRef.current?.destroy();
      } catch {
        // ignore
      }
      playerRef.current = null;
    };
  }, [videoId, isUpdatingRef]);

  return (
    <div
      ref={containerRef}
      className="w-full h-full"
      onClick={(e) => e.stopPropagation()}
    />
  );
}
