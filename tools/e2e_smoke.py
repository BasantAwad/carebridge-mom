"""End-to-end browser smoke test (Playwright + system Chrome). NOT run in CI. See docs/DEPLOY_FREE.md.
Start first: backend on :8000 with CBM_PATIENT_TOKEN=ptok CBM_CAREGIVER_TOKEN=ctok CBM_CORS_ORIGINS=http://localhost:5173,
seed a medication+schedule as caregiver, copy shared/thresholds.default.json into web/, serve web/ on :5173.
Expected 404s for icons are normal until tools/make_icons.py has run."""
import asyncio, json
from playwright.async_api import async_playwright

async def main():
    errs = []
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = await b.new_context(viewport={"width": 390, "height": 800}, locale="ar-EG")
        pg = await ctx.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: m.type == "error" and errs.append(m.text))
        await pg.goto("http://localhost:5173/")
        await pg.evaluate("localStorage.setItem('cbm_url','http://localhost:8000');localStorage.setItem('cbm_token','ptok')")
        await pg.reload(); await pg.wait_for_selector("button.big")
        print("home buttons:", await pg.locator("button.big").count())
        await pg.get_by_text("مواعيد الدوا دلوقتي").click()
        await pg.wait_for_selector(".card")
        print("card:", (await pg.locator(".card h2").first.inner_text()))
        await pg.get_by_role("button", name="خدت الدوا").click()
        await pg.wait_for_timeout(1500)
        print("after taken has done-text:", await pg.get_by_text("انتي خدتي الدوا ده خلاص").count() > 0,
              "| taken buttons left:", await pg.get_by_role("button", name="خدت الدوا").count())
        await pg.get_by_role("button", name="رجوع").click()
        await pg.get_by_text("تسجيل قياس").click()
        await pg.select_option("#kind", "G"); await pg.fill("#glu", "120")
        await pg.get_by_role("button", name="حفظ").click()
        print("glucose w/o context ->", await pg.locator(".msg").inner_text())
        await pg.select_option("#ctx", "FASTING"); await pg.get_by_role("button", name="حفظ").click()
        await pg.wait_for_timeout(300); print("glucose fasting 120 ->", await pg.locator(".msg").inner_text())
        await pg.select_option("#kind", "BP"); await pg.fill("#sys", "190"); await pg.fill("#dia", "100")
        await pg.get_by_role("button", name="حفظ").click(); await pg.wait_for_timeout(1200)
        print("bp 190/100 ->", await pg.locator(".msg").inner_text())
        # caregiver
        await pg.evaluate("localStorage.setItem('cbm_token','ctok');localStorage.removeItem('cbm_role')")
        await pg.reload(); await pg.wait_for_timeout(1500)
        print("caregiver menu:", [await x.inner_text() for x in await pg.locator("button.big").all()])
        await pg.get_by_text("التنبيهات").first.click(); await pg.wait_for_selector(".card")
        print("alert cards:", await pg.locator(".card h2").all_inner_texts())
        await pg.get_by_role("button", name="رجوع").click()
        await pg.get_by_text("ملخص للدكتور").click(); await pg.wait_for_selector("table")
        print("summary rows:", await pg.locator("tr").count())
        print("JS errors:", errs)
        await b.close()
asyncio.run(main())
