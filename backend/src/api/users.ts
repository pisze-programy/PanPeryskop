import { Hono } from 'hono';
import { authenticate, isProtectedSystemUser } from './auth';
import { fileField, ParsedForm } from '../core/form';
import { normalizeUsername, User } from '../core/models';
import { mediaUrl, originFromRequest } from '../core/media';

export const usersRoutes = new Hono<{ Bindings: Env }>();

const R2_DELETE_CHUNK = 1000;
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const MAX_AVATAR_MULTIPART_BYTES = MAX_AVATAR_BYTES + 64 * 1024;

interface PostMediaRow {
  id: string;
  media_key: string | null;
  thumb_key: string | null;
}

usersRoutes.get('/me', async (c) => {
  const user = await authenticate(c);
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  return c.json({
    user_id: user.id,
    device_id: user.device_id,
    role: user.role,
    username: user.username,
    avatar_url: mediaUrl(originFromRequest(c), user.avatar_key),
    auth_provider: user.auth_provider,
    has_apple: Boolean(user.apple_id),
    has_google: Boolean(user.google_id),
  });
});

usersRoutes.patch('/me', async (c) => {
  const user = await authenticate(c);
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  if (isProtectedSystemUser(user)) return c.json({ error: 'Forbidden' }, 403);

  const body = await c.req.json<{ username?: unknown }>().catch(() => null);
  if (typeof body?.username !== 'string') {
    return c.json({ error: 'username is required' }, 400);
  }

  const username = normalizeUsername(body.username);
  if (!username) {
    return c.json({ error: 'username must be 3-30 characters' }, 400);
  }

  await c.env.DB.prepare('UPDATE users SET username = ? WHERE id = ?').bind(username, user.id).run();

  return c.json({ username });
});

usersRoutes.post('/me/delete', async (c) => {
  const user = await authenticate(c);
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  if (isProtectedSystemUser(user)) return c.json({ error: 'Forbidden' }, 403);
  await deleteUserAccount(c.env, user);
  return c.json({ ok: true });
});

function buildCoreDeleteStatements(db: D1Database, userId: string, deviceId: string): D1PreparedStatement[] {
  return [
    db.prepare('DELETE FROM likes WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM dislikes WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM views WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM shares WHERE user_id = ?').bind(userId),
    db
      .prepare('DELETE FROM reports WHERE reporter_user_id = ? OR post_id IN (SELECT id FROM posts WHERE user_id = ?)')
      .bind(userId, userId),
    db.prepare('DELETE FROM auth_events WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM client_errors WHERE device_id = ?').bind(deviceId),
    db.prepare('DELETE FROM likes WHERE post_id IN (SELECT id FROM posts WHERE user_id = ?)').bind(userId),
    db.prepare('DELETE FROM dislikes WHERE post_id IN (SELECT id FROM posts WHERE user_id = ?)').bind(userId),
    db.prepare('DELETE FROM views WHERE post_id IN (SELECT id FROM posts WHERE user_id = ?)').bind(userId),
    db.prepare('DELETE FROM shares WHERE post_id IN (SELECT id FROM posts WHERE user_id = ?)').bind(userId),
    db.prepare('DELETE FROM posts WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM users WHERE id = ?').bind(userId),
  ];
}

function isMissingMediaRequestsError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('no such table') && message.includes('media_requests');
}

async function retryWithoutMediaRequests(
  db: D1Database,
  core: D1PreparedStatement[],
  error: unknown,
): Promise<void> {
  if (!isMissingMediaRequestsError(error)) throw error;
  await db.batch(core);
}

// Legacy DBs retain media_requests with a users(id) FK while shrunk DBs drop it.
async function deleteUserRows(db: D1Database, userId: string, deviceId: string): Promise<void> {
  const core = buildCoreDeleteStatements(db, userId, deviceId);
  try {
    const mediaReq = db.prepare('DELETE FROM media_requests WHERE user_id = ?').bind(userId);
    await db.batch([mediaReq, ...core]);
  } catch (error) {
    await retryWithoutMediaRequests(db, core, error);
  }
}

function postMediaKeys(post: PostMediaRow): string[] {
  return [post.media_key, post.thumb_key].filter((k): k is string => Boolean(k));
}

function collectMediaKeys(posts: PostMediaRow[], avatarKey: string | null): string[] {
  const postKeys = posts.flatMap(postMediaKeys);
  return avatarKey ? [...postKeys, avatarKey] : postKeys;
}

async function deleteMediaKeys(media: R2Bucket | undefined, keys: string[]): Promise<void> {
  if (!media || keys.length === 0) return;
  for (let i = 0; i < keys.length; i += R2_DELETE_CHUNK) {
    await media.delete(keys.slice(i, i + R2_DELETE_CHUNK)).catch(() => {});
  }
}

export async function deleteUserAccount(
  env: { DB: D1Database; MEDIA?: R2Bucket },
  user: User,
): Promise<void> {
  if (isProtectedSystemUser(user)) {
    throw new Error('Cannot delete protected system user');
  }
  const { results: posts } = await env.DB
    .prepare('SELECT id, media_key, thumb_key FROM posts WHERE user_id = ?')
    .bind(user.id)
    .all<PostMediaRow>();

  await deleteUserRows(env.DB, user.id, user.device_id);
  const keys = collectMediaKeys(posts ?? [], user.avatar_key ?? null);
  await deleteMediaKeys(env.MEDIA, keys);
}

async function storeAvatarMedia(media: R2Bucket | undefined, key: string, data: Uint8Array): Promise<boolean> {
  if (!media) return false;
  try {
    await media.put(key, data, { httpMetadata: { contentType: 'image/jpeg' } });
    return true;
  } catch {
    return false;
  }
}

function exceedsMultipartLimit(contentLengthHeader: string | undefined): boolean {
  if (!contentLengthHeader) return false;
  const declared = Number.parseInt(contentLengthHeader, 10);
  return Number.isFinite(declared) && declared > MAX_AVATAR_MULTIPART_BYTES;
}

usersRoutes.post('/avatar', async (c) => {
  const user = await authenticate(c);
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  if (isProtectedSystemUser(user)) return c.json({ error: 'Forbidden' }, 403);

  if (exceedsMultipartLimit(c.req.header('Content-Length'))) {
    return c.json({ error: 'Avatar exceeds 5 MB limit' }, 413);
  }

  const contentType = c.req.header('Content-Type') || '';
  if (!contentType.includes('multipart/form-data')) {
    return c.json({ error: 'Expected multipart/form-data' }, 400);
  }

  const form = await c.req.parseBody() as ParsedForm;
  const file = fileField(form, 'file');
  if (!file) return c.json({ error: 'Missing file' }, 400);
  if (file.size > MAX_AVATAR_BYTES) {
    return c.json({ error: 'Avatar exceeds 5 MB limit' }, 413);
  }

  const data = new Uint8Array(await file.arrayBuffer());
  if (data.length > MAX_AVATAR_BYTES) {
    return c.json({ error: 'Avatar exceeds 5 MB limit' }, 413);
  }
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) {
    return c.json({ error: 'Only JPEG avatars are supported' }, 400);
  }

  const key = `users/${user.id}/avatar.jpg`;
  const stored = await storeAvatarMedia(c.env.MEDIA, key, data);
  if (!stored) return c.json({ error: 'Media storage unavailable' }, 503);
  await c.env.DB.prepare('UPDATE users SET avatar_key = ? WHERE id = ?').bind(key, user.id).run();

  return c.json({
    avatar_url: mediaUrl(originFromRequest(c), key),
  });
});
