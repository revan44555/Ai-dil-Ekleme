"""CSV formül enjeksiyonu koruması.

Excel/Google Sheets; '=', '@', sekme/CR ile başlayan ve '+'/'-' ile başlayıp harf, '(' ya da '!'
izleyen hücreleri formül olarak çalıştırabilir (ör. =HYPERLINK(...)). Bu tür hücrelerin başına
tek tırnak eklenir. '-10 altın' gibi sayısal/işaretli metinler etkilenmez.
JS tarafındaki karşılığı js/parsers.js (csvSafe) ve apk-inspector.js (csvCell) ile aynıdır.
"""
from __future__ import annotations

import re

_FORMULA_START = re.compile(r"^[=@\t\r]|^[+\-](?=[A-Za-z(!])")


def csv_safe(value: object) -> str:
    s = "" if value is None else str(value)
    return "'" + s if _FORMULA_START.match(s) else s


def safe_dict(row: dict) -> dict:
    return {k: csv_safe(v) for k, v in row.items()}
