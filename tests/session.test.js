/* session.js oturum kalıcılığı testleri: node --test tests/session.test.js */
const test = require("node:test");
const assert = require("node:assert");
const S = require("../js/session.js");

function makeDoc(entries) {
  return {
    kind: "csv",
    entries: entries.map(([key, source, target]) => ({ key, source, target: target || "" }))
  };
}

test("createStore kayıt/okuma/silme turunu tamamlar", async () => {
  const store = S.createStore(S.memoryBackend());
  assert.equal(await store.load(), null);
  await store.save({ a: 1, targets: ["x", ""] });
  assert.deepEqual(await store.load(), { a: 1, targets: ["x", ""] });
  await store.clear();
  assert.equal(await store.load(), null);
});

test("createStore eksik backend'i reddeder", () => {
  assert.throws(() => S.createStore({ get: async () => {} }), /backend/i);
});

test("snapshotFromDoc hedefleri ve sütun seçimini taşır", () => {
  const doc = makeDoc([["k1", "Start", "Başlat"], ["k2", "Quit", ""], ["k3", "Help", "Yardım"]]);
  const snap = S.snapshotFromDoc(doc, "oyun.csv", "k1,k2,k3", { src: "1", tgt: "__new" });
  assert.equal(snap.v, 1);
  assert.equal(snap.filename, "oyun.csv");
  assert.equal(snap.kind, "csv");
  assert.equal(snap.text, "k1,k2,k3");
  assert.deepEqual(snap.colSel, { src: "1", tgt: "__new" });
  assert.deepEqual(snap.targets, ["Başlat", "", "Yardım"]);
  assert.ok(snap.savedAt);
});

test("snapshotFromDoc çeviri oturum durumunu (run) taşır ve temizler", () => {
  const doc = makeDoc([["k1", "Start", "Başlat"], ["k2", "Quit", ""]]);
  const active = S.snapshotFromDoc(doc, "o.csv", "metin", null,
    { active: true, done: 7, total: 20, paused: true, reason: "Hız limiti" });
  assert.deepEqual(active.run, { active: true, done: 7, total: 20, paused: true, reason: "Hız limiti" });
  const idle = S.snapshotFromDoc(doc, "o.csv", "metin", null, { active: false, done: 20, total: 20 });
  assert.equal(idle.run.active, false);
  const none = S.snapshotFromDoc(doc, "o.csv", "metin", null);
  assert.equal(none.run, null);
  const garbage = S.snapshotFromDoc(doc, "o.csv", "metin", null, { active: "evet", done: "x" });
  assert.deepEqual(garbage.run, { active: true, done: 0, total: 0, paused: false, reason: "" });
});

test("snapshotFromDoc null/undefined hedefleri boş dizeye çevirir", () => {
  const doc = { kind: "po", entries: [{ key: "a", target: null }] };
  const snap = S.snapshotFromDoc(doc, "x.po", "msgid");
  assert.deepEqual(snap.targets, [""]);
});

test("restoreTargets taze doc'a hedefleri geri yazar ve sayıyı döner", () => {
  const fresh = makeDoc([["k1", "Start", ""], ["k2", "Quit", ""], ["k3", "Help", "eski"]]);
  const n = S.restoreTargets(fresh, ["Başlat", "", "Yardım"]);
  assert.equal(n, 2);
  assert.equal(fresh.entries[0].target, "Başlat");
  assert.equal(fresh.entries[1].target, "");
  assert.equal(fresh.entries[2].target, "Yardım");
});

test("restoreTargets aralık dışı ve boş hedefleri güvenle atlar", () => {
  const fresh = makeDoc([["k1", "Start", ""], ["k2", "Quit", ""]]);
  assert.equal(S.restoreTargets(fresh, ["Başlat", "Çık", "fazla", "daha fazla"]), 2);
  assert.equal(S.restoreTargets(fresh, null), 0);
  assert.equal(S.restoreTargets(null, ["x"]), 0);
});

test("round-trip: snapshot → taze ayrıştırma → restoreTargets ile aynı sonuç", () => {
  const doc = makeDoc([["k1", "Start", "Başlat"], ["k2", "Quit", "Çık"]]);
  const snap = S.snapshotFromDoc(doc, "oyun.csv", "metin", null);
  const fresh = makeDoc([["k1", "Start", ""], ["k2", "Quit", ""]]);
  const n = S.restoreTargets(fresh, snap.targets);
  assert.equal(n, 2);
  assert.deepEqual(fresh.entries.map((e) => e.target), ["Başlat", "Çık"]);
});

test("Node ortamında varsayılan depo bellek backend'ine düşer ve çalışır", async () => {
  assert.equal(S.backendName, "memory");
  assert.equal(await S.load(), null);
  await S.save({ hello: "dünya" });
  assert.deepEqual(await S.load(), { hello: "dünya" });
  await S.clear();
  assert.equal(await S.load(), null);
});
