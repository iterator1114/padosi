import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../../api/client'
import { useI18n } from '../../i18n'

export type Point = { lat: number; lng: number }

/** India, when no city is picked yet. */
const INDIA: Point = { lat: 22.5, lng: 79 }

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

const STREET = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const STREET_CREDIT = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
const SATELLITE =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
const SATELLITE_CREDIT = 'Imagery &copy; Esri, Maxar, Earthstar Geographics'

type Place = {
  name: string
  where: string
  lat: number
  lng: number
  /** [south, north, west, east] */
  box: [number, number, number, number] | null
}

type PhotonFeature = {
  properties: {
    name?: string
    district?: string
    city?: string
    county?: string
    state?: string
    postcode?: string
    extent?: [number, number, number, number]
  }
  geometry: { coordinates: [number, number] }
}

/**
 * Suggestions while typing, from Photon (OpenStreetMap data, made for search-as-you-type).
 * Limited to India, and nearer places first when the city is known.
 */
async function osmPlaces(q: string, near: Point | null, signal: AbortSignal): Promise<Place[]> {
  const p = new URLSearchParams({ q, limit: '15', lang: 'en', bbox: '68,6,98,37' })
  if (near) {
    p.set('lat', String(near.lat))
    p.set('lon', String(near.lng))
  }
  const res = await fetch(`https://photon.komoot.io/api/?${p}`, { signal })
  if (!res.ok) throw new Error(String(res.status))
  const json = (await res.json()) as { features: PhotonFeature[] }
  const seen = new Set<string>()
  return json.features
    .filter((f) => f.properties.name)
    .map((f) => {
      const x = f.properties
      const where = [x.district ?? x.city ?? x.county, x.state, x.postcode].filter(Boolean)
      const e = x.extent
      return {
        name: x.name!,
        where: [...new Set(where)].join(', '),
        lat: f.geometry.coordinates[1],
        lng: f.geometry.coordinates[0],
        // Photon extent: [west, north, east, south]
        box: e ? ([e[3], e[1], e[0], e[2]] as Place['box']) : null,
      }
    })
    .filter((x) => {
      // The same place often comes as a node, a way and a relation: show it once.
      const key = `${x.name}|${x.where}`.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, 8)
}

/** Set when our server cannot search (no Ola Maps key, route not deployed, Ola down): use OpenStreetMap. */
let olaOff = false
const OLA_WAIT_MS = 4000

/**
 * Ola Maps through our server (better coverage of Indian colonies). If the server does not answer in
 * 4 seconds or fails, OpenStreetMap (Photon) answers instead, so typing always shows suggestions.
 */
async function findPlaces(q: string, near: Point | null, signal: AbortSignal): Promise<Place[]> {
  if (!olaOff) {
    const p = new URLSearchParams({ q })
    if (near) {
      p.set('lat', String(near.lat))
      p.set('lng', String(near.lng))
    }
    try {
      const r = await Promise.race([
        api<{ data: { name: string; where: string; lat: number; lng: number }[] }>(
          'GET',
          `/admin/places?${p}`,
        ),
        new Promise<never>((_, no) => setTimeout(() => no(new ApiError('TIMEOUT')), OLA_WAIT_MS)),
      ])
      if (signal.aborted) throw new DOMException('aborted', 'AbortError')
      if (r.data.length > 0) return r.data.map((x) => ({ ...x, box: null }))
    } catch (e) {
      if (e instanceof DOMException) throw e
      const code = e instanceof ApiError ? e.code : 'NETWORK'
      // Login problems are real errors; everything else means "use OpenStreetMap".
      if (['MFA_REQUIRED', 'TOKEN_INVALID', 'ROLE_FORBIDDEN'].includes(code)) throw e
      if (['UPSTREAM_UNAVAILABLE', 'NOT_FOUND'].includes(code)) olaOff = true
    }
  }
  return osmPlaces(q, near, signal)
}

/**
 * Coordinates typed or pasted: "28.4211, 77.0801", or a Google Maps link (…/@28.42,77.08,17z or
 * …!3d28.42!4d77.08 or ?q=28.42,77.08). Short links (maps.app.goo.gl) do not carry them.
 */
export function readCoordinates(text: string): Point | null {
  const t = text.trim()
  const patterns = [
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /[?&](?:q|query|ll)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/,
    /^(-?\d{1,2}\.\d+)\s*[, ]\s*(-?\d{1,3}\.\d+)$/,
  ]
  for (const re of patterns) {
    const m = re.exec(t)
    if (!m) continue
    const lat = Number(m[1])
    const lng = Number(m[2])
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng }
  }
  return null
}

