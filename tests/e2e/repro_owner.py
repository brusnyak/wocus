#!/usr/bin/env python3
"""Owner-flow reproduction / regression suite for Wocus (Playwright).

Run via the webapp-testing helper so the dev server lifecycle is managed:
  python3 ~/.config/opencode/skills/webapp-testing/scripts/with_server.py \
    --server "npm run dev" --port 5173 -- python3 tests/e2e/repro_owner.py

Exits non-zero if any owner flow fails. Screenshots land in tests/e2e/shots/.
"""
import base64
import glob
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
SHOTS = ROOT / "tests" / "e2e" / "shots"
SHOTS.mkdir(parents=True, exist_ok=True)
BASE = "http://localhost:5173"

CHROME = sorted(glob.glob(
    "/Users/yegor/Library/Caches/ms-playwright/chromium-*/chrome-mac-arm64/"
    "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"))[0]

results = []


def check(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}")


def paste(page, flavors: dict, files=None):
    """Dispatch a real paste event with the given clipboard flavors."""
    page.evaluate(
        """async ({flavors, files}) => {
          const editor = document.querySelector('.ProseMirror');
          const dt = new DataTransfer();
          for (const [type, data] of Object.entries(flavors)) dt.setData(type, data);
          if (files) {
            for (const f of files) {
              const file = new File([Uint8Array.from(atob(f.data), c => c.charCodeAt(0))], f.name, {type: f.type});
              dt.items.add(file);
            }
          }
          const ev = new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData: dt});
          editor.dispatchEvent(ev);
        }""",
        {"flavors": flavors, "files": files},
    )
    page.wait_for_timeout(400)


def clear_editor(page):
    page.locator(".ProseMirror").click()
    page.keyboard.press("ControlOrMeta+A")
    page.keyboard.press("Backspace")
    page.wait_for_timeout(200)


def table_stats(page):
    return page.evaluate(
        """() => {
          const tables = document.querySelectorAll('.ProseMirror table');
          if (!tables.length) return {tables: 0, rows: 0, cells: 0};
          const t = tables[tables.length - 1];
          return {
            tables: tables.length,
            rows: t.querySelectorAll('tr').length,
            cells: t.querySelectorAll('td, th').length,
            headers: t.querySelectorAll('th').length,
          };
        }"""
    )


