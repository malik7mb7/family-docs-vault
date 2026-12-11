import { FIELD_LABELS, translate, errorKey } from "./i18n.js";
import { VaultError } from "./errors.js";
import { hasWebCrypto } from "./crypto.js";
import { TYPES, LIMITS, cleanDocument, cleanMember, fileIds } from "./model.js";
import { createVault, openVault, saveIndex, addFile, readFile, verifyVault, changePassphrase, MIN_PASSPHRASE, passphraseLength } from "./vault.js";
import { serializeVault, parseVault, backupName, MAX_BACKUP_CHARS } from "./backup.js";
import { browserStorage, expectOf, askPersistence } from "./storage.js";
import { todayIso, statusOf, upcoming, summary } from "./reminders.js";
import { buildIcs } from "./ics.js";
import { statusText, docHeading, canShow, blobType, safeName, formatSize, idleExpired, firstTooLarge } from "./view.js";

const IDLE_MS = 5 * 60 * 1000;
const IDLE_CHECK_MS = 15 * 1000;
const storage = browserStorage();
// Tells other tabs of this vault that it changed, so that they lock instead of overwriting.
const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("family-docs-vault") : null;

const $ = (selector) => document.querySelector(selector);
const el = (tag, properties = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
};
/** User text inside a sentence: <bdi> keeps a Latin name from reordering Arabic and the reverse. */
const bdi = (text) => el("bdi", { textContent: text });

const state = {
  lang: "en",
  file: null, // the stored vault (encrypted parts), or null
  session: null, // { file, dek, index } while unlocked
  draft: null, // the document being edited
  urls: new Set(), // object URLs of decrypted files, freed on lock
  lastActivity: 0, // Date.now() of the last key press, click or scroll
};
const t = (key, params) => translate(state.lang, key, params);

/* ---------- messages ---------- */

let lastMessage = null; // re-translated when the language changes

function message(kind, key, params) {
  lastMessage = { kind, key, params };
  const box = $("#message");
  box.replaceChildren();
  // Errors (wrong passphrase, file too large) are announced at once; other notices politely.
  box.setAttribute("role", kind === "error" ? "alert" : "status");
  box.setAttribute("aria-live", kind === "error" ? "assertive" : "polite");
  if (!key) return;
  box.append(el("p", { className: kind === "error" ? "notice error" : kind === "warn" ? "notice" : "done", textContent: t(key, params) }));
}

function errorParams(error) {
  if (error.code !== "invalidField") return error.params;
  return { field: t(FIELD_LABELS[error.params.field] ?? error.params.field) };
}

function showError(error) {
  if (error instanceof VaultError) return message("error", errorKey(error.code), errorParams(error));
  if (error?.name === "QuotaExceededError" || error?.name === "InvalidStateError") return message("error", "errStorage");
  console.error(error);
  message("error", "errUnknown");
}

/** Runs an action with its button disabled. Errors become messages. */
async function busy(button, work) {
  button.disabled = true;
  try {
    await work();
  } catch (error) {
    showError(error);
  } finally {
    button.disabled = false;
  }
}

/* ---------- language ---------- */

function setLanguage(next) {
  state.lang = next;
  try {
    localStorage.setItem("lang", next);
  } catch {
    /* private window: the choice is just not remembered */
  }
  document.documentElement.lang = next;
  document.documentElement.dir = next === "ar" ? "rtl" : "ltr";
  document.title = t("title");
  for (const node of document.querySelectorAll("[data-i18n]")) node.textContent = t(node.dataset.i18n);
  $("#lang").textContent = t("other");
  $("#lang").lang = next === "ar" ? "en" : "ar";
  $("#storage-note").textContent = t("storageNote", { origin: location.origin });
  if (lastMessage) message(lastMessage.kind, lastMessage.key, lastMessage.params);
  if (state.session) render();
}

/* ---------- screens ---------- */

function showScreen(name) {
  $("#start").hidden = name !== "start";
  $("#unlock").hidden = name !== "unlock";
  $("#delete").hidden = name !== "unlock";
  $("#restore").hidden = name === "vault";
  $("#vault").hidden = name !== "vault";
  $("#lock").hidden = name !== "vault";
}

function clearSecrets() {
  for (const input of document.querySelectorAll("input.secret")) input.value = "";
  for (const box of document.querySelectorAll("input.reveal")) {
    box.checked = false;
    reveal(box);
  }
}