/** Round handle: a corner (white with a coloured ring) or an edge's middle (small, faded, "+"). */
const handleIcon = (color: string, middle: boolean, bad = false) =>
  L.divIcon({
    className: '',
    iconSize: middle ? [12, 12] : [16, 16],
    iconAnchor: middle ? [6, 6] : [8, 8],
    html: middle
      ? `<div title="+" style="width:12px;height:12px;border-radius:50%;background:#fff;border:2px solid ${color};opacity:.6;cursor:copy"></div>`
      : `<div style="width:16px;height:16px;border-radius:50%;background:${bad ? color : '#fff'};border:2.5px solid ${color};cursor:move;box-sizing:border-box"></div>`,
  })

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
  onDraw,
  onChange,
  label,
  readOnly = false,
}: {
  points: Point[]
  /** Where to look: the city's middle, or the boundary when there is one. */
  center: Point | null
  pin: Point | null
  /** A click in Draw mode: one more corner. */
  onAdd?: (p: Point) => void
  /** A shape drawn by hand in Draw mode: replaces the boundary. */
  onDraw?: (ps: Point[]) => void
  /** A corner dragged, a corner added from an edge's middle, or a corner removed (right-click). */
  onChange?: (ps: Point[]) => void
  label: string
  /** Only shows the saved boundary (colony page): no search, no drawing, the map can be moved. */
  readOnly?: boolean
}) {
  const { t } = useI18n()
  const box = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const layer = useRef<L.LayerGroup | null>(null)
  const tiles = useRef<L.TileLayer | null>(null)
  const [satellite, setSatellite] = useState(false)
  const [q, setQ] = useState('')
  const [places, setPlaces] = useState<Place[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const picked = useRef<string | null>(null)
  const first = useRef(points)
  const add = useRef(onAdd)
  add.current = onAdd
  const draw = useRef(onDraw)
  draw.current = onDraw
  const change = useRef(onChange)
  change.current = onChange
  /** Draw: the map stays still, press and drag draws, a click adds a corner. Move: drag pans the map. */
  const [mode, setMode] = useState<'draw' | 'move'>(readOnly ? 'move' : 'draw')
  const modeRef = useRef(mode)
  modeRef.current = mode

  useEffect(() => {
    // No double-click zoom: two quick corner clicks must not zoom (and move) the map.
    const m = L.map(box.current!, {
      zoomControl: true,
      attributionControl: true,
      doubleClickZoom: false,
    }).setView([INDIA.lat, INDIA.lng], 5)
    // A saved draft: show its corners once. After that the view moves only when the team moves it.
    const start = first.current
    if (start.length) m.fitBounds(L.latLngBounds(start.map((p) => [p.lat, p.lng])), { maxZoom: 18 })
    layer.current = L.layerGroup().addTo(m)
    map.current = m

    // Drawing with the mouse, a finger or a pen. A press that hardly moves is a click: one corner.
    const el = m.getContainer()
    const stroke = L.polyline([], {
      color: css('--color-danger-strong'),
      weight: 2,
      dashArray: '4 4',
      interactive: false,
    }).addTo(m)
    let path: L.Point[] | null = null
    let pointerId: number | null = null
    const at = (e: PointerEvent) => m.mouseEventToContainerPoint(e as unknown as MouseEvent)
    const down = (e: PointerEvent) => {
      if (modeRef.current !== 'draw' || e.button !== 0 || pointerId !== null) return
      // Controls and corner handles have their own dragging.
      if ((e.target as HTMLElement).closest('.leaflet-control, .leaflet-marker-icon')) return
      pointerId = e.pointerId
      el.setPointerCapture(e.pointerId)
      path = [at(e)]
      e.preventDefault()
    }
    const move = (e: PointerEvent) => {
      if (!path || e.pointerId !== pointerId) return
      const p = at(e)
      if (p.distanceTo(path[path.length - 1]!) < 4) return
      path.push(p)
      stroke.setLatLngs(path.map((x) => m.containerPointToLatLng(x)))
    }
    const up = (e: PointerEvent) => {
      if (!path || e.pointerId !== pointerId) return
      const done = path
      path = null
      pointerId = null
      stroke.setLatLngs([])
      const length = done.reduce((sum, p, i) => (i ? sum + p.distanceTo(done[i - 1]!) : 0), 0)
      const toPoint = (x: L.Point) => {
        const ll = m.containerPointToLatLng(x)
        return { lat: ll.lat, lng: ll.lng }
      }
      if (length < 8) add.current?.(toPoint(done[0]!))
      else {
        const corners = simplify(closeLoop(done), 4)
        if (corners.length >= 3) draw.current?.(corners.map(toPoint))
      }
    }
    const cancel = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      path = null
      pointerId = null
      stroke.setLatLngs([])
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', cancel)
    // The box can change size after the first paint (grid layout).
    const ro = new ResizeObserver(() => m.invalidateSize())
    ro.observe(box.current!)
    return () => {
      ro.disconnect()
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', cancel)
      m.remove()
      map.current = null
      tiles.current = null
    }
  }, [])

  useEffect(() => {
    const m = map.current
    if (!m) return
    if (mode === 'draw') {
      m.dragging.disable()
      m.getContainer().style.cursor = 'crosshair'
    } else {
      m.dragging.enable()
      m.getContainer().style.cursor = ''
    }
  }, [mode])

  // Map or satellite photo. Satellite shows walls and gates, so corners land in the right place.
  useEffect(() => {
    const m = map.current
    if (!m) return
    tiles.current?.remove()
    tiles.current = L.tileLayer(satellite ? SATELLITE : STREET, {
      maxZoom: 19,
      maxNativeZoom: satellite ? 18 : 19,
      attribution: satellite ? SATELLITE_CREDIT : STREET_CREDIT,
    }).addTo(m)
  }, [satellite])

  // Suggestions 300 ms after the last key, 3 letters or more. A newer search cancels the older one.
  useEffect(() => {
    const text = q.trim()
    const at = readCoordinates(text)
    if (at) {
      setPlaces([
        {
          name: t('cn_go_coordinates'),
          where: `${at.lat.toFixed(5)}, ${at.lng.toFixed(5)}`,
          ...at,
          box: null,
        },
      ])
      setActive(0)
      return
    }
    if (text.length < 3 || text === picked.current) {
      setPlaces(null)
      setSearching(false)
      return
    }
    const ctl = new AbortController()
    const timer = setTimeout(() => {
      setSearching(true)
      setSearchError(null)
      findPlaces(text, center, ctl.signal)
        .then((found) => {
          setPlaces(found)
          setActive(0)
        })
        .catch((e) => {
          if ((e as Error).name !== 'AbortError') setSearchError(t('cn_search_failed'))
        })
        .finally(() => !ctl.signal.aborted && setSearching(false))
    }, 300)
    return () => {
      clearTimeout(timer)
      ctl.abort()
    }
  }, [q, center?.lat, center?.lng]) // eslint-disable-line react-hooks/exhaustive-deps

  function go(p: Place) {
    const m = map.current
    if (!m) return
    setPlaces(null)
    if (!readCoordinates(q)) {
      picked.current = p.name
      setQ(p.name)
    }
    if (p.box) {
      const [s, n, w, e] = p.box
      m.fitBounds(
        [
          [s, w],
          [n, e],
        ],
        { maxZoom: 18 },
      )
    } else m.setView([p.lat, p.lng], 17)
  }

  useEffect(() => {
    const m = map.current
    if (!m || !center) return
    // Only when the city changes. Clicking corners never moves the map.
    if (points.length === 0) m.setView([center.lat, center.lng], Math.max(m.getZoom(), 13))
  }, [center?.lat, center?.lng])

  useEffect(() => {
    const g = layer.current
    if (!g) return
    g.clearLayers()
    const crossing = selfCrossing(points)
    const brand = crossing
      ? css('--color-danger-strong')
      : css(satellite ? '--color-accent' : '--color-brand')
    const ll = points.map((p) => L.latLng(p.lat, p.lng))
    const shape =
      ll.length >= 3
        ? L.polygon(ll, {
            color: brand,
            weight: satellite ? 3 : 2,
            fillColor: brand,
            fillOpacity: 0.15,
            interactive: false,
          }).addTo(g)
        : ll.length === 2
          ? L.polyline(ll, { color: brand, weight: 2, interactive: false }).addTo(g)
          : null
    const toPoints = (xs: L.LatLng[]) => xs.map((x) => ({ lat: x.lat, lng: x.lng }))

    if (readOnly) {
      if (pin) L.marker([pin.lat, pin.lng], { icon: pinIcon(), interactive: false }).addTo(g)
      return
    }

    // Corners: drag to move (the shape follows), right-click to remove.
    const live = [...ll]
    ll.forEach((p, i) => {
      const bad = crossing !== null && crossing.corners.includes(i)
      const corner = L.marker(p, {
        icon: handleIcon(brand, false, bad),
        draggable: true,
        keyboard: false,
        zIndexOffset: bad ? 1000 : 0,
      })
      corner.on('drag', () => {
        live[i] = corner.getLatLng()
        shape?.setLatLngs([...live])
      })
      corner.on('dragend', () => change.current?.(toPoints(live)))
      corner.on('contextmenu', (e: L.LeafletMouseEvent) => {
        L.DomEvent.preventDefault(e.originalEvent)
        change.current?.(toPoints(ll.filter((_, j) => j !== i)))
      })
      corner.addTo(g)
    })

    // Middle of each edge: drag it to add a corner there.
    if (ll.length >= 2) {
      const edges = ll.length >= 3 ? ll.length : 1
      for (let i = 0; i < edges; i++) {
        const a = ll[i]!
        const b = ll[(i + 1) % ll.length]!
        const mid = L.marker(L.latLng((a.lat + b.lat) / 2, (a.lng + b.lng) / 2), {
          icon: handleIcon(brand, true),
          draggable: true,
          keyboard: false,
        })
        mid.on('drag', () => shape?.setLatLngs([...ll.slice(0, i + 1), mid.getLatLng(), ...ll.slice(i + 1)]))
        mid.on('dragend', () =>
          change.current?.(toPoints([...ll.slice(0, i + 1), mid.getLatLng(), ...ll.slice(i + 1)])),
        )
        mid.addTo(g)
      }
    }
    if (pin) L.marker([pin.lat, pin.lng], { icon: pinIcon(), interactive: false }).addTo(g)
  }, [points, pin, satellite, readOnly])

  const tab = (on: boolean) =>
    `text-label cursor-pointer rounded-lg px-3 py-1.5 transition-colors ${on ? 'bg-surface text-ink shadow-card' : 'text-ink-2 hover:text-ink'}`
  return (
    <div className="flex flex-col gap-2">
      <div className={`flex flex-wrap items-center gap-2 ${readOnly ? 'justify-end' : ''}`}>
        {!readOnly && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const p = places?.[active]
              if (p) go(p)
            }}
            className="border-line focus-within:border-brand bg-surface relative flex min-w-[220px] flex-1 items-center gap-2 rounded-xl border px-3 py-2"
          >
            <span aria-hidden className="text-body text-ink-2">
              ⌕
            </span>
            <input
              value={q}
              onChange={(e) => {
                picked.current = null
                setQ(e.target.value)
              }}
              onKeyDown={(e) => {
                if (!places?.length) return
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  setActive((a) => (a + 1) % places.length)
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  setActive((a) => (a - 1 + places.length) % places.length)
                } else if (e.key === 'Escape') setPlaces(null)
              }}
              onBlur={() => setTimeout(() => setPlaces(null), 150)}
              role="combobox"
              aria-expanded={!!places?.length}
              aria-controls="map-places"
              aria-autocomplete="list"
              placeholder={t('cn_map_search')}
              aria-label={t('cn_map_search')}
              className="text-body text-ink placeholder:text-ink-2 min-w-0 flex-1 bg-transparent outline-none"
            />
            {searching && (
              <span
                aria-label={t('cn_searching')}
                className="border-brand size-4 shrink-0 animate-spin rounded-full border-2 border-t-transparent"
              />
            )}
            {places && (
              <ul
                id="map-places"
                role="listbox"
                className="bg-surface border-line shadow-card absolute top-full right-0 left-0 z-[1000] mt-1 flex max-h-64 flex-col overflow-y-auto rounded-xl border py-1"
              >
                {places.length === 0 ? (
                  <li className="text-caption text-ink-2 px-3 py-2">{t('cn_no_place')}</li>
                ) : (
                  places.map((p, i) => (
                    <li key={i} role="option" aria-selected={i === active}>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setActive(i)}
                        onClick={() => go(p)}
                        className={`flex w-full cursor-pointer flex-col px-3 py-2 text-left ${i === active ? 'bg-canvas' : ''}`}
                      >
                        <span className="text-body text-ink">{p.name}</span>
                        {p.where && <span className="text-caption text-ink-2">{p.where}</span>}
                      </button>
                    </li>
                  ))
                )}
                {!readCoordinates(q) && (
                  <li className="text-caption text-ink-2 border-line mt-1 border-t px-3 pt-2 pb-1">
                    {t('cn_paste_hint')}
                  </li>
                )}
              </ul>
            )}
          </form>
        )}
        <div className="bg-muted flex rounded-xl p-1" role="radiogroup" aria-label={t('cn_map_view')}>
          <button
            type="button"
            role="radio"
            aria-checked={!satellite}
            onClick={() => setSatellite(false)}
            className={tab(!satellite)}
          >
            {t('cn_view_map')}
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={satellite}
            onClick={() => setSatellite(true)}
            className={tab(satellite)}
          >
            {t('cn_view_satellite')}
          </button>
        </div>
      </div>
      {searchError && <p className="text-caption text-danger">{searchError}</p>}
      <div className="relative">
        <div
          ref={box}
          role="application"
          aria-label={label}
          className={`bg-brand-subtle z-0 w-full overflow-hidden rounded-xl ${readOnly ? 'h-[300px]' : 'h-[360px] lg:h-[440px]'}`}
        />
        {!readOnly && (
          <div
            role="radiogroup"
            aria-label={t('cn_map_mode')}
            className="bg-surface shadow-card absolute top-3 right-3 z-[500] flex rounded-xl p-1"
          >
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'draw'}
              onClick={() => setMode('draw')}
              className={tab(mode === 'draw')}
            >
              ✏️ {t('cn_mode_draw')}
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'move'}
              onClick={() => setMode('move')}
              className={tab(mode === 'move')}
            >
              ✋ {t('cn_mode_move')}
            </button>
          </div>
        )}
      </div>
      {!readOnly && (
        <p className="text-caption text-ink-2">{mode === 'draw' ? t('cn_draw_hint') : t('cn_move_hint')}</p>
      )}
    </div>
  )
}

