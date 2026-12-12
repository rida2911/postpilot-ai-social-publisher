import { PublishError, type PublishProvider, type PublishRequest, type PublishResult } from './types.js';

interface MetaConfig {
  pageId?: string;
  pageAccessToken?: string;
  igUserId?: string;
  graphVersion: string;
}

/**
 * OPTIONAL real provider using the Meta Graph API (enable with PUBLISH_PROVIDER=meta).
 * - Facebook: POST /{page-id}/feed
 * - Instagram: needs an image; POST /{ig-user-id}/media then /media_publish
 * Graph API has no native idempotency key, so duplicate protection relies on our DB + queue layers.
 */
export class MetaGraphProvider implements PublishProvider {
  readonly name = 'meta';
  constructor(private cfg: MetaConfig) {}

  private async call(path: string, params: Record<string, string>) {
    const url = `https://graph.facebook.com/${this.cfg.graphVersion}/${path}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...params, access_token: this.cfg.pageAccessToken ?? '' }),
    });
    const data = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string; code?: number } };
    if (!res.ok || !data.id) {
      const msg = data.error?.message ?? `HTTP ${res.status}`;
      // 4xx auth/permission/validation errors won't fix themselves; 5xx and rate limits will.
      const retryable = res.status >= 500 || res.status === 429 || data.error?.code === 4 || data.error?.code === 17;
      throw new PublishError(`Meta Graph API: ${msg}`, retryable);
    }
    return data.id;
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    if (!this.cfg.pageAccessToken) throw new PublishError('META_PAGE_ACCESS_TOKEN is not configured', false);
    if (req.platform === 'facebook') {
      if (!this.cfg.pageId) throw new PublishError('META_PAGE_ID is not configured', false);
      const id = await this.call(`${this.cfg.pageId}/feed`, { message: req.message });
      return { externalId: id, url: `https://facebook.com/${id}` };
    }
    if (!this.cfg.igUserId) throw new PublishError('META_IG_USER_ID is not configured', false);
    if (!req.imageUrl) throw new PublishError('Instagram requires an image URL for feed posts', false);
    const containerId = await this.call(`${this.cfg.igUserId}/media`, { image_url: req.imageUrl, caption: req.message });
    const id = await this.call(`${this.cfg.igUserId}/media_publish`, { creation_id: containerId });
    return { externalId: id };
  }
}
