import type {
  InventoryProjection,
  MlEtaPrediction,
  MlModelMetrics,
  OptimizedRouteOption,
  Priority,
  RouteOptimizationNode,
  RouteOptimizationResult,
  SmartWarehouseDispatch,
  SmartWarehousePlan,
  TrafficLevel,
  WeatherCondition,
} from "@/types/domain";
import { HUB_LOCATIONS } from "./mockData";
import { haversineKm } from "./interpolate";

const BACKBONE: [string, string, string][] = [
  ["BLR", "YHK", "NH-44 N / ORR"],
  ["BLR", "WFD", "ORR East"],
  ["BLR", "ECP", "NICE Ring Rd / NH-44"],
  ["YHK", "WFD", "North-East ORR"],
  ["WFD", "ECP", "ORR South-East"],
  ["ECP", "HOS", "NH-44 S"],
  ["WFD", "HOS", "SH-35 Attibele"],
  ["BLR", "TUM", "NH-48 N"],
  ["YHK", "TUM", "SH-9 Doddaballapur"],
  ["BLR", "MYS", "NH-275"],
  ["ECP", "MYS", "NICE Rd / NH-275"],
  ["BLR", "HSN", "NH-75 W"],
  ["TUM", "HSN", "NH-75 / SH-21"],
  ["MYS", "HSN", "SH-57"],
  ["HSN", "MNG", "NH-75 Shiradi"],
  ["MYS", "MNG", "NH-275 Madikeri"],
];

export const FALLBACK_ML_METRICS: MlModelMetrics = {
  trained_at: new Date().toISOString(),
  dataset_path: "synthetic_trips.csv",
  dataset_rows: 6000,
  train_rows: 4800,
  test_rows: 1200,
  features_count: 18,
  feature_names: [
    "planned_distance_km",
    "remaining_km",
    "progress_ratio",
    "physics_base_minutes",
    "route_type_code",
    "weight_kg",
    "quantity_cases",
    "priority_code",
    "transport_mode_code",
    "current_speed_kmh",
    "deviation_km",
    "signal_lost",
    "exception_code",
    "hour_of_day",
    "is_peak_hour",
    "is_weekend",
    "traffic_code",
    "weather_code",
  ],
  eta_model: {
    algorithm: "XGBoost Regressor (XGBRegressor)",
    n_estimators: 220,
    max_depth: 6,
    mae_minutes: 10.15,
    rmse_minutes: 18.26,
    r2_score: 0.9927,
    baseline_naive_mae_minutes: 30.42,
    baseline_naive_rmse_minutes: 57.76,
    mae_improvement_vs_naive_pct: 66.6,
    top_features: [
      { feature: "exception_code", importance: 0.2917 },
      { feature: "physics_base_minutes", importance: 0.2592 },
      { feature: "remaining_km", importance: 0.127 },
      { feature: "current_speed_kmh", importance: 0.0701 },
      { feature: "route_type_code", importance: 0.0522 },
      { feature: "progress_ratio", importance: 0.0279 },
    ],
  },
  route_risk_model: {
    algorithm: "XGBoost Classifier (XGBClassifier)",
    n_estimators: 180,
    max_depth: 5,
    roc_auc: 0.9787,
    accuracy: 0.9225,
    f1_score: 0.94,
    top_features: [
      { feature: "weather_code", importance: 0.2279 },
      { feature: "exception_code", importance: 0.1685 },
      { feature: "traffic_code", importance: 0.1397 },
      { feature: "current_speed_kmh", importance: 0.0702 },
      { feature: "signal_lost", importance: 0.0523 },
      { feature: "is_peak_hour", importance: 0.0496 },
    ],
  },
};

