import { useCallback, useEffect, useRef, useState } from "react";

const HIDE_DELAY_MS = 300;

export function useAutoHideBar(pinned = false) {
  const [hovered, setHovered] = useState(false);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const show = useCallback(() => {
    clearTimer();
    setHovered(true);
  }, [clearTimer]);

  const scheduleHide = useCallback(() => {
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setHovered(false);
    }, HIDE_DELAY_MS);
  }, [clearTimer]);

  useEffect(() => () => clearTimer(), [clearTimer]);

  return {
    visible: hovered || pinned,
    handlers: {
      onPointerEnter: show,
      onPointerLeave: scheduleHide,
    },
  };
}
