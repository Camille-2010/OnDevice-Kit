import { clientHeaders, getApiBase } from './apiBase';
export type PalEventType = 'buy_tap' | 'purchase_cancelled' | 'purchase_error';
const send = (palId: string, type: PalEventType): void => {
  return undefined as any;
};
export const palEvents = {
  send
};
export type PalEvents = typeof palEvents;
