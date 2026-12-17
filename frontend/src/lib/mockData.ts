import type { BakedRoute, HubLocation, RoutePoint, User, Vehicle } from "@/types/domain";
import { haversineKm } from "./interpolate";

export const HUB_LOCATIONS: HubLocation[] = [
  { id: "hub-scr", code: "SCR", name: "Scranton Warehouse", kind: "WAREHOUSE", lat: 41.409, lng: -75.6624 },
  { id: "hub-nyc", code: "NYC", name: "New York City HQ", kind: "BRANCH", lat: 40.7128, lng: -74.006 },
  { id: "hub-stm", code: "STM", name: "Stamford Branch", kind: "BRANCH", lat: 41.0534, lng: -73.5387 },
  { id: "hub-uti", code: "UTI", name: "Utica Branch", kind: "BRANCH", lat: 43.1009, lng: -75.2327 },
  { id: "hub-alb", code: "ALB", name: "Albany Hub", kind: "HUB", lat: 42.6526, lng: -73.7562 },
  { id: "hub-syr", code: "SYR", name: "Syracuse Hub", kind: "HUB", lat: 43.0481, lng: -76.1474 },
  { id: "hub-roc", code: "ROC", name: "Rochester Branch", kind: "BRANCH", lat: 43.1566, lng: -77.6088 },
  { id: "hub-buf", code: "BUF", name: "Buffalo Branch", kind: "BRANCH", lat: 42.8864, lng: -78.8784 },
  { id: "hub-nsh", code: "NSH", name: "Nashua Branch", kind: "BRANCH", lat: 42.7654, lng: -71.4676 },
];

export const SEED_VEHICLES: Omit<Vehicle, "current_shipment_id" | "current_tracking_code">[] = [
  { id: "veh-01", truck_code: "TRK-01", driver_name: "Darryl Philbin" },
  { id: "veh-02", truck_code: "TRK-02", driver_name: "Lonny Collins" },
  { id: "veh-03", truck_code: "TRK-03", driver_name: "Ravi Kumar" },
  { id: "veh-04", truck_code: "TRK-04", driver_name: "Madge Madsen" },
  { id: "veh-05", truck_code: "TRK-05", driver_name: "Roy Anderson" },
  { id: "veh-06", truck_code: "TRK-06", driver_name: "Jerry DiCanio" },
  { id: "veh-07", truck_code: "TRK-07", driver_name: "Nate Nickerson" },
  { id: "veh-08", truck_code: "TRK-08", driver_name: "Hidetoshi Hasagawa" },
  { id: "veh-09", truck_code: "TRK-09", driver_name: "Val Johnson" },
  { id: "veh-10", truck_code: "TRK-10", driver_name: "Glenn Sterling" },
  { id: "veh-11", truck_code: "TRK-11", driver_name: "Matt Vance" },
  { id: "veh-12", truck_code: "TRK-12", driver_name: "Phillip Morris" },
];

export const SKU_CATALOG = [
  { code: "COPY-20LB", label: "Dunder Mifflin 20lb Copy Paper", case_weight_kg: 9.2 },
  { code: "CARDSTOCK-80LB", label: "80lb Heavy Cardstock", case_weight_kg: 12.5 },
  { code: "GLOSSY-BROCHURE", label: "Glossy Brochure Stock", case_weight_kg: 11.0 },
  { code: "LEGAL-85X14", label: "Legal Bright White 8.5x14", case_weight_kg: 10.4 },
  { code: "RECYCLED-100", label: "100% Post-Consumer Recycled", case_weight_kg: 8.8 },
];

export const DEMO_USERS: (User & { password: string })[] = [
  { id: "usr-admin", email: "dwight@dundermifflin.com", full_name: "Dwight Schrute", role: "ADMIN", password: "papertrail" },
  { id: "usr-op", email: "pam@dundermifflin.com", full_name: "Pam Beesly", role: "OPERATOR", password: "papertrail" },
  { id: "usr-view", email: "angela@dundermifflin.com", full_name: "Angela Martin", role: "VIEWER", password: "papertrail" },
];

