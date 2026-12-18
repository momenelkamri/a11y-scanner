import { createServer, request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from "node:http";
import { request as httpsRequest } from "node:https";
import { connect as netConnect, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import {
  HostResolutionError,
  UnsafeUrlError,
  parsePublicHttpUrl,
  resolvePublicHostname,
  type ResolvedPublicAddress,
} from "./url-security.js";

export interface PinnedProxy {
  server: string;
  close(): Promise<void>;
}

export type BlockedRequestReporter = (hostname: string, reason: string) => void;

/**
 * Starts a loopback HTTP proxy. Every HTTP request and HTTPS CONNECT is
 * resolved here, checked, and connected to the vetted IP directly so Chromium
 * never performs an untrusted second DNS lookup.
 */
export async function startPinnedProxy(reportBlocked: BlockedRequestReporter): Promise<PinnedProxy> {
  const server = createServer((request, response) => {
    void forwardHttpRequest(request, response, reportBlocked);
  });

  server.on("connect", (request, socket, head) => {
    void tunnelConnectRequest(request, socket, head, reportBlocked);
  });

  server.on("upgrade", (request, socket, head) => {
    void forwardUpgradeRequest(request, socket, head, reportBlocked);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });

  const address = server.address();
  if (address === null || typeof address === "string") {
    await closeServer(server);
    throw new Error("Could not start the outbound request proxy.");
  }

  return {
    server: `http://127.0.0.1:${address.port}`,
    close: () => closeServer(server),
  };
}

async function forwardHttpRequest(
  request: IncomingMessage,
  response: ServerResponse,
  reportBlocked: BlockedRequestReporter,
): Promise<void> {
  let target: URL;
  let hostname = "unknown host";
  try {
    target = targetUrl(request);
    hostname = target.hostname;
    const address = (await resolvePublicHostname(target.hostname))[0];
    const headers = forwardHeaders(request.headers, target.host);
    const requestOptions = {
      method: request.method,
      headers,
      agent: false as const,
      lookup: pinnedLookup(address),
    };
    const handleUpstreamResponse = (upstreamResponse: IncomingMessage): void => {
      response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
      upstreamResponse.pipe(response);
    };
    const upstream = target.protocol === "https:"
      ? httpsRequest(target, requestOptions, handleUpstreamResponse)
      : httpRequest(target, requestOptions, handleUpstreamResponse);

    upstream.on("error", (error: Error) => {
      reportBlocked(hostname, connectionFailureReason(hostname, error));
      if (!response.headersSent) {
        response.writeHead(502, { "content-length": "0", connection: "close" });
      }
      response.end();
    });
    request.on("aborted", () => upstream.destroy());
    request.pipe(upstream);
  } catch (error) {
    reportBlocked(hostnameFromRequest(request), describeFailure(hostname, error));
    if (!response.headersSent) {
      response.writeHead(502, { "content-length": "0", connection: "close" });
    }
    response.end();
  }
}

async function tunnelConnectRequest(
  request: IncomingMessage,
  client: Duplex,
  head: Buffer,
  reportBlocked: BlockedRequestReporter,
): Promise<void> {
  let hostname = "unknown host";
  let upstream: Socket | undefined;
  try {
    const target = parsePublicHttpUrl(`https://${request.url ?? ""}/`);
    hostname = target.hostname;
    const address = (await resolvePublicHostname(hostname))[0];
    const port = Number(target.port) || 443;
    upstream = netConnect({ host: address.address, family: address.family, port });
    let tunnelEstablished = false;
    upstream.once("error", (error: Error) => {
      reportBlocked(hostname, connectionFailureReason(hostname, error));
      if (!client.destroyed) {
        if (!tunnelEstablished) {
          client.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        } else {
          client.destroy();
        }
      }
    });
    upstream.once("connect", () => {
      tunnelEstablished = true;
      if (client.destroyed) {
        upstream?.destroy();
        return;
      }
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) {
        upstream?.write(head);
      }
      client.pipe(upstream as Socket);
      (upstream as Socket).pipe(client);
    });
    client.once("error", () => upstream?.destroy());
    client.once("close", () => upstream?.destroy());
  } catch (error) {
    reportBlocked(hostnameFromAuthority(request.url), describeFailure(hostname, error));
    if (!client.destroyed) {
      client.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    }
    upstream?.destroy();
  }
}

async function forwardUpgradeRequest(
  request: IncomingMessage,
  client: Duplex,
  head: Buffer,
  reportBlocked: BlockedRequestReporter,
): Promise<void> {
  let hostname = "unknown host";
  let upstreamRequest: ReturnType<typeof httpRequest> | undefined;
  try {
    const target = targetUrl(request);
    hostname = target.hostname;
    const address = (await resolvePublicHostname(hostname))[0];
    const headers = forwardHeaders(request.headers, target.host, true);
    const requestOptions = {
      method: request.method,
      headers,
      agent: false,
      lookup: pinnedLookup(address),
    };
    upstreamRequest = target.protocol === "https:"
      ? httpsRequest(target, requestOptions)
      : httpRequest(target, requestOptions);
    upstreamRequest.once("upgrade", (upstreamResponse, upstreamSocket, upstreamHead) => {
      const responseHeaders = Object.entries(upstreamResponse.headers)
        .flatMap(([name, value]) => value === undefined
          ? []
          : (Array.isArray(value) ? value : [value]).map((headerValue) => `${name}: ${headerValue}\r\n`))
        .join("");
      client.write(
        `HTTP/${upstreamResponse.httpVersion} ${upstreamResponse.statusCode ?? 101} ${upstreamResponse.statusMessage ?? "Switching Protocols"}\r\n${responseHeaders}\r\n`,
      );
      if (head.length > 0) {
        upstreamSocket.write(head);
      }
      if (upstreamHead.length > 0) {
        client.write(upstreamHead);
      }
      client.pipe(upstreamSocket);
      upstreamSocket.pipe(client);
      client.once("error", () => upstreamSocket.destroy());
      client.once("close", () => upstreamSocket.destroy());
    });
    upstreamRequest.once("response", (upstreamResponse) => {
      client.end(
        `HTTP/${upstreamResponse.httpVersion} ${upstreamResponse.statusCode ?? 502} ${upstreamResponse.statusMessage ?? "Bad Gateway"}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
      );
    });
    upstreamRequest.once("error", (error: Error) => {
      reportBlocked(hostname, connectionFailureReason(hostname, error));
      if (!client.destroyed) {
        client.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      }
    });
    request.pipe(upstreamRequest);
  } catch (error) {
    reportBlocked(hostnameFromRequest(request), describeFailure(hostname, error));
    if (!client.destroyed) {
      client.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    }
    upstreamRequest?.destroy();
  }
}

function targetUrl(request: IncomingMessage): URL {
  const rawUrl = request.url ?? "/";
  if (/^https?:\/\//i.test(rawUrl) || /^wss?:\/\//i.test(rawUrl)) {
    const url = new URL(rawUrl);
    if (url.protocol === "ws:") {
      url.protocol = "http:";
    } else if (url.protocol === "wss:") {
      url.protocol = "https:";
    }
    return parsePublicHttpUrl(url.toString());
  }
  const host = request.headers.host;
  if (host === undefined) {
    throw new UnsafeUrlError("Proxy request did not include a destination host.");
  }
  return parsePublicHttpUrl(new URL(rawUrl, `http://${host}`).toString());
}

function forwardHeaders(
  source: IncomingMessage["headers"],
  host: string,
  preserveUpgrade = false,
): OutgoingHttpHeaders {
  const headers: OutgoingHttpHeaders = { ...source };
  delete headers["proxy-authorization"];
  delete headers["proxy-connection"];
  headers.host = host;
  if (preserveUpgrade) {
    headers.connection = source.connection ?? "Upgrade";
    headers.upgrade = source.upgrade;
  } else {
    delete headers.connection;
    delete headers.upgrade;
    headers.connection = "close";
  }
  return headers;
}

function pinnedLookup(address: ResolvedPublicAddress): NonNullable<import("node:http").RequestOptions["lookup"]> {
  return (_hostname, options, callback) => {
    if (options.all) {
      callback(null, [{ address: address.address, family: address.family }]);
    } else {
      callback(null, address.address, address.family);
    }
  };
}

function hostnameFromRequest(request: IncomingMessage): string {
  try {
    return targetUrl(request).hostname;
  } catch {
    return "unknown host";
  }
}

function hostnameFromAuthority(authority: string | undefined): string {
  try {
    return parsePublicHttpUrl(`https://${authority ?? ""}/`).hostname;
  } catch {
    return "unknown host";
  }
}

function describeFailure(hostname: string, error: unknown): string {
  if (error instanceof UnsafeUrlError || error instanceof HostResolutionError) {
    return error.message;
  }
  return connectionFailureReason(hostname, error);
}

function connectionFailureReason(hostname: string, error: unknown): string {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code)
    : undefined;
  return code === undefined
    ? `Could not connect to host ${hostname}.`
    : `Could not connect to host ${hostname} (${code}).`;
}

async function closeServer(server: ReturnType<typeof createServer>): Promise<void> {
  if (!server.listening) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error === undefined ? resolve() : reject(error));
  });
}
