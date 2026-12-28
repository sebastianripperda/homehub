"""Neue Oberflaeche „Statuslicht“: ui/ nach public/neu/ kopieren (ohne Build-Schritt, nur Pruefung)."""
import shutil, re
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
SRC, OUT = ROOT / 'ui', ROOT / 'public' / 'neu'
ALLOWED = {'.html', '.css', '.js', '.svg', '.png', '.webmanifest'}
if OUT.exists():
    shutil.rmtree(OUT)
n = 0
for f in sorted(SRC.rglob('*')):
    if f.is_dir():
        continue
    rel = f.relative_to(SRC)
    assert f.suffix in ALLOWED, f'Unerwarteter Dateityp: {rel}'
    assert re.fullmatch(r'[a-z0-9][a-z0-9._-]*(/[a-z0-9][a-z0-9._-]*)*', rel.as_posix(), re.I), f'Ungueltiger Name: {rel}'
    if f.suffix in {'.html', '.css', '.js'}:
        t = f.read_text(encoding='utf8')
        # Nur echte externe Ressourcen (Skripte, Styles, Bilder, Schriften), keine Beispieltexte
        ext = re.search(r'''(?:(?:src|href)\s*=\s*["']|url\(\s*["']?|@import\s+(?:url\()?["']?)https?://''', t)
        assert not ext, f'Externe Ressource in {rel} (Portal muss offline laufen): {t[ext.start():ext.start()+60]}'
    (OUT / rel).parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(f, OUT / rel)
    n += 1
# Service Worker: Version aus dem Inhalt aller Dateien (jede Änderung -> neuer Speicher), Gerüst-Liste prüfen
import hashlib, json
h = hashlib.sha256()
for f in sorted(SRC.rglob('*')):
    if f.is_file() and f.name != 'sw.js':
        h.update(f.relative_to(SRC).as_posix().encode()); h.update(f.read_bytes())
sw = (SRC / 'sw.js').read_text(encoding='utf8')
assert "'__BUILD__'" in sw, 'sw.js ohne Platzhalter __BUILD__'
shell = re.search(r"const SHELL = \[(.*?)\]", sw, re.S).group(1)
for part in re.findall(r"'([^']*)'", shell):
    assert part == '' or (SRC / part).is_file(), f'sw.js: Gerüst-Datei fehlt: {part}'
(OUT / 'sw.js').write_text(sw.replace("'__BUILD__'", "'" + h.hexdigest()[:12] + "'"), encoding='utf8', newline='')
json.loads((SRC / 'manifest.webmanifest').read_text(encoding='utf8'))
print(f'Gebaut: public/neu ({n} Dateien, Version {h.hexdigest()[:12]})')
