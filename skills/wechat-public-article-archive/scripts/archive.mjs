import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";

import { contentById } from "./html.mjs";

const ARTICLE_HOST = "mp.weixin.qq.com";
const IMAGE_HOSTS = new Set(["mmbiz.qpic.cn", "mmbiz.qlogo.cn", "wx.qlogo.cn"]);
const IMAGE_EXTENSIONS = new Map([
  ["image/png", ".png"],
  ["image/jpeg", ".jpg"],
  ["image/gif", ".gif"],
  ["image/webp", ".webp"],
]);
const MAX_HTML_BYTES = 8 * 1024 * 1024;
const MAX_ASSET_BYTES = 10 * 1024 * 1024;
const MAX_ASSETS = 20;

export class ArchiveInputError extends Error {
  constructor(message) {
    super(message);
    this.name = "ArchiveInputError";
  }
}

export function normalizeArticleUrl(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    throw new ArchiveInputError("article URL must be an absolute URL");
  }
  if (
    url.protocol !== "https:" ||
    url.hostname.toLowerCase() !== ARTICLE_HOST ||
    (url.port && url.port !== "443") ||
    url.username ||
    url.password
  ) {
    throw new ArchiveInputError("only public https://mp.weixin.qq.com article URLs are accepted");
  }
  url.hash = "";
  return url.toString();
}

function nonEmptyText(value, name) {
  const text = String(value || "").trim();
  if (!text) throw new ArchiveInputError(`${name} must be a non-empty string`);
  return text;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function responseBytes(response, maximum) {
  const length = Number(response.headers.get("content-length") || 0);
  if (Number.isFinite(length) && length > maximum) throw new ArchiveInputError("response_too_large");
  if (!response.body) throw new ArchiveInputError("empty_response");
  const reader = response.body.getReader();
  const pieces = [];
  let total = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    total += part.value.byteLength;
    if (total > maximum) {
      await reader.cancel();
      throw new ArchiveInputError("response_too_large");
    }
    pieces.push(part.value);
  }
  return Buffer.concat(pieces);
}

export async function fetchPublicArticle(articleUrl, { fetchImpl = fetch, timeoutMs = 15_000 } = {}) {
  const url = normalizeArticleUrl(articleUrl);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      redirect: "manual",
      headers: { accept: "text/html,application/xhtml+xml" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status >= 300 && response.status < 400) {
      return { status: "needs_manual_browser", reason: "redirect_requires_user_mediated_browser" };
    }
    if ([401, 403, 429].includes(response.status)) {
      return { status: "needs_manual_browser", reason: "access_or_verification_required" };
    }
    if (!response.ok) return { status: "network_error", reason: `http_${response.status}` };
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    if (!contentType.startsWith("text/html")) {
      return { status: "network_error", reason: "unexpected_content_type" };
    }
    return { status: "ready", html: await responseBytes(response, MAX_HTML_BYTES), finalUrl: response.url || url };
  } catch (error) {
    if (error instanceof ArchiveInputError) return { status: "network_error", reason: error.message };
    return { status: "network_error", reason: "network_or_timeout" };
  }
}

