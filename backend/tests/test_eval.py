import importlib.util
import json
from pathlib import Path

spec = importlib.util.spec_from_file_location("eval_ocr", Path(__file__).resolve().parents[2] / "tools" / "eval_ocr.py")
ev = importlib.util.module_from_spec(spec); spec.loader.exec_module(ev)

L = {"a": {"kind": "BP", "sys": 120, "dia": 80, "pulse": 70}, "b": {"kind": "G", "glucose": 100}, "c": {"kind": "G", "glucose": 90}}


def test_perfect_and_abstain_are_not_errors():
    r = ev.score(L, {"a": {"kind": "BP", "sys": 120, "dia": 80, "pulse": 70}, "b": {"kind": "G", "glucose": 100}})  # c missing = abstained
    assert (r["full_exact_rate"], r["abstain_rate"], r["confident_error_rate"]) == (0.6667, 0.3333, 0.0)


def test_wrong_number_is_confident_error_even_if_partial():
    r = ev.score(L, {"a": {"sys": 120, "dia": 81, "pulse": None}, "b": {"glucose": 100}, "c": {"glucose": 99}})
    assert r["confident_error_rate"] == 0.6667 and r["per_field_exact"]["sys"] == 1.0 and r["per_field_exact"]["dia"] == 0.0


def test_cli_exit_codes(tmp_path):
    lab, pre = tmp_path / "l.json", tmp_path / "p.json"
    lab.write_text(json.dumps(L)); pre.write_text(json.dumps({"c": {"glucose": 1}}))
    assert ev.main([str(lab), str(pre)]) == 1                         # confident mistake fails by default
    assert ev.main([str(lab), str(pre), "--max-confident-error", "0.5"]) == 0
    pre.write_text("{}"); assert ev.main([str(lab), str(pre)]) == 0   # all abstain => no confident errors
    lab.write_text("{}"); assert ev.main([str(lab), str(pre)]) == 2   # no labels = refuse
