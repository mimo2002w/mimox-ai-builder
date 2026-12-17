// Redis health check using a minimal raw RESP client over node:net — no extra
// dependency. Used by the /api/health readiness endpoint.
import { createConnection, type Socket } from "net";

export interface RedisHealth {
  connected: boolean;
  latencyMs: number;
  error: string | null;
}

export async function checkRedisHealth(): Promise<RedisHealth> {
  const start = Date.now();
  const url = process.env.REDIS_URL;
  if (!url) {
    return { connected: false, latencyMs: 0, error: "REDIS_URL is not set" };
  }
  const m = url.match(/^redis:\/\/(?::[^@]*@)?([^:/]+):(\d+)/);
  if (!m) {
    return { connected: false, latencyMs: Date.now() - start, error: "invalid REDIS_URL" };
  }
  const host = m[1];
  const port = Number(m[2]);

  let socket: Socket | null = null;
  let connected = false;
  let pong = "";

  try {
    socket = await new Promise<Socket>((resolve, reject) => {
      const sock = createConnection({ host, port });
      sock.setTimeout(5000);
      sock.once("connect", () => resolve(sock));
      sock.once("error", reject);
      sock.once("timeout", () => reject(new Error("redis connection timeout")));
    });

    pong = await new Promise<string>((resolve, reject) => {
      socket!.once("data", (chunk) => resolve(chunk.toString("latin1")));
      socket!.once("error", reject);
      socket!.write("PING\r\n");
    });

    connected = pong.startsWith("+PONG");
  } catch (e) {
    socket?.destroy();
    const err = e as Error;
    return {
      connected: false,
      latencyMs: Date.now() - start,
      error: err?.message ?? String(e),
    };
  } finally {
    socket?.end();
  }

  return {
    connected,
    latencyMs: Date.now() - start,
    error: connected ? null : `unexpected redis response: ${pong.slice(0, 100)}`,
  };
}
