import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Response } from 'express';
import { WebSocketServer, type WebSocket } from 'ws';

/**
 * Streaming gateway (Arch §5.2): Server-Sent Events for job progress and streamed
 * answers (FR-58, FR-69), WebSocket for live lecture audio (FR-20).
 * Holds connections only; no state survives a request, so any API instance can
 * serve any client (NFR-34).
 */

export type WebSocketRoute = (socket: WebSocket, request: IncomingMessage) => void;

/** Attaches WebSocket upgrade handling to the HTTP server. Routes are added by the features that use them (e.g. /api/live). */
export function attachStreamingGateway(server: Server, routes: Record<string, WebSocketRoute> = {}): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    const route = routes[pathname];
    if (!route) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => route(ws, request));
  });
  return wss;
}

/** Opens a Server-Sent Events stream on an Express response and returns a function that sends one event. */
export function openEventStream(res: Response): (event: string, data: unknown) => void {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  // Comment lines keep proxies from closing an idle stream.
  const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), 15_000);
  res.on('close', () => clearInterval(heartbeat));
  return (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
}
