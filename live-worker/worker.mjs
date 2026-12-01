import { DurableObject } from 'cloudflare:workers';
import { lookupBroadcast, refreshYoutubeToken, statusResponse } from './youtube.mjs';

export class LiveStatus extends DurableObject {
  authorization = null;

  async refresh() {
    try {
      if (!this.authorization || this.authorization.expiresAt - Date.now() < 60_000) {
        this.authorization = await refreshYoutubeToken(this.env);
      }
      const stream = await lookupBroadcast(this.env.YOUTUBE_CHANNEL_ID, this.authorization.value);
      await this.ctx.storage.put('snapshot', { stream, checkedAt: Date.now() });
    } catch (error) {
      this.authorization = null;
      throw error;
    }
  }

  async read() {
    return this.ctx.storage.get('snapshot');
  }
}

const statusObject = env => env.LIVE_STATUS.getByName('youtube-channel');

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== '/api/en-vivo') return new Response(null, { status: 404 });
    if (request.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET' } });
    return statusResponse(await statusObject(env).read());
  },

  async scheduled(_event, env) {
    await statusObject(env).refresh();
  },
};
