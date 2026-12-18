import assert from "node:assert/strict";
import test from "node:test";
import {
  UnsafeUrlError,
  isPublicIpAddress,
  parsePublicHttpUrl,
} from "./url-security.js";

test("accepts public HTTP and HTTPS URLs", () => {
  assert.equal(parsePublicHttpUrl("https://example.com/path").hostname, "example.com");
  assert.equal(parsePublicHttpUrl("http://8.8.8.8/").protocol, "http:");
});

test("rejects malformed and unsupported URLs", () => {
  assert.throws(() => parsePublicHttpUrl("not-a-url"), UnsafeUrlError);
  assert.throws(() => parsePublicHttpUrl("file:///etc/passwd"), UnsafeUrlError);
  assert.throws(() => parsePublicHttpUrl("ftp://example.com"), UnsafeUrlError);
});

test("rejects localhost, cloud metadata names and private addresses", () => {
  for (const value of [
    "http://localhost:3000",
    "http://api.localhost",
    "http://metadata.google.internal",
    "http://127.0.0.1",
    "http://10.0.0.1",
    "http://169.254.169.254",
    "http://[::1]",
    "http://[fd00::1]",
  ]) {
    assert.throws(() => parsePublicHttpUrl(value), UnsafeUrlError, value);
  }
});

test("identifies special-use IP ranges as non-public", () => {
  for (const address of [
    "0.0.0.0",
    "127.0.0.1",
    "10.10.10.10",
    "100.64.0.1",
    "172.16.0.1",
    "192.168.0.1",
    "198.18.0.1",
    "169.254.1.1",
    "::1",
    "fe80::1",
    "fc00::1",
  ]) {
    assert.equal(isPublicIpAddress(address), false, address);
  }

  assert.equal(isPublicIpAddress("8.8.8.8"), true);
  assert.equal(isPublicIpAddress("2606:4700:4700::1111"), true);
});
