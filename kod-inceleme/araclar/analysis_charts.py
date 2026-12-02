"""Bulgu sayımlarını ve projeksiyonları hesaplar, bulgu dağılım grağini üretir.

Kullanim: python3 scripts/analysis_charts.py <repoDizini> <ciktiDizini>
"""
import json
import sys
from collections import Counter, OrderedDict
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.font_manager as fm  # noqa: E402
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402

repo = Path(sys.argv[1])
out_dir = Path(sys.argv[2])
out_dir.mkdir(parents=True, exist_ok=True)
findings = json.loads((Path(__file__).parent / "findings.json").read_text(encoding="utf-8"))

SEVS = ["Kritik", "Yüksek", "Orta", "Düşük"]
AREAS = OrderedDict([
    ("Python araçları ve GitHub Actions", "Python araçları /\nGitHub Actions"),
    ("APK / Unity analizi", "APK / Unity analizi"),
    ("Çeviri motoru (API, QA, kilit)", "Çeviri motoru\n(API, QA, kilit)"),
    ("Çeviri arayüzü ve oturum", "Çeviri arayüzü /\noturum"),
    ("Yapı, test ve doküman", "Yapı, test ve\ndoküman"),
    ("Ayrıştırıcılar (CSV, XLIFF, PO)", "Ayrıştırıcılar\n(CSV, XLIFF, PO)"),
])

# ---- 1. Sayimlar (raporda kullanilan tum sayilar burada uretilir) ----
ids = [f["id"] for f in findings]
assert len(ids) == len(set(ids)), "yinelenen bulgu kimligi"
sev_counts = Counter(f["sev"] for f in findings)
method_counts = Counter(f["method"] for f in findings)
area_counts = {a: Counter(f["sev"] for f in findings if f["area"] == a) for a in AREAS}
assert sum(sev_counts.values()) == len(findings)
assert sum(sum(c.values()) for c in area_counts.values()) == len(findings)

print("Toplam bulgu:", len(findings))
print("Onem:", {s: sev_counts.get(s, 0) for s in SEVS})
print("Yontem:", dict(method_counts))
for a in AREAS:
    c = area_counts[a]
    print("  %-42s toplam=%d  %s" % (a, sum(c.values()), {s: c.get(s, 0) for s in SEVS}))

runtime = sum(1 for f in findings if f["method"] != "İnceleme")
print("Kodla dogrulanmis (Chromium/Node/Python):", runtime, "-> %.0f%%" % (100 * runtime / len(findings)))
only_review = sum(1 for f in findings if f["method"] == "İnceleme")
print("Yalnizca kod incelemesi:", only_review, "-> %.0f%%" % (100 * only_review / len(findings)))
k_h = sev_counts["Kritik"] + sev_counts["Yüksek"]
print("Kritik+Yuksek:", k_h, "-> %.0f%%" % (100 * k_h / len(findings)))

