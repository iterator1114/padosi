import { z } from 'zod';
import { LocalText } from '@/modules/colony/schemas.js';
import { MAX_UNITS } from './rules.js';

/** Colony setup by the Padosi team (Figma CON-03, CON-04; BE-41, BE-42) and the public invite link. */

export const STATUSES = ['setup', 'pilot', 'live', 'paused'] as const;
const Status = z
  .enum(STATUSES)
  .describe(
    '`setup` = hidden from search while being prepared. `pilot` and `live` = residents can find and join it. `paused` = hidden again',
  );
const Kind = z.enum(['gated', 'open']).describe('`gated` society or `open` colony');
const Language = z.enum(['en', 'hi']);

const NameIn = z.object({
  en: z.string().trim().min(2).max(80).describe('English name'),
  hi: z.string().trim().min(1).max(80).optional().describe('Hindi name in Devanagari. Leave out if unknown'),
});

const Lng = z.number().min(-180).max(180);
const Lat = z.number().min(-90).max(90);
const Position = z.tuple([Lng, Lat]);
const Ring = z
  .array(Position)
  .min(4)
  .refine((r) => r[0]![0] === r.at(-1)![0] && r[0]![1] === r.at(-1)![1], {
    message: 'A ring must end where it starts',
  });
const Polygon = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('Polygon'), coordinates: z.array(Ring).min(1).max(20) }),
    z.object({
      type: z.literal('MultiPolygon'),
      coordinates: z.array(z.array(Ring).min(1).max(20)).min(1).max(20),
    }),
  ])
  .describe('GeoJSON Polygon or MultiPolygon, [longitude, latitude] pairs. Optional for now')
  .meta({
    examples: [
      {
        type: 'Polygon',
        coordinates: [
          [
            [77.0801, 28.4211],
            [77.0862, 28.4211],
            [77.0862, 28.4262],
            [77.0801, 28.4262],
            [77.0801, 28.4211],
          ],
        ],
      },
    ],
  });

export const UnitIn = z.object({
  block: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .nullish()
    .describe('Block or tower name, like "Block A" or "Tower 3". Leave out when the colony has no blocks'),
  label: z.string().trim().min(1).max(20).describe('Flat or house number, like "101" or "A-101"'),
  type: z.enum(['flat', 'house', 'shop', 'plot']).default('flat'),
});
const Units = z
  .array(UnitIn)
  .max(MAX_UNITS)
  .describe(
    `Flats and houses, up to ${MAX_UNITS} per call. The console reads the CSV (block, flat, type) or makes them from a range. A flat that is already there is skipped`,
  );

export const IdParams = z.object({ id: z.uuid().describe('Colony (neighbourhood) id') });

export const CreateBody = z.object({
  name: NameIn,
  area: NameIn.optional().describe('Sector or locality, like "Sector 56"'),
  city: NameIn,
  kind: Kind.default('gated'),
  status: z.enum(['setup', 'pilot']).default('pilot').describe('`pilot` = residents can join now'),
  location: z.object({ lat: Lat, lng: Lng }).describe('Pin at the main gate or the middle of the colony'),
  polygon: Polygon.optional(),
  languages: z.array(Language).min(1).max(2).default(['en', 'hi']),
  units: Units.default([]),
});

const Warnings = z
  .object({
    overlaps: z
      .array(z.object({ id: z.uuid(), name: LocalText }))
      .describe('Colonies whose boundary overlaps this one. Check it is not the same colony twice'),
    pin_outside: z.boolean().describe('The pin is outside the polygon'),
  })
  .describe('Saved anyway. Show them so the team can fix the data');

export const CreateResult = z.object({
  id: z.uuid(),
  invite_code: z.string(),
  invite_url: z.string(),
  units_imported: z.int(),
  blocks_created: z.int(),
  warnings: Warnings,
});

export const UnitsBody = z.object({ units: Units.min(1) });
export const UnitsResult = z.object({
  units_imported: z.int(),
  blocks_created: z.int(),
  skipped: z.int().describe('Already there'),
});

export const ListQuery = z.object({
  q: z.string().trim().max(80).optional().describe('Part of the colony, area or city name'),
  status: Status.optional(),
  cursor: z.string().max(200).optional().describe('next_cursor from the previous page'),
});

const Counts = {
  units: z.int().describe('Flats and houses'),
  residents: z.int().describe('People with a home here, waiting or verified'),
  verified: z.int().describe('Verified residents'),
  admins: z.int().describe('RWA admins'),
  open_claims: z.int().describe('RWA admin claims waiting for the Padosi team'),
};

export const ListItem = z.object({
  id: z.uuid(),
  name: LocalText,
  area: LocalText.nullable(),
  city: LocalText.nullable(),
  status: Status,
  kind: Kind,
  ...Counts,
  created_at: z.iso.datetime(),
});
export const ListResult = z.object({ data: z.array(ListItem), next_cursor: z.string().nullable() });

export const Detail = ListItem.extend({
  languages: z.array(Language),
  location: z.object({ lat: z.number(), lng: z.number() }).nullable(),
  has_polygon: z.boolean(),
  blocks: z.array(z.object({ id: z.uuid(), name: LocalText, units: z.int() })),
  launched_at: z.iso.datetime().nullable(),
  invite_code: z.string(),
  invite_url: z.string().describe('Share on WhatsApp. The QR on the poster opens it'),
  poster_pdf_url: z
    .string()
    .describe(
      'A4 poster with the QR, English and Hindi. Send the access token: fetch it, then save or print',
    ),
  claim_url: z.string().describe('Send to the RWA committee: they log in to RWA web and claim admin access'),
});

export const PatchBody = z
  .object({
    name: NameIn.optional(),
    status: Status.optional(),
    kind: Kind.optional(),
    languages: z.array(Language).min(1).max(2).optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: 'Send at least one field' });

export const InviteParams = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{6,12}$/)
    .describe('The code at the end of the invite link'),
});
export const InviteResult = z.object({
  neighbourhood_id: z.uuid(),
  name: LocalText,
  area: LocalText.nullable(),
  city: LocalText.nullable(),
  families: z.int().describe('Homes with a verified resident. Hide the line when 0'),
});

export type CreateInput = z.infer<typeof CreateBody>;
export type UnitInput = z.infer<typeof UnitIn>;
export type PatchInput = z.infer<typeof PatchBody>;
export type ColonyStatus = (typeof STATUSES)[number];
export type PolygonInput = z.infer<typeof Polygon>;
