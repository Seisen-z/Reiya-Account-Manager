"""Freezes generate_accounts.py (with Python, DrissionPage, requests, Pillow) into
src-tauri/generator/generate_accounts/generate_accounts.exe so the installer ships it.

Runs automatically before every `tauri build` (see beforeBuildCommand), so each app update
carries the current script and the dependency versions from requirements_generator.txt.
"""
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src-tauri" / "generator"
WORK = ROOT / "scripts" / ".pyinstaller"


VENV = ROOT / "scripts" / ".venv-generator"
PY = VENV / "Scripts" / "python.exe"


def run(*args: str) -> None:
    subprocess.run([str(PY), "-m", *args], check=True)


def main() -> None:
    if sys.platform != "win32":
        print("generator: skipped (Windows only)")
        return
    # A clean environment keeps the bundle small: only the libraries the generator needs.
    if not PY.exists():
        subprocess.run([sys.executable, "-m", "venv", str(VENV)], check=True)
    run("pip", "install", "--quiet", "-r", str(ROOT / "scripts" / "requirements_generator.txt"), "pyinstaller")
    shutil.rmtree(OUT / "generate_accounts", ignore_errors=True)
    run(
        "PyInstaller", "--noconfirm", "--clean", "--onedir", "--console",
        "--name", "generate_accounts",
        "--distpath", str(OUT), "--workpath", str(WORK / "build"), "--specpath", str(WORK),
        "--collect-submodules", "DrissionPage",
        "--exclude-module", "tkinter",
        str(ROOT / "scripts" / "generate_accounts.py"),
    )
    shutil.rmtree(WORK, ignore_errors=True)
    exe = OUT / "generate_accounts" / "generate_accounts.exe"
    if not exe.exists():
        raise SystemExit("generator build failed: exe missing")
    print(f"generator: built {exe}")


if __name__ == "__main__":
    main()
