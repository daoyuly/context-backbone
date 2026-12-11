"""Score the sweep with LongBench and HotpotQA's upstream answer metrics."""
import json
import statistics
import sys
from collections import defaultdict
from pathlib import Path


def read_json(path):
    return json.loads(path.read_text())


run = Path(sys.argv[1]).resolve()
manifest = read_json(run / "manifest.json")
sys.path.insert(0, str(run.parent))
from hotpot_evaluate_v1 import f1_score
from metrics import qa_f1_score

scores = defaultdict(list)
records = []
for path in sorted(run.glob("*.json")):
    if len(path.stem) != 64:
        continue
    data = read_json(path)
    for row in data["rows"]:
        compare = f1_score if row["dataset"] == "hotpot" else qa_f1_score
        values = [compare(data["prediction"], ref) for ref in row["answers"]]
        f1 = max(value[0] if isinstance(value, tuple) else value for value in values)
        record = {**row, "f1": f1, "status": data["status"], "usage": data["usage"],
                  "modelMs": data["modelMs"], "requestId": data["requestId"]}
        records.append(record)
        scores[row["arm"], row["dataset"]].append(record)

expected = {(case["id"], arm, repeat) for case in manifest["cases"]
            for arm in manifest["arms"] for repeat in range(manifest["repeats"])}
actual = {(row["id"], row["arm"], row["repeat"]) for row in records}
if expected != actual or len(records) != len(actual):
    raise SystemExit(f"Sweep incomplete or duplicated: expected {len(expected)}, recorded {len(records)}")

offline = defaultdict(list)
if (run / "offline.jsonl").exists():
    for line in (run / "offline.jsonl").read_text().splitlines():
        row = json.loads(line)
        offline[row["arm"]].append(row)

def support(rows):
    rows = [row for row in rows if "supportTotal" in row]
    if not rows:
        return None
    return {
        "n": len(rows),
        "complete": sum(row["supportFound"] == row["supportTotal"] for row in rows),
        "recall": sum(row["supportFound"] for row in rows) / sum(row["supportTotal"] for row in rows),
    }

def latency(rows):
    samples = sorted(row["prepareMs"] + row["modelMs"] for row in rows)
    return round(statistics.median(samples)), round(statistics.quantiles(samples, n=20, method="inclusive")[-1])

summary = {}
for arm in manifest["arms"]:
    by_dataset = {dataset: rows for (name, dataset), rows in scores.items() if name == arm}
    rows = [row for group in by_dataset.values() for row in group]
    f1 = {name: round(100 * statistics.mean(row["f1"] for row in group), 2) for name, group in by_dataset.items()}
    usage = [row["usage"] for row in rows if row["usage"] is not None]
    median, p95 = latency(rows)
    summary[arm] = {
        "f1": f1, "macroF1": round(statistics.mean(f1.values()), 2), "worstF1": min(f1.values()),
        "complete": sum(row["status"] == "completed" for row in rows), "n": len(rows),
        "usageN": len(usage), "input": sum(row["prompt_tokens"] for row in usage),
        "output": sum(row["completion_tokens"] for row in usage),
        "p50ms": median, "p95ms": p95, "liveSupport": support(rows), "offlineSupport": support(offline[arm]),
    }

(run / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
(run / "scores.jsonl").write_text("".join(json.dumps(row) + "\n" for row in records))
for arm, result in sorted(summary.items(), key=lambda item: -item[1]["macroF1"]):
    print(arm, result)
