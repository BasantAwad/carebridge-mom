import json
from pathlib import Path

import pytest

from app.thresholds import classify_bp, classify_glucose

V = json.loads((Path(__file__).resolve().parents[2] / "shared" / "threshold_vectors.json").read_text())


@pytest.mark.parametrize("row", V["bp"], ids=lambda r: f"{r['sys']}/{r['dia']}")
def test_bp_vectors(row):
    assert classify_bp(row["sys"], row["dia"]) == row["expect"]


@pytest.mark.parametrize("row", V["glucose"], ids=lambda r: f"{r['mgdl']}-{r['context']}")
def test_glucose_vectors(row):
    assert classify_glucose(row["mgdl"], row["context"]) == row["expect"]
