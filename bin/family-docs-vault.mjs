#!/usr/bin/env node
// Reads a family-docs-vault backup (.fdvault) without the browser. Zero dependencies.
// The passphrase is asked without echo, or read from the first line of piped input.

import { readFile, mkdir, readdir, writeFile, stat } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseVault, MAX_BACKUP_CHARS } from "../app/backup.js";
import { openVault, readFile as readVaultFile, verifyVault } from "../app/vault.js";
import { upcoming, todayIso } from "../app/reminders.js";
import { isDate } from "../app/model.js";
import { translate, errorKey } from "../app/i18n.js";
import { statusText, safeName, formatSize } from "../app/view.js";
import { VaultError } from "../app/errors.js";

const VERSION = "0.1.0";
/**
 * Everything printed passes through this: no terminal escape codes (C0 and C1 controls)
 * and no direction-changing characters, whatever a backup file or a name contains.
 * New lines are kept.
 */
export const plain = (text) => String(text).replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, "");
const safe = (stream) => ({ write: (text) => stream.write(plain(text)) });
const HELP = `Usage: family-docs-vault <command> <backup.fdvault> [options]

Commands:
  verify <backup>            Check the passphrase and decrypt every part
  upcoming <backup>          List expired documents and documents due for renewal
      --today YYYY-MM-DD     Use another date as today
  unpack <backup> <folder>   Write the documents (JSON) and files, NOT encrypted,
                             into a new or empty folder

Options:
  -h, --help                 Show this help
  -v, --version              Show the version

The passphrase is asked without echo. When input is piped, its first line is used.
Exit codes: 0 done, 1 error, 2 wrong passphrase or changed file.`;

/** Reads a passphrase: hidden prompt on a terminal, first line of piped input otherwise. */
export async function readPassphrase(stdin = process.stdin, stderr = process.stderr) {
  if (!stdin.isTTY) {
    const chunks = [];
    for await (const chunk of stdin) chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8").split(/\r?\n/)[0];
  }
  stderr.write("Passphrase: ");
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((done, fail) => {
    let text = "";
    const finish = (error) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off("data", onData);
      stderr.write("\n");
      error ? fail(error) : done(text);
    };
    const onData = (data) => {
      for (const char of data) {
        if (char === "\r" || char === "\n") return finish();
        if (char === "\u0003") return finish(new Error("cancelled"));
        if (char === "\u007f" || char === "\b") text = [...text].slice(0, -1).join("");
        else if (char >= " ") text += char;
      }
    };
    stdin.on("data", onData);
  });
}

function parseArgs(argv) {
  const out = { positional: [], today: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") out.help = true;
    else if (arg === "-v" || arg === "--version") out.version = true;
    else if (arg === "--today") out.today = argv[++i];
    else if (arg.startsWith("--today=")) out.today = arg.slice(8);
    else if (arg.startsWith("-")) throw new Error(`Unknown option: ${arg}`);
    else out.positional.push(arg);
  }
  if (out.today !== null && !isDate(out.today ?? "")) throw new Error("--today must be a date like 2026-12-31");
  return out;
}

/** Reads and checks the file before asking for the passphrase. */
async function readBackup(path) {
  const info = await stat(path);
  if (!info.isFile() || info.size > MAX_BACKUP_CHARS) throw new VaultError("notBackup");
  return parseVault(await readFile(path, "utf8"));
}

async function unpack(session, folder, stderr) {
  const target = resolve(folder);
  // The unpacked files are not encrypted: folders 0700 and files 0600, so other users of the
  // computer cannot read them (Linux and macOS; Windows has no such modes).
  await mkdir(target, { recursive: true, mode: 0o700 });
  if ((await readdir(target)).length) throw new Error(`The folder is not empty: ${folder}`);
  const files = join(target, "files");
  await mkdir(files, { mode: 0o700 });
  const names = new Map(session.index.members.map((m) => [m.id, m.name]));
  const documents = [];
  let n = 0;
  for (const doc of session.index.documents) {
    const saved = [];
    for (const f of doc.files) {
      const name = `${String(++n).padStart(3, "0")}-${safeName(f.name)}`;
      await writeFile(join(files, name), await readVaultFile(session, f.id), { flag: "wx", mode: 0o600 });
      saved.push({ ...f, path: `files/${name}` });
    }
    documents.push({ ...doc, person: names.get(doc.memberId) ?? "", files: saved });
  }
  await writeFile(join(target, "documents.json"), `${JSON.stringify({ members: session.index.members, documents }, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  stderr.write("Warning: the unpacked files are NOT encrypted. Delete them when you no longer need them.\n");
  return { documents: documents.length, files: n };
}

export async function main(argv, { stdout: rawOut = process.stdout, stderr: rawErr = process.stderr, stdin = process.stdin } = {}) {
  const stdout = safe(rawOut);
  const stderr = safe(rawErr);
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    stderr.write(`${error.message}\n\n${HELP}\n`);
    return 1;
  }
  if (args.help) return stdout.write(`${HELP}\n`), 0;
  if (args.version) return stdout.write(`${VERSION}\n`), 0;
  const [command, path, folder] = args.positional;
  const needs = { verify: 2, upcoming: 2, unpack: 3 }[command];
  if (!needs || args.positional.length !== needs) {
    stderr.write(`${HELP}\n`);
    return 1;
  }
  try {
    const file = await readBackup(path);
    const session = await openVault(file, await readPassphrase(stdin, rawErr));
    if (command === "verify") {
      const { documents, files, bytes } = await verifyVault(session);
      stdout.write(`OK: ${documents} documents, ${files} files (${formatSize(bytes)}). Every part decrypted and checked.\n`);
    } else if (command === "upcoming") {
      const names = new Map(session.index.members.map((m) => [m.id, m.name]));
      const list = upcoming(session.index, args.today ?? todayIso());
      if (!list.length) stdout.write("Nothing expires soon.\n");
      for (const { doc, state, days } of list) {
        const what = doc.title || translate("en", `type_${doc.type}`);
        stdout.write(`${doc.expires}  ${what} (${names.get(doc.memberId) ?? ""}): ${statusText("en", { state, days }, doc.expires)}\n`);
      }
    } else {
      const { documents, files } = await unpack(session, folder, stderr);
      stdout.write(`Unpacked ${documents} documents and ${files} files into ${folder}\n`);
    }
    return 0;
  } catch (error) {
    if (error instanceof VaultError) {
      stderr.write(`${translate("en", errorKey(error.code), error.params)}\n`);
      return error.code === "wrongPassphrase" || error.code === "damaged" ? 2 : 1;
    }
    stderr.write(`${error.code === "ENOENT" ? `File not found: ${error.path}` : error.message}\n`);
    return 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
