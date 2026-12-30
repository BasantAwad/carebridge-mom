"""End-to-end browser smoke test (Playwright + system Chrome) that also writes screenshots to /tmp/cbm-shots/. NOT run in CI.
Start first: backend on :8000 with CBM_PATIENT_TOKEN=ptok CBM_CAREGIVER_TOKEN=ctok CBM_CORS_ORIGINS=http://localhost:5173,
seed one medication + one 08:00 schedule as caregiver, copy shared/thresholds.default.json and shared/drug_catalog.seed.json
(as drug_catalog.json) into web/, serve web/ on :5173. Expected 404s for icon PNGs are normal until tools/make_icons.py has run."""
import asyncio
from pathlib import Path
from playwright.async_api import async_playwright

SHOTS = Path("/tmp/cbm-shots"); SHOTS.mkdir(exist_ok=True)

async def main():
    errs = []
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = await b.new_context(viewport={"width": 390, "height": 844}, locale="ar-EG", timezone_id="Africa/Cairo")
        pg = await ctx.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: m.type == "error" and "404" not in m.text and errs.append(m.text))
        shot = lambda n: pg.screenshot(path=str(SHOTS / f"{n}.png"), full_page=True)
        await pg.goto("http://localhost:5173/")
        await pg.evaluate("localStorage.setItem('cbm_url','http://localhost:8000');localStorage.setItem('cbm_token','ptok')")
        await pg.reload(); await pg.wait_for_selector("button.tile")
        print("home tiles:", await pg.locator("button.tile").count()); await shot("01-home-light")
        await pg.get_by_text("مواعيد الدوا دلوقتي").first.click(); await pg.wait_for_selector(".card"); await shot("02-due")
        print("card:", await pg.locator(".card h2").first.inner_text())
        await pg.get_by_role("button", name="خدت الدوا").click(); await pg.wait_for_timeout(1500)
        print("after taken done-text:", await pg.get_by_text("انتي خدتي الدوا ده خلاص").count() > 0,
              "| taken buttons left:", await pg.get_by_role("button", name="خدت الدوا").count())
        await pg.get_by_role("button", name="رجوع").click(); await pg.wait_for_timeout(700)
        print("celebration shown:", await pg.get_by_text("ما شاء الله").count() > 0); await shot("03-home-celebration")
        await pg.get_by_role("button", name="المظهر").click(); await pg.wait_for_timeout(300); await shot("04-appearance")
        await pg.get_by_role("button", name="داكن").click(); await pg.get_by_role("button", name="كبير جدًا").click()
        await pg.get_by_role("button", name="بنفسجي").click(); await pg.wait_for_timeout(300); await shot("05-appearance-dark-xl")
        print("theme persisted:", await pg.evaluate("localStorage.getItem('cbm_ui')"))
        await pg.get_by_role("button", name="رجوع").click(); await pg.wait_for_timeout(500); await shot("06-home-dark-xl")
        sw = await pg.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth")
        print("no horizontal scroll at xlarge:", sw)
        await pg.get_by_text("تسجيل قياس").first.click()
        await pg.select_option("#kind", "G"); await pg.fill("#glu", "120")
        await pg.get_by_role("button", name="حفظ").click()
        print("glucose w/o context ->", await pg.locator(".msg").inner_text())
        await pg.select_option("#ctx", "FASTING"); await pg.get_by_role("button", name="حفظ").click()
        await pg.wait_for_timeout(300); print("glucose fasting 120 ->", await pg.locator(".msg").inner_text())
        await pg.select_option("#kind", "BP"); await pg.fill("#sys", "190"); await pg.fill("#dia", "100")
        await pg.get_by_role("button", name="حفظ").click(); await pg.wait_for_timeout(1200)
        print("bp 190/100 ->", await pg.locator(".msg").inner_text()); await shot("07-reading")
        await pg.evaluate("localStorage.setItem('cbm_token','ctok');localStorage.removeItem('cbm_role')")
        await pg.reload(); await pg.wait_for_timeout(1500); await shot("08-caregiver")
        print("caregiver menu:", [await x.inner_text() for x in await pg.locator("button.big").all()])
        await pg.get_by_text("التنبيهات").first.click(); await pg.wait_for_selector(".card")
        print("alert cards:", await pg.locator(".card h2").all_inner_texts())
        await pg.get_by_role("button", name="رجوع").click()
        await pg.get_by_text("ملخص للدكتور").click(); await pg.wait_for_selector("table")
        print("summary rows:", await pg.locator("tr").count())
        print("JS errors (non-404):", errs)
        await b.close()
asyncio.run(main())
