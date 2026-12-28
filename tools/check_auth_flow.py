"""Run python -m tools.check_auth_flow after building frontend and installing Playwright.

Uses the local demo's disposable accounts and database on an ephemeral loopback port.
No camera, production credentials or live site access required.
"""
import os
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

from camera_agent.local_demo import prepare

ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def server():
    with tempfile.TemporaryDirectory() as directory:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        env = prepare(os.environ, Path(directory), port)
        url = env["CAMERA_SERVER_URL"]
        process = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1",
             "--port", str(port), "--no-access-log", "--log-level", "warning"],
            cwd=ROOT / "backend", env=env,
        )
        try:
            for _ in range(100):
                if process.poll() is not None:
                    raise RuntimeError("Local API failed to start")
                try:
                    with urlopen(url + "/api/health", timeout=1):
                        break
                except OSError:
                    time.sleep(0.2)
            else:
                raise RuntimeError("Timed out waiting for the local API")
            yield url, env
        finally:
            process.terminate()
            process.wait(timeout=10)


def check(context, url, env):
    page = context.new_page()
    sign_in = page.get_by_role("button", name="Sign in", exact=True)
    sign_out = page.get_by_role("button", name="Sign out", exact=True)
    dialog = page.get_by_role("dialog", name="Sign out of TableSense?")
    confirm = dialog.get_by_role("button", name="Sign out")
    username, password = page.locator("#username"), page.locator("#password")
    errors = []
    page.on("pageerror", lambda error: errors.append(error))

    def login(role):
        username.fill(role)
        password.fill(env[role.upper() + "_PASSWORD"])
        sign_in.click()

    page.goto("/cameras?view=demo#preview")
    expect(page).to_have_url(url + "/login")
    sign_in.click()
    expect(username).to_be_focused()
    username.fill("manager")
    password.fill("incorrect")
    password.press("Enter")
    expect(page.get_by_role("alert")).to_contain_text("Check your username")
    expect(password).to_be_focused()
    login("manager")
    expect(page).to_have_url(url + "/cameras?view=demo#preview")
    page.reload()
    expect(sign_out).to_be_visible()
    sign_out.click()
    dialog.get_by_role("button", name="Cancel").click()
    expect(dialog).to_be_hidden()
    expect(sign_out).to_be_focused()
    print("Validation, manager return path, refresh and cancel passed")

    tab = context.new_page()
    tab.on("pageerror", lambda error: errors.append(error))
    tab.goto("/floor")
    expect(tab.get_by_role("button", name="Sign out")).to_be_visible()
    initial_document = tab.evaluate("performance.timeOrigin")
    sign_out.click()
    with page.expect_response("**/api/logout") as response:
        confirm.click()
    assert response.value.ok
    expect(tab.locator("#username")).to_be_visible()
    expect(page.locator("#login-feedback")).to_contain_text("signed out")
    login("waiter")
    expect(page).to_have_url(url + "/waiter")
    expect(tab).to_have_url(url + "/waiter")
    assert tab.evaluate("performance.timeOrigin") == initial_document
    tab.close()
    print("Server sign-out, tab sync without reload and waiter routing passed")

    # Hold the old logout response until the next user has signed in.
    pending = []
    page.route("**/api/logout", lambda route: pending.append(route), times=1)
    page.set_viewport_size({"width": 375, "height": 812})
    page.get_by_role("button", name="Open navigation menu").click()
    page.get_by_role("dialog", name="Mobile navigation").get_by_role("button", name="Sign out").click()
    confirm.click()
    expect(username).to_be_visible()
    assert len(pending) == 1
    login("manager")
    expect(page).to_have_url(url + "/")
    pending[0].fulfill(status=401, json={"detail": "Expired"})
    page.reload()
    expect(sign_out).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    print("Mobile sign-out and delayed response isolation passed")

    page.route("**/api/me", lambda route: route.abort(), times=1)
    page.reload()
    page.get_by_role("button", name="Try again").click()
    expect(sign_out).to_be_visible()
    page.route("**/api/me", lambda route: route.fulfill(status=401, json={}), times=1)
    page.goto("/cameras")
    expect(page.locator("#login-feedback")).to_contain_text("session ended")
    login("waiter")
    expect(page).to_have_url(url + "/waiter")
    expect(sign_out).to_be_visible()
    assert not errors, errors
    print("Restore retry, session expiry and role-safe redirect passed")


if __name__ == "__main__":
    if not (ROOT / "frontend/dist/index.html").is_file():
        raise SystemExit("Run npm run build in frontend first.")
    with server() as (base_url, settings), sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        try:
            check(browser.new_context(base_url=base_url, service_workers="block"), base_url, settings)
        finally:
            browser.close()
