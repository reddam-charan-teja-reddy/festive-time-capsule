import { SseEventType } from '@festive/shared';

export type SseConnectionStatus = 'CONNECTING' | 'LIVE' | 'RECONNECTING' | 'POLLING';

export interface SseSubscriptionHandlers {
  onStatusChange?: (status: SseConnectionStatus) => void;
  onEvent: (eventType: string, data: unknown) => void;
  onResync: () => Promise<void> | void;
}

export function subscribeCapsuleEvents(
  capsuleId: string,
  handlers: SseSubscriptionHandlers,
): () => void {
  let closed = false;
  let es: EventSource | null = null;
  let errorDebounceTimer: number | undefined;
  let pollTimer: number | undefined;
  let consecutiveDrops = 0;
  let hasDroppedOnce = false;

  const stopPollingFallback = () => {
    if (pollTimer !== undefined) {
      clearInterval(pollTimer);
      pollTimer = undefined;
    }
  };

  const startPollingFallback = () => {
    if (pollTimer !== undefined) return;
    handlers.onStatusChange?.('POLLING');
    pollTimer = window.setInterval(() => {
      if (!closed) {
        Promise.resolve(handlers.onResync()).catch(() => undefined);
      }
    }, 12_000);
  };

  const connect = () => {
    if (closed) return;
    if (typeof EventSource === 'undefined') {
      startPollingFallback();
      return;
    }
    stopPollingFallback();
    handlers.onStatusChange?.('CONNECTING');
    es = new EventSource(`/api/capsules/${capsuleId}/events`, {
      withCredentials: true,
    });

    es.onopen = () => {
      const reconnected = hasDroppedOnce;
      consecutiveDrops = 0;
      hasDroppedOnce = false;
      if (errorDebounceTimer !== undefined) {
        clearTimeout(errorDebounceTimer);
        errorDebounceTimer = undefined;
      }
      handlers.onStatusChange?.('LIVE');
      if (reconnected) {
        Promise.resolve(handlers.onResync()).catch(() => undefined);
      }
    };

    for (const evtType of SseEventType) {
      es.addEventListener(evtType, (ev) => {
        try {
          const parsed = JSON.parse((ev as MessageEvent<string>).data) as unknown;
          handlers.onEvent(evtType, parsed);
        } catch {
          // Ignore malformed event payload
        }
      });
    }

    es.onerror = () => {
      consecutiveDrops += 1;
      hasDroppedOnce = true;
      if (errorDebounceTimer === undefined) {
        errorDebounceTimer = window.setTimeout(() => {
          if (!closed && consecutiveDrops < 3) {
            handlers.onStatusChange?.('RECONNECTING');
          }
        }, 3000);
      }
      if (consecutiveDrops >= 3) {
        es?.close();
        es = null;
        startPollingFallback();
      }
    };
  };

  const onVisibilityChange = () => {
    if (!closed && document.visibilityState === 'visible') {
      Promise.resolve(handlers.onResync()).catch(() => undefined);
    }
  };
  const onOnline = () => {
    if (!closed && pollTimer !== undefined && !es) {
      consecutiveDrops = 0;
      hasDroppedOnce = true;
      connect();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('online', onOnline);

  connect();

  return () => {
    closed = true;
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('online', onOnline);
    if (errorDebounceTimer !== undefined) clearTimeout(errorDebounceTimer);
    stopPollingFallback();
    es?.close();
  };
}
