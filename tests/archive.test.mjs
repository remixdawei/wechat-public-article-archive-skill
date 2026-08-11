import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  ArchiveInputError,
  archiveArticleHtml,
  fetchPublicArticle,
} from "../skills/wechat-public-article-archive/scripts/archive.mjs";

const capturedUrl = "https://mp.weixin.qq.com/s?__biz=test&mid=1&idx=1&sn=fixture";
const imageData = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6mN8AAAAASUVORK5CYII=";
const articleHtml = `<!doctype html>
<html><head>
  <meta property="og:title" content="意大利居留新规：3 个值得留意的变化">
  <meta name="author" content="测试公众号">
  <meta property="article:published_time" content="2026-07-25T09:30:00+08:00">
</head><body>
  <h1 id="activity-name">意大利居留新规：3 个值得留意的变化</h1>
  <a id="js_name">测试公众号</a>
  <em id="publish_time">2026-07-25</em>
  <div id="js_content"><p>这是测试正文。</p><img data-src="data:image/png;base64,${imageData}" alt="fixture"></div>
</body></html>`;

async function temporaryArchive(t) {
  const root = await mkdtemp(join(tmpdir(), "wechat-public-article-archive-"));
  t.after(async () => rm(root, { recursive: true, force: true }));
  return root;
}

test("Given a user-saved public article HTML fixture, archiveArticleHtml writes an immutable local archive", async (t) => {
  // Given
  const archiveRoot = await temporaryArchive(t);

  // When
  const receipt = await archiveArticleHtml({
    source: "测试公众号",
    html: articleHtml,
    capturedUrl,
    archiveRoot,
    retrievedAt: "2026-08-11T12:00:00.000Z",
  });

  // Then
  assert.equal(receipt.status, "archived");
  assert.equal(receipt.metadata.title, "意大利居留新规：3 个值得留意的变化");
  assert.equal(receipt.metadata.publisherName, "测试公众号");
  assert.equal(receipt.capturedUrl, capturedUrl);
  assert.equal(receipt.retrievedAt, "2026-08-11T12:00:00.000Z");
  assert.match(receipt.htmlSha256, /^[a-f0-9]{64}$/);
  assert.equal(await readFile(join(receipt.archiveDir, "original.html"), "utf8"), articleHtml);
  assert.match(await readFile(join(receipt.archiveDir, "content.md"), "utf8"), /这是测试正文/);
  const assets = JSON.parse(await readFile(join(receipt.archiveDir, "assets.json"), "utf8"));
  assert.equal(assets.archiveStatus, "archived");
  assert.equal(assets.assets[0].downloadStatus, "stored");
  assert.equal(assets.assets[0].localPath, "assets/00.png");
});

test("Given a verification HTML page, archiveArticleHtml reports a manual-browser outcome without archiving it", async (t) => {
  // Given
  const archiveRoot = await temporaryArchive(t);

  // When
  const receipt = await archiveArticleHtml({
    source: "测试公众号",
    html: "<html><title>Verification required</title><body>captcha verification required</body></html>",
    capturedUrl,
    archiveRoot,
  });

  // Then
  assert.deepEqual(receipt, {
    status: "needs_manual_browser",
    reason: "verification_or_login_detected",
  });
});

test("Given a non-WeChat article URL, archiveArticleHtml rejects it before writing files", async (t) => {
  // Given
  const archiveRoot = await temporaryArchive(t);

  // When / Then
  await assert.rejects(
    archiveArticleHtml({
      source: "测试公众号",
      html: articleHtml,
      capturedUrl: "https://example.com/article",
      archiveRoot,
    }),
    ArchiveInputError,
  );
});

test("Given a public endpoint that requires verification, fetchPublicArticle uses a cookie-free manual-redirect request and reports it", async () => {
  // Given
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response("verification", { status: 403, headers: { "content-type": "text/html" } });
  };

  // When
  const receipt = await fetchPublicArticle(capturedUrl, { fetchImpl });

  // Then
  assert.deepEqual(receipt, {
    status: "needs_manual_browser",
    reason: "access_or_verification_required",
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, capturedUrl);
  assert.equal(calls[0].init.redirect, "manual");
  assert.equal(calls[0].init.headers.Cookie, undefined);
  assert.match(calls[0].init.headers.accept, /text\/html/);
});

