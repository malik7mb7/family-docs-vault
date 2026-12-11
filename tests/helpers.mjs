// Made-up people and documents for the tests. None of them is real.
import { createVault, saveIndex, addFile } from "../app/vault.js";
import { cleanMember, cleanDocument } from "../app/model.js";

export const PASS = "olive tram window seven";

/** A vault with two people, three documents and two attached files. */
export async function sampleVault(passphrase = PASS) {
  const { file, session } = await createVault(passphrase);
  const sara = cleanMember({ name: "Sara Haddad" });
  const omar = cleanMember({ name: "عمر حداد" });
  await saveIndex(session, { ...session.index, members: [sara, omar] });
  const scan = await addFile(session, new TextEncoder().encode("example passport scan"), { name: "passport.jpg", mime: "image/jpeg" });
  const card = await addFile(session, new Uint8Array(1000).fill(7), { name: "بطاقة.pdf", mime: "application/pdf" });
  const docs = [
    { memberId: sara.id, type: "passport", number: "X0000000", expires: "2027-03-01", files: [scan] },
    { memberId: omar.id, type: "nationalId", title: "", expires: "2026-12-01", notes: "Example only", files: [card] },
    { memberId: omar.id, type: "birthCertificate", issued: "2015-04-20" },
  ].map((d) => cleanDocument(d, session.index));
  await saveIndex(session, { ...session.index, documents: docs });
  return { file, session, sara, omar, scan, card, docs };
}

/** Flips one bit of a byte array (a copy). */
export function flip(bytes, at = 0) {
  const copy = new Uint8Array(bytes);
  copy[at] ^= 1;
  return copy;
}
