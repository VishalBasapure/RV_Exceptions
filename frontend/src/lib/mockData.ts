import type { BakedRoute, HubLocation, RoutePoint, User, Vehicle } from "@/types/domain";
import { haversineKm } from "./interpolate";

export const HUB_LOCATIONS: HubLocation[] = [
  { id: "hub-blr", code: "BLR", name: "Peenya Warehouse, Bengaluru", kind: "WAREHOUSE", lat: 13.0285, lng: 77.5197 },
  { id: "hub-ecp", code: "ECP", name: "Electronic City Hub", kind: "HUB", lat: 12.8452, lng: 77.6602 },
  { id: "hub-wfd", code: "WFD", name: "Whitefield Branch", kind: "BRANCH", lat: 12.9698, lng: 77.7499 },
  { id: "hub-yhk", code: "YHK", name: "Yelahanka Hub", kind: "HUB", lat: 13.1007, lng: 77.5963 },
  { id: "hub-mys", code: "MYS", name: "Mysuru Branch", kind: "BRANCH", lat: 12.2958, lng: 76.6394 },
  { id: "hub-tum", code: "TUM", name: "Tumakuru Hub", kind: "HUB", lat: 13.3379, lng: 77.1173 },
  { id: "hub-hsn", code: "HSN", name: "Hassan Branch", kind: "BRANCH", lat: 13.0068, lng: 76.1004 },
  { id: "hub-mng", code: "MNG", name: "Mangaluru Branch", kind: "BRANCH", lat: 12.9141, lng: 74.856 },
  { id: "hub-hos", code: "HOS", name: "Hosur Branch", kind: "BRANCH", lat: 12.7409, lng: 77.8253 },
];

export const SEED_VEHICLES: Omit<Vehicle, "current_shipment_id" | "current_tracking_code">[] = [
  { id: "veh-01", truck_code: "KA-01-TRK-01", driver_name: "Darryl Philbin" },
  { id: "veh-02", truck_code: "KA-01-TRK-02", driver_name: "Lonny Collins" },
  { id: "veh-03", truck_code: "KA-02-TRK-03", driver_name: "Ravi Kumar" },
  { id: "veh-04", truck_code: "KA-02-TRK-04", driver_name: "Madge Madsen" },
  { id: "veh-05", truck_code: "KA-03-TRK-05", driver_name: "Arjun Gowda" },
  { id: "veh-06", truck_code: "KA-03-TRK-06", driver_name: "Jerry DiCanio" },
  { id: "veh-07", truck_code: "KA-04-TRK-07", driver_name: "Nate Nickerson" },
  { id: "veh-08", truck_code: "KA-04-TRK-08", driver_name: "Karthik Nair" },
  { id: "veh-09", truck_code: "KA-05-TRK-09", driver_name: "Val Johnson" },
  { id: "veh-10", truck_code: "KA-05-TRK-10", driver_name: "Deepak Shetty" },
  { id: "veh-11", truck_code: "KA-09-TRK-11", driver_name: "Matt Vance" },
  { id: "veh-12", truck_code: "KA-19-TRK-12", driver_name: "Suresh Rao" },
];

export const SKU_CATALOG = [
  { code: "COPY-20LB", label: "20lb Standard Copy Paper", case_weight_kg: 9.2 },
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
  "BLR->MYS": {
    label: "NH-275",
    coords: [
      [13.0285, 77.5197],
      [12.912, 77.456],
      [12.721, 77.281],
      [12.522, 76.895],
      [12.2958, 76.6394],
    ],
  },
  "BLR->TUM": {
    label: "NH-48 N",
    coords: [
      [13.0285, 77.5197],
      [13.103, 77.392],
      [13.218, 77.235],
      [13.3379, 77.1173],
    ],
  },
  "BLR->ECP": {
    label: "NICE Ring Rd / NH-44",
    coords: [
      [13.0285, 77.5197],
      [12.931, 77.516],
      [12.868, 77.589],
      [12.8452, 77.6602],
    ],
  },
  "BLR->WFD": {
    label: "ORR East",
    coords: [
      [13.0285, 77.5197],
      [13.035, 77.592],
      [13.005, 77.678],
      [12.9698, 77.7499],
    ],
  },
  "BLR->YHK": {
    label: "NH-44 N / ORR",
    coords: [
      [13.0285, 77.5197],
      [13.048, 77.558],
      [13.1007, 77.5963],
    ],
  },
  "BLR->HSN": {
    label: "NH-75 W",
    coords: [
      [13.0285, 77.5197],
      [13.068, 77.384],
      [13.041, 76.89],
      [12.985, 76.48],
      [13.0068, 76.1004],
    ],
  },
  "HSN->MNG": {
    label: "NH-75 Shiradi",
    coords: [
      [13.0068, 76.1004],
      [12.942, 75.785],
      [12.869, 75.402],
      [12.894, 75.11],
      [12.9141, 74.856],
    ],
  },
  "ECP->HOS": {
    label: "NH-44 S",
    coords: [
      [12.8452, 77.6602],
      [12.796, 77.734],
      [12.7409, 77.8253],
    ],
  },
  "TUM->HSN": {
    label: "NH-75 / SH-21",
    coords: [
      [13.3379, 77.1173],
      [13.21, 76.76],
      [13.09, 76.41],
      [13.0068, 76.1004],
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
  return raw
    .filter((pt) => Array.isArray(pt) && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])))
    .map(([rawLat, rawLng], idx, arr) => {
      const lat = Number(rawLat);
      const lng = Number(rawLng);
      if (idx > 0) {
        cum += haversineKm(Number(arr[idx - 1][0]), Number(arr[idx - 1][1]), lat, lng);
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
  const oLat = Number.isFinite(Number(origin?.lat)) ? Number(origin.lat) : 12.9716;
  const oLng = Number.isFinite(Number(origin?.lng)) ? Number(origin.lng) : 77.5946;
  const dLat = Number.isFinite(Number(dest?.lat)) ? Number(dest.lat) : oLat;
  const dLng = Number.isFinite(Number(dest?.lng)) ? Number(dest.lng) : oLng;
  const midLat = (oLat + dLat) / 2 + 0.04;
  const midLng = (oLng + dLng) / 2 - 0.04;
  const pts = interpolatePoints([
    [oLat, oLng],
    [midLat, midLng],
    [dLat, dLng],
  ]);
  return {
    key: directKey,
    corridor_label: "Karnataka Corridor",
    distance_km: pts[pts.length - 1].cum_km,
    points: pts,
  };
}
