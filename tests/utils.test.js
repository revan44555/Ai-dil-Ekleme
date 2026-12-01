/* utils.js için birim testler: node --test tests/utils.test.js */
const test = require("node:test");
const assert = require("node:assert");
const U = require("../js/utils.js");

test("hasTurkishChars ardışık çağrılarda lastIndex kaymaz", () => {
  U.hasTurkishChars("Güncelle");
  assert.equal(U.hasTurkishChars("Örnek"), true);
  assert.equal(U.hasTurkishChars("Ayarlar"), false);
  assert.equal(U.hasTurkishChars("Başlat"), true);
});

test("kilit/çöz birebir dönüştürme", () => {
  const src = "Welcome {name}! <b>%s</b>\\n";
  const { locked, locks } = U.lockPlaceholders(src);
  assert.equal(locks.length, 5);
  assert.equal(U.unlockPlaceholders(locked, locks), src);
});

test("findBrokenLocks eksik ve artık token'ı bulur", () => {
  const { missing, leftover } = U.findBrokenLocks("Selam {x} kalan @@L9@@", ["{x}", "{y}"]);
  assert.deepEqual(missing, ["{y}"]);
  assert.deepEqual(leftover, ["@@L9@@"]);
});

test("tekrarlanan placeholder adetleri doğrulanır", () => {
  const locks = ["{player}", "{player}", "%s"];
  assert.deepEqual(U.findBrokenLocks("Selam {player} %s", locks).missing, ["{player}"]);
  assert.deepEqual(U.findBrokenLocks("{player} {player} %s", locks).missing, []);
  assert.deepEqual(U.findBrokenLocks("{player} {player} %s %s", locks).missing, []);
});

test("esnek kilit çözme, çevirideki sıradan l0 dizisini bozmaz", () => {
  const src = "The level {0} boss";
  const { locks } = U.lockPlaceholders(src);
  assert.equal(U.unlockPlaceholders("Seviye lvl0 patronu", locks), "Seviye lvl0 patronu");
  assert.equal(U.unlockPlaceholders("Seviye l 0 patronu", locks), "Seviye l 0 patronu");
  // bozuk ama '@' ile çevrili token hâlâ kurtarılır:
  assert.equal(U.unlockPlaceholders("Seviye @@ L0 @@ patronu", locks), "Seviye {0} patronu");
  assert.equal(U.unlockPlaceholders("Seviye @L0@ patronu", locks), "Seviye {0} patronu");
});

test("robotUploadUrl derin link ve dosya adı öndoldurma üretir", () => {
  const url = U.robotUploadUrl("o/r", "dal", "/ceviri/girdi/", "language.csv");
  assert.equal(url, "https://github.com/o/r/upload/dal/ceviri/girdi?filename=language.csv");
  assert.ok(url.includes("filename=language.csv"));
  assert.ok(U.robotUploadUrl("o/r", "dal", "ceviri/girdi", "a b.csv").includes("a%20b.csv"));
});

test("robotCommitsUrl sha/path/since parametrelerini kodlar", () => {
  const url = U.robotCommitsUrl("o/r", "dal", "ceviri/cikti", "2026-01-01T00:00:00Z");
  assert.ok(url.startsWith("https://api.github.com/repos/o/r/commits?"));
  assert.ok(url.includes("sha=dal"));
  assert.ok(url.includes("path=ceviri%2Fcikti"));
  assert.ok(url.includes("since=2026-01-01T00%3A00%3A00Z"));
  assert.ok(url.includes("per_page=1"));
});

test("robotCommitUrl tek commit detay adresi üretir", () => {
  const url = U.robotCommitUrl("o/r", "abc123");
  assert.strictEqual(url, "https://api.github.com/repos/o/r/commits/abc123");
});

test("robotRawUrl ham dosya adresi üretir", () => {
  const url = U.robotRawUrl("o/r", "dal", "ceviri/cikti", "language.csv");
  assert.equal(url, "https://raw.githubusercontent.com/o/r/dal/ceviri/cikti/language.csv");
  assert.ok(U.robotRawUrl("o/r", "dal", "/ceviri/cikti/", "a b.csv").includes("a%20b.csv"));
});