export function fallbackPredictEta(input: {
  planned_distance_km: number;
  remaining_km?: number;
  route_progress_km?: number;
  weight_kg?: number;
  corridor_label?: string | null;
  current_speed_kmh?: number | null;
  signal_lost?: boolean;
  exception_type?: string | null;
  traffic_level?: TrafficLevel;
  weather?: WeatherCondition;
}): MlEtaPrediction {
  const planned = Math.max(1, input.planned_distance_km || 50);
  const rem = Math.max(0, input.remaining_km ?? planned - (input.route_progress_km ?? 0));
  if (rem <= 0.05) {
    return {
      predicted_eta_minutes: 0,
      optimistic_eta_minutes: 0,
      pessimistic_eta_minutes: 0,
      baseline_naive_minutes: 0,
      predicted_effective_speed_kmh: 0,
      ml_delay_risk_pct: 0,
      reliability_score: 100,
      route_type: "HIGHWAY",
      factors: [],
      model: "XGBoost (client mirror)",
    };
  }
  const label = (input.corridor_label ?? "").toUpperCase();
  const routeType =
    label.includes("SHIRADI") || label.includes("GHAT")
      ? "GHAT"
      : planned <= 35 || label.includes("ORR")
        ? "URBAN"
        : planned >= 180
          ? "EXPRESSWAY"
          : "HIGHWAY";
  const baseSpd = routeType === "URBAN" ? 31 : routeType === "GHAT" ? 37 : routeType === "EXPRESSWAY" ? 66 : 53;
  const trafficMult = input.traffic_level === "HIGH" ? 1.32 : input.traffic_level === "MODERATE" ? 1.14 : 1.0;
  const weatherMult = input.weather === "STORM" ? 1.42 : input.weather === "RAIN" ? 1.18 : 1.0;
  const weightMult = 1 + Math.min(0.18, Math.max(0, ((input.weight_kg ?? 950) / 1000 - 0.8) * 0.03));
  const effCorridor = baseSpd / (trafficMult * weatherMult * weightMult);
  const liveSpd = input.current_speed_kmh && input.current_speed_kmh > 0 ? input.current_speed_kmh : effCorridor;
  const effSpd = Math.max(10, 0.6 * effCorridor + 0.4 * liveSpd);

  const excMin = input.exception_type && input.exception_type !== "NONE" ? 34 : 0;
  const sigMin = input.signal_lost ? 14 : 0;
  const pred = Math.round(((rem / effSpd) * 60 + excMin + sigMin + 5) * 10) / 10;
  const naive = Math.round(((rem / Math.max(12, liveSpd)) * 60 + (excMin ? 30 : 0)) * 10) / 10;

  const factors = [];
  if (excMin) factors.push({ factor: `Active exception (${input.exception_type})`, impact_minutes: excMin });
  if (trafficMult > 1)
    factors.push({ factor: `${input.traffic_level} corridor traffic`, impact_minutes: Math.round(pred * 0.16) });
  if (weatherMult > 1)
    factors.push({ factor: `Weather drag (${input.weather})`, impact_minutes: Math.round(pred * 0.14) });
  if (sigMin) factors.push({ factor: "GPS signal loss uncertainty", impact_minutes: sigMin });

  const risk = Math.min(
    98,
    Math.max(
      4,
      Math.round(
        14 +
          (excMin ? 38 : 0) +
          (trafficMult - 1) * 75 +
          (weatherMult - 1) * 70 +
          (routeType === "GHAT" ? 12 : 0) +
          (sigMin ? 18 : 0)
      )
    )
  );

  return {
    predicted_eta_minutes: pred,
    optimistic_eta_minutes: Math.round(pred * 0.92 * 10) / 10,
    pessimistic_eta_minutes: Math.round(pred * 1.11 * 10) / 10,
    baseline_naive_minutes: naive,
    predicted_effective_speed_kmh: Math.round(effSpd * 10) / 10,
    ml_delay_risk_pct: risk,
    reliability_score: 100 - risk,
    route_type: routeType,
    factors,
    model: "XGBoost (offline mirror — start backend for live booster)",
  };
}

