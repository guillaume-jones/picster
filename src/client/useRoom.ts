import { useCallback, useEffect, useRef, useState } from "react";
import { API_BASE, type ClientMessage, type ServerMessage, type View } from "../shared/game";
import { ApiError, forgetRoom, whoami } from "./api";

export type Gone = "kicked" | "closed" | "left" | "missing";

const HEARTBEAT_MS = 15_000;
const STALE_MS = 35_000;

export function useRoom(code: string) {
  const [view, setView] = useState<View | null>(null);
  const [connected, setConnected] = useState(false);
  const [gone, setGone] = useState<Gone | null>(null);
  const [error, setError] = useState<string | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const clockOffset = useRef(0);
  const step = useRef(0);

  useEffect(() => {
    let disposed = false;
    let retryTimer = 0;
    let failures = 0;
    let lastMessageAt = Date.now();

    const end = (reason: Gone) => {
      disposed = true;
      forgetRoom();
      setGone(reason);
    };

    const connect = () => {
      if (
        disposed ||
        socket.current?.readyState === WebSocket.CONNECTING ||
        socket.current?.readyState === WebSocket.OPEN
      )
        return;
      clearTimeout(retryTimer);
      const ws = new WebSocket(
        `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${API_BASE}/rooms/${code}/ws`,
      );
      socket.current = ws;
      ws.onopen = () => {
        failures = 0;
        lastMessageAt = Date.now();
        setConnected(true);
      };
      ws.onmessage = ({ data }) => {
        lastMessageAt = Date.now();
        if (data === "pong") return;
        const message = JSON.parse(data) as ServerMessage;
        if (message.type === "state") {
          clockOffset.current = message.view.now - Date.now();
          step.current = message.view.step;
          setView(message.view);
        } else if (message.type === "error") setError(message.message);
        else end(message.reason);
      };
      ws.onclose = (event) => {
        if (socket.current !== ws) return;
        socket.current = null;
        setConnected(false);
        if (event.code === 4000) return end("closed");
        if (event.code === 4001) return end("kicked");
        if (event.code === 4002) return;
        if (disposed) return;
        failures++;
        if (failures >= 2)
          whoami(code).catch((e) => e instanceof ApiError && (e.status === 404 || e.status === 401) && end("missing"));
        retryTimer = window.setTimeout(connect, Math.min(5000, 300 * 2 ** failures));
      };
    };

    const reconnectNow = () => {
      const stale = socket.current;
      socket.current = null;
      stale?.close();
      connect();
    };

    const wake = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastMessageAt > STALE_MS) reconnectNow();
      else connect();
    };

    const heartbeat = window.setInterval(() => {
      const ws = socket.current;
      if (ws?.readyState !== WebSocket.OPEN) return;
      if (Date.now() - lastMessageAt > STALE_MS) reconnectNow();
      else ws.send("ping");
    }, HEARTBEAT_MS);

    connect();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    window.addEventListener("pageshow", wake);
    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener("pageshow", wake);
      socket.current?.close();
    };
  }, [code]);

  const send = useCallback((message: ClientMessage) => {
    if (socket.current?.readyState === WebSocket.OPEN)
      socket.current.send(JSON.stringify({ ...message, step: step.current }));
    else setError("Reconnecting… try again in a sec");
  }, []);

  const serverNow = useCallback(() => Date.now() + clockOffset.current, []);

  return { view, connected, gone, error, setError, send, serverNow };
}

export type Room = ReturnType<typeof useRoom> & { view: View };
