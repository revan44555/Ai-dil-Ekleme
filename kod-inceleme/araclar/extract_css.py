import re, sys, pathlib
src = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")
m = re.search(r"<style[^>]*>(.*?)</style>", src, flags=re.S)
pathlib.Path(sys.argv[2]).write_text(m.group(1), encoding="utf-8")
print("inline css lines:", m.group(1).count("\n"))
