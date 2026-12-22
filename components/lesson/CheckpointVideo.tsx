"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Captions, Check, CircleHelp, Maximize, Minimize, Pause, Play, Volume2, VolumeX } from "lucide-react";
import CheckpointOverlay from "@/components/learn/CheckpointOverlay";
import { checkpointReached, segmentAt, type VideoCheckpoint } from "@/lib/lesson/checkpoints";

// A lecture video that pauses at the end of each segment for a few ungraded
// multiple-choice questions. Unlimited tries; the answer shows once the learner
// gets it, gives up, or has tried every wrong choice. Nothing is saved or graded.
// Uses the YouTube IFrame API: the embed's own `end` parameter is ignored after
// a seek, so playback is watched here instead.

type YouTubePlayer = {
  getCurrentTime(): number;
  getDuration(): number;
  setPlaybackRate(rate: number): void;
  mute(): void;
  unMute(): void;
  loadModule(name: string): void;
  unloadModule(name: string): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  playVideo(): void;
  pauseVideo(): void;
  destroy(): void;
};
type YouTubeApi = {
  Player: new (
    element: HTMLElement,
    options: {
      videoId: string;
      playerVars?: Record<string, number | string>;
      events?: { onReady?: () => void; onStateChange?: (event: { data: number }) => void };
    }
  ) => YouTubePlayer;
};

declare global {
  interface Window {
    YT?: YouTubeApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiLoading: Promise<YouTubeApi> | null = null;

function loadYouTubeApi(): Promise<YouTubeApi> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  apiLoading ??= new Promise((resolve) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      if (window.YT) resolve(window.YT);
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(script);
  });
  return apiLoading;
}

const POLL_MS = 250;

function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}