# 1x1 transparent PNG
PNG = base64.b64encode(base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII="
)).decode()


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=CHROME)
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))

        page.goto(BASE)
        page.wait_for_load_state("networkidle")
        page.wait_for_selector(".ProseMirror", timeout=15000)
        page.screenshot(path=str(SHOTS / "00-initial.png"))
        page.locator(".ProseMirror").click()

        # --- readable layout: column centered, font size baseline ---
        layout = page.evaluate("""() => {
          const ed = document.querySelector('.ProseMirror');
          const r = ed.getBoundingClientRect();
          const cs = getComputedStyle(ed);
          return {centerOffset: Math.abs((r.left + r.width / 2) - window.innerWidth / 2),
                  fontSize: parseFloat(cs.fontSize)};
        }""")
        check("layout: editor column roughly centered", layout["centerOffset"] < 220,
              f"offset={layout['centerOffset']:.0f}px")
        check("layout: default font >= 18px (eyes-on readability)", layout["fontSize"] >= 18,
              f"fontSize={layout['fontSize']}px")

        # --- font size control: A+ increases, persists across reload ---
        page.mouse.move(640, 10)
        page.wait_for_timeout(600)
        a_plus = page.locator('button[title="Increase font size"]')
        if a_plus.count() > 0:
            a_plus.first.click()
            page.wait_for_timeout(300)
            after = page.evaluate(
                "() => parseFloat(getComputedStyle(document.querySelector('.ProseMirror')).fontSize)")
            check("A+ increases editor font size", after > layout["fontSize"],
                  f"{layout['fontSize']}px -> {after}px")
            page.screenshot(path=str(SHOTS / "00b-font-bigger.png"))
            page.reload()
            page.wait_for_load_state("networkidle")
            page.wait_for_selector(".ProseMirror", timeout=15000)
            page.locator(".ProseMirror").click()
            persisted = page.evaluate(
                "() => parseFloat(getComputedStyle(document.querySelector('.ProseMirror')).fontSize)")
            check("font size persists across reload", persisted > layout["fontSize"],
                  f"after reload={persisted}px")
            # reset to default for later checks
            page.mouse.move(640, 10)
            page.wait_for_timeout(500)
            page.locator('button[title="Decrease font size"]').first.click()
            page.wait_for_timeout(200)
        else:
            check("A+ font-size button present in toolbar", False, "button not found")

        # --- paste: markdown table (plain text only, owner's screenshot case) ---
        md = "| When | Do |\n| --- | --- |\n| Now | Exam first |\n| March | Decide |\n"
        paste(page, {"text/plain": md})
        st = table_stats(page)
        page.screenshot(path=str(SHOTS / "01-paste-markdown.png"))
        check("paste markdown table -> real table node", st["tables"] >= 1 and st["rows"] >= 3,
              str(st))
        has_literal_pipe = page.evaluate(
            "() => document.querySelector('.ProseMirror').textContent.includes('| When |')")
        check("paste markdown: no literal pipe text left", not has_literal_pipe)

        # --- paste: TSV (Excel plain-text copy) ---
        clear_editor(page)
        paste(page, {"text/plain": "Name\tScore\nAnn\t9\nBob\t7\n"})
        st = table_stats(page)
        page.screenshot(path=str(SHOTS / "02-paste-tsv.png"))
        check("paste TSV -> real table node", st["tables"] >= 1 and st["rows"] >= 3, str(st))

        # --- paste: HTML table (Excel/Sheets rich copy) ---
        clear_editor(page)
        paste(page, {"text/html": "<table><thead><tr><th>H1</th><th>H2</th></tr></thead>"
                                  "<tbody><tr><td>A</td><td>B</td></tr></tbody></table>"})
        st = table_stats(page)
        page.screenshot(path=str(SHOTS / "03-paste-html.png"))
        check("paste HTML table -> real table node", st["tables"] >= 1 and st["rows"] == 2, str(st))
        check("paste HTML: header row th cells", st.get("headers", 0) >= 2, str(st))

        # --- paste: plain paragraphs stay paragraphs ---
        clear_editor(page)
        paste(page, {"text/plain": "hello world\nsecond line\n"})
        st = table_stats(page)
        check("paste plain text: no phantom table", st["tables"] == 0, str(st))

        # --- paste: GFM table WITHOUT leading pipes, embedded in a big doc ---
        clear_editor(page)
        gfm = ("Roadmap intro paragraph here.\n\n"
               "When | Do\n"
               "--- | ---\n"
               "Now to 10 Jan | Exam first. No new skills, hooks, plugins or rewrites; fix only what blocks you.\n"
               "11 to 26 Jan | PSS points review and exam, then DK2.\n\n"
               "Closing paragraph after the table.\n")
        paste(page, {"text/plain": gfm})
        st = table_stats(page)
        page.screenshot(path=str(SHOTS / "02b-paste-gfm-mixed.png"))
        check("paste GFM (no leading pipes) in mixed doc -> table", st["tables"] >= 1 and st["rows"] >= 3, str(st))
        mixed_ok = page.evaluate(
            "() => { const t = document.querySelector('.ProseMirror').textContent; "
            "return t.includes('Roadmap intro') && t.includes('Closing paragraph'); }")
        check("paste mixed doc: surrounding paragraphs preserved", mixed_ok)

        # --- paste: unicode box-drawing table (owner screenshot) ---
        clear_editor(page)
        box = ("┌──────────────┬────────────────────────────────────────┐\n"
               "│ When         │ Do                                     │\n"
               "├──────────────┼────────────────────────────────────────┤\n"
               "│ Now to 10 Jan│ Exam first. No new skills or rewrites. │\n"
               "│ 11 to 26 Jan │ PSS points review and exam, then DK2.  │\n"
               "└──────────────┴────────────────────────────────────────┘\n")
        paste(page, {"text/plain": box})
        st = table_stats(page)
        page.screenshot(path=str(SHOTS / "02c-paste-boxdrawing.png"))
        check("paste box-drawing table -> real table node", st["tables"] >= 1 and st["rows"] >= 3, str(st))
        box_ok = page.evaluate(
            "() => document.querySelector('.ProseMirror').textContent.includes('Exam first') "
            "&& !document.querySelector('.ProseMirror').textContent.includes('┌')")
        check("box-drawing: cell text kept, border chars gone", box_ok)

        # --- paste: mixed HTML document (para + table + para) ---
        clear_editor(page)
        paste(page, {"text/html": "<html><body><p>Intro para text</p>"
                                  "<table><tr><th>H1</th><th>H2</th></tr><tr><td>A</td><td>B</td></tr></table>"
                                  "<p>Outro para text</p></body></html>"})
        st = table_stats(page)
        page.screenshot(path=str(SHOTS / "02d-paste-html-mixed.png"))
        html_mixed_ok = page.evaluate(
            "() => { const t = document.querySelector('.ProseMirror').textContent; "
            "return t.includes('Intro para') && t.includes('Outro para'); }")
        check("paste mixed HTML: table present", st["tables"] >= 1 and st["rows"] == 2, str(st))
        check("paste mixed HTML: surrounding paras preserved", html_mixed_ok)

        # --- slash /table grid picker -> arbitrary size ---
        clear_editor(page)
        page.keyboard.press("/")  # keydown path (type() bypasses PM handleKeyDown)
        page.wait_for_timeout(400)
        page.screenshot(path=str(SHOTS / "04-slash-menu.png"))
        menu_items = page.locator("#slash-menu .slash-item").count()
        check("slash menu opens", menu_items > 0, f"items={menu_items}")
        try:
            page.locator("#slash-menu .slash-item", has_text="Table").first.click(timeout=5000)
        except Exception as e:
            check("slash Table item clickable", False, str(e)[:120])
            browser.close()
            failed = [r for r in results if not r[1]]
            print(f"\n=== {len(results) - len(failed)} passed, {len(failed)} failed (aborted at slash) ===")
            return 1
        page.screenshot(path=str(SHOTS / "05-table-grid.png"))
        check("table grid picker opens", page.locator("#table-grid").count() == 1)
        # hover/click 3 rows x 2 cols (grid cells are divs in order)
        cells = page.locator("#table-grid > div:nth-child(3) > div")
        cells.nth(2 * 10 + 1).click()  # row 3, col 2
        page.wait_for_timeout(400)
        st = table_stats(page)
        page.screenshot(path=str(SHOTS / "06-table-inserted.png"))
        check("/table grid inserts 3x2 (not hardcoded)", st["rows"] == 3 and st["cells"] == 6, str(st))

        # --- Enter in last cell creates a new row; Tab in last cell too ---
        page.locator(".ProseMirror table tr:last-child td:last-child").click()
        page.wait_for_timeout(300)
        page.keyboard.press("End")
        page.wait_for_timeout(200)
        page.keyboard.press("Enter")
        page.wait_for_timeout(400)
        st = table_stats(page)
        page.screenshot(path=str(SHOTS / "07-enter-new-row.png"))
        check("Enter in last cell -> new row", st["rows"] == 4, str(st))

        page.locator(".ProseMirror table tr:last-child td:last-child").click()
        page.wait_for_timeout(300)
        page.keyboard.press("Tab")
        page.wait_for_timeout(400)
        st = table_stats(page)
        check("Tab in last cell -> new row", st["rows"] == 5, str(st))

        # --- table toolbar: click cell, add row below ---
        clear_editor(page)
        paste(page, {"text/html": "<table><tr><td>A</td><td>B</td></tr>"
                                  "<tr><td>C</td><td>D</td></tr></table>"})
        page.locator(".ProseMirror table tr:first-child td:first-child").click()
        page.wait_for_timeout(500)
        page.screenshot(path=str(SHOTS / "08-table-toolbar.png"))
        toolbar = page.locator(".table-toolbar")
        check("cell toolbar appears on click", toolbar.count() == 1)
        if toolbar.count() == 1:
            toolbar.locator("button", has_text="↓ Row").click()
            page.wait_for_timeout(400)
            st = table_stats(page)
            check("toolbar add-row-below works", st["rows"] == 3, str(st))

        # --- image paste -> preview + Open + Download ---
        clear_editor(page)
        paste(page, {}, files=[{"name": "dot.png", "type": "image/png", "data": PNG}])
        page.wait_for_timeout(800)
        page.screenshot(path=str(SHOTS / "09-image-pasted.png"))
        img_count = page.locator(".ProseMirror img").count()
        check("image paste shows preview img", img_count >= 1, f"imgs={img_count}")

        opened = {"popup": False}
        def on_popup(pg):
            opened["popup"] = True
        page.on("popup", on_popup)
        open_btn = page.locator(".wocus-file-card button", has_text="Open image")
        if open_btn.count() == 0:
            open_btn = page.locator(".wocus-file-card button", has_text="Open")
        if open_btn.count() > 0:
            open_btn.first.click()
            page.wait_for_timeout(800)
        page.screenshot(path=str(SHOTS / "10-image-open.png"))
        check("Open image shows in-app lightbox (not a new tab/download)",
              page.locator(".wocus-lightbox").count() == 1 and not opened["popup"])
        if page.locator(".wocus-lightbox").count() == 1:
            page.keyboard.press("Escape")
            page.wait_for_timeout(400)
            check("lightbox closes on Escape", page.locator(".wocus-lightbox").count() == 0)

        dl_btn = page.locator(".wocus-file-card button", has_text="Download")
        downloaded = {}
        if dl_btn.count() > 0:
            with page.expect_download(timeout=8000) as dl:
                dl_btn.first.click()
            d = dl.value
            downloaded["name"] = d.suggested_filename
            path = str(SHOTS / "downloaded-dot.png")
            d.save_as(path)
            downloaded["size"] = Path(path).stat().st_size
        check("Download saves the image file",
              downloaded.get("name", "").endswith(".png") and downloaded.get("size", 0) > 0,
              str(downloaded))
        page.screenshot(path=str(SHOTS / "11-image-download.png"))

        # --- persistence: reload keeps content ---
        page.keyboard.type("persist-check-123")
        page.wait_for_timeout(1200)  # autosave 400ms + save
        page.reload()
        page.wait_for_load_state("networkidle")
        page.wait_for_selector(".ProseMirror", timeout=15000)
        try:
            page.wait_for_function(
                "() => document.querySelector('.ProseMirror')?.textContent.includes('persist-check-123')",
                timeout=10000)
            kept = True
        except Exception:
            kept = False
        check("content persists across reload", kept)

        card_after = page.locator(".wocus-file-card").count()
        check("image card survives typing + reload (not replaced by keystrokes)",
              card_after >= 1, f"cards={card_after}")

        page.screenshot(path=str(SHOTS / "12-after-reload.png"))
        check("console: no page errors", len(errors) == 0, "; ".join(errors[:3]))

        browser.close()

    failed = [r for r in results if not r[1]]
    print(f"\n=== {len(results) - len(failed)} passed, {len(failed)} failed ===")
    for name, _, detail in failed:
        print(f"  FAIL {name} {detail}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
