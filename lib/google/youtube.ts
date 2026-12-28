import { google } from "googleapis";

// YouTube Data API v3 plumbing: playlist and channel listing, URL parsing.

export type YoutubeVideo = {
  videoId: string;
  title: string;
  description: string;
  position: number;
  /** Title of the playlist this video came from, when fetched via a channel (null for a direct playlist link). */
  playlistTitle: string | null;
};

function getYoutubeClient() {
  const key = process.env.GOOGLE_API_KEY;
  if (!key) {
    throw new Error("GOOGLE_API_KEY is not configured — it's required to read YouTube playlists/channels.");
  }
  return google.youtube({ version: "v3", auth: key });
}

/** The reason/message from a Google API error body, when present (e.g. "keyInvalid", "quotaExceeded"). */
function googleApiErrorDetail(error: unknown): string | null {
  const err = error as {
    response?: { data?: { error?: { message?: string; errors?: { reason?: string; message?: string }[] } } };
    errors?: { reason?: string; message?: string }[];
  };
  const apiError = err?.response?.data?.error;
  const reason = apiError?.errors?.[0]?.reason ?? err?.errors?.[0]?.reason;
  const message = apiError?.message ?? err?.errors?.[0]?.message;
  if (!message && !reason) return null;
  return [message, reason ? `reason: ${reason}` : null].filter(Boolean).join(" — ");
}

/** Maps a YouTube Data API error to an instructor-facing message. */
function toYoutubeApiError(error: unknown, notFoundMessage: string): Error {
  const err = error as { code?: number; status?: number; response?: { status?: number } };
  const status = err?.response?.status ?? err?.code ?? err?.status;
  const detail = googleApiErrorDetail(error);
  if (status === 403) {
    return new Error(
      `YouTube API request was refused (403)${detail ? `: ${detail}` : ""} — if the YouTube Data API v3 is already enabled on the project, check the API key's "API restrictions" and "Application restrictions" in Google Cloud Console (Credentials → your key). An HTTP-referrer application restriction blocks server-side calls outright, and an API restriction list that doesn't include YouTube Data API v3 will 403 even when the API is enabled project-wide.`
    );
  }
  if (status === 404) return new Error(notFoundMessage);
  return error instanceof Error ? error : new Error(notFoundMessage);
}

const PLAYLIST_ID_PATTERN = /[?&]list=([a-zA-Z0-9_-]+)/;
/** Common playlist id prefixes (uploads, likes, watch-later, and regular playlists). */
const BARE_PLAYLIST_ID_PATTERN = /^(PL|UU|LL|FL|OL|RD)[a-zA-Z0-9_-]{10,}$/;

/** True when the input names a single playlist rather than a channel. */
export function looksLikePlaylistReference(input: string): boolean {
  const trimmed = input.trim();
  return PLAYLIST_ID_PATTERN.test(trimmed) || BARE_PLAYLIST_ID_PATTERN.test(trimmed);
}

function parsePlaylistId(input: string): string {
  const trimmed = input.trim();
  const match = trimmed.match(PLAYLIST_ID_PATTERN);
  if (match) return match[1]!;
  if (/^[a-zA-Z0-9_-]+$/.test(trimmed)) return trimmed;
  throw new Error("That doesn't look like a YouTube playlist link");
}

/** Every video in a public/unlisted playlist, in playlist order. */
export async function fetchPlaylistVideos(
  playlistUrlOrId: string,
  playlistTitle: string | null = null
): Promise<YoutubeVideo[]> {
  const playlistId = parsePlaylistId(playlistUrlOrId);
  const youtube = getYoutubeClient();
  const videos: YoutubeVideo[] = [];
  let pageToken: string | undefined;

  do {
    let response;
    try {
      response = await youtube.playlistItems.list({ part: ["snippet"], playlistId, maxResults: 50, pageToken });
    } catch (error) {
      throw toYoutubeApiError(
        error,
        "That playlist could not be found — check the link, and that the playlist is public or unlisted."
      );
    }

    for (const item of response.data.items ?? []) {
      const snippet = item.snippet;
      const videoId = snippet?.resourceId?.videoId;
      if (!videoId || !snippet?.title) continue;
      if (snippet.title === "Deleted video" || snippet.title === "Private video") continue;
      videos.push({
        videoId,
        title: snippet.title,
        description: snippet.description ?? "",
        position: snippet.position ?? videos.length,
        playlistTitle,
      });
    }
    pageToken = response.data.nextPageToken ?? undefined;
  } while (pageToken);

  return videos.sort((a, b) => a.position - b.position);
}