type XY = { x: number; y: number }

/** Where segments ab and cd cross (not just touch at an end), or null. */
function cross(a: XY, b: XY, c: XY, d: XY): XY | null {
  const r = { x: b.x - a.x, y: b.y - a.y }
  const s = { x: d.x - c.x, y: d.y - c.y }
  const den = r.x * s.y - r.y * s.x
  if (Math.abs(den) < 1e-12) return null
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den
  const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den
  const e = 1e-9
  return t > e && t < 1 - e && u > e && u < 1 - e ? { x: a.x + t * r.x, y: a.y + t * r.y } : null
}

/**
 * Two edges of the boundary that cross, with the corners at their ends (to show in red), or null.
 * The backend refuses such a shape.
 */
export function selfCrossing(points: Point[]): { corners: number[] } | null {
  const n = points.length
  if (n < 4) return null
  const xy = points.map((p) => ({ x: p.lng, y: p.lat }))
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue // neighbours through the closing edge
      if (cross(xy[i]!, xy[(i + 1) % n]!, xy[j]!, xy[(j + 1) % n]!))
        return { corners: [i, (i + 1) % n, j, (j + 1) % n] }
    }
  }
  return null
}

/**
 * A hand-drawn line that goes past its start crosses itself. Keep the loop up to the first crossing and
 * drop the tail, so the shape closes where the line met itself.
 */
