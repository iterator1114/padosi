/**
 * Place search for the boundary map (Figma CON-03), through Ola Maps Places Autocomplete.
 * The key stays on the server. Ola's answer is read defensively: a prediction without coordinates is left out.
 */

export type PlaceHit = { name: string; where: string; lat: number; lng: number };

type Prediction = {
  description?: unknown;
  structured_formatting?: { main_text?: unknown; secondary_text?: unknown };
  geometry?: { location?: { lat?: unknown; lng?: unknown } };
};

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN);

export function readPredictions(body: unknown): PlaceHit[] {
  const list = (body as { predictions?: unknown } | null)?.predictions;
  if (!Array.isArray(list)) return [];
  const out: PlaceHit[] = [];
  for (const p of list as Prediction[]) {
    const lat = num(p.geometry?.location?.lat);
    const lng = num(p.geometry?.location?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    const description = str(p.description);
    const name = str(p.structured_formatting?.main_text) || description.split(',')[0]!.trim();
    if (!name) continue;
    const where =
      str(p.structured_formatting?.secondary_text) || description.split(',').slice(1).join(',').trim();
    out.push({ name, where, lat, lng });
  }
  return out;
}

export class PlacesUnavailable extends Error {}

export async function olaAutocomplete(
  cfg: { baseUrl: string; apiKey: string; timeoutMs: number },
  q: string,
  near: { lat: number; lng: number } | null,
): Promise<{ hits: PlaceHit[]; predictions: number }> {
  const params = new URLSearchParams({ input: q, api_key: cfg.apiKey });
  if (near) params.set('location', `${near.lat},${near.lng}`);
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}/places/v1/autocomplete?${params}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === 'TimeoutError';
    throw new PlacesUnavailable(timedOut ? 'ola maps timed out' : 'ola maps unreachable');
  }
  if (!res.ok) throw new PlacesUnavailable(`ola maps answered ${res.status}`);
  const body: unknown = await res.json().catch(() => null);
  const raw = (body as { predictions?: unknown } | null)?.predictions;
  return { hits: readPredictions(body), predictions: Array.isArray(raw) ? raw.length : 0 };
}
