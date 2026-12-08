// Page and Instagram publishing through the official Graph API.
// A post is marked PUBLISHED only after reading it back from Meta.
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { GraphClient } from './graph-client';

export interface PagePostInput {
  pageId: string;
  pageToken: string;
  message: string;
  link?: string;
  imagePath?: string;
  /** When set (10 minutes to 29 days ahead), Meta holds the post and publishes it itself. */
  scheduleAt?: Date;
}

export interface PublishResult { postId: string; scheduled: boolean }

const MIN_SCHEDULE_MS = 10 * 60_000;
const MAX_SCHEDULE_MS = 29 * 24 * 3600_000;

export function canScheduleOnMeta(at: Date, now = new Date()) {
  const d = at.getTime() - now.getTime();
  return d >= MIN_SCHEDULE_MS && d <= MAX_SCHEDULE_MS;
}

export async function publishPagePost(graph: GraphClient, i: PagePostInput): Promise<PublishResult> {
  const scheduled = !!i.scheduleAt;
  if (scheduled && !canScheduleOnMeta(i.scheduleAt!)) throw new Error('ניתן לתזמן ב-Meta בין 10 דקות ל-29 ימים מראש');
  const scheduleFields = scheduled
    ? { published: 'false', scheduled_publish_time: String(Math.floor(i.scheduleAt!.getTime() / 1000)) }
    : {};

  if (i.imagePath) {
    const bytes = await readFile(i.imagePath);
    const form = new FormData();
    form.set('source', new Blob([bytes]), basename(i.imagePath));
    form.set('caption', i.message);
    for (const [k, v] of Object.entries(scheduleFields)) form.set(k, v);
    const r = await graph.post<{ id: string; post_id?: string }>(`${i.pageId}/photos`, { token: i.pageToken, form });
    return { postId: r.post_id ?? r.id, scheduled };
  }
  const r = await graph.post<{ id: string }>(`${i.pageId}/feed`, {
    token: i.pageToken,
    body: { message: i.message, link: i.link, ...scheduleFields },
  });
  return { postId: r.id, scheduled };
}

export interface VerifiedPost { id: string; isPublished: boolean; permalink: string | null; createdTime: string | null }

/** Reads the post back from Meta. Throws if Meta does not know it. */
export async function verifyPagePost(graph: GraphClient, postId: string, pageToken: string): Promise<VerifiedPost> {
  const r = await graph.get<{ id: string; is_published?: boolean; permalink_url?: string; created_time?: string }>(postId, {
    token: pageToken, params: { fields: 'id,is_published,permalink_url,created_time' },
  });
  return { id: r.id, isPublished: r.is_published !== false, permalink: r.permalink_url ?? null, createdTime: r.created_time ?? null };
}

/**
 * Instagram content publishing: Meta fetches the image from a public HTTPS URL,
 * so a local file must be hosted somewhere first. Two steps: create container, then publish.
 */
export async function publishInstagramImage(graph: GraphClient, i: { igUserId: string; token: string; imageUrl: string; caption: string }) {
  if (!/^https:\/\//.test(i.imageUrl)) throw new Error('Instagram דורש קישור HTTPS ציבורי לתמונה');
  const container = await graph.post<{ id: string }>(`${i.igUserId}/media`, { token: i.token, body: { image_url: i.imageUrl, caption: i.caption } });
  const published = await graph.post<{ id: string }>(`${i.igUserId}/media_publish`, { token: i.token, body: { creation_id: container.id } });
  return { mediaId: published.id };
}
