import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useRef } from 'react'

export type Point = { lat: number; lng: number }

/** India, when no city is picked yet. */
const INDIA: Point = { lat: 22.5, lng: 79 }

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

/** Red map pin, like the Figma boundary (the colony's middle). */
const pinIcon = () =>
  L.divIcon({
    className: '',
    iconSize: [24, 24],
    iconAnchor: [12, 22],
    html: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${css('--color-danger-strong')}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" fill="#fff"/><circle cx="12" cy="10" r="3"/></svg>`,
  })

/**
 * The colony boundary on OpenStreetMap (Figma CON-03 "Boundary"): each click adds a corner.
 * The pin shows the middle of the shape, which is saved as the colony's location.
 */
export function BoundaryMap({
  points,
  center,
  pin,
  onAdd,
  label,
}: {
  points: Point[]
  /** Where to look: the city's middle, or the boundary when there is one. */
  center: Point | null
  pin: Point | null
  onAdd: (p: Point) => void
  label: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const layer = useRef<L.LayerGroup | null>(null)
  const add = useRef(onAdd)
  add.current = onAdd

  useEffect(() => {
    const m = L.map(box.current!, { zoomControl: true, attributionControl: true }).setView(
      [INDIA.lat, INDIA.lng],
      5,
    )
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(m)
    m.on('click', (e: L.LeafletMouseEvent) => add.current({ lat: e.latlng.lat, lng: e.latlng.lng }))
    layer.current = L.layerGroup().addTo(m)
    map.current = m
    // The box can change size after the first paint (grid layout).
    const ro = new ResizeObserver(() => m.invalidateSize())
    ro.observe(box.current!)
    return () => {
      ro.disconnect()
      m.remove()
      map.current = null
    }
  }, [])

  useEffect(() => {
    const m = map.current
    if (!m || !center) return
    if (points.length >= 3) m.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng])), { maxZoom: 18 })
    else m.setView([center.lat, center.lng], Math.max(m.getZoom(), 14))
    // Only when the city changes; while drawing, the view stays where the team put it.
  }, [center?.lat, center?.lng])

  useEffect(() => {
    const g = layer.current
    if (!g) return
    g.clearLayers()
    const brand = css('--color-brand')
    const ll = points.map((p) => [p.lat, p.lng] as [number, number])
    if (ll.length >= 3)
      L.polygon(ll, {
        color: brand,
        weight: 2,
        fillColor: brand,
        fillOpacity: 0.15,
        interactive: false,
      }).addTo(g)
    else if (ll.length === 2) L.polyline(ll, { color: brand, weight: 2, interactive: false }).addTo(g)
    for (const p of ll)
      L.circleMarker(p, {
        radius: 5,
        color: brand,
        weight: 2,
        fillColor: '#fff',
        fillOpacity: 1,
        interactive: false,
      }).addTo(g)
    if (pin) L.marker([pin.lat, pin.lng], { icon: pinIcon(), interactive: false }).addTo(g)
  }, [points, pin])

  return (
    <div
      ref={box}
      role="application"
      aria-label={label}
      className="bg-brand-subtle z-0 h-[360px] w-full overflow-hidden rounded-xl lg:h-[440px]"
    />
  )
}

/** Middle of the shape (area-weighted), saved as the colony's pin. */
export function centroid(points: Point[]): Point | null {
  if (points.length === 0) return null
  if (points.length < 3) return average(points)
  let a = 0
  let x = 0
  let y = 0
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!
    const q = points[(i + 1) % points.length]!
    const f = p.lng * q.lat - q.lng * p.lat
    a += f
    x += (p.lng + q.lng) * f
    y += (p.lat + q.lat) * f
  }
  if (Math.abs(a) < 1e-12) return average(points)
  return { lng: x / (3 * a), lat: y / (3 * a) }
}

const average = (ps: Point[]) => ({
  lat: ps.reduce((s, p) => s + p.lat, 0) / ps.length,
  lng: ps.reduce((s, p) => s + p.lng, 0) / ps.length,
})

/** Area in km² (flat-earth formula: fine for a colony). */
export function areaKm2(points: Point[]): number {
  if (points.length < 3) return 0
  const lat0 = (points.reduce((s, p) => s + p.lat, 0) / points.length) * (Math.PI / 180)
  const R = 6371.0088
  const xy = points.map((p) => ({
    x: R * p.lng * (Math.PI / 180) * Math.cos(lat0),
    y: R * p.lat * (Math.PI / 180),
  }))
  let a = 0
  for (let i = 0; i < xy.length; i++) {
    const p = xy[i]!
    const q = xy[(i + 1) % xy.length]!
    a += p.x * q.y - q.x * p.y
  }
  return Math.abs(a) / 2
}

/** GeoJSON Polygon for the backend: [lng, lat] pairs, closed. */
export function toPolygon(points: Point[]) {
  const ring = points.map((p) => [round(p.lng), round(p.lat)] as [number, number])
  ring.push(ring[0]!)
  return { type: 'Polygon' as const, coordinates: [ring] }
}

const round = (n: number) => Math.round(n * 1e7) / 1e7
