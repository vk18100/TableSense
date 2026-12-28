"""Interactive source registration on the owner's PC. Run python -m camera_agent.setup."""
import getpass
import os
import re
import secrets
import subprocess

from tsenv import load
from .sources import ROOT, discover, endpoint


def main():
    path = ROOT / ".env.cameras"
    if path.is_symlink():
        raise SystemExit("The settings file must be local.")
    if (ROOT / ".git").exists():
        ignored = subprocess.run(["git", "check-ignore", "-q", ".env.cameras"], cwd=ROOT)
        if ignored.returncode:
            raise SystemExit("Add .env.cameras to .gitignore and remove it from tracking first.")
    new = not path.exists()
    if new:
        server = input("Your TableSense URL [http://127.0.0.1:8000]: ").strip() or "http://127.0.0.1:8000"
        try:
            endpoint(server)
        except ValueError:
            raise SystemExit("Enter your HTTPS site origin or local API, without a path.")
        key = getpass.getpass("Camera key from Settings (blank only for legacy server setup): ").strip()
        generated = not key
        key = key or secrets.token_hex(32)
        if not re.fullmatch(r"[A-Za-z0-9_-]{32,128}", key):
            raise SystemExit("Use 32 to 128 letters, digits, underscores or hyphens.")
        live = int(input("Allow the manager to opt in to live table updates? [y/N] ").strip().lower() == "y")
    else:
        load(path)

    print("1. Restaurant demo   2. Webcam   3. RTSP camera   4. Local video")
    choice = input("Source [3]: ").strip() or "3"
    if choice == "1":
        option, value = "CAMERA_DEMO", "1"
    elif choice == "2":
        option, value = "CAMERA_WEBCAM", input("Webcam number [0]: ").strip() or "0"
    elif choice in ("3","4"):
        alias = input("A short name, for example Dining Room: ").strip().upper().replace(" ", "_")
        if not re.fullmatch(r"[A-Z0-9_]{1,32}", alias):
            raise SystemExit("Use letters A-Z, numbers and spaces only.")
        if choice == "3":
            option = "CAMERA_RTSP_" + alias
            value = getpass.getpass("Camera RTSP address (hidden): ").strip()
        else:
            option = "CAMERA_VIDEO_" + alias
            value = input("Path to the video: ").strip().strip('"')
    else:
        raise SystemExit("Choose 1 to 4.")

    if option in os.environ or (not new and re.search(r"(?m)^\s*" + option + r"\s*=", path.read_text())):
        raise SystemExit("That name already exists. Use another or edit .env.cameras locally.")
    try:
        if not value or any(c in value for c in ("\n","\r"," #")):
            raise ValueError()
        discover({option:value})
    except ValueError:
        raise SystemExit("Check the local source, then try again.")

    header = ""
    if new:
        header = f"CAMERA_SERVER_URL={server}\nCAMERA_AGENT_KEY={key}\nCAMERA_ALLOW_PUBLISH={live}\n"
    flags = os.O_WRONLY | (os.O_CREAT | os.O_EXCL if new else os.O_APPEND)
    with os.fdopen(os.open(path, flags, 0o600), "a", encoding="utf-8") as out:
        out.write(header + "\n" + option + "=" + value + "\n")
    if new and generated:
        print("Copy CAMERA_AGENT_KEY from .env.cameras into your API environment. Keep this file private.")
    print("Source registered locally. Start or restart python -m camera_agent on this PC.")


if __name__ == "__main__":
    main()
