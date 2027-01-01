import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.drugsearch import DrugIndex, Unavailable, normalize
from app.main import create_app

HEADER = "commercial_name_en,commercial_name_ar,scientific_name,manufacturer,drug_class,route,price_egp\n"
# Synthetic rows only (no real dataset in the repo). Padded to pass the "suspiciously small" guard.
ROWS = ["COSIMPREL 5/5 MG 15 F.C. TABS.,كوسيمبريل 5/,BISOPROLOL+PERINDOPRIL,SERVIER,HEART,ORAL.SOLID,99.0",
        "BISOCOR 5 MG 30 TABS.,بيزوكور,BISOPROLOL,ACME,HEART,ORAL.SOLID,10.0",
        "DOLCYL 3MG 30 TAB.,دولسيل,GLIMEPIRIDE,MUP,DIABETES,ORAL.SOLID,50.0",
        "AMARYL 3 MG 30 TABS.,أماريل,GLIMEPIRIDE,SANOFI,DIABETES,ORAL.SOLID,60.0",
        "AMARYL 3 MG 30 TABS.,أماريل,GLIMEPIRIDE,SANOFI,DIABETES,ORAL.SOLID,60.0"]
PAD = [f"FILLER {i} MG 10 TABS.,فيلر,FILLERIN{i},X,Y,ORAL.SOLID,1.0" for i in range(1200)]
CSV = (HEADER + "\n".join(ROWS + PAD) + "\n").encode()


def mk(tmp_path, fetch=None, **kw):
    calls = []
    def f(url):
        calls.append(url)
        return (fetch or (lambda u: CSV))(url)
    return DrugIndex("https://example.test/d.csv", str(tmp_path / "d.csv"), fetch=f, **kw), calls


def test_normalize_arabic():
    assert normalize("  أَماريل ") == normalize("اماريل")


def test_search_ranking_and_no_price(tmp_path):
    ix, _ = mk(tmp_path)
    r = ix.search("cosim")
    assert r[0]["name_en"].startswith("COSIMPREL")
    assert "price_egp" not in r[0] and r[0]["name_ar_is_transliteration"] is True
    assert [x["name_en"] for x in ix.search("bisoprolol")][:1] == ["BISOCOR 5 MG 30 TABS."]  # ingredient prefix match
    assert ix.search("a") == []  # too short
    assert ix.search("اماريل")[0]["name_en"].startswith("AMARYL")


def test_alternatives_same_ingredient_dedup_and_exclude(tmp_path):
    ix, _ = mk(tmp_path)
    alts = ix.alternatives("GLIMEPIRIDE", exclude_name="DOLCYL 3MG 30 TAB.")
    assert [a["name_en"] for a in alts] == ["AMARYL 3 MG 30 TABS."]  # duplicate row collapsed, excluded one gone
    assert ix.alternatives("") == []


def test_strength_parsing_and_alternative_strength_filter(tmp_path):
    from app.drugsearch import strength_of
    assert strength_of("AMARYL 3 MG 30 TABS.") == "3mg" and strength_of("COSIMPREL 5/5 MG 15 F.C. TABS.") == "5/5mg"
    assert strength_of("COLCHICINE 500 MCG 100 TABS.") == "500mcg" and strength_of("COPAD 4000 I.U. 30 CAPS.") == "4000iu" and strength_of("NO STRENGTH") is None
    rows = ["AMARYL 1 MG 30 TABS.,أماريل,GLIMEPIRIDE,SANOFI,D,ORAL.SOLID,1", "AMARYL 3 MG 30 TABS.,أماريل,GLIMEPIRIDE,SANOFI,D,ORAL.SOLID,1",
            "GLIMADEL 3MG 30 TABS.,جليماديل,GLIMEPIRIDE,DELTA,D,ORAL.SOLID,1", "DOLCYL 3MG 30 TAB.,دولسيل,GLIMEPIRIDE,MUP,D,ORAL.SOLID,1"]
    csv_ = (HEADER + "\n".join(rows + PAD) + "\n").encode()
    ix, _ = mk(tmp_path, fetch=lambda u: csv_)
    names = [a["name_en"] for a in ix.alternatives("GLIMEPIRIDE", exclude_name="DOLCYL 3MG 30 TAB.")]
    assert sorted(names) == ["AMARYL 3 MG 30 TABS.", "GLIMADEL 3MG 30 TABS."]  # the 1 mg brand must NOT appear


def test_cache_used_then_stale_fallback_when_offline(tmp_path):
    ix, calls = mk(tmp_path)
    ix.search("dolcyl"); assert len(calls) == 1
    ix2, calls2 = mk(tmp_path)  # fresh cache file present: no download
    ix2.search("dolcyl"); assert calls2 == []
    def boom(u): raise OSError("offline")
    t = [0.0]
    ix3, calls3 = mk(tmp_path, fetch=boom, max_age_days=0.0001, clock=lambda: t[0] + 10_000_000)
    assert ix3.search("dolcyl")  # cache is stale, download fails -> stale cache still serves


def test_no_cache_and_offline_is_unavailable(tmp_path):
    def boom(u): raise OSError("offline")
    ix, _ = mk(tmp_path, fetch=boom)
    with pytest.raises(Unavailable):
        ix.search("dolcyl")


def test_bad_dataset_is_rejected_and_cache_not_poisoned(tmp_path):
    ix, _ = mk(tmp_path, fetch=lambda u: b"a,b\n1,2\n")
    with pytest.raises(Unavailable):
        ix.search("dolcyl")
    assert not (tmp_path / "d.csv").exists()


def test_non_https_refused(tmp_path):
    from app.drugsearch import _http_fetch
    with pytest.raises(Unavailable):
        _http_fetch("http://example.test/x.csv")


def test_endpoints_auth_and_503(tmp_path):
    s = Settings(db_path=":memory:", patient_token="p", caregiver_token="c", scheduler_enabled=False)
    with TestClient(create_app(s)) as client:
        assert client.get("/v1/drugs/search?q=dolcyl").status_code == 401
        ix, _ = mk(tmp_path)
        client.app.state.drugs = ix
        r = client.get("/v1/drugs/search?q=dolcyl", headers={"Authorization": "Bearer p"})  # patient may search
        assert r.status_code == 200 and r.json()["results"][0]["name_en"].startswith("DOLCYL")
        a = client.get("/v1/drugs/alternatives?scientific_name=GLIMEPIRIDE&exclude=DOLCYL%203MG%2030%20TAB.", headers={"Authorization": "Bearer c"})
        assert a.status_code == 200 and a.json()["results"]
        def boom(u): raise OSError("offline")
        client.app.state.drugs = mk(tmp_path / "none", fetch=boom)[0]
        assert client.get("/v1/drugs/search?q=dolcyl", headers={"Authorization": "Bearer p"}).status_code == 503
