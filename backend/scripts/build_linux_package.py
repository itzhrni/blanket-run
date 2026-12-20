"""Build a Linux Lambda package on Windows without Docker.

pip's --platform flag selects wheel tags, but dependency markers still use the
host OS. This script evaluates markers as Linux so Windows-only packages such as
pywin32 are never installed.
"""

from __future__ import annotations

import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / "package"
REQUIREMENTS = ROOT / "requirements.txt"


def _patch_markers_to_linux() -> None:
    from pip._vendor.packaging import markers

    original = markers.default_environment

    def linux_environment():
        env = original()
        env["sys_platform"] = "linux"
        env["os_name"] = "posix"
        env["platform_system"] = "Linux"
        env["platform_machine"] = "x86_64"
        return env

    markers.default_environment = linux_environment
    markers._cached_default_environment.cache_clear()


def main() -> None:
    if PACKAGE.exists():
        shutil.rmtree(PACKAGE)
    PACKAGE.mkdir(parents=True)

    _patch_markers_to_linux()
    cmd = [
        sys.executable,
        "-m",
        "pip",
        "install",
        "-r",
        str(REQUIREMENTS),
        "--platform",
        "manylinux2014_x86_64",
        "--python-version",
        "3.12",
        "--implementation",
        "cp",
        "--abi",
        "cp312",
        "--only-binary=:all:",
        "--target",
        str(PACKAGE),
    ]
    print("Running:", " ".join(cmd))
    # Marker patch lives in this process; pip must run in-process.
    from pip._internal.cli.main import main as pip_main

    rc = pip_main(cmd[3:])
    if rc:
        raise SystemExit(rc)

    shutil.copytree(ROOT / "app", PACKAGE / "app", dirs_exist_ok=True)

    banned = []
    for path in PACKAGE.rglob("*"):
        name = path.name.lower()
        if "pywin32" in name or name.endswith(".pyd") or name.endswith(".dll"):
            banned.append(str(path.relative_to(PACKAGE)))
    if banned:
        print("Windows artifacts found:")
        for item in banned:
            print(" ", item)
        raise SystemExit(1)
    print(f"Linux package ready at {PACKAGE}")


if __name__ == "__main__":
    main()
