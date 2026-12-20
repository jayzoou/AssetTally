"""Create a local, uncommitted source snapshot, excluding ignored files and secrets."""
from hashlib import sha256
from pathlib import Path
import shutil
from subprocess import check_output
import sys

root, destination = map(Path, sys.argv[1:])
destination.mkdir()
git = lambda *args: check_output(["git", *args], cwd=root)
digest = sha256()
print(git("rev-parse", "HEAD").decode().strip())
print(git("diff", "--shortstat").decode().strip())
for name in sorted(filter(None, git("ls-files", "-co", "--exclude-standard", "-z").decode().split("\0"))):
    source, target = root / name, destination / name
    if source.name.startswith(".env") or source.suffix in (".sqlite", ".db") or not source.is_file():
        continue
    assert not source.is_symlink()
    target.parent.mkdir(exist_ok=True, parents=True)
    shutil.copyfile(source, target)
    digest.update(name.encode() + b"\0" + sha256(target.read_bytes()).digest())
print(digest.hexdigest())
