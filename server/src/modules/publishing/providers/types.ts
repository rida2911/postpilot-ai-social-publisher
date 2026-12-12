import type { Platform } from '../../../ai/types.js';

export interface PublishRequest {
  platform: Platform;
  message: string; // caption + CTA + hashtags, already formatted for the platform
  imageUrl?: string | null;
  /** Stable per (post, platform, version). Providers must treat a repeated key as the same post. */
  idempotencyKey: string;
}

export interface PublishResult {
  externalId: string;
  url?: string;
  deduplicated?: boolean;
}

export class PublishError extends Error {
  constructor(
    message: string,
    /** false = retrying can't help (bad credentials, invalid content) → fail immediately */
    public retryable: boolean,
  ) {
    super(message);
  }
}

export interface PublishProvider {
  readonly name: string;
  publish(req: PublishRequest): Promise<PublishResult>;
}
