import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { formatBackendError } from "../i18n";

const initialStatus = {
  isConverting: false,
  convertProgress: 0,
  convertMessage: "",
  convertStatus: "idle" as "idle" | "done" | "error",
  convertError: "",
  lastOutputPath: "",
  lastDurationMs: 0,
};

export type ConversionStatus = typeof initialStatus;

export interface ConversionJob {
  id: string;
  begin: (message: string) => void;
  message: (message: string) => void;
  succeed: (path: string, durationMs: number) => void;
  fail: (error: unknown) => void;
}

export function useConversionJobs() {
  const [status, setStatus] = useState(initialStatus);
  const current = useRef<string | null>(null);
  const sequence = useRef(0);

  const run = useCallback(async <T,>(mode: "single" | "merge", work: (job: ConversionJob) => Promise<T>) => {
    if (current.current !== null) return undefined;
    const id = `${mode}_${Date.now()}_${++sequence.current}`;
    current.current = id;
    try {
      return await work({
        id,
        begin: (message) => setStatus({
          ...initialStatus,
          isConverting: true,
          convertProgress: 5,
          convertMessage: message,
        }),
        message: (convertMessage) => setStatus((prev) => ({ ...prev, convertMessage })),
        succeed: (lastOutputPath, lastDurationMs) => setStatus((prev) => ({
          ...prev, convertProgress: 100, convertStatus: "done", lastOutputPath, lastDurationMs,
        })),
        fail: (error) => setStatus((prev) => ({ ...prev, convertStatus: "error", convertError: formatBackendError(error) })),
      });
    } finally {
      current.current = null;
      setStatus((prev) => prev.isConverting ? { ...prev, isConverting: false } : prev);
    }
  }, []);

  const resetResult = useCallback(() => {
    setStatus((prev) => ({ ...prev, convertStatus: "idle", convertError: "", lastOutputPath: "" }));
  }, []);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void listen<{ job_id: string; percent: number; message: string }>("conversion-progress", ({ payload }) => {
      if (cancelled || payload.job_id !== current.current) return;
      setStatus((prev) => ({ ...prev, convertProgress: payload.percent, convertMessage: formatBackendError(payload.message) }));
    }).then((dispose) => {
      if (cancelled) dispose();
      else unlisten = dispose;
    }).catch(() => {});
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  return { status, run, resetResult };
}
