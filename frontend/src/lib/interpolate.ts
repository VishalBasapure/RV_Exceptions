import type { RoutePoint } from "@/types/domain";

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function bearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const y = Math.sin(((lng2 - lng1) * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180);
  const x =
    Math.cos((lat1 * Math.PI) / 180) * Math.sin((lat2 * Math.PI) / 180) -
    Math.sin((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.cos(((lng2 - lng1) * Math.PI) / 180);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function positionAlongRoute(
  points: RoutePoint[],
  progressKm: number
): { lat: number; lng: number; heading_deg: number } {
  if (points.length === 0) return { lat: 12.9716, lng: 77.5946, heading_deg: 0 };
  if (points.length === 1 || progressKm <= 0) {
    const next = points[1] ?? points[0];
    return {
      lat: points[0].lat,
      lng: points[0].lng,
      heading_deg: bearingDeg(points[0].lat, points[0].lng, next.lat, next.lng),
    };
  }
  const last = points[points.length - 1];
  if (progressKm >= last.cum_km) {
    const prev = points[points.length - 2];
    return {
      lat: last.lat,
      lng: last.lng,
      heading_deg: bearingDeg(prev.lat, prev.lng, last.lat, last.lng),
    };
  }
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (progressKm >= a.cum_km && progressKm <= b.cum_km) {
      const span = Math.max(0.0001, b.cum_km - a.cum_km);
      const t = (progressKm - a.cum_km) / span;
      return {
        lat: a.lat + (b.lat - a.lat) * t,
        lng: a.lng + (b.lng - a.lng) * t,
        heading_deg: bearingDeg(a.lat, a.lng, b.lat, b.lng),
      };
    }
  }
  return { lat: last.lat, lng: last.lng, heading_deg: 0 };
}

export function splitRouteTrail(
  points: RoutePoint[],
  progressKm: number
): { covered: [number, number][]; remaining: [number, number][] } {
  if (points.length < 2) return { covered: [], remaining: [] };
  const cur = positionAlongRoute(points, progressKm);
  const covered: [number, number][] = [];
  const remaining: [number, number][] = [];

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.cum_km <= progressKm) {
      covered.push([p.lat, p.lng]);
    } else {
      remaining.push([p.lat, p.lng]);
    }
  }

  covered.push([cur.lat, cur.lng]);
  remaining.unshift([cur.lat, cur.lng]);

  return { covered, remaining };
}

/**
 * Projects a live GPS coordinate onto the planned route polyline (Origin -> Destination)
 * and computes exact travelled progress along the corridor in kilometers.
 */
export function projectOntoRoute(
  points: RoutePoint[],
  lat: number,
  lng: number
): { progress_km: number; deviation_km: number } {
  if (points.length === 0) {
    return { progress_km: 0, deviation_km: 0 };
  }
  if (points.length === 1) {
    return {
      progress_km: 0,
      deviation_km: Number(haversineKm(lat, lng, points[0].lat, points[0].lng).toFixed(2)),
    };
  }

  let bestProgressKm = 0;
  let minDistKm = Number.POSITIVE_INFINITY;

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const meanLatRad = (((a.lat + b.lat) / 2) * Math.PI) / 180;
    const kmPerLat = 111.32;
    const kmPerLng = 111.32 * Math.max(0.1, Math.cos(meanLatRad));

    const ax = a.lng * kmPerLng;
    const ay = a.lat * kmPerLat;
    const bx = b.lng * kmPerLng;
    const by = b.lat * kmPerLat;
    const px = lng * kmPerLng;
    const py = lat * kmPerLat;

    const abx = bx - ax;
    const aby = by - ay;
    const abLenSq = abx * abx + aby * aby;
    const t =
      abLenSq > 1e-9
        ? Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / abLenSq))
        : 0;

    const projLat = a.lat + (b.lat - a.lat) * t;
    const projLng = a.lng + (b.lng - a.lng) * t;
    const distKm = haversineKm(lat, lng, projLat, projLng);

    if (distKm < minDistKm) {
      minDistKm = distKm;
      bestProgressKm = a.cum_km + (b.cum_km - a.cum_km) * t;
    }
  }

  const totalKm = points[points.length - 1].cum_km;
  return {
    progress_km: Number(Math.max(0, Math.min(totalKm, bestProgressKm)).toFixed(2)),
    deviation_km: Number(minDistKm.toFixed(2)),
  };
}
