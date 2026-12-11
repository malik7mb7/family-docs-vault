// The vault in the browser's IndexedDB. Only encrypted parts are stored:
// "header" (format, ids, revision, KDF settings, wrapped key), "index", and one
// "blob:<id>" per file. Every change is one transaction.
//
// Two tabs can have the same vault open. Every write says which revision and data key
// it expects to find, and checks that inside its own transaction (compare-and-write).
// If another tab wrote first, nothing is written and the error `changedElsewhere` is thrown.

import { VaultError } from "./errors.js";

const DB = "family-docs-vault";
const STORE = "parts";

const headerOf = (file) => ({
  format: file.format,
  version: file.version,
  vaultId: file.vaultId,
  keyId: file.keyId,
  revision: file.revision,
  kdf: file.kdf,
  key: file.key,
});

/** The revision and data key a tab last read or wrote. */
export const expectOf = (file) => ({ vaultId: file.vaultId, keyId: file.keyId, revision: file.revision });

const matches = (header, expect) =>
  Boolean(header) && header.vaultId === expect.vaultId && header.keyId === expect.keyId && header.revision === expect.revision;

/**
 * The storage logic, given a function that runs `work(store)` as one all-or-nothing
 * transaction. `store` has async get(key), keys(), and put(value, key), delete(key), clear().
 */
export function makeStorage(transaction) {
  async function check(store, expect) {
    if (!matches(await store.get("header"), expect)) throw new VaultError("changedElsewhere");
  }
  const putAll = (store, file) => {
    store.put(headerOf(file), "header");
    store.put(file.index, "index");
  };

  return {
    /** The stored vault, or null when there is none. */
    loadVault: () =>
      transaction(async (store) => {
        const header = await store.get("header");
        if (!header) return null;
        const index = await store.get("index");
        const blobs = new Map();
        for (const key of await store.keys()) {
          if (typeof key === "string" && key.startsWith("blob:")) blobs.set(key.slice(5), await store.get(key));
        }
        return { ...header, index, blobs };
      }),

    /** Writes a new revision: header, index, the files in `added`; deletes the files in `removed`. */
    saveParts: (file, { added = [], removed = [], expect }) =>
      transaction(async (store) => {
        await check(store, expect);
        putAll(store, file);
        for (const id of added) store.put(file.blobs.get(id), `blob:${id}`);
        for (const id of removed) store.delete(`blob:${id}`);
      }),

    /** Deletes files no index lists, only if the vault is still exactly the copy they were found in. */
    pruneFiles: (ids, expect) =>
      transaction(async (store) => {
        await check(store, expect);
        for (const id of ids) store.delete(`blob:${id}`);
      }),

    /** Replaces the stored vault after a passphrase change, if it is still the expected copy. */
    rewriteVault: (file, expect) =>
      transaction(async (store) => {
        await check(store, expect);
        store.clear();
        putAll(store, file);
        for (const [id, blob] of file.blobs) store.put(blob, `blob:${id}`);
      }),

    /** Replaces whatever is stored (new vault, or a restore the user confirmed). */
    replaceVault: (file) =>
      transaction(async (store) => {
        store.clear();
        putAll(store, file);
        for (const [id, blob] of file.blobs) store.put(blob, `blob:${id}`);
      }),

    deleteVault: () =>
      transaction(async (store) => {
        store.clear();
      }),
  };
}

/* ---------- IndexedDB ---------- */

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function openDb() {
  const req = indexedDB.open(DB, 1);
  req.onupgradeneeded = () => req.result.createObjectStore(STORE);
  return request(req);
}

async function idbTransaction(work) {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, "readwrite");
    const done = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new DOMException("aborted", "AbortError"));
    });
    const raw = tx.objectStore(STORE);
    const store = {
      get: (key) => request(raw.get(key)),
      keys: () => request(raw.getAllKeys()),
      put: (value, key) => raw.put(value, key),
      delete: (key) => raw.delete(key),
      clear: () => raw.clear(),
    };
    let result;
    try {
      result = await work(store);
    } catch (error) {
      done.catch(() => {});
      try {
        tx.abort();
      } catch {
        /* already finished */
      }
      throw error;
    }
    await done;
    return result;
  } finally {
    db.close();
  }
}

export const browserStorage = () => makeStorage(idbTransaction);

/** Asks the browser not to evict the data under storage pressure. False if it declines. */
export async function askPersistence() {
  try {
    return (await navigator.storage?.persisted?.()) || (await navigator.storage?.persist?.()) || false;
  } catch {
    return false;
  }
}
