"""Build YoyoWiki's standalone release archives on a Linux/macOS build host."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile

if len(sys.argv) != 2 or not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?", sys.argv[1]):
    sys.exit("用法: python3 scripts/package.py v1.2.3")
version = sys.argv[1]
root = Path(__file__).resolve().parent.parent
os.chdir(root)
output = root / "releases" / version
output.mkdir(parents=True, exist_ok=True)
licenses = {
    "web/dist/third-party-licenses.md": "frontend.md",
    "node_modules/@fontsource-variable/geist/LICENSE": "geist.txt",
    "node_modules/@fontsource-variable/noto-sans-sc/LICENSE": "noto-sans-sc.txt",
    "node_modules/@fontsource-variable/saira/LICENSE": "saira.txt",
    "licenses/shadcn.txt": "shadcn.txt",
    "licenses/beui.txt": "beui.txt",
}
goroot = subprocess.check_output(["go", "env", "GOROOT"], text=True).strip()
licenses[Path(goroot) / "LICENSE"] = "go.txt"
modules = json.loads(subprocess.check_output(["go", "mod", "edit", "-json"]))["Require"]
for module in modules:
    spec = module["Path"] + "@" + module["Version"]
    info = json.loads(subprocess.check_output(["go", "mod", "download", "-json", spec]))
    notices = sorted(Path(info["Dir"]).glob("LICENSE*"))
    if not notices:
        raise RuntimeError(f"Missing license for {spec}")
    for notice in notices:
        licenses[notice] = module["Path"].replace("/", "-") + "-" + notice.name
checksums = []
with tempfile.TemporaryDirectory(dir=output) as tmp:
    stage = Path(tmp)
    app = stage / "yoyowiki"
    (app / "licenses").mkdir(parents=True)
    shutil.copy2("LICENSE", app)
    shutil.copy2("README.md", app)
    for src, name in licenses.items():
        shutil.copy2(src, app / "licenses" / name)
    for platform, label in [("linux", "linux"), ("darwin", "macos"), ("windows", "windows")]:
        for arch, cpu in [("amd64", "x64"), ("arm64", "arm64")]:
            windows = platform == "windows"
            binary = app / ("yoyowiki.exe" if windows else "yoyowiki")
            subprocess.run(["go", "build", "-buildvcs=false", "-trimpath", "-ldflags", f"-s -w -X main.version={version}", "-o", str(binary), "."],
                           env={**os.environ, "CGO_ENABLED": "0", "GOOS": platform, "GOARCH": arch}, check=True)
            archive = stage / (f"yoyowiki-{label}-{cpu}" + (".zip" if windows else ".tar.gz"))
            if windows:
                with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as bundle:
                    for item in sorted(app.rglob("*")):
                        if item.is_file():
                            bundle.write(item, item.relative_to(stage))
            else:
                with tarfile.open(archive, "w:gz") as bundle:
                    bundle.add(app, arcname="yoyowiki")
            binary.unlink()
            with archive.open("rb") as data:
                digest = hashlib.file_digest(data, "sha256").hexdigest()
            checksums.append(f"{digest}  {archive.name}")
            archive.replace(output / archive.name)
            print(archive.name, flush=True)
    sums = stage / "SHA256SUMS"
    sums.write_text("\n".join(checksums) + "\n")
    sums.replace(output / sums.name)
