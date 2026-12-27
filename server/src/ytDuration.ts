/** Metadados de reprodução pela API oficial do YouTube (videos.list). */
const YT_API = process.env.YOUTUBE_API_BASE || 'https://www.googleapis.com/youtube/v3';
type VideoDetails = { duration: number | null; live: boolean };
const cache = new Map<string, { details: VideoDetails; expires: number }>();

/** "PT1H2M3S" -> segundos (0 para transmissão ao vivo "P0D") */
export function parseIsoDuration(iso: string): number {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso);
  if (!m) return 0;
  const [, d, h, mi, s] = m.map((x) => (x ? Number(x) : 0));
  return d * 86_400 + h * 3600 + mi * 60 + s;
}

export async function youtubeVideoDetails(videoId: string): Promise<VideoDetails | null> {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return null;
  const hit = cache.get(videoId);
  if (hit && hit.expires > Date.now()) return hit.details;
  try {
    const u = new URL(`${YT_API}/videos`);
    u.search = new URLSearchParams({ part: 'contentDetails,snippet', id: videoId, key }).toString();
    const res = await fetch(u, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const j = (await res.json()) as {
      items?: { contentDetails?: { duration?: string }; snippet?: { liveBroadcastContent?: string } }[];
    };
    const video = j.items?.[0];
    if (!video) return null;
    const liveStatus = video.snippet?.liveBroadcastContent;
    const details = { duration: parseIsoDuration(video.contentDetails?.duration ?? '') || null, live: liveStatus === 'live' };
    if (cache.size > 500) cache.clear();
    const ttl = liveStatus === 'none' || liveStatus === undefined ? 3_600_000 : 60_000;
    cache.set(videoId, { details, expires: Date.now() + ttl });
    return details;
  } catch {
    return null;
  }
}

export async function youtubeDuration(videoId: string): Promise<number | null> {
  return (await youtubeVideoDetails(videoId))?.duration ?? null;
}
