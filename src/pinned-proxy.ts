import { createServer, request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from "node:http";
import { request as httpsRequest } from "node:https";
import { connect as netConnect, type Socket, type TcpNetConnectOpts } from "node:net";
import type { Duplex } from "node:stream";
import {
  HostResolutionError,
  PUBLIC_ONLY,
  UnsafeUrlError,
  parsePublicHttpUrl,
  resolveVettedAddresses,
  type LookupAll,
  type ResolvedPublicAddress,
  type UrlPolicy,
} from "./url-security.js";

export interface PinnedProxy {
  server: string;
  close(): Promise<void>;
}

export type BlockedRequestReporter = (hostname: string, reason: string) => void;

export interface PinnedProxyOptions {
  policy?: UrlPolicy;
  /** Replaces the system DNS lookup in tests; results are still vetted. */
  lookupAll?: LookupAll;
}

/** Marks a 502 made by this proxy, as opposed to one sent by the scanned site. */
export const PROXY_ERROR_HEADER = "x-a11y-scanner-proxy-error";

const PROXY_ERROR_RESPONSE =
  `HTTP/1.1 502 Bad Gateway\r\n${PROXY_ERROR_HEADER}: 1\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`;

/** How long one address may take to connect before the next one is tried. */
const ADDRESS_ATTEMPT_TIMEOUT_MS = 2_000;

interface ProxyContext {
  policy: UrlPolicy;
  reportBlocked: BlockedRequestReporter;
  resolveAddresses(target: URL): Promise<ResolvedPublicAddress[]>;
}

/**
 * Starts a loopback HTTP proxy. Every HTTP request and HTTPS CONNECT is
 * resolved here, checked, and connected to a vetted IP directly so Chromium
 * never performs an untrusted second DNS lookup. When an address does not
 * respond, the other addresses from the same vetted lookup are tried.
 */
export async function startPinnedProxy(
  reportBlocked: BlockedRequestReporter,
  options: PinnedProxyOptions = {},
): Promise<PinnedProxy> {
  const policy = options.policy ?? PUBLIC_ONLY;
  const context: ProxyContext = {
    policy,
    reportBlocked,
    resolveAddresses: (target) => resolveVettedAddresses(target, policy, options.lookupAll),
  };
  const sockets = new Set<Duplex>();
  const server = createServer((request, response) => {
    void forwardHttpRequest(request, response, context);
  });

  server.on("connect", (request, socket, head) => {
    void tunnelConnectRequest(request, socket, head, context);
  });

  server.on("upgrade", (request, socket, head) => {
    void forwardUpgradeRequest(request, socket, head, context);
  });

  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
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
    close: async () => {
      const closed = closeServer(server);
      // Tunnels would otherwise keep the server open for as long as they live.
      for (const socket of sockets) {
        socket.destroy();
      }
      await closed;
    },
  };
}

async function forwardHttpRequest(
  request: IncomingMessage,
  response: ServerResponse,
  context: ProxyContext,
): Promise<void> {
  const { policy, reportBlocked } = context;
  let target: URL;
  let hostname = "unknown host";
  try {
    target = targetUrl(request, policy);
    hostname = target.hostname;
    const addresses = await context.resolveAddresses(target);
    const headers = forwardHeaders(request.headers, target.host);
    const requestOptions = {
      method: request.method,
      headers,
      agent: false as const,
      ...pinnedConnection(addresses),
    };
    const handleUpstreamResponse = (upstreamResponse: IncomingMessage): void => {
      response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
      upstreamResponse.pipe(response);
      // Without this, a connection lost halfway leaves the browser waiting.
      upstreamResponse.once("close", () => {
        if (!upstreamResponse.complete) {
          response.destroy();
        }
      });
    };
    const upstream = target.protocol === "https:"
      ? httpsRequest(target, requestOptions, handleUpstreamResponse)
      : httpRequest(target, requestOptions, handleUpstreamResponse);

    upstream.on("error", (error: Error) => {
      reportBlocked(hostname, connectionFailureReason(hostname, error));
      if (!response.headersSent) {
        response.writeHead(502, { [PROXY_ERROR_HEADER]: "1", "content-length": "0", connection: "close" });
      }
      response.end();
    });
    request.on("aborted", () => upstream.destroy());
    request.pipe(upstream);
  } catch (error) {
    reportBlocked(hostname, describeFailure(hostname, error));
    if (!response.headersSent) {
      response.writeHead(502, { [PROXY_ERROR_HEADER]: "1", "content-length": "0", connection: "close" });
    }
    response.end();
  }
}