function closeLoop(path: L.Point[]): L.Point[] {
  for (let k = 2; k < path.length - 1; k++) {
    for (let m = 0; m < k - 1; m++) {
      const at = cross(path[m]!, path[m + 1]!, path[k]!, path[k + 1]!)
      if (at) return [L.point(at.x, at.y), ...path.slice(m + 1, k + 1)]
    }
  }
  return path
}

/** Fewer corners for a hand-drawn line (Douglas–Peucker, in screen pixels), at most 60. */
function simplify(ps: L.Point[], tolerance: number): L.Point[] {
  if (ps.length <= 3) return ps
  const keep = new Array<boolean>(ps.length).fill(false)
  keep[0] = keep[ps.length - 1] = true
  const stack: [number, number][] = [[0, ps.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    let far = -1
    let best = tolerance
    for (let i = a + 1; i < b; i++) {
      const d = L.LineUtil.pointToSegmentDistance(ps[i]!, ps[a]!, ps[b]!)
      if (d > best) {
        best = d
        far = i
      }
    }
    if (far !== -1) {
      keep[far] = true
      stack.push([a, far], [far, b])
    }
  }
  let out = ps.filter((_, i) => keep[i])
  // The end usually comes back near the start: the shape closes itself.
  if (out.length > 3 && out[0]!.distanceTo(out[out.length - 1]!) < 20) out = out.slice(0, -1)
  return out.length > 60 ? simplify(ps, tolerance * 1.5) : out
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
