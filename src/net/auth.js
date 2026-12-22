import { IS_ACTIVITY } from './config';
import { api, post, setToken, getToken, discordStartUrl, ApiError } from './api';
import { randomNickname } from '../game/fun';

let discordSdk = null;

async function activityLogin() {
  const { clientId } = await api('/config');
  if (!clientId) throw new Error('This server is not configured for Discord Activities yet');
  const { DiscordSDK } = await import('@discord/embedded-app-sdk');
  const sdk = new DiscordSDK(clientId);
  await sdk.ready();
  discordSdk = sdk;
  const { code } = await sdk.commands.authorize({ client_id: clientId, response_type: 'code', state: '', prompt: 'none', scope: ['identify'] });
  const { token, accessToken, profile } = await post('/auth/discord/activity', { code, locale: navigator.language, guildId: sdk.guildId || null });
  setToken(token);
  await sdk.commands.authenticate({ access_token: accessToken });
  return { profile, instanceId: sdk.instanceId, guildId: sdk.guildId || null, channelId: sdk.channelId || null };
}

async function webLogin(preferredName) {
  const params = new URLSearchParams(window.location.search);
  const loginCode = params.get('login');
  const loginError = params.get('login_error');
  if (loginCode || loginError) {
    params.delete('login');
    params.delete('login_error');
    const rest = params.toString();
    window.history.replaceState(null, '', rest ? `?${rest}` : window.location.pathname);
  }
  if (loginCode) {
    const { token, profile } = await post('/auth/redeem', { code: loginCode, locale: navigator.language });
    setToken(token);
    return { profile, notice: 'Logged in with Discord — your progress is saved, and the Ping die is in your locker.' };
  }
  if (getToken()) {
    try {
      return { profile: (await post('/auth/resume', { locale: navigator.language })).profile, notice: loginError ? 'Discord login was cancelled.' : null };
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 401) throw err;
      setToken(null);
    }
  }
  const { token, profile } = await post('/auth/guest', { name: preferredName || randomNickname(), locale: navigator.language });
  setToken(token);
  return { profile, notice: null };
}

export function bootstrapAuth(preferredName) {
  return IS_ACTIVITY ? activityLogin() : webLogin(preferredName);
}

export async function startDiscordLogin() {
  const { ticket } = await post('/auth/link-ticket');
  window.location.assign(discordStartUrl(ticket));
}

export async function purchaseDiscordSku(clientId, skuId) {
  if (IS_ACTIVITY) {
    if (!discordSdk) throw new Error('Discord purchase is unavailable right now');
    const entitlements = await discordSdk.commands.startPurchase({ sku_id: skuId });
    return Array.isArray(entitlements) && entitlements.some((entitlement) => entitlement.sku_id === skuId);
  }
  openExternal(`https://discord.com/application-directory/${clientId}/store/${skuId}`);
  return false;
}

// PIP and GRID are Discord's little preview layouts; only a FOCUSED window deserves the full UI
export function onPreviewMode(cb) {
  if (!discordSdk) return () => {};
  const handler = ({ layout_mode }) => cb(layout_mode > 0);
  discordSdk.subscribe('ACTIVITY_LAYOUT_MODE_UPDATE', handler).catch(() => {});
  return () => discordSdk.unsubscribe('ACTIVITY_LAYOUT_MODE_UPDATE', handler).catch(() => {});
}

// Discord's sandbox blocks normal new-tab links, so Activities have to ask the SDK
export function openExternal(url) {
  if (discordSdk) discordSdk.commands.openExternalLink({ url }).catch(() => {});
  else window.open(url, '_blank', 'noopener,noreferrer');
}

export async function logout() {
  await post('/auth/logout').catch(() => {});
  setToken(null);
}
