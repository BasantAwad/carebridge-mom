"""P3-0 evaluation harness for any future meter-display reader (OCR/vision). It contains NO model; it only SCORES one.
Why first: SAFETY.md says no reading may be auto-trusted until measured on the family's own photos. A confident wrong number is
worse than an abstention, so that is reported separately and can fail the run.

Labels (you, by hand, from real photos) and predictions (from whatever engine) use the same shape, keyed by file name:
  {"img_001.jpg": {"kind": "BP", "sys": 128, "dia": 82, "pulse": 71}, "img_002.jpg": {"kind": "G", "glucose": 104}}
A prediction field of null (or a missing file) = the engine ABSTAINED. See docs/eval/labels.template.json.

Usage: python tools/eval_ocr.py labels.json predictions.json [--max-confident-error 0.0]
Exit code 1 if the confident-error rate exceeds the limit (default 0 => any confident mistake fails).
"""
import argparse
import json
import sys

FIELDS = {"BP": ("sys", "dia", "pulse"), "G": ("glucose",)}


def score(labels: dict, preds: dict) -> dict:
    n = len(labels)
    per = {f: {"n": 0, "exact": 0} for fs in FIELDS.values() for f in fs}
    full_exact = abstained = confident_wrong = 0
    for name, truth in labels.items():
        fields = FIELDS[truth["kind"]]  # KeyError on an unknown kind is deliberate: bad labels must not pass silently
        p = preds.get(name) or {}
        vals = [p.get(f) for f in fields]
        # A label may leave a field out (a monitor's pulse, when the screen did not show one). That field is not
        # scored for that photo rather than crashing the run: a missing ground truth is not a wrong answer, and a
        # harness that dies on it hides every number behind it.
        for f, v in zip(fields, vals):
            if f not in truth:
                continue
            per[f]["n"] += 1
            per[f]["exact"] += v is not None and v == truth[f]
        if p.get("kind") not in (None, truth["kind"]) and any(v is not None for v in vals):
            confident_wrong += 1
        elif all(v is None for v in vals):
            abstained += 1
        elif all(v == truth.get(f) for f, v in zip(fields, vals)):
            full_exact += 1
        else:
            confident_wrong += 1  # answered, and at least one number is wrong (partial answers count as answers)
    r = lambda a, b: round(a / b, 4) if b else None
    return {"n": n, "full_exact_rate": r(full_exact, n), "abstain_rate": r(abstained, n), "confident_error_rate": r(confident_wrong, n),
            "per_field_exact": {f: r(v["exact"], v["n"]) for f, v in per.items() if v["n"]}}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("labels"); ap.add_argument("predictions")
    ap.add_argument("--max-confident-error", type=float, default=0.0)
    a = ap.parse_args(argv)
    labels, preds = (json.load(open(x, encoding="utf8")) for x in (a.labels, a.predictions))
    # A labels file carries its own notes under keys starting with "_" ("_comment": how the values were read, who read
    # them, and that they are a real person's data). Those are notes, not photos, and scoring them crashes the run.
    labels = {k: v for k, v in labels.items() if not k.startswith("_")}
    if not labels:
        print("no labels: nothing to evaluate", file=sys.stderr)
        return 2
    res = score(labels, preds)
    print(json.dumps(res, indent=2, ensure_ascii=False))
    ok = res["confident_error_rate"] <= a.max_confident_error
    print("RESULT:", "PASS (within limit)" if ok else "FAIL (confident errors above limit)")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
