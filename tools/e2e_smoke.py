"""End-to-end browser smoke test (Playwright + system Chrome) that also writes screenshots to /tmp/cbm-shots/. NOT run in CI.
Start first: backend on :8000 with CBM_PATIENT_TOKEN=ptok CBM_CAREGIVER_TOKEN=ctok CBM_CORS_ORIGINS=http://localhost:5173,
seed one medication + one 08:00 schedule as caregiver, copy shared/thresholds.default.json and shared/drug_catalog.seed.json
(as drug_catalog.json) into web/, serve web/ on :5173. Expected 404s for icon PNGs are normal until tools/make_icons.py has run."""
import asyncio
from pathlib import Path
from playwright.async_api import async_playwright

SHOTS = Path("/tmp/cbm-shots"); SHOTS.mkdir(exist_ok=True)


async def quiet_alarm(pg):
    """The dose alarm rings whenever a dose is due and unlogged (ADR-008). Quiet it so a run that happens to fall
    inside the ring window is not blocked by a full-screen layer."""
    if await pg.locator(".alarm button.ghost").count():
        await pg.locator(".alarm button.ghost").click()
        await pg.wait_for_timeout(300)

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
        await pg.reload(); await pg.wait_for_selector("button.tile"); await quiet_alarm(pg)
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
        await pg.get_by_role("button", name="حفظ").click(); await pg.wait_for_timeout(300)
        print("critical asks confirmation first:", await pg.locator(".msg").inner_text()); await shot("07a-confirm")
        await pg.get_by_role("button", name="لأ، هقيس تاني").click()
        print("measure-again clears:", repr(await pg.locator(".msg").inner_text()))
        await pg.get_by_role("button", name="حفظ").click(); await pg.get_by_role("button", name="أيوه، الرقم صح").click(); await pg.wait_for_timeout(1200)
        print("bp 190/100 ->", await pg.locator(".msg").inner_text(), "| toast:", await pg.locator("#toast.show").count()); await shot("07-reading")
        # all three text sizes: no horizontal overflow on home and appearance
        await pg.get_by_role("button", name="رجوع").click(); await pg.wait_for_selector("button.tile"); await quiet_alarm(pg)
        for size, label in (("normal", "عادي"), ("large", "كبير"), ("xlarge", "كبير جدًا")):
            await pg.get_by_role("button", name="المظهر").click(); await pg.get_by_role("button", name=label, exact=True).click(); await pg.wait_for_timeout(200)
            ov_a = await pg.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth")
            await pg.get_by_role("button", name="رجوع").click(); await pg.wait_for_selector("button.tile"); await quiet_alarm(pg); await pg.wait_for_timeout(200)
            ov_h = await pg.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth")
            await shot(f"09-home-{size}"); print(f"no overflow @{size}: appearance={ov_a} home={ov_h}")
        # a rejected record (inject; the client blocks implausible values before sending) -> link -> reason in Arabic -> clear
        await pg.evaluate("""() => new Promise(r => { const q = indexedDB.open('carebridge'); q.onsuccess = () => { const d = q.result; const t = d.transaction('rejected','readwrite');
          t.objectStore('rejected').put({id:'x1', entity:'health_measurement', reason:'rejected:out_of_physiological_range'}); t.oncomplete = r; }; })""")
        await pg.reload(); await pg.wait_for_selector("button.tile"); await quiet_alarm(pg)
        await pg.locator("button.link.warn").click(); await pg.wait_for_selector(".card")
        print("rejected reason:", await pg.locator(".card .warn").first.inner_text()); await shot("10-rejected")
        await pg.get_by_role("button", name="مسح").click(); await pg.wait_for_timeout(300)
        print("rejected cleared:", await pg.get_by_text("مفيش حاجة").count() > 0)
        await pg.evaluate("localStorage.setItem('cbm_token','ctok');localStorage.removeItem('cbm_role')")
        await pg.reload(); await pg.wait_for_timeout(1500); await shot("08-caregiver")
        print("caregiver tiles:", [await x.inner_text() for x in await pg.locator("button.tile").all()])
        await pg.get_by_text("التنبيهات").first.click(); await pg.wait_for_selector(".card")
        print("alert cards:", await pg.locator(".card h2").all_inner_texts())
        await pg.get_by_role("button", name="رجوع").click()
        await pg.get_by_text("ملخص للدكتور").click(); await pg.wait_for_selector("table")
        print("summary rows:", await pg.locator("tr").count(), "| charts:", await pg.locator("svg.chart").count(), "| bars:", await pg.locator(".bar-row").count()); await shot("11-summary")
        await pg.get_by_role("button", name="٧ يوم").click() if await pg.get_by_role("button", name="٧ يوم").count() else await pg.get_by_role("button", name="7 يوم").click()
        await pg.wait_for_selector("svg.chart"); print("range switch ok; note arabic:", await pg.get_by_text("مقارنة تقريبية").count() > 0)
        await pg.get_by_role("button", name="رجوع").click()
        await pg.get_by_text("الأدوية والمواعيد").click(); await pg.wait_for_selector(".card")
        await pg.get_by_role("button", name="تعديل الميعاد").first.click(); await pg.wait_for_selector("input[type=time]")
        await pg.get_by_role("button", name="الجمعة").click(); await shot("12-edit-schedule")
        await pg.get_by_role("button", name="حفظ").click(); await pg.wait_for_selector(".card")
        print("schedule saved, back on meds:", await pg.locator(".card").count() > 0)
        # online lookup: type a brand, pick the server suggestion, save, then "same ingredient" list (first use downloads the dataset: allow time)
        await pg.get_by_role("button", name="إضافة دواء جديد").click(); await pg.wait_for_selector("input#n")
        await pg.fill("input#n", "dolcyl"); await pg.wait_for_selector(".sugg button", timeout=60000)
        print("suggestions:", (await pg.locator(".sugg button").all_inner_texts())[:3]); await shot("14-lookup")
        await pg.locator(".sugg button", has_text="DOLCYL 3MG").first.click()
        await pg.fill("input#s", "3 mg"); await pg.get_by_role("button", name="حفظ").click(); await pg.wait_for_selector(".card")
        await pg.get_by_role("button", name="نفس المادة الفعالة").last.click(); await pg.wait_for_selector(".warn")
        alts = await pg.locator(".card h2").all_inner_texts()
        print("alternatives:", alts[:4], "| all 3mg:", all("3" in a for a in alts)); await shot("15-alternatives")
        await pg.get_by_role("button", name="رجوع").click(); await pg.wait_for_selector(".card")  # back to meds list
        await pg.get_by_role("button", name="رجوع").click(); await pg.wait_for_selector("button.tile"); await quiet_alarm(pg)
        await pg.get_by_role("button", name="حالة التطبيق").click(); await pg.wait_for_selector("table")
        print("diagnostics:", (await pg.locator("table").inner_text()).replace("\n", " ").replace("\t", ": ")); await shot("13-diagnostics")
        print("JS errors (non-404):", errs)
        await b.close()
asyncio.run(main())
