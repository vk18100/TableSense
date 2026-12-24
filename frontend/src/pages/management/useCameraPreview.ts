import { useEffect, useRef, useState } from "react";
import { getToken } from "../../api";

type Picture = { key: string; jpeg: string };

// Each line is one JPEG. A network chunk may contain partial or multiple frames.
export function useCameraPreview(camera: string, revision: string) {
  const key = camera + "/" + revision;
  const [picture, setPicture] = useState<Picture>();
  const [fps, setFps] = useState<number>();
  const loaded = useRef(0);

  useEffect(() => {
    if (!camera) return;
    let stopped = false;
    let retry = 0;
    let controller: AbortController | undefined;

    async function connect() {
      if (stopped || document.hidden) return;
      const request = new AbortController();
      controller = request;
      let timeout = window.setTimeout(() => request.abort(), 4000);
      try {
        const response = await fetch("/api/cameras/" + encodeURIComponent(camera) + "/preview", {
          headers: { Authorization: "Bearer " + getToken() },
          cache: "no-store", redirect: "error", signal: request.signal,
        });
        if (!response.ok || !response.body) return;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let partial = "";
        while (!request.signal.aborted) {
          const { value, done } = await reader.read();
          if (done || request.signal.aborted) break;
          const lines = (partial + decoder.decode(value, { stream: true })).split("\n");
          partial = lines.pop() ?? "";
          if (partial.length > 350000) break;
          const jpeg = lines.pop();
          if (jpeg && jpeg.length <= 350000 && jpeg.startsWith("/9j/")) {
            window.clearTimeout(timeout);
            timeout = window.setTimeout(() => request.abort(), 4000);
            setPicture({ key, jpeg });
          }
        }
      } catch {
        // The regular camera status request supplies snapshots while reconnecting.
      } finally {
        window.clearTimeout(timeout);
        request.abort();
        if (!stopped && controller === request) {
          setPicture(undefined);
          retry = window.setTimeout(connect, 3000);
        }
      }
    }

    function disconnect() {
      window.clearTimeout(retry);
      controller?.abort();
      controller = undefined;
      setPicture(undefined);
    }
    function visibility() {
      if (document.hidden) disconnect();
      else void connect();
    }
    void connect();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      stopped = true;
      disconnect();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [camera, key]);

  useEffect(() => {
    setFps(undefined);
    loaded.current = 0;
    if (!camera) return;
    let start = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      setFps(loaded.current * 1000 / (now - start));
      loaded.current = 0;
      start = now;
    }, 2000);
    return () => window.clearInterval(timer);
  }, [camera, key]);

  return {
    jpeg: picture?.key === key ? picture.jpeg : null,
    fps,
    onLoad: () => { loaded.current++; },
  };
}
