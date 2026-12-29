"""Archive only portable project sources, excluding build outputs, caches and local config."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1]
excluded = {
    ".expo", ".DS_Store", "Pods", "node_modules", "build", "dist", ".cxx",
    ".gradle", ".kotlin", ".git", "local.properties", "xcuserdata",
    "project.xcworkspace", ".xcode.env.local", "__pycache__",
}
sources = ["src", "android", "ios", "modules", "assets", "scripts", "tests",
           "index.ts", "metro.config.js", "tsconfig.json", "package.json", "package-lock.json",
           "README.md", "app.json", ".gitignore"]

def include(archive, file):
    if file.name in excluded or file.is_symlink():
        return
    if file.is_dir():
        for child in sorted(file.iterdir()):
            include(archive, child)
    elif file.is_file():
        archive.write(file, "LumiPlayer/" + file.relative_to(root).as_posix())

(root / "dist").mkdir(exist_ok=True)
with ZipFile(root / "dist/LumiPlayer-1.0.0-source.zip", "w", compression=ZIP_DEFLATED) as archive:
    for entry in sources:
        include(archive, root / entry)