function enterVault(session) {
  state.session = session;
  state.file = session.file;
  clearSecrets();
  $("#create-agree").checked = false;
  $("#restore-file").value = "";
  showScreen("vault");
  selectTab("upcoming");
  render();
  state.lastActivity = Date.now();
}

/** Forgets the key and every decrypted thing on the page. */
function lock(reasonKey = "locked") {
  state.session = null;
  state.draft = null;
  for (const url of state.urls) URL.revokeObjectURL(url);
  state.urls.clear();
  for (const id of ["#upcoming-list", "#doc-list", "#people", "#doc-files", "#viewer", "#filter", "#doc-member", "#summary"]) $(id).replaceChildren();
  $("#doc-form").reset();
  $("#doc-form").hidden = true;
  $("#person-form").reset();
  clearSecrets();
  showScreen(state.file ? "unlock" : "start");
  message("info", reasonKey);
  $(state.file ? "#unlock-pass" : "#create-pass").focus();
}

const touch = () => {
  state.lastActivity = Date.now();
};

/**
 * Locks when the vault has been idle too long. Timers stop while a laptop sleeps or a
 * tab is in the background, so this compares clock times and runs again on wake-up events.
 */
function checkIdle() {
  if (state.session && idleExpired(state.lastActivity, Date.now(), IDLE_MS)) lock("autoLocked");
}

/** Reads the stored vault again (for example after another tab changed it). */
async function reload() {
  try {
    state.file = await storage.loadVault();
  } catch (error) {
    console.error(error);
  }
}

/** A write failed after memory changed: forget memory, read storage again, lock. */
async function recoverFromStorage(error) {
  await reload();
  lock();
  throw error instanceof VaultError ? error : new VaultError("storage");
}

const announce = (type) => channel?.postMessage({ type, vaultId: state.file?.vaultId ?? null, revision: state.file?.revision ?? 0, keyId: state.file?.keyId ?? null });

/** Saves a new index and writes the changed parts in one compare-and-write transaction. */
async function commit(index) {
  const expect = expectOf(state.file);
  const before = new Set(fileIds(state.session.index));
  const added = fileIds(index).filter((id) => !before.has(id));
  // Files added to an open form are not listed yet, but must survive other changes.
  const { removed } = await saveIndex(state.session, index, { keep: state.draft?.files.map((f) => f.id) });
  try {
    await storage.saveParts(state.file, { added, removed, expect });
  } catch (error) {
    await recoverFromStorage(error);
  }
  announce("changed");
  render();
}

/* ---------- tabs ---------- */

const TABS = ["upcoming", "documents", "family", "backup"];

function selectTab(name) {
  for (const tab of TABS) {
    const button = $(`#tab-${tab}`);
    button.setAttribute("aria-selected", String(tab === name));
    button.tabIndex = tab === name ? 0 : -1;
    $(`#panel-${tab}`).hidden = tab !== name;
  }
}

/* ---------- rendering ---------- */

const people = () => new Map(state.session.index.members.map((m) => [m.id, m.name]));

function badge(status, expires) {
  return el("span", { className: `badge ${status.state}`, textContent: statusText(state.lang, status, expires) });
}

function render() {
  const { index } = state.session;
  const today = todayIso();
  const names = people();

  // Coming up
  const counts = summary(index, today);
  $("#summary").textContent = t("summaryLine", counts);
  const soon = upcoming(index, today);
  $("#upcoming-list").replaceChildren(
    ...(soon.length
      ? soon.map(({ doc, person, state: s, days }) =>
          el("li", {},
            el("span", { className: "main" }, bdi(docHeading(state.lang, doc)), " · ", bdi(person),
              el("span", { className: "sub" }, t(`type_${doc.type}`), " · ", bdi(doc.expires))),
            badge({ state: s, days }, doc.expires)))
      : [el("li", { textContent: t("nothingUpcoming") })]),
  );

  // Family
  $("#people").replaceChildren(
    ...(index.members.length
      ? index.members.map((m) => personItem(m, index))
      : [el("li", { textContent: t("noPeople") })]),
  );

  // Documents
  const filter = $("#filter");
  const chosen = filter.value;
  filter.replaceChildren(el("option", { value: "", textContent: t("everyone") }), ...index.members.map((m) => el("option", { value: m.id, textContent: m.name })));
  filter.value = index.members.some((m) => m.id === chosen) ? chosen : "";
  $("#need-person").hidden = index.members.length > 0;
  $("#doc-new").disabled = index.members.length === 0;
  const docs = index.documents
    .filter((d) => !filter.value || d.memberId === filter.value)
    .sort((a, b) => (names.get(a.memberId) ?? "").localeCompare(names.get(b.memberId) ?? "") || (a.expires || "9999").localeCompare(b.expires || "9999"));
  $("#doc-list").replaceChildren(
    ...(docs.length
      ? docs.map((doc) => {
          const edit = el("button", { type: "button", textContent: t("edit") });
          edit.addEventListener("click", () => openForm(doc));
          const remove = el("button", { type: "button", className: "danger", textContent: t("remove") });
          remove.addEventListener("click", () => busy(remove, () => removeDocument(doc.id)));
          const details = [t(`type_${doc.type}`), doc.number && `№ ${doc.number}`, doc.files.length ? `${t("files")}: ${doc.files.length}` : ""].filter(Boolean).join(" · ");
          return el("li", {},
            el("span", { className: "main" }, bdi(docHeading(state.lang, doc)), " · ", bdi(names.get(doc.memberId) ?? ""),
              el("span", { className: "sub" }, bdi(details))),
            badge(statusOf(doc, today), doc.expires), edit, remove);
        })
      : [el("li", { textContent: t("noDocuments") })]),
  );
  if (state.draft) renderDraftFiles();
}

