import re, sys, pathlib
src = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")
out = pathlib.Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
blocks = re.findall(r"<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>", src, flags=re.S)
for n, b in enumerate(blocks, 1):
    (out / f"block{n:02d}.js").write_text(b, encoding="utf-8")
    first = b.strip().splitlines()[0][:90]
    print(n, len(b.splitlines()), "lines |", first)
