import process from 'node:process';

export const PROXY_ENV_KEYS = [
  'HTTPS_PROXY',
  'HTTP_PROXY',
  'ALL_PROXY',
  'https_proxy',
  'http_proxy',
  'all_proxy',
  'NODE_USE_ENV_PROXY',
] as const;

export const PROXY_ENV_KEY_SET: ReadonlySet<string> = new Set(PROXY_ENV_KEYS);

export function findActiveProxyConfig(
  env: NodeJS.ProcessEnv = process.env,
  execArgv: readonly string[] = process.execArgv,
): string | null {
  const envKey = PROXY_ENV_KEYS.find((key) => Boolean(env[key]));
  if (envKey) return envKey;
  if (env.NODE_OPTIONS?.includes('--use-env-proxy')) return 'NODE_OPTIONS(--use-env-proxy)';
  if (execArgv.includes('--use-env-proxy')) return 'execArgv(--use-env-proxy)';
  return null;
}

export function assertDirectNoProxy(
  jobName: string,
  env: NodeJS.ProcessEnv = process.env,
  execArgv: readonly string[] = process.execArgv,
): void {
  const active = findActiveProxyConfig(env, execArgv);
  if (!active) return;
  throw new Error(`proxy env (${active}) must not be set for ${jobName}; launch via no-proxy.sh`);
}