function personItem(member, index) {
  const li = el("li");
  const show = () => {
    const rename = el("button", { type: "button", textContent: t("rename") });
    const remove = el("button", { type: "button", className: "danger", textContent: t("remove") });
    const used = index.documents.some((d) => d.memberId === member.id);
    remove.disabled = used;
    if (used) remove.title = t("personHasDocuments");
    rename.addEventListener("click", edit);
    remove.addEventListener("click", () =>
      busy(remove, () => commit({ ...state.session.index, members: state.session.index.members.filter((m) => m.id !== member.id) })));
    li.replaceChildren(el("span", { className: "main" }, bdi(member.name)), rename, remove);
  };
  const edit = () => {
    const input = el("input", { type: "text", value: member.name, maxLength: 80 });
    input.setAttribute("aria-label", t("personName"));
    const save = el("button", { type: "button", className: "primary", textContent: t("save") });
    const cancel = el("button", { type: "button", textContent: t("cancel") });
    save.addEventListener("click", () =>
      busy(save, async () => {
        const renamed = cleanMember({ id: member.id, name: input.value });
        await commit({ ...state.session.index, members: state.session.index.members.map((m) => (m.id === member.id ? renamed : m)) });
      }));
    cancel.addEventListener("click", show);
    li.replaceChildren(el("span", { className: "main" }, input), save, cancel);
    input.focus();
  };
  show();
  return li;
}

/* ---------- document form ---------- */

const FIELDS = { title: "#doc-title", number: "#doc-number", issuer: "#doc-issuer", issued: "#doc-issued", expires: "#doc-expires", remindDays: "#doc-remind", notes: "#doc-notes" };

function openForm(doc) {
  const index = state.session.index;
  state.draft = doc ? { ...doc, files: [...doc.files] } : { id: "", files: [] };
  $("#doc-form-title").textContent = t(doc ? "editDocument" : "addDocument");
  $("#doc-member").replaceChildren(...index.members.map((m) => el("option", { value: m.id, textContent: m.name })));
  $("#doc-type").replaceChildren(...Object.keys(TYPES).map((type) => el("option", { value: type, textContent: t(`type_${type}`) })));
  $("#doc-member").value = doc?.memberId ?? $("#filter").value ?? index.members[0]?.id;
  if (!$("#doc-member").value) $("#doc-member").value = index.members[0]?.id ?? "";
  $("#doc-type").value = doc?.type ?? "passport";
  for (const [key, selector] of Object.entries(FIELDS)) $(selector).value = doc ? String(doc[key] ?? "") : "";
  if (!doc) $("#doc-remind").value = String(TYPES.passport);
  $("#viewer").replaceChildren();
  renderDraftFiles();
  $("#doc-form").hidden = false;
  $("#doc-member").focus();
}

function closeForm() {
  state.draft = null;
  $("#doc-form").reset();
  $("#doc-form").hidden = true;
  $("#doc-files").replaceChildren();
  $("#viewer").replaceChildren();
}

function renderDraftFiles() {
  $("#doc-files").replaceChildren(
    ...state.draft.files.map((f) => {
      const view = el("button", { type: "button", textContent: t(canShow(f.mime) ? "view" : "download") });
      view.addEventListener("click", () => busy(view, () => showFile(f)));
      const remove = el("button", { type: "button", className: "danger", textContent: t("remove") });
      remove.addEventListener("click", () => {
        state.draft.files = state.draft.files.filter((x) => x.id !== f.id);
        $("#viewer").replaceChildren();
        renderDraftFiles();
      });
      return el("li", {}, el("span", { className: "main" }, bdi(f.name), el("span", { className: "sub" }, formatSize(f.size, state.lang))), view, remove);
    }),
  );
}

