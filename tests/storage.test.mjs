// The storage logic with an in-memory store that behaves like IndexedDB transactions:
// one at a time, all or nothing. Covers two tabs with the same vault open.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeStorage, expectOf } from "../app/storage.js";
import { createVault, openVault, saveIndex, addFile, changePassphrase } from "../app/vault.js";
import { cleanMember, cleanDocument } from "../app/model.js";

function memoryStorage() {
  const data = new Map();
  let queue = Promise.resolve();
  const transaction = (work) => {
    const run = queue.then(async () => {
      const copy = new Map(data);
      const store = {
        get: async (key) => structuredClone(copy.get(key)),
        keys: async () => [...copy.keys()],
        put: (value, key) => copy.set(key, structuredClone(value)),
        delete: (key) => copy.delete(key),
        clear: () => copy.clear(),
      };
      const result = await work(store);
      data.clear();
      for (const [k, v] of copy) data.set(k, v);
      return result;
    });
    queue = run.catch(() => {});
    return run;
  };
  return { storage: makeStorage(transaction), data };
}

const P = "family passphrase 1";
const code = (c) => (error) => error.code === c;

/** A stored vault with one person, and two tabs that opened it. */
async function twoTabs() {
  const { storage, data } = memoryStorage();
  const { file, session } = await createVault(P);
  const sara = cleanMember({ name: "Sara" });
  await saveIndex(session, { ...session.index, members: [sara] });
  await storage.replaceVault(file);
  const tabA = await openVault(await storage.loadVault(), P);
  const tabB = await openVault(await storage.loadVault(), P);
  return { storage, data, sara, tabA, tabB };
}

/** What main.js does on every save. */
async function commit(storage, session, index, added = []) {
  const expect = expectOf(session.file);
  const { removed } = await saveIndex(session, index);
  await storage.saveParts(session.file, { added, removed, expect });
}

test("round trip through storage", async () => {
  const { storage, tabA } = await twoTabs();
  const again = await openVault(await storage.loadVault(), P);
  assert.deepEqual(again.index, tabA.index);
});

test("review B1: a stale tab cannot overwrite a document added in another tab", async () => {
  const { storage, data, sara, tabA, tabB } = await twoTabs();
  const f = await addFile(tabA, new Uint8Array(1000), { name: "passport.jpg", mime: "image/jpeg" });
  const doc = cleanDocument({ memberId: sara.id, type: "passport", expires: "2027-03-01", files: [f] }, tabA.index);
  await commit(storage, tabA, { ...tabA.index, documents: [doc] }, [f.id]);
  await assert.rejects(commit(storage, tabB, { ...tabB.index, members: [...tabB.index.members, cleanMember({ name: "Omar" })] }), code("changedElsewhere"));
  const next = await openVault(await storage.loadVault(), P);
  assert.equal(next.index.documents.length, 1);
  assert.deepEqual(next.dropped, []);
  assert.ok(data.has(`blob:${f.id}`));
});

test("review B2: a stale tab cannot revert a passphrase change", async () => {
  const { storage, tabA, tabB } = await twoTabs();
  const changed = await changePassphrase(tabA, P, "the new family passphrase");
  await storage.rewriteVault(changed.file, expectOf(tabA.file));
  await assert.rejects(commit(storage, tabB, { ...tabB.index, members: [] }), code("changedElsewhere"));
  const stored = await storage.loadVault();
  await assert.rejects(openVault(stored, P), code("wrongPassphrase"));
  await openVault(stored, "the new family passphrase");
});

test("a passphrase change from a stale tab is refused too", async () => {
  const { storage, tabA, tabB } = await twoTabs();
  await commit(storage, tabA, { ...tabA.index, members: [] });
  const changed = await changePassphrase(tabB, P, "the new family passphrase");
  await assert.rejects(storage.rewriteVault(changed.file, expectOf(tabB.file)), code("changedElsewhere"));
  await openVault(await storage.loadVault(), P);
});

test("leftover files are deleted only if the vault did not change since it was read", async () => {
  const { storage, data, tabA } = await twoTabs();
  // A file stored without an index that lists it (as after an interrupted save).
  const stray = await addFile(tabA, new Uint8Array(10), { name: "stray.png" });
  data.set(`blob:${stray.id}`, tabA.file.blobs.get(stray.id));
  const copy = await storage.loadVault();
  const opened = await openVault(copy, P);
  assert.deepEqual(opened.dropped, [stray.id]);
  // Another tab saves first: the prune is refused and nothing is deleted.
  const other = await openVault(await storage.loadVault(), P);
  await commit(storage, other, other.index);
  await assert.rejects(storage.pruneFiles(opened.dropped, expectOf(copy)), code("changedElsewhere"));
  // With an up-to-date copy it is deleted.
  const fresh = await storage.loadVault();
  const reopened = await openVault(fresh, P);
  await storage.pruneFiles(reopened.dropped, expectOf(fresh));
  assert.ok(!data.has(`blob:${stray.id}`));
});

test("a failed check writes nothing at all", async () => {
  const { storage, data, tabA, tabB } = await twoTabs();
  await commit(storage, tabA, tabA.index);
  const before = new Map(data);
  const f = await addFile(tabB, new Uint8Array(5), { name: "a.png" });
  const doc = cleanDocument({ memberId: tabB.index.members[0].id, type: "other", files: [f] }, tabB.index);
  await assert.rejects(commit(storage, tabB, { ...tabB.index, documents: [doc] }, [f.id]), code("changedElsewhere"));
  assert.deepEqual([...data.keys()].sort(), [...before.keys()].sort());
  assert.deepEqual(data.get("header"), before.get("header"));
});

test("delete and replace", async () => {
  const { storage } = await twoTabs();
  await storage.deleteVault();
  assert.equal(await storage.loadVault(), null);
});