# ---- 2. 401 projeksiyonu (olculen: 24 satir / paket 8 -> 6 cagri, 7224 ms) ----
calls, ms = 6, 7224
per_call_s = ms / 1000 / calls
# Ölçüm: paket başına 2 istek (2 deneme) atılıyor; 3 paket -> 6 istek.
CALLS_PER_BATCH = calls / (24 / 8)
print("Paket basina istek:", CALLS_PER_BATCH, "| cagri basina sure (sn): %.3f" % per_call_s)
proj = {}
for rows in (1000, 5000, 20000):
    n_calls = int(-(-rows // 8) * CALLS_PER_BATCH)
    secs = n_calls * per_call_s
    proj[rows] = {"calls": n_calls, "minutes": round(secs / 60, 1)}
    print("  %6d satir -> %5d paket -> %5d cagri -> %6.1f dakika" % (rows, -(-rows // 8), n_calls, secs / 60))

# ---- 3. Cogaltilmis satirlar: bes modul + js/app.js'in index.html icinde de bulunan satirlari ----
inline = Path("/home/z/my-project/work/inline")
mods = {"utils": "block02.js", "parsers": "block03.js", "suffix": "block04.js", "translate": "block05.js", "session": "block06.js"}
dup_mod = 0
for name, blk in mods.items():
    a = [ln.strip() for ln in (repo / "js" / (name + ".js")).read_text(encoding="utf-8").splitlines() if ln.strip()]
    b = [ln.strip() for ln in (inline / blk).read_text(encoding="utf-8").splitlines() if ln.strip()]
    same = a == b
    dup_mod += len(a)
    print("  js/%s.js ile index.html satir ici kopya birebir (bosluk haric): %s (%d satir)" % (name, same, len(a)))
app_inline = set(ln.strip() for ln in (inline / "block07.js").read_text(encoding="utf-8").splitlines())
app_js = [ln.strip() for ln in (repo / "js" / "app.js").read_text(encoding="utf-8").splitlines()]
app_common = sum(1 for ln in app_js if ln and ln in app_inline)
print("  js/app.js satirlarindan index.html icinde de bulunanlar:", app_common, "/", sum(1 for ln in app_js if ln))
print("Cogaltilmis satir toplami:", dup_mod + app_common)

def count_lines(p):
    return sum(1 for _ in (repo / p).read_text(encoding="utf-8").splitlines())

inventory = {p: count_lines(p) for p in [
    "index.html", "apk-inspector.js", "js/app.js", "js/parsers.js", "js/translate.js", "js/session.js",
    "js/suffix.js", "js/utils.js", "css/style.css", "tools/actions_translate.py", "tools/apk_strings.py",
    "tools/unity_strings.py"]}
print("Envanter:", inventory)

# ---- 4. Grafik: alan x onem yigin cubuk (yatay) ----
for fp in ("/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
           "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
           "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"):
    try:
        fm.fontManager.addfont(fp)
    except Exception as exc:  # noqa: BLE001
        print("yazı tipi atlandı:", fp, exc)
plt.rcParams.update({
    "font.family": "sans-serif",
    "font.sans-serif": ["Liberation Sans", "DejaVu Sans"],
    "axes.unicode_minus": False,
    "figure.facecolor": "#FFFFFF", "axes.facecolor": "#FFFFFF",
    "axes.edgecolor": "#D1D5DB", "axes.linewidth": 0.8,
    "axes.spines.top": False, "axes.spines.right": False,
    "axes.grid": False, "xtick.major.size": 0, "ytick.major.size": 0,
    "xtick.labelsize": 10, "ytick.labelsize": 10.5,
    "legend.frameon": False, "legend.fontsize": 10,
    "figure.dpi": 200, "savefig.dpi": 200,
})
COL = {"Kritik": "#A8453A", "Yüksek": "#D0915B", "Orta": "#6F94AA", "Düşük": "#CDD3D8"}
TXT = "#243447"

labels = [AREAS[a] for a in AREAS]
data = np.array([[area_counts[a].get(s, 0) for s in SEVS] for a in AREAS])
totals = data.sum(axis=1)
order = np.argsort(totals)[::-1]
labels = [labels[i] for i in order]
data = data[order]
totals = totals[order]

fig, ax = plt.subplots(figsize=(10, 5.6), constrained_layout=True)
y = np.arange(len(labels))
left = np.zeros(len(labels))
for j, s in enumerate(SEVS):
    vals = data[:, j]
    ax.barh(y, vals, left=left, height=0.58, color=COL[s], label=s, edgecolor="white", linewidth=0.8, zorder=3)
    for yi, (v, l) in enumerate(zip(vals, left)):
        if v > 0:
            ax.text(l + v / 2, yi, str(int(v)), ha="center", va="center", fontsize=9.5,
                    color="white" if s in ("Kritik", "Yüksek", "Orta") else TXT, zorder=4)
    left = left + vals
for yi, t in enumerate(totals):
    ax.text(t + 0.15, yi, str(int(t)), ha="left", va="center", fontsize=11, fontweight="bold", color=TXT, zorder=4)

ax.set_yticks(y)
ax.set_yticklabels(labels)
ax.invert_yaxis()
ax.set_xlim(0, totals.max() * 1.18)
ax.set_xlabel("Bulgu sayısı", color=TXT)
ax.xaxis.grid(True, alpha=0.12, color="#9CA3AF")
ax.set_axisbelow(True)
ax.tick_params(colors=TXT)
ax.set_title("Bulguların alana ve öneme göre dağılımı (toplam %d bulgu)" % len(findings),
             loc="left", fontsize=14, fontweight="bold", color=TXT, pad=14)
ax.legend(loc="upper center", bbox_to_anchor=(0.5, -0.16), ncol=4, handlelength=1.2, columnspacing=1.8)
fig.canvas.draw()
# görsel: göstergedeki metinler başlıkla çakışmasın
leg = ax.get_legend()
assert leg is not None
renderer = fig.canvas.get_renderer()
leg_bb = leg.get_window_extent(renderer)
title_bb = ax.title.get_window_extent(renderer)
print("gosterge/baslik çakışıyor mu:", leg_bb.overlaps(title_bb), "| baslik:", tuple(round(v) for v in title_bb.bounds), "| gosterge:", tuple(round(v) for v in leg_bb.bounds))
chart = out_dir / "bulgu_dagilimi.png"
fig.savefig(chart, dpi=220, facecolor="white")
plt.close(fig)

from PIL import Image  # noqa: E402

im = Image.open(chart).convert("L")
h = im.histogram()
print("grafik:", chart, im.size, "beyaz olmayan oran %.3f" % (1 - h[255] / sum(h)))

summary = {
    "total": len(findings),
    "sev": {s: sev_counts.get(s, 0) for s in SEVS},
    "methods": dict(method_counts),
    "runtime_verified": runtime,
    "runtime_pct": round(100 * runtime / len(findings)),
    "review_only": only_review,
    "review_pct": round(100 * only_review / len(findings)),
    "crit_high": k_h,
    "crit_high_pct": round(100 * k_h / len(findings)),
    "per_call_s": round(per_call_s, 3),
    "projection": proj,
    "duplicated_lines": dup_mod + app_common,
    "inventory": inventory,
    "chart": str(chart),
}
(out_dir / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(summary, ensure_ascii=False, indent=1))
