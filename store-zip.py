"""Build the store upload after npm run build. Only package runtime files."""
from pathlib import Path
import json
from zipfile import ZipFile, ZIP_DEFLATED

base = Path(__file__).resolve().parent
dist = base / 'dist'
manifest = json.loads((dist / 'manifest.json').read_text(encoding='utf-8'))
version = manifest['version']
assert version == json.loads((base / 'package.json').read_text(encoding='utf-8'))['version']
files = {'manifest.json', 'panel.js', 'panel.css', *manifest['icons'].values(),
         manifest['action']['default_popup'], manifest['background']['service_worker']}
for entry in manifest['content_scripts']:
    files.update(entry['js'])
assert all((dist / name).is_file() for name in files)
target = base / f'Jianyi-v{version}-Chrome.zip'
with ZipFile(target, 'w', ZIP_DEFLATED) as archive:
    for name in sorted(files):
        archive.write(dist / name, name)
with ZipFile(target) as archive:
    assert not archive.testzip() and set(archive.namelist()) == files
print(target.name)
