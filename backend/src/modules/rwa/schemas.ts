import { z } from 'zod';
import { LocalText } from '@/modules/colony/schemas.js';
import { ApprovalsSummary } from '@/modules/verification/schemas.js';

export const NeighbourhoodParams = z.object({
  id: z.uuid().describe('Colony id: a membership in GET /v1/me with admin_roles not empty'),
});

const notYet = (what: string) =>
  z.null().describe(`Always null until the ${what} module is built: hide this card`);

export const DashboardResult = z.object({
  colony: z
    .object({
      id: z.uuid(),
      name: LocalText,
      area: LocalText.nullable(),
      city: LocalText.nullable(),
      families: z.int().describe('Homes with a verified resident: "412 families"'),
      people: z.int().describe('Verified residents: "1,086 people"'),
      owners: z.int().describe('Homes with a verified owner: the "Owners 268" chip'),
      tenants: z.int().describe('Homes with a verified tenant: the "Tenants 144" chip'),
    })
    .describe('Header: "Shanti Nagar RWA · Sector 12, Dwarka · 412 families"'),
  me: z.object({
    admin_roles: z
      .array(z.string())
      .describe('Shown under the name, like Secretary. The name comes from GET /v1/me'),
  }),
  approvals: ApprovalsSummary,
  last_notice: notYet('notices'),
  collections: notYet('billing'),
  complaints: notYet('complaints'),
  colony_status: notYet('colony status'),
  plan: notYet('plans').describe('The "Free trial · 18 days left" box'),
});