async function tunnelConnectRequest(
  request: IncomingMessage,
  client: Duplex,
  head: Buffer,
  context: ProxyContext,
): Promise<void> {
  const { policy, reportBlocked } = context;
  let hostname = "unknown host";
  let upstream: Socket | undefined;
  // Attached before the lookup: the browser may already hang up during it.
  client.on("error", () => upstream?.destroy());
  try {
    const target = parsePublicHttpUrl(`https://${request.url ?? ""}/`, policy);
    hostname = target.hostname;
    const addresses = await context.resolveAddresses(target);
    if (client.destroyed) {
      return;
    }
    const port = Number(target.port) || 443;
    upstream = netConnect({ host: PINNED_HOST, port, ...pinnedConnection(addresses) });
    let tunnelEstablished = false;
    upstream.once("error", (error: Error) => {
      reportBlocked(hostname, connectionFailureReason(hostname, error));
      if (!client.destroyed) {
        if (!tunnelEstablished) {
          client.end(PROXY_ERROR_RESPONSE);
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
    client.once("close", () => upstream?.destroy());
  } catch (error) {
    reportBlocked(hostname, describeFailure(hostname, error));
    if (!client.destroyed) {
      client.end(PROXY_ERROR_RESPONSE);
    }
    upstream?.destroy();
  }
}

async function forwardUpgradeRequest(
  request: IncomingMessage,
  client: Duplex,
  head: Buffer,
  context: ProxyContext,
): Promise<void> {
  const { policy, reportBlocked } = context;
  let hostname = "unknown host";
  let upstreamRequest: ReturnType<typeof httpRequest> | undefined;
  client.on("error", () => upstreamRequest?.destroy());
  try {
    const target = targetUrl(request, policy);
    hostname = target.hostname;
    const addresses = await context.resolveAddresses(target);
    const headers = forwardHeaders(request.headers, target.host, true);
    const requestOptions = {
      method: request.method,
      headers,
      agent: false,
      ...pinnedConnection(addresses),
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
      upstreamSocket.on("error", () => client.destroy());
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
        client.end(PROXY_ERROR_RESPONSE);
      }
    });
    request.pipe(upstreamRequest);
  } catch (error) {
    reportBlocked(hostname, describeFailure(hostname, error));
    if (!client.destroyed) {
      client.end(PROXY_ERROR_RESPONSE);
    }
    upstreamRequest?.destroy();
  }
}

function targetUrl(request: IncomingMessage, policy: UrlPolicy): URL {
  const rawUrl = request.url ?? "/";
  if (/^https?:\/\//i.test(rawUrl) || /^wss?:\/\//i.test(rawUrl)) {
    const url = new URL(rawUrl);
    if (url.protocol === "ws:") {
      url.protocol = "http:";
    } else if (url.protocol === "wss:") {
      url.protocol = "https:";
    }
    return parsePublicHttpUrl(url.toString(), policy);
  }
  const host = request.headers.host;
  if (host === undefined) {
    throw new UnsafeUrlError("Proxy request did not include a destination host.");
  }
  return parsePublicHttpUrl(new URL(rawUrl, `http://${host}`).toString(), policy);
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

/** Never resolved: a name instead of an IP makes net.connect use our lookup. */
const PINNED_HOST = "pinned.invalid";

/**
 * Connection options that can only reach the vetted addresses. Node tries them
 * in turn, so one unreachable address does not make the whole site unreachable.
 */
function pinnedConnection(addresses: ResolvedPublicAddress[]): Pick<
  TcpNetConnectOpts,
  "lookup" | "autoSelectFamily" | "autoSelectFamilyAttemptTimeout"
> {
  return {
    autoSelectFamily: true,
    autoSelectFamilyAttemptTimeout: ADDRESS_ATTEMPT_TIMEOUT_MS,
    lookup: (_hostname, options, callback) => {
      if (options.all) {
        callback(null, addresses);
      } else {
        callback(null, addresses[0].address, addresses[0].family);
      }
    },
  };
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
