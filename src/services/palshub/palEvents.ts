import {clientHeaders, getApiBase} from './apiBase';

export type PalEventType = 'buy_tap' | 'purchase_cancelled' | 'purchase_error';

const send = (palId: string, type: PalEventType): void => {
  try {
    fetch(
      `${getApiBase()}/api/mobile/pals/${encodeURIComponent(palId)}/event`,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...clientHeaders()},
        body: JSON.stringify({type}),
      },
    ).catch(error => {
      // 埋点失败绝不能影响购买主流程，但也不该完全吞掉——开发期留个痕。
      if (__DEV__) {
        console.log('[palEvents] 事件上报失败', type, error);
      }
    });
  } catch (error) {
    if (__DEV__) {
      console.log('[palEvents] 事件构造失败', type, error);
    }
  }
};

export const palEvents = {send};
export type PalEvents = typeof palEvents;