function decodeEntities(value) {
  return value
    .replace(/&nbsp;/giu, " ")
    .replace(/&amp;/giu, "&")
    .replace(/&quot;/giu, "\"")
    .replace(/&#39;/giu, "'")
    .replace(/&lt;/giu, "<")
    .replace(/&gt;/giu, ">");
}

function plainText(value) {
  return decodeEntities(value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, " ")
    .replace(/<br\s*\/?>/giu, "\n")
    .replace(/<\/(?:p|div|li|h[1-6])>/giu, "\n")
    .replace(/<[^>]+>/gu, " ")
    .replace(/\r/gu, "")
    .replace(/[ \t]+\n/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .replace(/[ \t]{2,}/gu, " ")
    .trim());
}

function attributeValue(tag, attribute) {
  const match = tag.match(new RegExp(`\\b${attribute}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, "iu"));
  return match ? decodeEntities(match[2]) : null;
}

function metaContent(html, key, value) {
  for (const tag of html.match(/<meta\b[^>]*>/giu) || []) {
    if ((attributeValue(tag, key) || "").toLowerCase() === value.toLowerCase()) return attributeValue(tag, "content");
  }
  return null;
}

export function parseArticleHtml(html) {
  const source = String(html);
  const title = plainText(contentById(source, "activity-name") || metaContent(source, "property", "og:title") || (source.match(/<title\b[^>]*>([\s\S]*?)<\/title>/iu) || ["", ""])[1]);
  const publisherName = plainText(contentById(source, "js_name") || metaContent(source, "name", "author") || "");
  const publisherTimeText = plainText(contentById(source, "publish_time") || metaContent(source, "property", "article:published_time") || "");
  const bodyHtml = contentById(source, "js_content");
  const bodyText = plainText(bodyHtml);
  return { title, publisherName, publisherTimeText, bodyHtml, markdown: `${title ? `# ${title}\n\n` : ""}${bodyText}${bodyText ? "\n" : ""}` };
}

function isVerificationPage(html) {
  const probe = plainText(html).toLowerCase();
  return ["captcha", "verification required", "verify you are human", "安全验证", "请完成验证", "访问过于频繁", "登录后查看"].some((signal) => probe.includes(signal));
}

function imageSources(html) {
  const seen = new Set();
  return (html.match(/<img\b[^>]*>/giu) || []).flatMap((tag) => {
    const source = attributeValue(tag, "data-src") || attributeValue(tag, "src");
    if (!source || seen.has(source)) return [];
    seen.add(source);
    return [source];
  });
}

function validateAssetUrl(value, baseUrl) {
  if (!baseUrl) throw new ArchiveInputError("missing_asset_base_url");
  let url;
  try {
    url = new URL(value, baseUrl);
  } catch {
    throw new ArchiveInputError("invalid_asset_url");
  }
  if (url.protocol !== "https:" || !IMAGE_HOSTS.has(url.hostname.toLowerCase()) || (url.port && url.port !== "443") || url.username || url.password) {
    throw new ArchiveInputError("blocked_asset_url");
  }
  return url.toString();
}

function dataImage(value) {
  const match = value.match(/^data:(image\/(?:png|jpeg|gif|webp));base64,([a-z0-9+/=\s]+)$/iu);
  if (!match) throw new ArchiveInputError("unsupported_data_image");
  const bytes = Buffer.from(match[2].replace(/\s/gu, ""), "base64");
  if (!bytes.length || bytes.length > MAX_ASSET_BYTES) throw new ArchiveInputError("data_image_size");
  return { bytes, mimeType: match[1].toLowerCase() };
}

async function fetchImage(url, fetchImpl, timeoutMs) {
  const response = await fetchImpl(url, { method: "GET", redirect: "manual", headers: { accept: "image/png,image/jpeg,image/gif,image/webp" }, signal: AbortSignal.timeout(timeoutMs) });
  if (response.status >= 300 && response.status < 400) throw new ArchiveInputError("asset_redirect");
  if (!response.ok) throw new ArchiveInputError(`asset_http_${response.status}`);
  const mimeType = (response.headers.get("content-type") || "").split(";", 1)[0].toLowerCase();
  if (!IMAGE_EXTENSIONS.has(mimeType)) throw new ArchiveInputError("unsupported_asset_mime");
  return { bytes: await responseBytes(response, MAX_ASSET_BYTES), mimeType };
}

async function ensureDirectory(path) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const details = await lstat(path);
  if (!details.isDirectory() || details.isSymbolicLink()) throw new ArchiveInputError("archive_root_must_be_a_real_directory");
}

async function writePrivate(path, value) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, value, { encoding: typeof value === "string" ? "utf8" : undefined, mode: 0o600, flag: "wx" });
}

async function archiveAssets({ html, finalUrl, assetsDir, fetchImpl, timeoutMs }) {
  const assets = [];
  const sources = imageSources(html);
  for (const [ordinal, originalUrl] of sources.slice(0, MAX_ASSETS).entries()) {
    try {
      const media = originalUrl.startsWith("data:") ? dataImage(originalUrl) : await fetchImage(validateAssetUrl(originalUrl, finalUrl), fetchImpl, timeoutMs);
      const localPath = `assets/${String(ordinal).padStart(2, "0")}${IMAGE_EXTENSIONS.get(media.mimeType) || extname(media.mimeType) || ".bin"}`;
      await writePrivate(join(assetsDir, localPath.replace("assets/", "")), media.bytes);
      assets.push({ ordinal, originalUrl, localPath, sha256: sha256(media.bytes), bytes: media.bytes.length, mimeType: media.mimeType, downloadStatus: "stored", errorCode: null });
    } catch (error) {
      assets.push({ ordinal, originalUrl, localPath: null, sha256: null, bytes: null, mimeType: null, downloadStatus: "failed", errorCode: error instanceof ArchiveInputError ? error.message : "asset_network_or_timeout" });
    }
  }
  for (const [offset, originalUrl] of sources.slice(MAX_ASSETS).entries()) {
    assets.push({ ordinal: MAX_ASSETS + offset, originalUrl, localPath: null, sha256: null, bytes: null, mimeType: null, downloadStatus: "skipped", errorCode: "asset_limit_reached" });
  }
  return assets;
}

export async function archiveArticleHtml({ source, html, capturedUrl = null, archiveRoot, retrievedAt = new Date().toISOString(), fetchImpl = fetch, timeoutMs = 15_000 }) {
  const sourceName = nonEmptyText(source, "source");
  const root = nonEmptyText(archiveRoot, "archiveRoot");
  const finalUrl = capturedUrl ? normalizeArticleUrl(capturedUrl) : null;
  const htmlText = String(html);
  if (Buffer.byteLength(htmlText, "utf8") > MAX_HTML_BYTES) throw new ArchiveInputError("html_too_large");
  if (isVerificationPage(htmlText)) return { status: "needs_manual_browser", reason: "verification_or_login_detected" };
  const metadata = parseArticleHtml(htmlText);
  const archiveId = `${retrievedAt.replace(/[^0-9]/gu, "").slice(0, 14)}-${randomUUID()}`;
  await ensureDirectory(root);
  await ensureDirectory(join(root, ".staging"));
  const staging = join(root, ".staging", archiveId);
  const finalDirectory = join(root, archiveId);
  await mkdir(staging, { recursive: false, mode: 0o700 });
  try {
    const htmlBytes = Buffer.from(htmlText, "utf8");
    const htmlSha256 = sha256(htmlBytes);
    await writePrivate(join(staging, "original.html"), htmlBytes);
    await writePrivate(join(staging, "content.html"), metadata.bodyHtml);
    await writePrivate(join(staging, "content.md"), metadata.markdown);
    const assets = await archiveAssets({ html: htmlText, finalUrl, assetsDir: staging, fetchImpl, timeoutMs });
    const status = assets.some((asset) => asset.downloadStatus !== "stored") ? "asset_partial" : "archived";
    const assetsManifest = { schemaVersion: 1, archiveId, archiveStatus: status, assets };
    const receiptMetadata = { schemaVersion: 1, archiveId, status, source: sourceName, capturedUrl: finalUrl, retrievedAt, rawHtml: { path: "original.html", sha256: htmlSha256, bytes: htmlBytes.length }, content: { htmlPath: "content.html", markdownPath: "content.md" }, article: { title: metadata.title, publisherName: metadata.publisherName, publisherTimeText: metadata.publisherTimeText } };
    await writePrivate(join(staging, "assets.json"), `${JSON.stringify(assetsManifest, null, 2)}\n`);
    await writePrivate(join(staging, "metadata.json"), `${JSON.stringify(receiptMetadata, null, 2)}\n`);
    await rename(staging, finalDirectory);
    return { status, archiveId, archiveDir: finalDirectory, capturedUrl: finalUrl, retrievedAt, htmlSha256, metadata: receiptMetadata.article };
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

export async function archivePublicArticle({ source, articleUrl, archiveRoot, fetchImpl = fetch, timeoutMs = 15_000 }) {
  const fetched = await fetchPublicArticle(articleUrl, { fetchImpl, timeoutMs });
  if (fetched.status !== "ready") return fetched;
  return archiveArticleHtml({ source, html: fetched.html.toString("utf8"), capturedUrl: fetched.finalUrl, archiveRoot, fetchImpl, timeoutMs });
}
