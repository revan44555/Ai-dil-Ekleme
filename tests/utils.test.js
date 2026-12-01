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
