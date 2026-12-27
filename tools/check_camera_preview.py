"""Offline Chromium regression check for the built Cameras page. See docs/cameras.md."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

DIST = Path(__file__).resolve().parents[1] / "frontend" / "dist"
ORIGIN = "http://127.0.0.1:8765"


def check(page):
    station = dict(
        configured=True, online=True, active="test", revision="1",
        status="preview", mode="preview", tables=["T01"], counts={}, jpeg=None,
        sources=[dict(key="demo", kind="video", label="Demo")],
        cameras=[dict(id="test", name="Demo", source="demo", kind="video",
                      mapping=dict(zones={}, frame_size=[640, 360]))],
    )
    replies = {
        "/api/health": dict(ok=True, auth_enabled=False),
        "/api/me": dict(username="manager", role="manager"),
        "/api/cameras": station,
        "/api/tables": dict(tables=[], queue_count=0),
        "/api/layout": dict(width=800, height=480, tables=[], door=dict(x=0, y=0)),
        "/api/alerts": [],
    }

    def serve(route):
        if not route.request.url.startswith(ORIGIN + "/"):
            return route.abort()
        path = urlsplit(route.request.url).path
        if path.startswith("/api/"):
            return route.fulfill(json=replies.get(path, {}))
        asset = (DIST / path.lstrip("/")).resolve()
        if DIST not in asset.parents or not asset.is_file():
            asset = DIST / "index.html"
        route.fulfill(path=asset)

    page.route("**/*", serve)
    page.add_init_script(r"""
        const fetchApi = window.fetch;
        window.fetch = async (url, options) => {
            if (!String(url).endsWith("/preview")) return fetchApi(url, options);
            return new Response(new ReadableStream({
                start(controller) {
                    window.feed = controller;
                    options.signal.addEventListener("abort", () => controller.error("aborted"));
                }
            }));
        };
        const source = document.createElement("canvas");
        source.width = 640;
        source.height = 360;
        window.jpeg = color => {
            const ctx = source.getContext("2d");
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, source.width, source.height);
            return source.toDataURL("image/jpeg").split(",")[1];
        };
        window.send = text => feed.enqueue(new TextEncoder().encode(text));
        window.channel = index => document.querySelector('canvas[aria-label="Demo preview"]')
            ?.getContext("2d").getImageData(10, 10, 1, 1).data[index] || 0;
    """)
    page.goto(ORIGIN + "/cameras")
    page.wait_for_function("!!window.feed")
    preview = page.get_by_role("img", name="Demo preview")
    page.evaluate(r"send(jpeg('lime') + '\n')")
    page.wait_for_function("channel(1) > 235")
    green = preview.screenshot()

    # The next frame has JPEG markers but no decodable pixels.
    page.evaluate(r"send('/9j/AAAA/9k=\n')")
    page.wait_for_timeout(200)
    assert preview.screenshot() == green, "A bad JPEG replaced the good frame"

    # Stream chunks can split a JPEG or combine several lines.
    page.evaluate(r"""() => {
        const frame = jpeg('blue');
        send(jpeg('red') + '\n' + frame.slice(0, 50));
        send(frame.slice(50) + '\n');
    }""")
    page.wait_for_function("channel(2) > 235")
    assert preview.screenshot() != green, "Playback did not resume"

    # Fall back to snapshots, then expire the picture when both sources stall.
    station["jpeg"] = page.evaluate("jpeg('lime')")
    page.evaluate("feed.close()")
    page.wait_for_function("channel(1) > 235")
    assert preview.screenshot() == green, "Snapshot fallback did not render"
    station["jpeg"] = None
    preview.wait_for(state="hidden", timeout=6500)
    assert not page.get_by_role("button", name="Map zones").is_visible()


if __name__ == "__main__":
    if not (DIST / "index.html").is_file():
        raise SystemExit("Run npm run build in frontend first.")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        try:
            tab = browser.new_page(service_workers="block")
            tab.set_default_timeout(8000)
            check(tab)
            print("Camera preview passed invalid frame, recovery, fallback and expiry checks.")
        finally:
            browser.close()
