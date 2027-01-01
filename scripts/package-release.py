"""Verify the reviewed builds, then package committed source and release assets."""
from pathlib import Path
import hashlib
import json
import subprocess
import zipfile

root = Path(__file__).resolve().parent.parent
version = json.loads((root / "package.json").read_text())["version"]
manifest = json.loads((root / f"docs/runtime-{version}-manifest.json").read_text())
assert manifest["version"] == version
runtime = root / "dist"
widget = root / "dist-widget"


def hashes(folder):
    return {
        str(path.relative_to(folder)): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted(folder.rglob("*"))
        if path.is_file() and path.name != "BUILD_INFO.json"
    }


actual = hashes(runtime)
assert actual == manifest["files"], "App build differs from the reviewed files. Review before release."
assert hashes(widget) == manifest["widget_files"], "Widget build differs from the reviewed files. Review before release."
commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
(runtime / "BUILD_INFO.json").write_text(json.dumps({
    "version": version,
    "commit": commit,
    "runtime_approved_by_user": manifest["runtime_approved_by_user"],
    "runtime_manifest": f"docs/runtime-{version}-manifest.json",
}, indent=2) + "\n")
output = root / "release-assets"
output.mkdir(exist_ok=True)
app_zip = output / f"Q-Podcasts_{version}.zip"
widget_zip = output / f"Q-Podcasts-Player-widget_{version}.zip"
source_zip = output / f"Q-Podcasts_{version}_source.zip"
assert not list(output.iterdir()), "Use an empty release-assets directory."
for folder, target in [(runtime, app_zip), (widget, widget_zip)]:
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for path in sorted(folder.rglob("*")):
            if path.is_file():
                archive.write(path, path.relative_to(folder))
subprocess.run(["git", "archive", "--format=zip", "--prefix=Q-Podcasts/", "-o", str(source_zip), "HEAD"], cwd=root, check=True)
packages = [app_zip, widget_zip, source_zip]
for path in packages:
    with zipfile.ZipFile(path) as archive:
        assert archive.testzip() is None
        assert path == source_zip or "index.html" in archive.namelist()
(output / "SHA256SUMS.txt").write_text("".join(
    f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}\n"
    for path in packages
))
print(f"Verified {len(actual)} app files and the widget. Packaged {version} from {commit}.")