export default function CheckpointVideo({
  videoId,
  title,
  startSec,
  endSec,
  checkpoints,
  onWatched,
}: {
  videoId: string;
  title: string | null;
  /** The part of the video this lesson covers (a lecture split across units). */
  startSec: number;
  endSec: number | null;
  checkpoints: VideoCheckpoint[];
  /** Called once, when the learner has watched ~90% of this lesson's part. */
  onWatched?: () => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [time, setTime] = useState(startSec);
  const [duration, setDuration] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [captions, setCaptions] = useState(true);
  const [rate, setRate] = useState(1);
  const playerRef = useRef<YouTubePlayer | null>(null);
  const lastTimeRef = useRef(startSec);
  const doneRef = useRef<Set<number>>(new Set());
  const [open, setOpen] = useState<number | null>(null);
  const [done, setDone] = useState<Set<number>>(new Set());
  const [current, setCurrent] = useState(0);
  // The player is built once per video; it reads the latest checkpoints from here.
  const checkpointsRef = useRef(checkpoints);
  const onWatchedRef = useRef(onWatched);
  const watchedRef = useRef(false);
  useEffect(() => {
    checkpointsRef.current = checkpoints;
    onWatchedRef.current = onWatched;
  }, [checkpoints, onWatched]);

  // Build the player once per video.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const host = mountRef.current;
    if (!host) return;
    const target = document.createElement("div");
    host.appendChild(target);

    loadYouTubeApi().then((YT) => {
      if (cancelled) return;
      const player = new YT.Player(target, {
        videoId,
        // fs: 0 - YouTube's fullscreen would enlarge only its iframe and hide the questions; ours enlarges both.
        // controls: 0 - YouTube's timeline spans the whole lecture; ours spans this lesson's part and shows the checkpoints.
        playerVars: { start: Math.floor(startSec), rel: 0, modestbranding: 1, playsinline: 1, fs: 0, controls: 0, cc_load_policy: 1, iv_load_policy: 3 },
        events: {
          onStateChange: (event) => setPlaying(event.data === 1),
          onReady: () => {
            setDuration(player.getDuration() || null);
            timer = setInterval(() => {
              const now = player.getCurrentTime();
              const before = lastTimeRef.current;
              lastTimeRef.current = now;
              setTime(now);
              // Keep playback inside this lesson's part of the lecture.
              if (now < startSec - 1) {
                player.seekTo(startSec, true);
                return;
              }
              const list = checkpointsRef.current;
              if (list.length > 0) setCurrent(segmentAt(list, now));
              // ~90% of this lesson's part watched completes the lesson.
              const stop = endSec ?? list.at(-1)?.endSec ?? player.getDuration();
              if (!watchedRef.current && stop > startSec && (now - startSec) / (stop - startSec) >= 0.9) {
                watchedRef.current = true;
                onWatchedRef.current?.();
              }
              if (endSec !== null && now >= endSec && before < endSec) {
                player.pauseVideo();
                return;
              }
              const reached = checkpointReached(list, before, now, doneRef.current);
              if (reached !== null) {
                player.pauseVideo();
                setOpen(reached);
              }
            }, POLL_MS);
          },
        },
      });
      playerRef.current = player;
    });

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      playerRef.current?.destroy();
      playerRef.current = null;
      host.replaceChildren();
    };
  }, [videoId, startSec, endSec]);

  const finish = useCallback((index: number) => {
    doneRef.current = new Set(doneRef.current).add(index);
    setDone(doneRef.current);
    setOpen(null);
    playerRef.current?.playVideo();
  }, []);

  // Leave a checkpoint without finishing it: its marker stays open.
  const skip = useCallback(() => {
    setOpen(null);
    playerRef.current?.playVideo();
  }, []);

  const openCheckpoint = (index: number) => {
    playerRef.current?.pauseVideo();
    setOpen(index);
  };

  const jumpTo = (index: number) => {
    const player = playerRef.current;
    if (!player) return;
    setOpen(null);
    lastTimeRef.current = checkpoints[index]!.startSec;
    player.seekTo(checkpoints[index]!.startSec, true);
    player.playVideo();
  };

  useEffect(() => {
    const onChange = () => setIsFullscreen(document.fullscreenElement === frameRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void frameRef.current?.requestFullscreen?.();
  };

  const active = open !== null ? checkpoints[open] : null;
  // Pauses are the segments with questions; each pause covers the segments since the previous one.
  const pauses = checkpoints.flatMap((c, i) => (c.questions.length > 0 ? [i] : []));
  const pauseNumber = open !== null ? pauses.indexOf(open) + 1 : 0;
  const covered =
    open !== null ? checkpoints.slice((pauses[pauseNumber - 2] ?? -1) + 1, open + 1).map((c) => c.title) : [];
  const continueAfter = useCallback(() => {
    if (open !== null) finish(open);
  }, [open, finish]);
  // Replay the stretch the open checkpoint covers (from the end of the previous pause).
  const rewatch = useCallback(() => {
    if (open === null) return;
    const from = checkpoints[(pauses[pauseNumber - 2] ?? -1) + 1]?.startSec ?? startSec;
    doneRef.current = new Set(doneRef.current).add(open);
    setDone(doneRef.current);
    setOpen(null);
    lastTimeRef.current = from;
    playerRef.current?.seekTo(from, true);
    playerRef.current?.playVideo();
  }, [open, checkpoints, pauses, pauseNumber, startSec]);
  // A heads-up a few seconds before the video pauses for questions.
  const upcoming =
    playing && open === null
      ? checkpoints.find((c, i) => c.questions.length > 0 && !done.has(i) && c.endSec - time > 0 && c.endSec - time <= 4)
      : undefined;
  const cue = upcoming ? Math.max(1, Math.ceil(upcoming.endSec - time)) : null;
  const rangeStart = startSec;
  const rangeEnd = endSec ?? checkpoints.at(-1)?.endSec ?? duration;
  const span = rangeEnd !== null && rangeEnd > rangeStart ? rangeEnd - rangeStart : null;
  const togglePlay = () => {
    const player = playerRef.current;
    if (!player) return;
    if (playing) player.pauseVideo();
    else {
      if (rangeEnd !== null && lastTimeRef.current >= rangeEnd - 0.5) player.seekTo(rangeStart, true);
      player.playVideo();
    }
  };
  const seekToFraction = (fraction: number) => {
    const player = playerRef.current;
    if (!player || span === null) return;
    const target = rangeStart + Math.min(1, Math.max(0, fraction)) * span;
    lastTimeRef.current = target;
    setTime(target);
    player.seekTo(target, true);
  };
  const toggleMute = () => {
    if (muted) playerRef.current?.unMute();
    else playerRef.current?.mute();
    setMuted(!muted);
  };
  const toggleCaptions = () => {
    if (captions) playerRef.current?.unloadModule("captions");
    else playerRef.current?.loadModule("captions");
    setCaptions(!captions);
  };
  const cycleRate = () => {
    const rates = [1, 1.25, 1.5, 1.75, 2];
    const next = rates[(rates.indexOf(rate) + 1) % rates.length]!;
    playerRef.current?.setPlaybackRate(next);
    setRate(next);
  };
  const percent = (sec: number) => (span ? Math.min(100, Math.max(0, ((sec - rangeStart) / span) * 100)) : 0);

  return (
    <div className="lesson-video-wrap flex flex-col gap-4">
      <div ref={frameRef} className={`relative flex flex-col bg-black ${isFullscreen ? "h-full w-full" : ""}`}>
        {/* Questions cover the whole player (picture and controls): the video's rectangle on the page, the screen in full screen. */}
        {active && open !== null && (
          <CheckpointOverlay
            key={open}
            label={`Quick check ${pauseNumber} of ${pauses.length}`}
            covers={covered}
            questions={active.questions}
            onContinue={continueAfter}
            onSkip={skip}
            onRewatch={rewatch}
          />
        )}

        <div className={`relative w-full ${isFullscreen ? "flex-1 min-h-0" : "aspect-video"}`}>
          <div
            ref={mountRef}
            className="absolute inset-0 [&>*]:w-full [&>*]:h-full"
            aria-label={title ? `Video: ${title}` : "Lesson video"}
          />

          {cue && (
            <div className="cp-cue" aria-hidden>
              <i /> Quick check in {cue}s
            </div>
          )}

        </div>

        {/* The only timeline: this lesson's part of the lecture, with a dot where each checkpoint's questions are. */}
        <div className="flex items-center gap-3 px-3 py-2 text-white">
          <button type="button" onClick={togglePlay} className="shrink-0 hover:text-white/80" aria-label={playing ? "Pause" : "Play"}>
            {playing ? <Pause size={18} aria-hidden /> : <Play size={18} aria-hidden />}
          </button>
          <span className="shrink-0 font-mono text-xs text-white/80 tabular-nums">
            {formatTime(time - rangeStart)}
            {span !== null && ` / ${formatTime(span)}`}
          </span>
          {span !== null ? (
            <div
              className="relative flex-1 h-2 rounded-full bg-white/20 cursor-pointer"
              role="slider"
              tabIndex={0}
              aria-label="Seek"
              aria-valuemin={0}
              aria-valuemax={Math.round(span)}
              aria-valuenow={Math.round(time - rangeStart)}
              onClick={(e) => {
                const box = e.currentTarget.getBoundingClientRect();
                seekToFraction((e.clientX - box.left) / box.width);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight") seekToFraction((time - rangeStart + 10) / span);
                if (e.key === "ArrowLeft") seekToFraction((time - rangeStart - 10) / span);
              }}
            >
              <div className="absolute inset-y-0 left-0 rounded-full bg-red-500" style={{ width: `${percent(time)}%` }} />
              {checkpoints.map((checkpoint, index) =>
                checkpoint.questions.length > 0 ? (
                  <button
                    key={index}
                    type="button"
                    tabIndex={-1}
                    title={`${checkpoint.title}: questions`}
                    onClick={(e) => {
                      e.stopPropagation();
                      openCheckpoint(index);
                    }}
                    className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 h-3.5 w-3.5 rounded-full border-2 border-black ${
                      done.has(index) ? "bg-white" : "bg-black ring-2 ring-white"
                    }`}
                    style={{ left: `${percent(checkpoint.endSec)}%` }}
                  />
                ) : null
              )}
            </div>
          ) : (
            <div className="flex-1" />
          )}
          <button type="button" onClick={cycleRate} className="shrink-0 w-10 text-xs font-semibold text-white/90 hover:text-white" aria-label="Playback speed">
            {rate}x
          </button>
          <button
            type="button"
            onClick={toggleCaptions}
            className={`shrink-0 ${captions ? "text-white" : "text-white/50"} hover:text-white`}
            aria-label={captions ? "Turn captions off" : "Turn captions on"}
            aria-pressed={captions}
          >
            <Captions size={18} aria-hidden />
          </button>
          <button type="button" onClick={toggleMute} className="shrink-0 text-white/90 hover:text-white" aria-label={muted ? "Unmute" : "Mute"}>
            {muted ? <VolumeX size={18} aria-hidden /> : <Volume2 size={18} aria-hidden />}
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="shrink-0 inline-flex items-center gap-1.5 text-xs font-semibold text-white/90 hover:text-white"
            aria-label={isFullscreen ? "Exit full screen" : "Full screen"}
          >
            {isFullscreen ? <Minimize size={16} aria-hidden /> : <Maximize size={16} aria-hidden />}
            <span className="hidden sm:inline">{isFullscreen ? "Exit full screen" : "Full screen"}</span>
          </button>
        </div>
      </div>

      {checkpoints.length > 0 && <ol className="flex flex-col border border-gray-200 rounded-md divide-y divide-gray-100">
        {checkpoints.map((checkpoint, index) => (
          <li key={index} className={`flex items-center gap-3 px-3 py-2 text-sm ${index === current ? "bg-gray-50" : ""}`}>
            <button type="button" onClick={() => jumpTo(index)} className="flex-1 flex items-center gap-3 text-left min-w-0">
              <span className="font-mono text-xs text-gray-500 w-12 shrink-0">{formatTime(checkpoint.startSec - startSec)}</span>
              <span className="truncate text-gray-800">{checkpoint.title}</span>
            </button>
            {checkpoint.questions.length > 0 &&
              (done.has(index) ? (
                <button type="button" onClick={() => openCheckpoint(index)} className="shrink-0 inline-flex items-center gap-1 text-xs text-green-700">
                  <Check size={14} aria-hidden /> Done
                </button>
              ) : (
                <button type="button" onClick={() => openCheckpoint(index)} className="shrink-0 inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-900">
                  <CircleHelp size={14} aria-hidden /> {checkpoint.questions.length} question{checkpoint.questions.length === 1 ? "" : "s"}
                </button>
              ))}
          </li>
        ))}
      </ol>}
    </div>
  );
}
