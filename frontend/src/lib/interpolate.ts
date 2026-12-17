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
  if (points.length === 0) return { lat: 41.409, lng: -75.6624, heading_deg: 0 };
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
