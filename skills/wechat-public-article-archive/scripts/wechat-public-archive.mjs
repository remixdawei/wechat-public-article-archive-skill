#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { ArchiveInputError, archiveArticleHtml, archivePublicArticle } from "./archive.mjs";

const allowedOptions = new Set(["source", "archive-dir", "url", "html", "captured-url"]);

function usage() {
  return [
    "Usage:",
    "  node scripts/wechat-public-archive.mjs ingest --source NAME (--url URL | --html PATH) --archive-dir PATH [--captured-url URL]",
    "",
    "Provide a known public mp.weixin.qq.com URL, or import HTML that the user saved locally.",
  ].join("\n");
}

function parseFlags(values) {
  const flags = {};
  for (let index = 0; index < values.length; index += 1) {
    const key = values[index];
    if (!key.startsWith("--")) throw new ArchiveInputError(`unexpected argument: ${key}`);
    const value = values[index + 1];
    if (!value || value.startsWith("--")) throw new ArchiveInputError(`missing value for ${key}`);
    const name = key.slice(2);
    if (!allowedOptions.has(name)) throw new ArchiveInputError(`unknown option: ${key}`);
    if (flags[name] !== undefined) throw new ArchiveInputError(`duplicate option: ${key}`);
    flags[name] = value;
    index += 1;
  }
  return flags;
}

function emit(value, stream = process.stdout) {
  stream.write(`${JSON.stringify(value, null, 2)}\n`);
}

async function readHtml(path) {
  try {
    return await readFile(resolve(path), "utf8");
  } catch {
    throw new ArchiveInputError("html_file_unreadable");
  }
}

async function run() {
  const [command, ...argumentsList] = process.argv.slice(2);
  if (command === "--help" || command === "-h" || !command) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  if (command !== "ingest") throw new ArchiveInputError(`unknown command: ${command}`);
  const flags = parseFlags(argumentsList);
  const source = flags.source;
  const archiveRoot = flags["archive-dir"] ? resolve(flags["archive-dir"]) : "";
  if (!source || !archiveRoot) throw new ArchiveInputError("--source and --archive-dir are required");
  const hasUrl = Boolean(flags.url);
  const hasHtml = Boolean(flags.html);
  if (hasUrl === hasHtml) throw new ArchiveInputError("provide exactly one of --url or --html");
  if (hasUrl && flags["captured-url"]) throw new ArchiveInputError("--captured-url is only valid with --html");
  const receipt = hasUrl
    ? await archivePublicArticle({ source, articleUrl: flags.url, archiveRoot })
    : await archiveArticleHtml({
      source,
      html: await readHtml(flags.html),
      capturedUrl: flags["captured-url"] || null,
      archiveRoot,
    });
  emit(receipt);
}

run().catch((error) => {
  emit({ error: error instanceof ArchiveInputError ? { code: "invalid_input", message: error.message } : { code: "operation_failed", message: "local_archive_failed" } }, process.stderr);
  process.exitCode = error instanceof ArchiveInputError ? 2 : 1;
});
