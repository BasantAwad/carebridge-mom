import { api } from './api.js';
import { b64urlToBytes, bytesToB64url } from './util.js';

/** 'granted' | 'denied' | 'default' | 'unsupported' (no Notification API at all). */
export const permissionState = () =>
  (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);

/** Ask the browser for the notification permission. Only call this after telling her why, in her words. */
export async function askNotificationPermission() {
  const state = permissionState();
  if (state === 'unsupported') return 'unsupported';
  if (state !== 'default') return state;             // already granted or blocked: asking again does nothing
  try { return await Notification.requestPermission(); } catch { return 'denied'; }
}

/** Subscribe this (patient) device to Web Push. On iPhone this only works for an app installed to the Home Screen (iOS >= 16.4). */
export async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return 'UNSUPPORTED';
  if ((await askNotificationPermission()) !== 'granted') return 'DENIED';
  const reg = await navigator.serviceWorker.ready;
  const { public_key } = await api('/v1/push/public-key');
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(public_key) });
  const j = sub.toJSON();
  await api('/v1/push/subscribe', { method: 'POST', body: JSON.stringify({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }) });
  return 'OK';
}
export { bytesToB64url };
