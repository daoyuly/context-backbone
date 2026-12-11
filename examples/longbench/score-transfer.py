"""Score a transfer run with the official per-answer scoring functions."""
import json
import statistics
import sys
from pathlib import Path


def jsonl(path):
    return [json.loads(line) for line in path.read_text().splitlines()]


def main():
    run = Path(sys.argv[1]).resolve()
    sys.path.insert(0, str(run.parent))
    from hotpot_evaluate_v1 import f1_score
    from metrics import qa_f1_score

    manifest = json.loads((run / "manifest.json").read_text())
    expected = {(case["id"], arm) for case in manifest["cases"] for arm in case["arms"]}
    runs = jsonl(run / "runs.jsonl")
    assert len(runs) == len(expected) and {(row["id"], row["arm"]) for row in runs} == expected
    summary = {}
    for arm in sorted({row["arm"] for row in runs}):
        summary[arm] = {}
        for predictions in sorted((run / "pred" / arm).glob("*.jsonl")):
            dataset = predictions.stem
            rows = [row for row in runs if row["arm"] == arm and row["dataset"] == dataset]
            answers = jsonl(predictions)
            assert len(answers) == len(rows) and {a["id"] for a in answers} == {r["id"] for r in rows}
            scores = {
                answer["id"]: max(
                    (f1_score(answer["pred"], gold)[0] if dataset == "hotpot"
                     else qa_f1_score(answer["pred"], gold))
                    for gold in answer["answers"]
                )
                for answer in answers
            }
            usage = [row["usage"] for row in rows if row["usage"] is not None]
            entry = {
                "n": len(rows), "completed": sum(row["status"] == "completed" for row in rows),
                "f1": round(100 * statistics.mean(scores.values()), 2),
                "usage_n": len(usage), "input_tokens": sum(item["prompt_tokens"] for item in usage),
                "output_tokens": sum(item["completion_tokens"] for item in usage),
                "median_ms": round(statistics.median(row["durationMs"] for row in rows)),
                "per_case_f1": scores,
            }
            if dataset == "hotpot":
                entry["all_support_docs"] = sum(
                    row.get("supportDocsIncluded", -1) == row.get("supportDocs", 0) for row in rows
                )
                entry["support_doc_recall"] = sum(row.get("supportDocsIncluded", 0) for row in rows) / sum(
                    row.get("supportDocs", 0) for row in rows
                )
            summary[arm][dataset] = entry
    output = json.dumps(summary, indent=2)
    (run / "transfer-summary.json").write_text(output + "\n")
    print(output)


if __name__ == "__main__":
    main()
