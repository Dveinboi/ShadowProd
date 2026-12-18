import sys
from pathlib import Path

ML_DIR = str(Path(__file__).resolve().parents[1])
if ML_DIR not in sys.path:
    sys.path.insert(0, ML_DIR)

from app.changepoint import detect_changepoints  # noqa: E402
from app.classifier import LearnedDiffClassifier, evaluate_release_split  # noqa: E402
from app.features import DiffClusterFeaturesInput  # noqa: E402


def _build_synthetic_clusters() -> tuple[list[DiffClusterFeaturesInput], list[str]]:
    items: list[DiffClusterFeaturesInput] = []
    labels: list[str] = []
    for rel in ("r1", "r2", "r3", "r4"):
        # REGRESSION: money field changed or removed
        items.append(
            DiffClusterFeaturesInput(
                release_id=rel,
                json_path="$.total_cents",
                kind="removed",
                cluster_size=50,
                total_requests=100,
                is_money_field=True,
            )
        )
        labels.append("REGRESSION")
        # HARMLESS: added optional field
        items.append(
            DiffClusterFeaturesInput(
                release_id=rel,
                json_path="$.promo_badge",
                kind="added",
                cluster_size=40,
                total_requests=100,
            )
        )
        labels.append("HARMLESS")
        # NOISE: volatile timestamp/UUID
        items.append(
            DiffClusterFeaturesInput(
                release_id=rel,
                json_path="$.meta.request_id",
                kind="changed",
                cluster_size=100,
                total_requests=100,
                has_volatile_pattern=True,
            )
        )
        labels.append("NOISE")
    return items, labels


def test_learned_diff_classifier_and_release_split() -> None:
    items, labels = _build_synthetic_clusters()
    clf = LearnedDiffClassifier(n_estimators=50)
    clf.fit(items, labels)
    label, prob = clf.score(items[0])
    assert label == "REGRESSION"
    assert prob > 0.5

    eval_res = evaluate_release_split(items, labels, test_releases={"r4"})
    assert eval_res["train_count"] == 9
    assert eval_res["test_count"] == 3
    assert eval_res["report"]["accuracy"] == 1.0


def test_pelt_changepoint_detection() -> None:
    # 15 minutes of ~0ms diff, then +50ms latency shift at minute 15
    series = [0.2, -0.1, 0.3, 0.0, -0.2] * 3 + [50.0, 52.0, 48.0, 51.0, 49.0] * 3
    res = detect_changepoints(series, deploy_minute=15, penalty=3.0)
    assert len(res.changepoints) >= 1
    assert res.aligned_with_deploy is True