function objectUrl(bytes, mime) {
  const url = URL.createObjectURL(new Blob([bytes], { type: blobType(mime) }));
  state.urls.add(url);
  return url;
}

async function showFile(f) {
  const bytes = await readFile(state.session, f.id);
  const url = objectUrl(bytes, f.mime);
  if (canShow(f.mime)) {
    const download = el("a", { href: url, download: safeName(f.name), textContent: t("download") });
    $("#viewer").replaceChildren(el("img", { src: url, alt: f.name }), download);
  } else {
    save(url, safeName(f.name));
  }
}

function save(url, name) {
  const a = el("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
}

async function removeDocument(id) {
  const doc = state.session.index.documents.find((d) => d.id === id);
  if (!doc || !confirm(t("removeDocument"))) return;
  await commit({ ...state.session.index, documents: state.session.index.documents.filter((d) => d.id !== id) });
  if (state.draft?.id === id) closeForm();
}

async function saveDraft() {
  const index = state.session.index;
  const input = { id: state.draft.id, memberId: $("#doc-member").value, type: $("#doc-type").value, files: state.draft.files };
  for (const [key, selector] of Object.entries(FIELDS)) input[key] = $(selector).value;
  const doc = cleanDocument(input, index);
  const exists = index.documents.some((d) => d.id === doc.id);
  await commit({ ...index, documents: exists ? index.documents.map((d) => (d.id === doc.id ? doc : d)) : [...index.documents, doc] });
  closeForm();
  message("info", "saved");
}

/* ---------- wiring ---------- */

function reveal(box) {
  for (const id of box.dataset.for.split(" ")) document.getElementById(id).type = box.checked ? "text" : "password";
}

function onSubmit(selector, work) {
  const form = $(selector);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    busy(form.querySelector('[type="submit"]'), work);
  });
}

function checkNewPassphrase(first, second) {
  if (passphraseLength(first) < MIN_PASSPHRASE) throw new VaultError("shortPassphrase", { min: MIN_PASSPHRASE });
  if (first !== second) throw new VaultError("mismatch");
}

