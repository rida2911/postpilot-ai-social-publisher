export type Platform = 'facebook' | 'instagram';
export type ApprovalStatus = 'draft' | 'approved' | 'rejected';
export type PublishStatus = 'queued' | 'scheduled' | 'processing' | 'published' | 'failed';
export type JobStatus = PublishStatus | 'cancelled';

export interface User {
  id: string;
  email: string;
  name: string;
}

export interface Business {
  id: string;
  name: string;
  industry: string;
  description: string;
  website: string | null;
  verifiedFacts: string[];
}

export interface ValidationIssue {
  severity: 'error' | 'warning';
  source: 'rule' | 'ai';
  type: string;
  message: string;
  excerpt?: string;
}

export interface ValidationReport {
  passed: boolean;
  issues: ValidationIssue[];
  aiFactCheck: 'done' | 'skipped' | 'unavailable';
  checkedAt: string;
  version: number;
}

export interface AiMeta {
  provider?: string;
  model?: string;
  isMock?: boolean;
  revisions?: number;
  autoFixedIssues?: ValidationIssue[];
  trace?: { node: string; ms: number; note?: string }[];
  inputTokens?: number;
  outputTokens?: number;
  totalMs?: number;
  feedback?: string | null;
  editedManually?: boolean;
}

export interface Post {
  id: string;
  businessId: string;
  businessName: string;
  topic: string;
  audience: string;
  tone: string;
  platforms: Platform[];
  extraInstructions: string | null;
  caption: string;
  hashtags: string[];
  cta: string;
  imageIdea: string | null;
  version: number;
  validation: ValidationReport;
  aiMeta: AiMeta;
  approvalStatus: ApprovalStatus;
  approvedVersion: number | null;
  approvedAt: string | null;
  rejectionReason: string | null;
  publishStatus: PublishStatus | null;
  scheduledAt: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PostVersion {
  version: number;
  caption: string;
  hashtags: string[];
  cta: string;
  imageIdea: string | null;
  source: 'ai_generated' | 'ai_regenerated' | 'manual_edit';
  validation: ValidationReport;
  aiMeta: AiMeta;
  createdAt: string;
}

export interface PostEvent {
  id: string;
  version: number | null;
  action: string;
  comment: string | null;
  meta: Record<string, unknown>;
  createdAt: string;
  actorName: string | null;
}

export interface PublishJob {
  id: string;
  postId: string;
  platform: Platform;
  postVersion: number;
  idempotencyKey: string;
  status: JobStatus;
  provider: string;
  attempts: number;
  maxAttempts: number;
  scheduledFor: string | null;
  nextRetryAt: string | null;
  lastError: string | null;
  externalPostId: string | null;
  externalUrl: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  postTopic?: string;
  businessName?: string;
}

export interface JobDetail extends PublishJob {
  attemptLog: { attemptNo: number; outcome: 'success' | 'error' | 'skipped'; error: string | null; durationMs: number | null; createdAt: string }[];
  queue: Record<string, unknown> | null;
}

export interface AppConfig {
  ai: { provider: string; model: string; isMock: boolean };
  publishProvider: string;
  mockFailureRate: number | null;
  maxAttempts: number;
  maxRevisions: number;
  demo: { email: string | null };
  queueDashboard: boolean;
}
