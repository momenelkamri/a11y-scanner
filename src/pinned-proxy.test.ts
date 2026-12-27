import assert from "node:assert/strict";
import { createServer, request, type IncomingMessage, type RequestListener } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import test, { type TestContext } from "node:test";
import {
  PROXY_ERROR_HEADER,
  startPinnedProxy,
  type PinnedProxyOptions,
} from "./pinned-proxy.js";
import { allowLocalTarget, type ResolvedPublicAddress } from "./url-security.js";

async function startUpstream(t: TestContext, listener: RequestListener): Promise<number> {
  const server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return (server.address() as AddressInfo).port;
}

async function startProxy(t: TestContext, options: PinnedProxyOptions = {}) {
  const blocked: string[] = [];
  const proxy = await startPinnedProxy((hostname, reason) => blocked.push(`${hostname}: ${reason}`), options);
  t.after(() => proxy.close());
  return { port: Number(new URL(proxy.server).port), blocked, close: () => proxy.close() };
}

function get(proxyPort: number, url: string): Promise<{ response: IncomingMessage; body: string }> {
  return new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port: proxyPort, path: url, headers: { host: new URL(url).host } }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => { body += chunk; });
      response.on("end", () => resolve({ response, body }));
      response.on("error", reject);
    }).on("error", reject).end();
  });
}

/** Opens a CONNECT tunnel and returns the proxy's first reply. */
function openTunnel(proxyPort: number, authority: string): Promise<{ socket: Socket; reply: string }> {
  return new Promise((resolve, reject) => {
    const socket = connect(proxyPort, "127.0.0.1", () => {
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
    });
    socket.once("data", (data) => resolve({ socket, reply: data.toString() }));
    socket.once("error", reject);
  });
}

const address = (value: string): ResolvedPublicAddress => ({ address: value, family: 4 });

test("blocks private destinations for HTTP requests and tunnels", async (t) => {
  let hits = 0;
  const upstream = await startUpstream(t, (_request, response) => { hits += 1; response.end("secret"); });
  const { port, blocked } = await startProxy(t);

  const { response, body } = await get(port, `http://127.0.0.1:${upstream}/`);
  assert.equal(response.statusCode, 502);
  assert.equal(response.headers[PROXY_ERROR_HEADER], "1");
  assert.equal(body, "");
  const { reply } = await openTunnel(port, `127.0.0.1:${upstream}`);
  assert.match(reply, /^HTTP\/1\.1 502/);
  assert.equal(hits, 0);
  assert.equal(blocked.length, 2);
});

test("rejects a host when any of its addresses is private", async (t) => {
  let hits = 0;
  const upstream = await startUpstream(t, (_request, response) => { hits += 1; response.end("secret"); });
  const { port, blocked } = await startProxy(t, {
    lookupAll: async () => [address("93.184.216.34"), address("127.0.0.1")],
  });

  const { response } = await get(port, `http://rebind.example:${upstream}/`);
  assert.equal(response.statusCode, 502);
  assert.match((await openTunnel(port, `rebind.example:${upstream}`)).reply, /^HTTP\/1\.1 502/);
  assert.equal(hits, 0);
  assert.match(blocked[0], /resolves to non-public address 127\.0\.0\.1/);
});

test("falls back to the next vetted address and looks up only once", async (t) => {
  const upstream = await startUpstream(t, (incoming, response) => response.end(`host ${incoming.headers.host}`));
  let lookups = 0;
  const { port, blocked } = await startProxy(t, {
    policy: allowLocalTarget(`http://shop.test:${upstream}`),
    lookupAll: async () => {
      lookups += 1;
      // Nothing listens on the first address.
      return [address("127.0.0.2"), address("127.0.0.1")];
    },
  });

  const { response, body } = await get(port, `http://shop.test:${upstream}/`);
  assert.equal(response.statusCode, 200);
  assert.equal(body, `host shop.test:${upstream}`);
  assert.equal(lookups, 1);

  const { socket, reply } = await openTunnel(port, `shop.test:${upstream}`);
  assert.match(reply, /^HTTP\/1\.1 200/);
  const answer = new Promise<string>((resolve) => socket.once("data", (data) => resolve(data.toString())));
  socket.write("GET / HTTP/1.1\r\nHost: tunnelled\r\nConnection: close\r\n\r\n");
  assert.match(await answer, /^HTTP\/1\.1 200/);
  assert.equal(lookups, 2);
  assert.deepEqual(blocked, []);
});

test("reports a failure when no address responds", async (t) => {
  const upstream = await startUpstream(t, (_request, response) => response.end());
  const { port, blocked } = await startProxy(t, {
    policy: allowLocalTarget(`http://shop.test:${upstream}`),
    lookupAll: async () => [address("127.0.0.2"), address("127.0.0.3")],
  });
  const { response } = await get(port, `http://shop.test:${upstream}/`);
  assert.equal(response.headers[PROXY_ERROR_HEADER], "1");
  assert.match((await openTunnel(port, `shop.test:${upstream}`)).reply, /^HTTP\/1\.1 502/);
  assert.equal(blocked.length, 2);
  assert.match(blocked[0], /ECONNREFUSED/);
});

test("a local exception covers only the chosen host and port", async (t) => {
  const allowed = await startUpstream(t, (_request, response) => response.end("ok"));
  const other = await startUpstream(t, (_request, response) => response.end("secret"));
  const { port } = await startProxy(t, { policy: allowLocalTarget(`http://127.0.0.1:${allowed}`) });

  assert.equal((await get(port, `http://127.0.0.1:${allowed}/`)).body, "ok");
  assert.equal((await get(port, `http://127.0.0.1:${other}/`)).response.statusCode, 502);
  assert.match((await openTunnel(port, `127.0.0.1:${other}`)).reply, /^HTTP\/1\.1 502/);
});

test("ends the response when the site hangs up halfway", async (t) => {
  const upstream = await startUpstream(t, (_request, response) => {
    response.writeHead(200, { "content-length": "100" });
    response.write("half", () => response.destroy());
  });
  const { port } = await startProxy(t, { policy: allowLocalTarget(`http://127.0.0.1:${upstream}`) });
  await assert.rejects(get(port, `http://127.0.0.1:${upstream}/`), /aborted|ECONNRESET|hang up/);
});

test("closes while a tunnel is still open", async (t) => {
  const upstream = await startUpstream(t, () => { /* never answers */ });
  const { port, close } = await startProxy(t, { policy: allowLocalTarget(`http://127.0.0.1:${upstream}`) });
  const { socket } = await openTunnel(port, `127.0.0.1:${upstream}`);
  const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
  await close();
  await closed;
});
