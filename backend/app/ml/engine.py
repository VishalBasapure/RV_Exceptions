"""Dual-XGBoost ML Engine:
1. Model 1 (`XGBRegressor` -> `eta_xgb.json`): Shipment Time (ETA) Estimator
2. Model 2 (`XGBClassifier` -> `route_risk_xgb.json`): Route Delay-Risk & Reliability Scorer
"""
from __future__ import annotations

import json
import math
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
from sklearn.metrics import accuracy_score, f1_score, mean_absolute_error, mean_squared_error, r2_score, roc_auc_score
from sklearn.model_selection import train_test_split
from xgboost import XGBClassifier, XGBRegressor

from .dataset import (
    FEATURE_NAMES,
    NOMINAL_MODE_SPEED_KMH,
    SYNTHETIC_CSV_PATH,
    build_feature_vector,
    generate_synthetic_dataset,
    infer_route_type,
)

ARTIFACTS_DIR = Path(__file__).resolve().parent / "artifacts"
ETA_MODEL_PATH = ARTIFACTS_DIR / "eta_xgb.json"
RISK_MODEL_PATH = ARTIFACTS_DIR / "route_risk_xgb.json"
METRICS_PATH = ARTIFACTS_DIR / "metrics.json"

_LOCK = threading.Lock()
_ETA_MODEL: XGBRegressor | None = None
_RISK_MODEL: XGBClassifier | None = None
_METRICS: dict[str, Any] | None = None


def train_and_save_models(n_rows: int = 6000, seed: int = 42) -> dict[str, Any]:
    """Generate synthetic dataset, train both XGBoost models, evaluate on 20% holdout, and save JSON artifacts."""
    rows = generate_synthetic_dataset(n_rows=n_rows, seed=seed, save_csv=True)

    X = np.array([[float(r[f]) for f in FEATURE_NAMES] for r in rows], dtype=np.float32)
    y_eta_min = np.array([float(r["actual_eta_minutes"]) for r in rows], dtype=np.float32)
    y_mult = np.array([float(r["eta_multiplier"]) for r in rows], dtype=np.float32)
    y_risk = np.array([int(r["is_delayed_breach"]) for r in rows], dtype=np.int32)

    idx = np.arange(len(rows))
    tr_idx, te_idx = train_test_split(idx, test_size=0.20, random_state=seed, stratify=y_risk)

    X_train, X_test = X[tr_idx], X[te_idx]
    y_mult_tr, y_mult_te = y_mult[tr_idx], y_mult[te_idx]
    y_eta_te = y_eta_min[te_idx]
    y_risk_tr, y_risk_te = y_risk[tr_idx], y_risk[te_idx]

    # Model 1: XGBRegressor for Shipment Time Estimation
    eta_reg = XGBRegressor(
        n_estimators=220,
        max_depth=6,
        learning_rate=0.06,
        subsample=0.88,
        colsample_bytree=0.88,
        reg_lambda=1.2,
        random_state=seed,
        n_jobs=2,
    )
    eta_reg.fit(X_train, y_mult_tr)

    pred_mult_te = np.clip(eta_reg.predict(X_test), 0.35, 8.0)
    physics_base_te = np.maximum(1.0, X_test[:, 3])
    pred_eta_te = physics_base_te * pred_mult_te

    # Baseline comparison: naive formula `remaining_km / current_speed * 60 + (30 if exception else 0)`
    rem_te = X_test[:, 1]
    spd_te = np.maximum(10.0, X_test[:, 9])
    has_exc_te = (X_test[:, 12] > 0).astype(np.float32)
    naive_eta_te = (rem_te / spd_te) * 60.0 + has_exc_te * 30.0

    ml_mae = float(mean_absolute_error(y_eta_te, pred_eta_te))
    ml_rmse = float(math.sqrt(mean_squared_error(y_eta_te, pred_eta_te)))
    ml_r2 = float(r2_score(y_eta_te, pred_eta_te))
    naive_mae = float(mean_absolute_error(y_eta_te, naive_eta_te))
    naive_rmse = float(math.sqrt(mean_squared_error(y_eta_te, naive_eta_te)))
    mae_improvement_pct = round((1.0 - (ml_mae / max(0.01, naive_mae))) * 100.0, 1)

    # Empirical residual quantiles on test set for calibrated optimistic/pessimistic intervals
    rel_err = (y_eta_te - pred_eta_te) / np.maximum(5.0, pred_eta_te)
    q15 = float(np.quantile(rel_err, 0.15))
    q85 = float(np.quantile(rel_err, 0.85))

    # Model 2: XGBClassifier for Route Delay-Risk & Reliability Scoring
    risk_clf = XGBClassifier(
        n_estimators=180,
        max_depth=5,
        learning_rate=0.06,
        subsample=0.88,
        colsample_bytree=0.88,
        reg_lambda=1.2,
        eval_metric="logloss",
        random_state=seed,
        n_jobs=2,
    )
    risk_clf.fit(X_train, y_risk_tr)

    risk_prob_te = risk_clf.predict_proba(X_test)[:, 1]
    risk_pred_te = (risk_prob_te >= 0.5).astype(np.int32)
    auc = float(roc_auc_score(y_risk_te, risk_prob_te))
    acc = float(accuracy_score(y_risk_te, risk_pred_te))
    f1 = float(f1_score(y_risk_te, risk_pred_te))

    def _top_features(importances: np.ndarray) -> list[dict[str, Any]]:
        pairs = sorted(zip(FEATURE_NAMES, [float(v) for v in importances]), key=lambda x: -x[1])
        return [{"feature": name, "importance": round(val, 4)} for name, val in pairs[:8]]

    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    eta_reg.save_model(str(ETA_MODEL_PATH))
    risk_clf.save_model(str(RISK_MODEL_PATH))

    metrics: dict[str, Any] = {
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "dataset_path": str(SYNTHETIC_CSV_PATH.name),
        "dataset_rows": len(rows),
        "train_rows": int(len(tr_idx)),
        "test_rows": int(len(te_idx)),
        "features_count": len(FEATURE_NAMES),
        "feature_names": FEATURE_NAMES,
        "eta_model": {
            "algorithm": "XGBoost Regressor (XGBRegressor)",
            "n_estimators": 220,
            "max_depth": 6,
            "mae_minutes": round(ml_mae, 2),
            "rmse_minutes": round(ml_rmse, 2),
            "r2_score": round(ml_r2, 4),
            "baseline_naive_mae_minutes": round(naive_mae, 2),
            "baseline_naive_rmse_minutes": round(naive_rmse, 2),
            "mae_improvement_vs_naive_pct": mae_improvement_pct,
            "interval_q15": round(q15, 4),
            "interval_q85": round(q85, 4),
            "top_features": _top_features(eta_reg.feature_importances_),
        },
        "route_risk_model": {
            "algorithm": "XGBoost Classifier (XGBClassifier)",
            "n_estimators": 180,
            "max_depth": 5,
            "roc_auc": round(auc, 4),
            "accuracy": round(acc, 4),
            "f1_score": round(f1, 4),
            "top_features": _top_features(risk_clf.feature_importances_),
        },
    }
    METRICS_PATH.write_text(json.dumps(metrics, indent=2), encoding="utf-8")

    global _ETA_MODEL, _RISK_MODEL, _METRICS
    with _LOCK:
        _ETA_MODEL = eta_reg
        _RISK_MODEL = risk_clf
        _METRICS = metrics
    return metrics


