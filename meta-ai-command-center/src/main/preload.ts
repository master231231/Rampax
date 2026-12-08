// The only bridge between the page and the main process: a whitelist of API channels.
import { contextBridge, ipcRenderer } from 'electron';
import { API_CHANNELS, API_EVENTS, type BridgeApi } from '@shared/api';

const channels = new Set<string>(API_CHANNELS);
const events = new Set<string>(API_EVENTS);

const api: BridgeApi = {
  invoke: (async (channel: string, ...args: unknown[]) => {
    if (!channels.has(channel)) throw new Error(`Channel not allowed: ${channel}`);
    const res = (await ipcRenderer.invoke('api', channel, args)) as { ok: boolean; data?: unknown; error?: string };
    if (!res.ok) throw new Error(res.error ?? 'שגיאה לא ידועה');
    return res.data;
  }) as BridgeApi['invoke'],
  on(event, cb) {
    if (!events.has(event)) throw new Error(`Event not allowed: ${event}`);
    const listener = (_e: unknown, name: string, payload: unknown) => { if (name === event) cb(payload); };
    ipcRenderer.on('event', listener);
    return () => { ipcRenderer.removeListener('event', listener); };
  },
};

contextBridge.exposeInMainWorld('api', api);