export function fallbackRecommendRoutes(input: {
  origin_code: string;
  destination_code: string;
  custom_nodes?: RouteOptimizationNode[];
  failed_nodes?: string[];
  weight_kg?: number;
  traffic_level?: TrafficLevel;
  weather?: WeatherCondition;
}): RouteOptimizationResult {
  const nodesMap = new Map<string, RouteOptimizationNode>();
  for (const h of HUB_LOCATIONS) {
    nodesMap.set(h.code.toUpperCase(), { code: h.code.toUpperCase(), name: h.name, kind: h.kind, lat: h.lat, lng: h.lng });
  }
  for (const n of input.custom_nodes ?? []) {
    nodesMap.set(n.code.toUpperCase(), { ...n, code: n.code.toUpperCase() });
  }

  const orig = input.origin_code.toUpperCase();
  const dest = input.destination_code.toUpperCase();
  const failed = new Set((input.failed_nodes ?? []).map((f) => f.toUpperCase()).filter((f) => f !== orig && f !== dest));
  const weightKg = input.weight_kg ?? 950;

  // Build adjacency list
  const adj = new Map<string, { to: string; label: string; km: number }[]>();
  const addEdge = (u: string, v: string, label: string) => {
    if (failed.has(u) || failed.has(v)) return;
    const nu = nodesMap.get(u);
    const nv = nodesMap.get(v);
    if (!nu || !nv) return;
    const km = Math.max(3, Math.round(haversineKm(nu.lat, nu.lng, nv.lat, nv.lng) * 1.22 * 10) / 10);
    if (!adj.has(u)) adj.set(u, []);
    if (!adj.get(u)!.some((e) => e.to === v)) adj.get(u)!.push({ to: v, label, km });
  };

  for (const [a, b, lbl] of BACKBONE) {
    addEdge(a, b, lbl);
    addEdge(b, a, lbl);
  }
  // Connect custom warehouses to 3 closest nodes
  const allCodes = Array.from(nodesMap.keys());
  for (const c of allCodes) {
    if (HUB_LOCATIONS.some((h) => h.code === c)) continue;
    const nc = nodesMap.get(c)!;
    const nearest = allCodes
      .filter((o) => o !== c)
      .map((o) => ({ o, d: haversineKm(nc.lat, nc.lng, nodesMap.get(o)!.lat, nodesMap.get(o)!.lng) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 3);
    for (const { o } of nearest) {
      addEdge(c, o, "Highway Corridor");
      addEdge(o, c, "Highway Corridor");
    }
  }

  // BFS simple paths up to depth 5
  const paths: string[][] = [];
  const queue: string[][] = [[orig]];
  while (queue.length && paths.length < 14) {
    const p = queue.shift()!;
    const last = p[p.length - 1];
    if (last === dest) {
      paths.push(p);
      continue;
    }
    if (p.length >= 5) continue;
    for (const e of adj.get(last) ?? []) {
      if (!p.includes(e.to)) queue.push([...p, e.to]);
    }
  }

  const originNode = nodesMap.get(orig) ?? { code: orig, name: orig, kind: "WAREHOUSE", lat: 13.0285, lng: 77.5197 };
  const destNode = nodesMap.get(dest) ?? { code: dest, name: dest, kind: "BRANCH", lat: 12.2958, lng: 76.6394 };

  if (!paths.length) {
    return {
      origin: originNode,
      destination: destNode,
      reachable: false,
      failed_nodes: Array.from(failed),
      blocked_corridors: [],
      recommended: null,
      alternatives: [],
      savings: { time_saved_minutes: 0, co2_saved_kg: 0, cost_saved_inr: 0 },
      network_nodes: Array.from(nodesMap.values()).map((n) => ({ ...n, failed: failed.has(n.code) })),
      network_edges_count: 0,
    };
  }

  const options: OptimizedRouteOption[] = paths.map((hops) => {
    let totalKm = 0;
    let totalEta = 0;
    let totalCo2 = 0;
    let totalCost = 0;
    let survive = 1;
    const legs = [];
    const waypoints: { lat: number; lng: number }[] = [];

    for (let i = 0; i < hops.length - 1; i++) {
      const u = hops[i];
      const v = hops[i + 1];
      const nu = nodesMap.get(u)!;
      const nv = nodesMap.get(v)!;
      const edge = (adj.get(u) ?? []).find((e) => e.to === v)!;
      const ml = fallbackPredictEta({
        planned_distance_km: edge.km,
        remaining_km: edge.km,
        weight_kg: weightKg,
        corridor_label: edge.label,
        traffic_level: input.traffic_level,
        weather: input.weather,
      });
      const co2 = Math.round((weightKg / 1000) * edge.km * 0.107 * 100) / 100;
      const cost = Math.round(edge.km * (38 + (weightKg / 1000) * 6.5));
      totalKm += edge.km;
      totalEta += ml.predicted_eta_minutes + (i > 0 ? 6 : 0);
      totalCo2 += co2;
      totalCost += cost;
      survive *= Math.max(0.05, 1 - ml.ml_delay_risk_pct / 100);
      legs.push({
        from_code: u,
        from_name: nu.name,
        to_code: v,
        to_name: nv.name,
        corridor_label: edge.label,
        route_type: ml.route_type,
        distance_km: edge.km,
        eta_minutes: ml.predicted_eta_minutes,
        delay_risk_pct: ml.ml_delay_risk_pct,
        co2_kg: co2,
        cost_inr: cost,
      });
      if (i === 0) waypoints.push({ lat: nu.lat, lng: nu.lng });
      waypoints.push({ lat: nv.lat, lng: nv.lng });
    }
    const risk = Math.min(98, Math.max(2, Math.round((1 - survive) * 100)));
    return {
      tag: "OPTION",
      badges: [],
      hops,
      hop_names: hops.map((c) => nodesMap.get(c)?.name ?? c),
      via_summary: hops.join(" → "),
      corridors_summary: legs.map((l) => l.corridor_label).join(" + "),
      total_distance_km: Math.round(totalKm * 10) / 10,
      predicted_eta_minutes: Math.round(totalEta * 10) / 10,
      optimistic_eta_minutes: Math.round(totalEta * 0.92 * 10) / 10,
      pessimistic_eta_minutes: Math.round(totalEta * 1.11 * 10) / 10,
      delay_risk_pct: risk,
      reliability_score: 100 - risk,
      co2_kg: Math.round(totalCo2 * 100) / 100,
      cost_inr: totalCost,
      legs,
      waypoints,
    };
  });

  options.sort((a, b) => a.predicted_eta_minutes * (1 + a.delay_risk_pct / 160) - b.predicted_eta_minutes * (1 + b.delay_risk_pct / 160));
  const top = options.slice(0, 3);
  const fastest = [...top].sort((a, b) => a.predicted_eta_minutes - b.predicted_eta_minutes)[0];
  const greenest = [...top].sort((a, b) => a.co2_kg - b.co2_kg)[0];
  const reliable = [...top].sort((a, b) => a.delay_risk_pct - b.delay_risk_pct)[0];
  top.forEach((r, idx) => {
    const b: string[] = [];
    if (idx === 0) b.push("AI_RECOMMENDED");
    if (r === fastest) b.push("FASTEST");
    if (r === greenest) b.push("GREENEST");
    if (r === reliable) b.push("MOST_RELIABLE");
    r.badges = b;
    r.tag = b[0] ?? `OPTION_${idx + 1}`;
  });

  const best = top[0];
  const worstEta = Math.max(...options.map((o) => o.predicted_eta_minutes));
  const worstCo2 = Math.max(...options.map((o) => o.co2_kg));
  const worstCost = Math.max(...options.map((o) => o.cost_inr));

  return {
    origin: originNode,
    destination: destNode,
    reachable: true,
    rerouted_due_to_disruption: failed.size > 0,
    failed_nodes: Array.from(failed),
    blocked_corridors: [],
    recommended: best,
    alternatives: top,
    savings: {
      time_saved_minutes: Math.round(Math.max(0, worstEta - best.predicted_eta_minutes) * 10) / 10,
      co2_saved_kg: Math.round(Math.max(0, worstCo2 - best.co2_kg) * 100) / 100,
      cost_saved_inr: Math.round(Math.max(0, worstCost - best.cost_inr)),
    },
    network_nodes: Array.from(nodesMap.values()).map((n) => ({ ...n, failed: failed.has(n.code) })),
    network_edges_count: BACKBONE.length * 2,
  };
}

export function fallbackSmartWarehousePlan(input: {
  inventory_items: InventoryProjection[];
  warehouses: RouteOptimizationNode[];
  failed_nodes?: string[];
  traffic_level?: TrafficLevel;
  weather?: WeatherCondition;
}): SmartWarehousePlan {
  const failed = new Set((input.failed_nodes ?? []).map((f) => f.toUpperCase()));
  const dispatches: SmartWarehouseDispatch[] = [];
  let tSaved = 0;
  let cSaved = 0;
  let rSaved = 0;

  for (const it of input.inventory_items) {
    if (it.status_band === "HEALTHY" && it.stockout_risk_pct < 55) continue;
    const destCode = it.location_code.toUpperCase();
    const srcNode =
      input.warehouses.find((w) => w.code.toUpperCase() !== destCode && !failed.has(w.code.toUpperCase())) ??
      HUB_LOCATIONS.find((h) => h.code !== destCode && !failed.has(h.code));
    if (!srcNode) continue;

    const cases = it.recommended_cases > 0 ? it.recommended_cases : Math.max(20, it.target_stock_cases - it.available_cases);
    const weightKg = Math.round(cases * 10.5);
    const priority: Priority = it.status_band === "OUT_OF_STOCK" || it.status_band === "CRITICAL" ? "CRITICAL" : "RUSH";
    const plan = fallbackRecommendRoutes({
      origin_code: srcNode.code,
      destination_code: destCode,
      custom_nodes: input.warehouses,
      failed_nodes: input.failed_nodes,
      weight_kg: weightKg,
      traffic_level: input.traffic_level,
      weather: input.weather,
    });
    if (!plan.reachable || !plan.recommended) continue;

    tSaved += plan.savings.time_saved_minutes;
    cSaved += plan.savings.co2_saved_kg;
    rSaved += plan.savings.cost_saved_inr;

    dispatches.push({
      location_id: it.location_id,
      destination_code: destCode,
      destination_name: it.location_name,
      source_code: srcNode.code.toUpperCase(),
      source_name: srcNode.name,
      product_sku: it.product_sku,
      status_band: it.status_band,
      available_cases: it.available_cases,
      hours_to_stockout: it.hours_to_stockout,
      stockout_risk_pct: it.stockout_risk_pct,
      recommended_cases: cases,
      recommended_priority: priority,
      weight_kg: weightKg,
      will_prevent_stockout: it.status_band !== "OUT_OF_STOCK" && plan.recommended.predicted_eta_minutes / 60 <= Math.max(1, it.hours_to_stockout),
      rerouted_around_failure: Boolean(plan.rerouted_due_to_disruption),
      optimal_route: plan.recommended,
      alternative_routes: plan.alternatives,
      savings: plan.savings,
    });
  }

  dispatches.sort((a, b) => b.stockout_risk_pct - a.stockout_risk_pct);
  return {
    monitored_nodes: input.inventory_items.length,
    healthy_count: input.inventory_items.filter((i) => i.status_band === "HEALTHY").length,
    at_risk_count: dispatches.length,
    failed_nodes: Array.from(failed),
    total_recommended_cases: dispatches.reduce((s, d) => s + d.recommended_cases, 0),
    total_savings: {
      time_saved_minutes: Math.round(tSaved * 10) / 10,
      co2_saved_kg: Math.round(cSaved * 100) / 100,
      cost_saved_inr: Math.round(rSaved),
    },
    dispatches,
  };
}