def ensure_models_loaded() -> tuple[XGBRegressor, XGBClassifier, dict[str, Any]]:
    global _ETA_MODEL, _RISK_MODEL, _METRICS
    with _LOCK:
        if _ETA_MODEL is not None and _RISK_MODEL is not None and _METRICS is not None:
            return _ETA_MODEL, _RISK_MODEL, _METRICS

        if ETA_MODEL_PATH.exists() and RISK_MODEL_PATH.exists() and METRICS_PATH.exists():
            eta_reg = XGBRegressor()
            eta_reg.load_model(str(ETA_MODEL_PATH))
            risk_clf = XGBClassifier()
            risk_clf.load_model(str(RISK_MODEL_PATH))
            metrics = json.loads(METRICS_PATH.read_text(encoding="utf-8"))
            _ETA_MODEL = eta_reg
            _RISK_MODEL = risk_clf
            _METRICS = metrics
            return eta_reg, risk_clf, metrics

    # Artifacts missing -> train once cleanly
    metrics = train_and_save_models()
    assert _ETA_MODEL is not None and _RISK_MODEL is not None
    return _ETA_MODEL, _RISK_MODEL, metrics


def get_model_metrics() -> dict[str, Any]:
    _, _, metrics = ensure_models_loaded()
    return metrics


def _predict_raw_minutes(eta_reg: XGBRegressor, vec: list[float]) -> float:
    if vec[1] <= 0.05:
        return 0.0
    arr = np.array([vec], dtype=np.float32)
    mult = float(np.clip(eta_reg.predict(arr)[0], 0.35, 8.0))
    return max(1.0, float(vec[3]) * mult)


