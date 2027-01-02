"""Exercise /admin against the temporary local demo. No external accounts needed."""
import os
import sqlite3
from pathlib import Path
from unittest.mock import patch

from playwright.sync_api import expect, sync_playwright
from sqlalchemy.engine import make_url

from tools.check_auth_flow import ROOT, server

OWNER = "owner@example.test"


def add_examples(env):
    # Only the disposable database created by the loopback demo is eligible.
    url = make_url(env["DATABASE_URL"])
    if url.drivername != "sqlite" or Path(url.database).name != "practice.db":
        raise RuntimeError("Expected a practice database")
    with sqlite3.connect(url.database) as db:
        hashed, = db.execute("SELECT password_hash FROM users WHERE username='manager'").fetchone()
        db.execute("UPDATE restaurants SET name='Garden Kitchen' WHERE id=1")
        for rid, name in enumerate(["Copper Leaf", "Maple House", "Olive Terrace", "River Cafe"], 2):
            db.execute("INSERT INTO restaurants (id, name, floor, platform_suspended) "
                       "VALUES (?, ?, ?, ?)", (rid, name, '{"tables":[],"width":800,"height":480}', rid == 3))
            names = [OWNER if rid == 2 else f"owner{rid}@example.test",
                     f"host{rid}@example.test", f"staff{rid}@example.test"]
            for index, username in enumerate(names):
                user = db.execute(
                    "INSERT INTO users (username, restaurant_id, role, is_owner, disabled, password_hash) "
                    "VALUES (?, ?, ?, ?, 0, ?)",
                    (username, rid, "manager" if index == 0 else "waiter", index == 0, hashed))
                if index == 0:
                    db.execute("INSERT INTO account_activity (user_id, action, device, created_at) "
                               "VALUES (?, 'RESTAURANT_CREATED', '', CURRENT_TIMESTAMP)", (user.lastrowid,))


def check(browser, base, env, output=None):
    errors = []

    def login(name):
        page = browser.new_page(base_url=base, service_workers="block", viewport={"width": 1500, "height": 1000})
        page.on("pageerror", lambda error: errors.append(error))
        page.goto("/admin")
        page.locator("#username").fill(name)
        page.locator("#password").fill(env["WAITER_PASSWORD" if name == "waiter" else "MANAGER_PASSWORD"])
        page.get_by_role("button", name="Sign in", exact=True).click()
        return page

    regular = login("manager")
    expect(regular).to_have_url(base + "/")
    expect(regular.get_by_role("link", name="Administration")).to_have_count(0)
    regular.goto("/admin")
    expect(regular).to_have_url(base + "/unauthorized")
    regular.close()

    waiter = login("waiter")
    expect(waiter).to_have_url(base + "/waiter")
    expect(waiter.get_by_role("link", name="Administration")).to_have_count(0)
    waiter.close()

    page = login(OWNER)
    expect(page).to_have_url(base + "/admin")
    page.reload()
    expect(page.get_by_text("Your restaurant", exact=True)).to_be_visible()

    expect(page.get_by_label("Breadcrumb")).to_contain_text("Administration")

    def capture(name):
        page.evaluate("document.fonts.ready")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        if output:
            page.screenshot(path=output / f"TableSense-admin-{name}.png", animations="disabled")

    def button(label):
        return page.get_by_role("button", name=label, exact=True)

    def change(label):
        page.get_by_role("listitem").filter(has_text="River Cafe").get_by_role("button", name=label).click()
        page.get_by_role("dialog").get_by_role("button", name=label).click()
        expect(page.get_by_role("dialog")).to_be_hidden()

    capture("overview")
    button("Users").click()
    button("Next").click()
    expect(page.get_by_text("Your account", exact=True)).to_be_visible()
    search = page.get_by_role("searchbox")
    search.fill("absent")
    expect(page.get_by_text("No matching records.")).to_be_visible()
    search.fill("River Cafe")
    expect(page.get_by_text("3 records")).to_be_visible()
    page.set_viewport_size({"width": 390, "height": 900})
    capture("mobile")
    staff = login("staff5@example.test")
    expect(staff).to_have_url(base + "/waiter")
    person = page.get_by_role("listitem").filter(has_text="staff5@example.test")
    person.get_by_role("button", name="Suspend").click()
    page.get_by_role("dialog").get_by_role("button", name="Suspend").click()
    expect(person.get_by_text("Suspended", exact=True)).to_be_visible()
    person.get_by_role("button", name="Reactivate").click()
    page.get_by_role("dialog").get_by_role("button", name="Reactivate").click()
    expect(person.get_by_text("Active", exact=True)).to_be_visible()
    staff.reload()
    expect(staff).to_have_url(base + "/login")
    staff.close()
    button("Restaurants").click()
    expect(page.get_by_text("5 records")).to_be_visible()
    page.get_by_role("listitem").filter(has_text="River Cafe").get_by_role("button", name="Suspend").click()
    page.get_by_role("dialog").get_by_role("button", name="Cancel").click()
    change("Suspend")
    expect(page.get_by_text("River Cafe suspended.")).to_be_visible()
    change("Reactivate")
    expect(page.get_by_text("River Cafe reactivated.")).to_be_visible()
    button("Security activity").click()
    expect(page.get_by_text("Restaurant suspended", exact=True)).to_be_visible()
    expect(page.get_by_text("Restaurant reactivated", exact=True)).to_be_visible()
    page.set_viewport_size({"width": 1500, "height": 1320})
    capture("activity")
    assert not errors, errors
    print("Role gate, refresh, paging, search, mobile suspension, reactivation and audit passed")


if __name__ == "__main__":
    if not (ROOT / "frontend/dist/index.html").is_file():
        raise SystemExit("Run npm run build in frontend first.")
    folder = os.getenv("ADMIN_PREVIEW_DIR")
    with patch.dict(os.environ, PLATFORM_ADMIN_ACCOUNT=f"3:{OWNER}", ALLOW_RESTAURANT_SIGNUP="false"):
        with server() as (base, env), sync_playwright() as pw:
            add_examples(env)
            browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
            try:
                check(browser, base, env, Path(folder) if folder else None)
            finally:
                browser.close()
