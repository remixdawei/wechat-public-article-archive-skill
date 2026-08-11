import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cliPath = join(projectRoot, "skills", "wechat-public-article-archive", "scripts", "wechat-public-archive.mjs");
const capturedUrl = "https://mp.weixin.qq.com/s?__biz=test&mid=1&idx=1&sn=fixture";

test("Given a saved article page, the CLI imports it without starting a browser or reading credentials", async (t) => {
  // Given
  const root = await mkdtemp(join(tmpdir(), "wechat-public-article-cli-"));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const htmlPath = join(root, "article.html");
  const archiveRoot = join(root, "archive");
  await writeFile(htmlPath, "<html><h1 id=\"activity-name\">本地导入</h1><div id=\"js_content\"><p>正文</p></div></html>", "utf8");

  // When
  const result = spawnSync(process.execPath, [
    "--no-warnings",
    cliPath,
    "ingest",
    "--source",
    "测试公众号",
    "--html",
    htmlPath,
    "--captured-url",
    capturedUrl,
    "--archive-dir",
    archiveRoot,
  ], { encoding: "utf8" });

  // Then
  assert.equal(result.status, 0, result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.status, "archived");
  assert.equal(receipt.metadata.title, "本地导入");
});

test("Given an unknown CLI option, the CLI rejects it without creating an archive", () => {
  // Given / When
  const result = spawnSync(process.execPath, [
    "--no-warnings",
    cliPath,
    "ingest",
    "--source",
    "测试公众号",
    "--url",
    capturedUrl,
    "--archive-dir",
    "/tmp/archive",
    "--unknown-option",
    "unexpected",
  ], { encoding: "utf8" });

  // Then
  assert.equal(result.status, 2);
  const failure = JSON.parse(result.stderr);
  assert.equal(failure.error.code, "invalid_input");
  assert.match(failure.error.message, /unknown option/);
});

test("Given an unreadable HTML path, the CLI returns a stable error without exposing the local path", () => {
  // Given
  const missingPath = "/tmp/wechat-public-article-not-present.html";

  // When
  const result = spawnSync(process.execPath, [
    "--no-warnings",
    cliPath,
    "ingest",
    "--source",
    "测试公众号",
    "--html",
    missingPath,
    "--archive-dir",
    "/tmp/archive",
  ], { encoding: "utf8" });

  // Then
  assert.equal(result.status, 2);
  const failure = JSON.parse(result.stderr);
  assert.deepEqual(failure, { error: { code: "invalid_input", message: "html_file_unreadable" } });
  assert.doesNotMatch(result.stderr, /wechat-public-article-not-present/);
});
