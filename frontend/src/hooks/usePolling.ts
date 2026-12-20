import { useEffect, useRef } from 'react';

/**
 * Polls an async callback on a fixed interval (default 3000ms),
 * pausing automatically while the browser tab is hidden and resuming
 * immediately when it becomes visible again.
 */
export function usePolling(
  fn: () => void | Promise<void>,
  intervalMs = 3000,
  enabled = true
) {
  const fnRef = useRef(fn);
  fnRef.current = fn;

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let inFlight = false;
    let timerId: number | undefined;

    const run = async () => {
      if (cancelled || inFlight || document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        await fnRef.current();
      } catch {
        // Callers handle and display their own errors.
      } finally {
        inFlight = false;
      }
    };

    const startTimer = () => {
      stopTimer();
      timerId = window.setInterval(() => {
        void run();
      }, intervalMs);
    };

    const stopTimer = () => {
      if (timerId !== undefined) {
        window.clearInterval(timerId);
        timerId = undefined;
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void run();
        startTimer();
      } else {
        stopTimer();
      }
    };

    void run();
    startTimer();
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      stopTimer();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [intervalMs, enabled]);
}