test("Given an article with an off-domain image, archiveArticleHtml leaves the image un-downloaded and records the reason", async (t) => {
  // Given
  const archiveRoot = await temporaryArchive(t);
  const unsafeHtml = articleHtml.replace(
    `data:image/png;base64,${imageData}`,
    "https://example.com/not-allowed.png",
  );

  // When
  const receipt = await archiveArticleHtml({
    source: "测试公众号",
    html: unsafeHtml,
    capturedUrl,
    archiveRoot,
  });

  // Then
  assert.equal(receipt.status, "asset_partial");
  const assets = JSON.parse(await readFile(join(receipt.archiveDir, "assets.json"), "utf8"));
  assert.equal(assets.assets[0].downloadStatus, "failed");
  assert.equal(assets.assets[0].errorCode, "blocked_asset_url");
});

test("Given an allowlisted image transport error, archiveArticleHtml records a stable error code without exposing the transport detail", async (t) => {
  // Given
  const archiveRoot = await temporaryArchive(t);
  const htmlWithAllowedImage = articleHtml.replace(
    `data:image/png;base64,${imageData}`,
    "https://mmbiz.qpic.cn/sensitive.png",
  );

  // When
  const receipt = await archiveArticleHtml({
    source: "测试公众号",
    html: htmlWithAllowedImage,
    capturedUrl,
    archiveRoot,
    fetchImpl: async () => {
      throw new Error("connect ECONNREFUSED 127.0.0.1:8080");
    },
  });

  // Then
  const assets = JSON.parse(await readFile(join(receipt.archiveDir, "assets.json"), "utf8"));
  assert.equal(assets.assets[0].errorCode, "asset_network_or_timeout");
  assert.doesNotMatch(JSON.stringify(assets), /127\.0\.0\.1/);
});

test("Given a nested #js_content element, archiveArticleHtml preserves every nested block in content.html and Markdown", async (t) => {
  // Given
  const archiveRoot = await temporaryArchive(t);
  const nestedHtml = "<html><h1 id=\"activity-name\">嵌套正文</h1><div id=\"js_content\"><div><p>第一段</p></div><div><p>第二段</p></div></div></html>";

  // When
  const receipt = await archiveArticleHtml({ source: "测试公众号", html: nestedHtml, capturedUrl, archiveRoot });

  // Then
  assert.equal(await readFile(join(receipt.archiveDir, "content.html"), "utf8"), "<div><p>第一段</p></div><div><p>第二段</p></div>");
  assert.match(await readFile(join(receipt.archiveDir, "content.md"), "utf8"), /第二段/);
});

test("Given more than the permitted image count, archiveArticleHtml records skipped images and returns asset_partial", async (t) => {
  // Given
  const archiveRoot = await temporaryArchive(t);
  const images = Array.from({ length: 21 }, (_, index) => `<img src=\"https://mmbiz.qpic.cn/example-${index}.png\">`).join("");
  const htmlWithTwentyOneImages = `<html><div id=\"js_content\">${images}</div></html>`;
  const imageBytes = Buffer.from(imageData, "base64");

  // When
  const receipt = await archiveArticleHtml({
    source: "测试公众号",
    html: htmlWithTwentyOneImages,
    capturedUrl,
    archiveRoot,
    fetchImpl: async () => new Response(imageBytes, { headers: { "content-type": "image/png" } }),
  });

  // Then
  const assets = JSON.parse(await readFile(join(receipt.archiveDir, "assets.json"), "utf8"));
  assert.equal(receipt.status, "asset_partial");
  assert.equal(assets.assets.length, 21);
  assert.equal(assets.assets[20].downloadStatus, "skipped");
  assert.equal(assets.assets[20].errorCode, "asset_limit_reached");
});