const CHANNEL_ID_PATTERN = /\/channel\/(UC[a-zA-Z0-9_-]{10,})/;
const BARE_CHANNEL_ID_PATTERN = /^UC[a-zA-Z0-9_-]{10,}$/;
const HANDLE_PATTERN = /\/@([a-zA-Z0-9_.-]+)/;
const BARE_HANDLE_PATTERN = /^@[a-zA-Z0-9_.-]+$/;
const USER_PATTERN = /\/user\/([a-zA-Z0-9_-]+)/;
const CUSTOM_PATTERN = /\/c\/([a-zA-Z0-9_-]+)/;

/** Resolves a channel link, @handle or /user/ URL to a channel id. */
async function resolveChannelId(input: string): Promise<string> {
  const trimmed = input.trim();
  const directId = trimmed.match(CHANNEL_ID_PATTERN)?.[1] ?? (BARE_CHANNEL_ID_PATTERN.test(trimmed) ? trimmed : null);
  if (directId) return directId;

  const handle = trimmed.match(HANDLE_PATTERN)?.[1] ?? (BARE_HANDLE_PATTERN.test(trimmed) ? trimmed.slice(1) : null);
  const username = handle ? null : trimmed.match(USER_PATTERN)?.[1];
  if (handle || username) {
    const label = handle ? `handle "@${handle}"` : `username "${username}"`;
    const notFound = `Could not find a YouTube channel for ${label}.`;
    let response;
    try {
      response = await getYoutubeClient().channels.list(
        handle ? { part: ["id"], forHandle: `@${handle}` } : { part: ["id"], forUsername: username! }
      );
    } catch (error) {
      throw toYoutubeApiError(error, notFound);
    }
    const id = response.data.items?.[0]?.id;
    if (id) return id;
    throw new Error(notFound);
  }

  const custom = trimmed.match(CUSTOM_PATTERN)?.[1];
  if (custom) {
    throw new Error(
      `Custom YouTube URLs like "/c/${custom}" can't be resolved directly — open the channel, copy its "@handle" link instead, or paste the specific playlist link for one unit's videos.`
    );
  }
  throw new Error("That doesn't look like a YouTube channel link.");
}

async function fetchChannelPlaylists(channelUrlOrHandle: string): Promise<{ playlistId: string; title: string }[]> {
  const channelId = await resolveChannelId(channelUrlOrHandle);
  const youtube = getYoutubeClient();
  const playlists: { playlistId: string; title: string }[] = [];
  let pageToken: string | undefined;

  do {
    let response;
    try {
      response = await youtube.playlists.list({ part: ["snippet"], channelId, maxResults: 50, pageToken });
    } catch (error) {
      throw toYoutubeApiError(error, "That channel could not be found.");
    }
    for (const item of response.data.items ?? []) {
      const title = item.snippet?.title;
      if (item.id && title) playlists.push({ playlistId: item.id, title });
    }
    pageToken = response.data.nextPageToken ?? undefined;
  } while (pageToken);

  return playlists;
}

const MAX_CHANNEL_PLAYLISTS = 20;

/**
 * Every video across a channel's playlists, each tagged with its playlist
 * title - for courses that keep one playlist per unit.
 */
export async function fetchChannelVideos(
  channelUrlOrHandle: string
): Promise<{ videos: YoutubeVideo[]; truncated: boolean }> {
  const playlists = await fetchChannelPlaylists(channelUrlOrHandle);
  if (playlists.length === 0) throw new Error("That channel has no public playlists.");

  const videos: YoutubeVideo[] = [];
  for (const playlist of playlists.slice(0, MAX_CHANNEL_PLAYLISTS)) {
    videos.push(...(await fetchPlaylistVideos(playlist.playlistId, playlist.title)));
  }
  return { videos, truncated: playlists.length > MAX_CHANNEL_PLAYLISTS };
}

export function youtubeWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

const VIDEO_ID_PATTERNS = [
  /[?&]v=([a-zA-Z0-9_-]{11})/,
  /youtu\.be\/([a-zA-Z0-9_-]{11})/,
  /\/embed\/([a-zA-Z0-9_-]{11})/,
];

/** The video id from any common YouTube URL form; null if it isn't one. */
export function extractYoutubeVideoId(url: string): string | null {
  for (const pattern of VIDEO_ID_PATTERNS) {
    const match = url.match(pattern);
    if (match) return match[1]!;
  }
  return null;
}
