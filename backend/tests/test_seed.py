import importlib.util
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

spec = importlib.util.spec_from_file_location("seed", Path(__file__).resolve().parents[2] / "tools" / "seed_medications.py")
seed = importlib.util.module_from_spec(spec); spec.loader.exec_module(seed)
ITEMS = [{"name_en": "COSIMPREL 5/5 MG", "name_ar": "كوسيمبريل", "strength": "5 mg / 5 mg", "generic_ingredient": "BISOPROLOL+PERINDOPRIL"},
         {"name_en": "NERHA D3 4000 IU", "strength": "4000 IU"}]


def test_build_events_is_deterministic_and_validates():
    a, b = seed.build_events(ITEMS), seed.build_events(ITEMS)
    assert a == b and a[0]["event_id"] == "evt-seed-cosimprel-5-5-mg-v1" and a[1]["payload"]["name_ar"] is None
    assert a[1]["payload"]["instructions_ar"] == "—" and "schedule" not in {e["entity"] for e in a}  # never invents timings
    with pytest.raises(SystemExit):
        seed.build_events([{"name_en": "X"}])
    with pytest.raises(SystemExit):
        seed.build_events([ITEMS[0], ITEMS[0]])


def test_non_https_remote_refused():
    with pytest.raises(SystemExit):
        seed.post("http://example.com", "t", [])


def test_seed_through_real_api_is_approved_idempotent_and_unscheduled():
    s = Settings(db_path=":memory:", patient_token="p", caregiver_token="c", scheduler_enabled=False)
    ev = seed.build_events(ITEMS)
    with TestClient(create_app(s)) as client:
        H = {"Authorization": "Bearer c"}
        r1 = client.post("/v1/sync/events", headers=H, json={"events": ev}).json()["results"]
        r2 = client.post("/v1/sync/events", headers=H, json={"events": ev}).json()["results"]
        meds = client.get("/v1/medications", headers=H).json()
        assert len(meds) == 2 and all(m["approval_status"] == "APPROVED" for m in meds)
        assert client.get("/v1/schedules", headers=H).json() == []
        assert len(r1) == len(r2) == 2 and r1 != r2  # second run is recognised as already processed
