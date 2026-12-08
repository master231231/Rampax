// Central place for the operator-provided configuration (set once in Vercel env).
export const META = {
  appId: process.env.META_APP_ID ?? '',
  appSecret: process.env.META_APP_SECRET ?? '',
  graphVersion: process.env.META_GRAPH_VERSION ?? 'v27.0',
  loginConfigId: process.env.META_LOGIN_CONFIG_ID ?? '',
};
export const APP_URL = (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
export const META_REDIRECT_URI = `${APP_URL}/api/meta/callback`;
export const AI = {
  apiKey: process.env.ANTHROPIC_API_KEY ?? '',
  model: process.env.AI_TEXT_MODEL ?? 'claude-opus-5-5',
};
export const CRON_SECRET = process.env.CRON_SECRET ?? '';

export function integrationStatus() {
  return {
    metaConfigured: !!META.appId && !!META.appSecret,
    aiConfigured: !!AI.apiKey,
    encryptionAvailable: !!process.env.TOKEN_ENCRYPTION_KEY,
    imageConfigured: false,
    videoConfigured: false,
  };
}
