import { createHash } from 'node:crypto';

export function sha256Short(text: string, len = 16): string {
  return createHash('sha256').update(text).digest('hex').slice(0, len);
}