const CORRIDOR_WAYPOINTS: Record<string, { label: string; coords: [number, number][] }> = {
  "SCR->SYR": {
    label: "I-81 N",
    coords: [
      [41.409, -75.6624],
      [41.815, -75.735],
      [42.0987, -75.918],
      [42.6012, -76.1805],
      [43.0481, -76.1474],
    ],
  },
  "SCR->NYC": {
    label: "I-380 S / I-80 E",
    coords: [
      [41.409, -75.6624],
      [41.15, -75.34],
      [40.992, -74.98],
      [40.885, -74.47],
      [40.7128, -74.006],
    ],
  },
  "SCR->STM": {
    label: "I-84 E / I-684 S",
    coords: [
      [41.409, -75.6624],
      [41.36, -74.69],
      [41.503, -74.01],
      [41.39, -73.45],
      [41.0534, -73.5387],
    ],
  },
  "SCR->UTI": {
    label: "I-81 N / NY-12 N",
    coords: [
      [41.409, -75.6624],
      [42.0987, -75.918],
      [42.53, -75.52],
      [43.1009, -75.2327],
    ],
  },
  "SCR->ALB": {
    label: "I-88 E",
    coords: [
      [41.409, -75.6624],
      [42.0987, -75.918],
      [42.45, -75.06],
      [42.81, -73.94],
      [42.6526, -73.7562],
    ],
  },
  "SYR->ROC": {
    label: "I-90 W",
    coords: [
      [43.0481, -76.1474],
      [43.04, -76.82],
      [43.1566, -77.6088],
    ],
  },
  "SYR->BUF": {
    label: "I-90 W",
    coords: [
      [43.0481, -76.1474],
      [43.04, -76.82],
      [43.05, -77.62],
      [42.99, -78.18],
      [42.8864, -78.8784],
    ],
  },
  "ALB->NSH": {
    label: "I-90 E / I-495 N",
    coords: [
      [42.6526, -73.7562],
      [42.45, -73.24],
      [42.26, -71.8],
      [42.7654, -71.4676],
    ],
  },
  "NYC->NSH": {
    label: "I-95 N / I-495 N",
    coords: [
      [40.7128, -74.006],
      [41.0534, -73.5387],
      [41.31, -72.92],
      [42.15, -71.8],
      [42.7654, -71.4676],
    ],
  },
};

function interpolatePoints(coords: [number, number][], subdivisions = 6): RoutePoint[] {
  const raw: [number, number][] = [];
  for (let i = 0; i < coords.length - 1; i++) {
    const [lat1, lng1] = coords[i];
    const [lat2, lng2] = coords[i + 1];
    for (let s = 0; s < subdivisions; s++) {
      const t = s / subdivisions;
      raw.push([lat1 + (lat2 - lat1) * t, lng1 + (lng2 - lng1) * t]);
    }
  }
  raw.push(coords[coords.length - 1]);

  let cum = 0;
  return raw.map(([lat, lng], idx) => {
    if (idx > 0) {
      cum += haversineKm(raw[idx - 1][0], raw[idx - 1][1], lat, lng);
    }
    return {
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      cum_km: Number(cum.toFixed(3)),
    };
  });
}

export function buildRouteForHubs(origin: HubLocation, dest: HubLocation): BakedRoute {
  const directKey = `${origin.code}->${dest.code}`;
  const reverseKey = `${dest.code}->${origin.code}`;
  if (CORRIDOR_WAYPOINTS[directKey]) {
    const pts = interpolatePoints(CORRIDOR_WAYPOINTS[directKey].coords);
    return {
      key: directKey,
      corridor_label: CORRIDOR_WAYPOINTS[directKey].label,
      distance_km: pts[pts.length - 1].cum_km,
      points: pts,
    };
  }
  if (CORRIDOR_WAYPOINTS[reverseKey]) {
    const reversed = [...CORRIDOR_WAYPOINTS[reverseKey].coords].reverse();
    const pts = interpolatePoints(reversed);
    return {
      key: directKey,
      corridor_label: CORRIDOR_WAYPOINTS[reverseKey].label,
      distance_km: pts[pts.length - 1].cum_km,
      points: pts,
    };
  }
  const midLat = (origin.lat + dest.lat) / 2 + 0.08;
  const midLng = (origin.lng + dest.lng) / 2 - 0.08;
  const pts = interpolatePoints([
    [origin.lat, origin.lng],
    [midLat, midLng],
    [dest.lat, dest.lng],
  ]);
  return {
    key: directKey,
    corridor_label: "Regional Corridor",
    distance_km: pts[pts.length - 1].cum_km,
    points: pts,
  };
}
