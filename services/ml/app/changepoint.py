import numpy as np
import ruptures as rpt
from pydantic import BaseModel


class ChangePointResult(BaseModel):
    changepoints: list[int]
    aligned_with_deploy: bool


def detect_changepoints(
    series: list[float],
    deploy_minute: int,
    penalty: float = 3.0,
    tolerance_minutes: int = 2,
) -> ChangePointResult:
    """Run PELT on a per-minute difference series (shadow minus prod)."""
    if len(series) < 6:
        return ChangePointResult(changepoints=[], aligned_with_deploy=False)

    signal = np.array(series, dtype=float)
    algo = rpt.Pelt(model="rbf").fit(signal)
    # ruptures returns breakpoints including len(signal) as the final element
    raw_bkps = algo.predict(pen=penalty)
    bkps = [int(b) for b in raw_bkps if b < len(series)]
    aligned = any(abs(b - deploy_minute) <= tolerance_minutes for b in bkps)
    return ChangePointResult(changepoints=bkps, aligned_with_deploy=aligned)