def predict_eta_and_risk(
    *,
    planned_distance_km: float,
    remaining_km: float | None = None,
    route_progress_km: float = 0.0,
    weight_kg: float = 950.0,
    quantity_cases: int = 90,
    priority: str = "STANDARD",
    transport_mode: str = "ROAD",
    route_type: str | None = None,
    corridor_label: str | None = None,
    current_speed_kmh: float | None = None,
    deviation_km: float = 0.0,
    signal_lost: bool = False,
    exception_type: str | None = None,
    hour_of_day: int | None = None,
    is_weekend: bool | None = None,
    traffic_level: str | None = None,
    weather: str = "CLEAR",
    include_Attribution: bool = True,
) -> dict[str, Any]:
    """Run both XGBoost models on a live shipment or candidate route segment."""
    eta_reg, risk_clf, metrics = ensure_models_loaded()

    planned = max(0.5, float(planned_distance_km))
    rem = float(remaining_km) if remaining_km is not None else max(0.0, planned - float(route_progress_km))
    if rem <= 0.05:
        return {
            "predicted_eta_minutes": 0.0,
            "optimistic_eta_minutes": 0.0,
            "pessimistic_eta_minutes": 0.0,
            "baseline_naive_minutes": 0.0,
            "predicted_effective_speed_kmh": 0.0,
            "ml_delay_risk_pct": 0,
            "reliability_score": 100,
            "route_type": route_type or infer_route_type(planned, corridor_label),
            "factors": [],
            "model": "xgboost",
        }

    now_ist_hour = (datetime.now(timezone.utc).hour + 5) % 24
    hr = int(hour_of_day) if hour_of_day is not None else now_ist_hour
    wknd = bool(is_weekend) if is_weekend is not None else (datetime.now(timezone.utc).weekday() >= 5)
    rtype = (route_type or infer_route_type(planned, corridor_label)).upper()

    vec = build_feature_vector(
        planned_distance_km=planned,
        remaining_km=rem,
        weight_kg=weight_kg,
        quantity_cases=quantity_cases,
        priority=priority,
        transport_mode=transport_mode,
        route_type=rtype,
        corridor_label=corridor_label,
        current_speed_kmh=current_speed_kmh,
        deviation_km=deviation_km,
        signal_lost=signal_lost,
        exception_type=exception_type,
        hour_of_day=hr,
        is_weekend=wknd,
        traffic_level=traffic_level,
        weather=weather,
    )

    pred_min = _predict_raw_minutes(eta_reg, vec)
    q15 = float(metrics.get("eta_model", {}).get("interval_q15", -0.11))
    q85 = float(metrics.get("eta_model", {}).get("interval_q85", 0.13))
    opt_min = max(1.0, pred_min * (1.0 + q15))
    pess_min = max(pred_min + 2.0, pred_min * (1.0 + q85))

    arr = np.array([vec], dtype=np.float32)
    breach_prob = float(risk_clf.predict_proba(arr)[0, 1])
    delay_risk_pct = int(round(max(1.0, min(99.0, breach_prob * 100.0))))
    reliability_score = max(1, 100 - delay_risk_pct)

    mode = (transport_mode or "ROAD").upper()
    nominal_spd = NOMINAL_MODE_SPEED_KMH.get(mode, 56.0)
    naive_spd = max(10.0, float(current_speed_kmh) if current_speed_kmh else nominal_spd)
    naive_min = (rem / naive_spd) * 60.0 + (30.0 if (exception_type and exception_type.upper() != "NONE") else 0.0)
    eff_speed = round(rem / max(0.05, pred_min / 60.0), 1)

    factors: list[dict[str, Any]] = []
    if include_Attribution:
        # Counterfactual attribution directly from the trained XGBRegressor
        def _delta(override_idx: dict[int, float]) -> float:
            alt = list(vec)
            for idx_k, val_v in override_idx.items():
                alt[idx_k] = val_v
            return round(pred_min - _predict_raw_minutes(eta_reg, alt), 1)

        if vec[12] > 0:  # exception active
            d = _delta({12: 0.0, 9: max(vec[9], nominal_spd * 0.85)})
            if abs(d) >= 1.5:
                factors.append({"factor": f"Active exception ({exception_type})", "impact_minutes": max(2.0, d)})
        if vec[11] > 0:  # signal lost
            d = _delta({11: 0.0})
            if abs(d) >= 1.0:
                factors.append({"factor": "GPS telemetry signal loss uncertainty", "impact_minutes": max(1.5, d)})
        if vec[16] > 0 or vec[14] > 0:  # traffic or peak hour
            d = _delta({16: 0.0, 14: 0.0, 13: 14.0})
            if abs(d) >= 1.5:
                label = "Peak-hour corridor congestion" if vec[14] > 0 else "Elevated corridor traffic"
                factors.append({"factor": label, "impact_minutes": d})
        if vec[17] > 0:  # weather
            d = _delta({17: 0.0})
            if abs(d) >= 1.5:
                factors.append({"factor": f"Weather drag ({(weather or 'RAIN').upper()})", "impact_minutes": d})
        if rtype in {"GHAT", "URBAN"}:
            d = _delta({4: 1.0})  # compare vs open highway
            if abs(d) >= 1.5:
                tlabel = "Shiradi / Ghat hill gradient" if rtype == "GHAT" else "Urban arterial intersections"
                factors.append({"factor": tlabel, "impact_minutes": d})
        if weight_kg > 1500:
            d = _delta({5: 600.0})
            if abs(d) >= 1.0:
                factors.append({"factor": f"Heavy cargo load ({round(weight_kg)} kg)", "impact_minutes": d})

        factors.sort(key=lambda x: -abs(float(x["impact_minutes"])))

    return {
        "predicted_eta_minutes": round(pred_min, 1),
        "optimistic_eta_minutes": round(opt_min, 1),
        "pessimistic_eta_minutes": round(pess_min, 1),
        "baseline_naive_minutes": round(naive_min, 1),
        "predicted_effective_speed_kmh": eff_speed,
        "ml_delay_risk_pct": delay_risk_pct,
        "reliability_score": reliability_score,
        "route_type": rtype,
        "factors": factors[:5],
        "model": "XGBoost (eta_xgb + route_risk_xgb)",
    }
