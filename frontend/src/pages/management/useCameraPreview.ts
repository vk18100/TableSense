import { useEffect, useRef, useState } from "react";
import { getToken } from "../../api";

// Ask for snapshots before the last displayed frame expires.
const streamTimeout = 2500;
const frameTimeout = 4000;
type Frame = { jpeg: string; stream?: AbortController };

export function useCameraPreview(camera: string, revision: string, status?: { jpeg: string | null }) {
  const key = camera + "/" + revision;
  const canvas = useRef<HTMLCanvasElement>(null);
  const lastFrame = useRef("");
  const offerSnapshot = useRef<(jpeg: string) => void>();
  const [visible, setVisible] = useState("");
  const [streaming, setStreaming] = useState("");
  const [fps, setFps] = useState<number>();

  useEffect(() => {
    setFps(undefined);
    const surface = canvas.current;
    const context = surface?.getContext("2d", { alpha: false });
    if (!camera || !surface || !context) return;

    let stopped = false;
    let retry = 0;
    let expiry = 0;
    let watchdog = 0;
    let controller: AbortController | undefined;
    let receiving = false;
    let painted = 0;
    let start = performance.now();
    let decoding: HTMLImageElement | undefined;
    let pending: Frame | undefined;

    const clearPreview = () => {
      window.clearTimeout(expiry);
      decoding = undefined;
      pending = undefined;
      lastFrame.current = "";
      painted = 0;
      receiving = false;
      setVisible("");
      setStreaming("");
      context.clearRect(0, 0, surface.width, surface.height);
    };

    function watch(request: AbortController) {
      window.clearTimeout(watchdog);
      watchdog = window.setTimeout(() => request.abort(), streamTimeout);
    }

    // Decode out of view. Keep the current pixels and at most one newer frame
    // while a slow decoder catches up.
    const draw = async (frame: Frame) => {
      if (decoding) {
        pending = frame;
        return;
      }
      const image = new Image();
      decoding = image;
      image.src = "data:image/jpeg;base64," + frame.jpeg;
      try {
        await image.decode();
        if (decoding !== image || frame.stream?.signal.aborted || document.hidden) return;
        if (surface.width !== image.naturalWidth) surface.width = image.naturalWidth;
        if (surface.height !== image.naturalHeight) surface.height = image.naturalHeight;
        context.drawImage(image, 0, 0);
        painted++;
        if (!lastFrame.current) setVisible(key);
        lastFrame.current = image.src;
        if (frame.stream) {
          watch(frame.stream);
          if (!receiving) {
            receiving = true;
            setStreaming(key);
          }
        }
        window.clearTimeout(expiry);
        expiry = window.setTimeout(clearPreview, frameTimeout);
      } catch {
        // An unreadable JPEG must not replace a good frame.
      } finally {
        if (decoding === image) {
          decoding = undefined;
          const next = pending;
          pending = undefined;
          if (next && (next.stream || !receiving)) void draw(next);
        }
      }
    };

    offerSnapshot.current = jpeg => {
      if (!receiving && !document.hidden && !pending?.stream) void draw({ jpeg });
    };

    async function connect() {
      if (stopped || document.hidden) return;
      const request = new AbortController();
      controller = request;
      watch(request);
      try {
        const response = await fetch("/api/cameras/" + encodeURIComponent(camera) + "/preview", {
          headers: { Authorization: "Bearer " + getToken() },
          cache: "no-store", redirect: "error", signal: request.signal,
        });
        if (request.signal.aborted) return;
        if (response.status === 401 || response.status === 403) clearPreview();
        if (!response.ok || !response.body) return;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let partial = "";
        while (!request.signal.aborted) {
          const { value, done } = await reader.read();
          if (done || request.signal.aborted) break;
          // A network chunk can contain partial or multiple JPEG lines.
          const lines = (partial + decoder.decode(value, { stream: true })).split("\n");
          partial = lines.pop() ?? "";
          if (partial.length > 350000) break;
          const jpeg = lines.pop();
          if (jpeg && jpeg.length <= 350000 && jpeg.startsWith("/9j/")) {
            void draw({ jpeg, stream: request });
          }
        }
      } catch {
        // The status poll supplies snapshots while reconnecting.
      } finally {
        request.abort();
        if (!stopped && controller === request) {
          window.clearTimeout(watchdog);
          receiving = false;
          setStreaming("");
          retry = window.setTimeout(connect, 3000);
        }
      }
    }

    function disconnect() {
      window.clearTimeout(retry);
      window.clearTimeout(watchdog);
      controller?.abort();
      controller = undefined;
      clearPreview();
    }
    function visibility() {
      if (document.hidden) disconnect();
      else void connect();
    }
    const timer = window.setInterval(() => {
      const now = performance.now();
      setFps(painted * 1000 / (now - start));
      painted = 0;
      start = now;
    }, 2000);
    void connect();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      stopped = true;
      offerSnapshot.current = undefined;
      window.clearInterval(timer);
      disconnect();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [camera, key]);

  useEffect(() => {
    // A still scene may return the same JPEG on consecutive successful polls.
    if (status?.jpeg) offerSnapshot.current?.(status.jpeg);
  }, [key, status]);

  return { canvas, lastFrame, ready: visible === key, streaming: streaming === key, fps };
}