function wire() {
  $("#lang").addEventListener("click", () => setLanguage(state.lang === "ar" ? "en" : "ar"));
  $("#lock").addEventListener("click", () => lock());
  for (const box of document.querySelectorAll("input.reveal")) box.addEventListener("change", () => reveal(box));
  for (const type of ["pointerdown", "keydown", "wheel", "touchstart"]) document.addEventListener(type, touch, { passive: true, capture: true });
  // Lock when the page is left (also when it goes into the back/forward cache).
  addEventListener("pagehide", () => {
    if (state.session) lock();
  });
  for (const type of ["pageshow", "focus"]) addEventListener(type, checkIdle);
  document.addEventListener("visibilitychange", checkIdle);
  setInterval(checkIdle, IDLE_CHECK_MS);
  channel?.addEventListener("message", ({ data }) => onOtherTab(data));

  const tabs = TABS.map((name) => $(`#tab-${name}`));
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => selectTab(TABS[i]));
    tab.addEventListener("keydown", (event) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      const rtl = document.documentElement.dir === "rtl" ? -1 : 1;
      const next = tabs[(i + step * rtl + tabs.length) % tabs.length];
      selectTab(TABS[tabs.indexOf(next)]);
      next.focus();
    });
  });

  onSubmit("#create-form", async () => {
    const pass = $("#create-pass").value;
    checkNewPassphrase(pass, $("#create-pass2").value);
    if (!$("#create-agree").checked) throw new VaultError("agree");
    message("info", "creating");
    const { file, session } = await createVault(pass);
    await storage.replaceVault(file);
    enterVault(session);
    announce("replaced");
    if (await askPersistence()) message("info", null);
    else message("warn", "persistDenied");
  });

  onSubmit("#unlock-form", async () => {
    message("info", "unlocking");
    await reload(); // another tab may have changed it since this page loaded
    if (!state.file) {
      lock();
      throw new VaultError("noVault");
    }
    const session = await openVault(state.file, $("#unlock-pass").value);
    if (session.dropped.length) {
      // Left over from an interrupted save. Deleted only if no other tab changed the vault meanwhile.
      await storage.pruneFiles(session.dropped, expectOf(state.file)).catch(() => {});
    }
    enterVault(session);
    message("info", null);
  });

  onSubmit("#restore-form", async () => {
    const chosen = $("#restore-file").files[0];
    if (!chosen || chosen.size > MAX_BACKUP_CHARS) throw new VaultError("notBackup");
    message("info", "unlocking");
    const file = parseVault(await chosen.text());
    const session = await openVault(file, $("#restore-pass").value);
    const counts = await verifyVault(session);
    await reload();
    if (state.file && !confirm(t("restoreReplaces"))) return message("info", null);
    await storage.replaceVault(file);
    enterVault(session);
    announce("replaced");
    message("info", "restored", counts);
  });

  onSubmit("#delete-form", async () => {
    if ($("#delete-word").value.trim() !== "DELETE") throw new VaultError("deleteWord");
    await storage.deleteVault();
    state.file = null;
    announce("deleted");
    $("#delete-word").value = "";
    lock("deleted");
  });

  onSubmit("#person-form", async () => {
    const member = cleanMember({ name: $("#person-name").value });
    await commit({ ...state.session.index, members: [...state.session.index.members, member] });
    $("#person-name").value = "";
    $("#person-name").focus();
  });

  $("#doc-new").addEventListener("click", () => openForm(null));
  $("#doc-cancel").addEventListener("click", closeForm);
  $("#filter").addEventListener("change", render);
  $("#doc-type").addEventListener("change", () => {
    const days = TYPES[$("#doc-type").value];
    $("#doc-remind").value = String(days ?? 0);
  });
  onSubmit("#doc-form", saveDraft);
  $("#doc-add-files").addEventListener("change", (event) =>
    busy(event.target, async () => {
      const chosenFiles = [...event.target.files];
      try {
        // Every file is checked first, so an error never leaves some files attached unseen.
        const big = firstTooLarge(chosenFiles);
        if (big) throw new VaultError("fileTooLarge", { name: big.name, max: LIMITS.fileBytes / 1024 / 1024 });
        for (const chosen of chosenFiles) {
          const entry = await addFile(state.session, new Uint8Array(await chosen.arrayBuffer()), { name: chosen.name, mime: chosen.type });
          state.draft.files.push(entry);
        }
      } finally {
        event.target.value = "";
        renderDraftFiles();
      }
    }));

  $("#calendar-run").addEventListener("click", () => {
    const { text, count } = buildIcs(state.session.index, { lang: state.lang });
    if (!count) return message("warn", "calendarEmpty");
    const url = URL.createObjectURL(new Blob([text], { type: "text/calendar" }));
    save(url, "family-docs-vault-reminders.ics");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  });

  $("#backup-run").addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([serializeVault(state.file)], { type: "application/json" }));
    save(url, backupName(todayIso()));
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    message("info", "backupDone");
  });

  onSubmit("#change-form", async () => {
    const next = $("#change-new").value;
    checkNewPassphrase(next, $("#change-new2").value);
    message("info", "rekeying");
    // New passphrase and new data key: everything is encrypted again.
    const changed = await changePassphrase(state.session, $("#change-old").value, next);
    try {
      await storage.rewriteVault(changed.file, expectOf(state.file));
    } catch (error) {
      await recoverFromStorage(error);
    }
    state.session = changed.session;
    state.file = changed.file;
    announce("changed");
    clearSecrets();
    message("info", "changed");
  });
}

/** Another tab saved, replaced or deleted the vault. */
async function onOtherTab(data) {
  if (!data || typeof data.type !== "string") return;
  const mine = state.file;
  const same = mine && data.vaultId === mine.vaultId && data.keyId === mine.keyId && data.revision === mine.revision;
  if (same) return;
  await reload();
  if (state.session) lock("changedElsewhere");
  else showScreen(state.file ? "unlock" : "start");
}

async function boot() {
  $("#boot").hidden = true;
  let lang = "en";
  try {
    lang = localStorage.getItem("lang") === "ar" ? "ar" : "en";
  } catch {
    /* no storage: English */
  }
  wire();
  setLanguage(lang);
  if (!hasWebCrypto() || !globalThis.isSecureContext) {
    message("error", "errNoWebCrypto");
    return;
  }
  try {
    state.file = await storage.loadVault();
  } catch (error) {
    console.error(error);
    showError(new VaultError("storage"));
    return;
  }
  showScreen(state.file ? "unlock" : "start");
}

boot();
