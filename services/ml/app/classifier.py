from typing import Any

import numpy as np
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import classification_report

from app.features import FEATURE_NAMES, DiffClusterFeaturesInput, extract_features


class LearnedDiffClassifier:
    """Classifies diff clusters into REGRESSION, HARMLESS, or NOISE."""

    def __init__(self, n_estimators: int = 100, random_state: int = 42) -> None:
        self._model = RandomForestClassifier(
            n_estimators=n_estimators,
            class_weight="balanced",
            random_state=random_state,
        )
        self._fitted = False

    def fit(self, items: list[DiffClusterFeaturesInput], labels: list[str]) -> None:
        x = np.array([extract_features(i) for i in items], dtype=float)
        self._model.fit(x, labels)
        self._fitted = True

    def score(self, cluster: DiffClusterFeaturesInput) -> tuple[str, float]:
        """Unified interface: score(cluster) -> (label, probability)."""
        if not self._fitted:
            raise RuntimeError("LearnedDiffClassifier must be fitted before calling score()")
        x = np.array([extract_features(cluster)], dtype=float)
        probs = self._model.predict_proba(x)[0]
        best_idx = int(np.argmax(probs))
        label = str(self._model.classes_[best_idx])
        return label, round(float(probs[best_idx]), 4)

    def feature_importances(self) -> dict[str, float]:
        if not self._fitted:
            return {}
        return {
            name: round(float(imp), 4)
            for name, imp in zip(FEATURE_NAMES, self._model.feature_importances_, strict=True)
        }


def evaluate_release_split(
    items: list[DiffClusterFeaturesInput],
    labels: list[str],
    test_releases: set[str],
) -> dict[str, Any]:
    """Split strictly by release_id (never by request) to prevent label leakage."""
    train_x, train_y = [], []
    test_x, test_y = [], []
    for item, lbl in zip(items, labels, strict=True):
        if item.release_id in test_releases:
            test_x.append(item)
            test_y.append(lbl)
        else:
            train_x.append(item)
            train_y.append(lbl)

    clf = LearnedDiffClassifier()
    clf.fit(train_x, train_y)
    preds = [clf.score(x)[0] for x in test_x]
    report = classification_report(test_y, preds, output_dict=True, zero_division=0)
    return {
        "train_count": len(train_x),
        "test_count": len(test_x),
        "report": report,
        "feature_importances": clf.feature_importances(),
    }
