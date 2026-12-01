import assert from 'node:assert/strict';
import test from 'node:test';
import { lookupBroadcast, refreshYoutubeToken, statusResponse } from './youtube.mjs';

const channelId = 'UCaZpamtleaf-YXHg_hG5SVA';
const checkedAt = Date.parse('2026-12-01T18:00:00Z');

function broadcast(id, { title = 'Servicio dominical', privacy = 'public', state = 'live', embed = true, channel = channelId } = {}) {
  return {
    id,
    snippet: { channelId: channel, title },
    status: { privacyStatus: privacy, lifeCycleStatus: state },
    contentDetails: { enableEmbed: embed },
  };
}

test('exchanges server-side credentials for a short-lived access token', async () => {
  const config = { YOUTUBE_CLIENT_ID: 'demo-client', YOUTUBE_CLIENT_SECRET: 'demo-secret', YOUTUBE_REFRESH_TOKEN: 'demo-refresh' };
  const token = await refreshYoutubeToken(config, async (url, options) => {
    assert.equal(String(url), 'https://oauth2.googleapis.com/token');
    assert.equal(options.method, 'POST');
    assert.equal(options.body.get('grant_type'), 'refresh_token');
    assert.equal(options.body.get('refresh_token'), 'demo-refresh');
    return Response.json({ access_token: 'demo-access', expires_in: 3600 });
  }, checkedAt);
  assert.deepEqual(token, { value: 'demo-access', expiresAt: checkedAt + 3_600_000 });
});

test('chooses only a public broadcast already live on the configured channel', async () => {
  const stream = await lookupBroadcast(channelId, 'demo-access', async (url, options) => {
    assert.equal(url.pathname, '/youtube/v3/liveBroadcasts');
    assert.equal(url.searchParams.get('broadcastStatus'), 'active');
    assert.equal(url.searchParams.get('broadcastType'), 'all');
    assert.equal(options.headers.Authorization, 'Bearer demo-access');
    return Response.json({ items: [
      broadcast('demoPrivate', { privacy: 'private' }),
      broadcast('demoTesting', { state: 'testing' }),
      broadcast('demoOtherUC', { channel: 'another-channel' }),
      broadcast('demoCurrent', { title: 'Servicio en directo', embed: false }),
    ] });
  });
  assert.deepEqual(stream, { videoId: 'demoCurrent', title: 'Servicio en directo', embeddable: false });
});

test('announces offline when the API has no public live broadcast', async () => {
  const stream = await lookupBroadcast(channelId, 'demo-access', async () => Response.json({
    items: [broadcast('demoEnded01', { state: 'complete' }), broadcast('demoTesting', { privacy: 'unlisted' })],
  }));
  assert.equal(stream, null);
});

test('rejects upstream errors and malformed responses so they cannot become offline reports', async () => {
  await assert.rejects(lookupBroadcast(channelId, 'demo-access', async () => Response.json({ error: 'private details' }, { status: 403 })), /HTTP 403/);
  await assert.rejects(lookupBroadcast(channelId, 'demo-access', async () => Response.json({})), /respuesta/);
});

test('serves fresh results and rejects snapshots too old to confirm a live stream', async () => {
  const live = { videoId: 'demoCurrent', title: 'Servicio en directo', embeddable: true };
  const snapshot = { checkedAt, stream: live };
  const online = statusResponse(snapshot, checkedAt + 60_000);
  assert.equal(online.status, 200);
  const onlineBody = await online.json();
  assert.deepEqual(onlineBody.stream, live);
  assert.equal(onlineBody.validUntil, checkedAt + 150_000);
  const offline = statusResponse({ checkedAt, stream: null }, checkedAt + 60_000);
  assert.equal(offline.status, 200);
  assert.equal((await offline.json()).stream, null);
  assert.equal(statusResponse(null, checkedAt).status, 503);
  assert.equal(statusResponse(snapshot, checkedAt + 150_000).status, 503);
});
