const statusLifetime = 150_000;
const responseHeaders = { 'Cache-Control': 'no-store' };

export async function refreshYoutubeToken(env, fetcher = fetch, now = Date.now()) {
  const { YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET, YOUTUBE_REFRESH_TOKEN } = env;
  if (!YOUTUBE_CLIENT_ID || !YOUTUBE_CLIENT_SECRET || !YOUTUBE_REFRESH_TOKEN) {
    throw new Error('Faltan los secretos de OAuth de YouTube');
  }

  const response = await fetcher('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: YOUTUBE_CLIENT_ID,
      client_secret: YOUTUBE_CLIENT_SECRET,
      refresh_token: YOUTUBE_REFRESH_TOKEN,
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error('OAuth de YouTube respondió HTTP ' + response.status);

  const token = await response.json();
  const lifetime = Number(token.expires_in);
  if (typeof token.access_token !== 'string' || !token.access_token || !Number.isFinite(lifetime) || lifetime <= 0) {
    throw new Error('OAuth de YouTube devolvió una respuesta inválida');
  }
  return { value: token.access_token, expiresAt: now + lifetime * 1000 };
}

function isPublicLive(broadcast, channelId) {
  return typeof broadcast?.id === 'string'
    && /^[\w-]{11}$/.test(broadcast.id)
    && broadcast.snippet?.channelId === channelId
    && broadcast.status?.privacyStatus === 'public'
    && broadcast.status.lifeCycleStatus === 'live';
}

export async function lookupBroadcast(channelId, accessToken, fetcher = fetch) {
  const url = new URL('https://www.googleapis.com/youtube/v3/liveBroadcasts');
  url.search = new URLSearchParams({
    part: 'id,snippet,status,contentDetails',
    broadcastStatus: 'active',
    broadcastType: 'all',
    maxResults: '50',
    fields: 'items(id,snippet(channelId,title,actualStartTime),status(privacyStatus,lifeCycleStatus),contentDetails(enableEmbed))',
  });
  const response = await fetcher(url, {
    headers: { Authorization: 'Bearer ' + accessToken },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error('YouTube liveBroadcasts respondió HTTP ' + response.status);

  const result = await response.json();
  if (!Array.isArray(result.items)) throw new Error('YouTube liveBroadcasts devolvió una respuesta inválida');
  const startedAt = item => Date.parse(item.snippet.actualStartTime) || 0;
  const live = result.items.filter(item => isPublicLive(item, channelId))
    .sort((a, b) => startedAt(b) - startedAt(a))[0];
  if (!live) return null;
  return {
    videoId: live.id,
    title: live.snippet.title?.trim().slice(0, 120) || 'Transmisión en vivo',
    embeddable: live.contentDetails?.enableEmbed === true,
  };
}

export function statusResponse(snapshot, now = Date.now()) {
  const validUntil = snapshot?.checkedAt + statusLifetime;
  if (!Number.isFinite(validUntil) || now >= validUntil) {
    return Response.json({ stream: null }, { status: 503, headers: responseHeaders });
  }
  return Response.json({ stream: snapshot.stream, validUntil }, { headers: responseHeaders });
}
