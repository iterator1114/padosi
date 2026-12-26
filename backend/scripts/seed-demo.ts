import { createHmac } from 'node:crypto';
import pg from 'pg';
import { PiiCipher } from '@/platform/security/crypto.js';

/**
 * BE-18 demo colony for trying every screen: "Shanti Vihar Society" (Gurgaon, Sector 56), 3 blocks,
 * 40 flats, about 25 residents, join requests, notices with reads, feed posts, complaints in each
 * state, a status update and the timings board.
 *
 *   npm run seed            (once: India config and the city/area places)
 *   npm run seed:demo
 *
 * Demo logins use the test numbers below. Add them to .env so they get no SMS and take a fixed code:
 *   DEV_TEST_PHONES=9000000001,9000000002,9000000003,9000000004,9000000005,9000000006,9000000007,9000000008,9000000009
 *   DEV_TEST_OTP=123456
 *
 * Fixed ids + ON CONFLICT DO NOTHING: safe to run again. Times are set on the first run only,
 * except the live Colony Status reports, which every run moves to now.
 * Its own colony, so the integration tests on Sushant Lok are not affected. Never run on staging/prod.
 */
if (!['local', 'dev'].includes(process.env.APP_ENV ?? 'local')) {
  console.error('seed:demo only runs with APP_ENV=local or dev');
  process.exit(1);
}
const pepper = process.env.PHONE_HASH_PEPPER;
const piiKey = process.env.PII_ENCRYPTION_KEY;
if (!pepper || !piiKey) {
  console.error('PHONE_HASH_PEPPER and PII_ENCRYPTION_KEY must be set in .env');
  process.exit(1);
}
const pii = new PiiCipher(piiKey);

/** Demo ids: 01900000-0000-7000-8001-<n>. Kept apart from seed-dev (…-8000-…). */
const id = (n: number) => `01900000-0000-7000-8001-${String(n).padStart(12, '0')}`;
const AREA = '01900000-0000-7000-8000-000000000002'; // Sector 56, from `npm run seed`
const PLACE = id(1);
const NBHD = id(2);
const BLOCKS = { A: id(3), B: id(4), C: id(5) } as const;
const unitId = (label: string) => {
  const [b, num] = label.split('-') as ['A' | 'B' | 'C', string];
  return id(1000 + { A: 0, B: 100, C: 200 }[b] + (Number(num) % 100) + Math.floor(Number(num) / 100) * 10);
};

type Role = 'owner' | 'tenant' | 'family';
interface Person {
  n: number;
  name: string;
  flat: string | null;
  role?: Role;
  phone?: string; // demo login; others cannot log in
  admin?: string[];
  status?: 'verified' | 'pending';
  method?: 'founding' | 'rwa_approval' | 'vouch' | 'household';
  locale?: 'hi-IN' | 'en-IN';
  worker?: boolean;
  ops?: boolean;
}

// Demo logins. 9000000008 and 9000000009 are left free to try sign-up from the start.
const LOGINS: Person[] = [
  { n: 101, phone: '9000000001', name: 'Rakesh Mehta', flat: 'A-101', role: 'owner', admin: ['secretary'] },
  {
    n: 102,
    phone: '9000000002',
    name: 'Priya Sharma',
    flat: 'A-102',
    role: 'owner',
    admin: ['president'],
    locale: 'en-IN',
  },
  { n: 103, phone: '9000000003', name: 'Amit Verma', flat: 'B-201', role: 'tenant', locale: 'en-IN' },
  {
    n: 104,
    phone: '9000000004',
    name: 'Neha Gupta',
    flat: 'C-101',
    role: 'owner',
    status: 'pending',
    method: 'rwa_approval',
  },
  { n: 105, phone: '9000000005', name: 'Suresh Kumar', flat: null, worker: true },
  { n: 106, phone: '9000000006', name: 'Kavita Singh', flat: null, ops: true, locale: 'en-IN' },
  { n: 107, phone: '9000000007', name: 'Anjali Mehta', flat: 'A-101', role: 'family', method: 'household' },
];

// Sample neighbours: verified 40 days ago, no phone, cannot log in.
const SAMPLE: [string, string, Role][] = [
  ['Sunita Agarwal', 'A-103', 'owner'],
  ['Vikram Singh', 'A-104', 'tenant'],
  ['Meena Joshi', 'A-201', 'owner'],
  ['Arjun Nair', 'A-202', 'owner'],
  ['Pooja Bansal', 'A-301', 'tenant'],
  ['Deepak Yadav', 'A-302', 'owner'],
  ['Ritu Kapoor', 'A-401', 'owner'],
  ['Manoj Tiwari', 'B-101', 'owner'],
  ['Shalini Rao', 'B-102', 'tenant'],
  ['Harish Chandra', 'B-103', 'owner'],
  ['Farah Khan', 'B-202', 'owner'],
  ['Gurpreet Kaur', 'B-301', 'owner'],
  ['Naveen Reddy', 'B-302', 'tenant'],
  ['Lakshmi Iyer', 'B-401', 'owner'],
  ['Rahul Saxena', 'C-102', 'owner'],
  ['Kiran Desai', 'C-201', 'tenant'],
  ['Ashok Pandey', 'C-301', 'owner'],
];
// Two more join requests waiting for the RWA (with Neha's: three on the Approvals screen).
const PENDING: [string, string, Role, 'rwa_approval' | 'vouch'][] = [
  ['Rohan Malhotra', 'B-402', 'tenant', 'rwa_approval'],
  ['Divya Menon', 'C-302', 'owner', 'vouch'],
];

const people: Person[] = [
  ...LOGINS,
  ...SAMPLE.map(([name, flat, role], i): Person => ({ n: 200 + i, name, flat, role })),
  ...PENDING.map(([name, flat, role, method], i): Person => ({
    n: 300 + i,
    name,
    flat,
    role,
    status: 'pending',
    method,
  })),
];
const byName = (name: string) => id(people.find((p) => p.name === name)!.n);

const client = new pg.Client({
  connectionString: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL,
});
await client.connect();
const q = (text: string, values: unknown[] = []) => client.query(text, values);

try {
  const area = await q('SELECT 1 FROM places WHERE id = $1', [AREA]);
  if (area.rowCount === 0) throw new Error('Run `npm run seed` first (India config and Sector 56).');

  await q('BEGIN');

  // ---------------------------------------------------------------- colony, blocks, flats
  await q(
    `INSERT INTO places (id, country_code, parent_id, level, name) VALUES ($1, 'IN', $2, 'neighbourhood', $3)
     ON CONFLICT DO NOTHING`,
    [PLACE, AREA, JSON.stringify({ en: 'Shanti Vihar Society', hi: 'शांति विहार सोसाइटी' })],
  );
  for (const [b, pid] of Object.entries(BLOCKS))
    await q(
      `INSERT INTO places (id, country_code, parent_id, level, name) VALUES ($1, 'IN', $2, 'block', $3)
       ON CONFLICT DO NOTHING`,
      [pid, PLACE, JSON.stringify({ en: `Block ${b}`, hi: `ब्लॉक ${b}` })],
    );
  await q(
    `INSERT INTO neighbourhoods (id, place_id, status, kind) VALUES ($1, $2, 'pilot', 'gated') ON CONFLICT DO NOTHING`,
    [NBHD, PLACE],
  );
  const labels: string[] = [];
  for (const [b, perFloor] of [
    ['A', 4],
    ['B', 4],
    ['C', 2],
  ] as const)
    for (const floor of [1, 2, 3, 4]) for (let f = 1; f <= perFloor; f++) labels.push(`${b}-${floor}0${f}`);
  for (const label of labels)
    await q(
      `INSERT INTO units (id, neighbourhood_id, block_place_id, label, type) VALUES ($1, $2, $3, $4, 'flat')
       ON CONFLICT DO NOTHING`,
      [unitId(label), NBHD, BLOCKS[label[0] as 'A' | 'B' | 'C'], label],
    );

  // ---------------------------------------------------------------- people and homes
  for (const p of people) {
    const uid = id(p.n);
    const phone = p.phone ? `+91${p.phone}` : null;
    await q(
      `INSERT INTO users (id, phone_hash, phone_enc, country_code, name, roles, active_mode, locale)
       VALUES ($1, $2, $3, 'IN', $4, $5, $6, $7)
       ON CONFLICT DO NOTHING`,
      [
        uid,
        phone
          ? createHmac('sha256', pepper).update(phone).digest()
          : createHmac('sha256', 'padosi-demo-sample').update(uid).digest(),
        phone ? pii.encrypt(phone) : Buffer.from('sample'),
        p.name,
        p.worker ? ['worker'] : ['resident'],
        p.worker ? 'worker' : 'resident',
        p.locale ?? 'hi-IN',
      ],
    );
    if (p.ops) await q(`INSERT INTO staff (user_id, role) VALUES ($1, 'ops') ON CONFLICT DO NOTHING`, [uid]);
    if (!p.flat || !p.role) continue;
    const pending = p.status === 'pending';
    await q(
      `INSERT INTO memberships (id, user_id, neighbourhood_id, unit_id, role, admin_roles, status,
         verification_method, requested_method, verified_at, consent_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now() - $11::interval, now() - $11::interval)
       ON CONFLICT DO NOTHING`,
      [
        id(p.n + 3000),
        uid,
        NBHD,
        unitId(p.flat),
        p.role,
        p.admin ?? [],
        pending ? 'pending' : 'verified',
        pending ? null : (p.method ?? 'founding'),
        pending ? p.method : null,
        pending ? null : new Date(Date.now() - 40 * 86_400_000),
        pending ? '2 hours' : '41 days',
      ],
    );
  }

  // ---------------------------------------------------------------- notices
  const admin = byName('Rakesh Mehta');
  const notices: {
    n: number;
    title: string;
    body: string;
    priority: 'normal' | 'important' | 'urgent';
    category: 'general' | 'event' | 'maintenance';
    pinned?: boolean;
    ago: string | null; // null = draft
    readers: number;
  }[] = [
    {
      n: 501,
      title: 'Water supply off tomorrow, 10 am to 2 pm',
      body: 'The main tank is being cleaned. Please store water tonight. Supply comes back by 2 pm.',
      priority: 'urgent',
      category: 'maintenance',
      ago: '3 hours',
      readers: 6,
    },
    {
      n: 502,
      title: 'Annual General Meeting on Sunday',
      body: 'AGM at the community hall, Sunday 11 am. Agenda: accounts, security guards, parking. Please come.',
      priority: 'important',
      category: 'general',
      pinned: true,
      ago: '2 days',
      readers: 14,
    },
    {
      n: 503,
      title: 'Diwali celebration in the park',
      body: 'Rangoli at 5 pm, dinner at 8 pm. Kids, bring your diyas! Contribution ₹500 per family.',
      priority: 'normal',
      category: 'event',
      ago: '5 days',
      readers: 18,
    },
    {
      n: 504,
      title: 'Parking stickers for 2027',
      body: 'Collect new stickers from the RWA office with your RC.',
      priority: 'normal',
      category: 'general',
      ago: null,
      readers: 0,
    },
  ];
  for (const x of notices) {
    const nid = id(x.n);
    const published = x.ago !== null;
    await q(
      `INSERT INTO notices (id, neighbourhood_id, author_id, author_role, title, body, priority, category,
         audience_scope, pinned, status, published_at, created_at)
       VALUES ($1, $2, $3, 'secretary', $4, $5, $6, $7, 'all', $8, $9,
         CASE WHEN $10::interval IS NULL THEN NULL ELSE now() - $10::interval END,
         now() - coalesce($10::interval, interval '1 hour'))
       ON CONFLICT DO NOTHING`,
      [
        nid,
        NBHD,
        admin,
        x.title,
        x.body,
        x.priority,
        x.category,
        x.pinned ?? false,
        published ? 'published' : 'draft',
        x.ago,
      ],
    );
    if (!published) continue;
    await q(
      `INSERT INTO notice_recipients (notice_id, neighbourhood_id, unit_id, block_place_id)
       SELECT DISTINCT $1::uuid, $2::uuid, u.id, u.block_place_id
       FROM memberships m JOIN units u ON u.id = m.unit_id
       WHERE m.neighbourhood_id = $2 AND m.status = 'verified'
       ON CONFLICT DO NOTHING`,
      [nid, NBHD],
    );
    // The first readers in flat order, the author's home included.
    await q(
      `INSERT INTO notice_reads (notice_id, user_id, neighbourhood_id, unit_id, read_at)
       SELECT $1, m.user_id, $2, m.unit_id, now() - interval '1 hour'
       FROM memberships m JOIN units u ON u.id = m.unit_id
       WHERE m.neighbourhood_id = $2 AND m.status = 'verified' AND m.role <> 'family'
       ORDER BY u.label LIMIT $3
       ON CONFLICT DO NOTHING`,
      [nid, NBHD, x.readers],
    );
  }

  // ---------------------------------------------------------------- feed
  const posts: [number, string, 'question' | 'info' | 'recommendation' | 'general', string, string][] = [
    [
      601,
      'Amit Verma',
      'question',
      'Can anyone suggest a good plumber nearby? Kitchen tap is leaking.',
      '5 hours',
    ],
    [
      602,
      'Sunita Agarwal',
      'recommendation',
      'Sharma Tiffin Service near gate 2 is very good, ₹80 a meal. Home-style food.',
      '1 day',
    ],
    [
      603,
      'Priya Sharma',
      'info',
      'Lost and found: a blue kids’ cycle near Block B parking. With the guard now.',
      '2 days',
    ],
    [
      604,
      'Manoj Tiwari',
      'general',
      'Morning walk group at 6 am in the park. Everyone is welcome!',
      '4 days',
    ],
  ];
  for (const [n, author, category, body, ago] of posts)
    await q(
      `INSERT INTO posts (id, neighbourhood_id, author_id, category, body, helpful_count, comment_count, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now() - $8::interval) ON CONFLICT DO NOTHING`,
      [id(n), NBHD, byName(author), category, body, 0, n === 601 ? 2 : n === 602 ? 1 : 0, ago],
    );
  const comments: [number, number, string, string, string][] = [
    [
      651,
      601,
      'Rakesh Mehta',
      'Ramesh plumber, 98xxx — he did our bathroom. Ask the guard for his number.',
      '4 hours',
    ],
    [652, 601, 'Meena Joshi', 'Ramesh is good, and on time.', '3 hours'],
    [653, 602, 'Vikram Singh', 'Agree, their rajma chawal is great.', '20 hours'],
  ];
  for (const [n, post, author, body, ago] of comments)
    await q(
      `INSERT INTO post_comments (id, post_id, neighbourhood_id, author_id, body, created_at)
       VALUES ($1, $2, $3, $4, $5, now() - $6::interval) ON CONFLICT DO NOTHING`,
      [id(n), id(post), NBHD, byName(author), body, ago],
    );

  // ---------------------------------------------------------------- complaints
  type T = {
    n: number;
    num: number;
    by: string;
    flat: string;
    category: string;
    text: string;
    vis: 'public' | 'private';
    prio: 'low' | 'medium' | 'high' | 'critical';
    status: 'open' | 'in_progress' | 'resolved' | 'closed';
    ago: string;
    due: string; // from now, negative = overdue
    assignee?: [string, string];
  };
  const tickets: T[] = [
    {
      n: 701,
      num: 1,
      by: 'Amit Verma',
      flat: 'B-201',
      category: 'water',
      text: 'Low water pressure on the 2nd floor since yesterday.',
      vis: 'public',
      prio: 'high',
      status: 'open',
      ago: '6 hours',
      due: '18 hours',
    },
    {
      n: 702,
      num: 2,
      by: 'Priya Sharma',
      flat: 'A-102',
      category: 'lift',
      text: 'Block A lift stops between floors and the door shakes.',
      vis: 'public',
      prio: 'critical',
      status: 'in_progress',
      ago: '1 day',
      due: '2 hours',
      assignee: ['Ramesh', 'Lift technician'],
    },
    {
      n: 703,
      num: 3,
      by: 'Sunita Agarwal',
      flat: 'A-103',
      category: 'garbage',
      text: 'Garbage not picked up from Block A for two days.',
      vis: 'public',
      prio: 'medium',
      status: 'resolved',
      ago: '3 days',
      due: '-1 day',
      assignee: ['Sanjay', 'Housekeeping'],
    },
    {
      n: 704,
      num: 4,
      by: 'Harish Chandra',
      flat: 'B-103',
      category: 'parking',
      text: 'Someone parks in my slot B-103 every night.',
      vis: 'private',
      prio: 'low',
      status: 'closed',
      ago: '8 days',
      due: '-5 days',
    },
    {
      n: 705,
      num: 5,
      by: 'Farah Khan',
      flat: 'B-202',
      category: 'security',
      text: 'Back gate is left open after 11 pm.',
      vis: 'public',
      prio: 'high',
      status: 'open',
      ago: '2 days',
      due: '-1 day',
    },
  ];
  for (const t of tickets) {
    await q(
      `INSERT INTO tickets (id, neighbourhood_id, number, raised_by, unit_id, category, description, visibility,
         priority, status, assignee_name, assignee_role, sla_due_at, seen_at, resolved_at, closed_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now() + $13::interval,
         CASE WHEN $10 <> 'open' THEN now() - $14::interval + interval '1 hour' END,
         CASE WHEN $10 IN ('resolved', 'closed') THEN now() - interval '1 day' END,
         CASE WHEN $10 = 'closed' THEN now() - interval '4 days' END,
         now() - $14::interval)
       ON CONFLICT DO NOTHING`,
      [
        id(t.n),
        NBHD,
        t.num,
        byName(t.by),
        unitId(t.flat),
        t.category,
        t.text,
        t.vis,
        t.prio,
        t.status,
        t.assignee?.[0] ?? null,
        t.assignee?.[1] ?? null,
        t.due,
        t.ago,
      ],
    );
    const events: [string, string | null, string | null, string, string | null][] = [
      ['raised', byName(t.by), 'open', t.ago, null],
    ];
    if (t.status !== 'open') events.push(['seen', admin, 'open', t.ago, null]);
    if (t.assignee)
      events.push(['updated', admin, 'in_progress', t.ago, `${t.assignee[0]} · ${t.assignee[1]}`]);
    if (t.status === 'resolved' || t.status === 'closed')
      events.push(['resolved', admin, 'resolved', '1 day', null]);
    if (t.status === 'closed') events.push(['confirmed', byName(t.by), 'closed', '4 days', null]);
    for (const [i, [kind, actor, status, ago, assignee]] of events.entries())
      await q(
        `INSERT INTO ticket_events (id, ticket_id, neighbourhood_id, kind, actor_id, status, assignee, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now() - $8::interval + make_interval(mins => $9))
         ON CONFLICT DO NOTHING`,
        [id(t.n * 10 + i), id(t.n), NBHD, kind, actor, status, assignee, ago, i * 30],
      );
  }

  // ---------------------------------------------------------------- colony status and timings
  // Live reports last a few hours, so every run moves them to now: the dashboard always shows them.
  const live: [number, 'water' | 'power' | 'lift', string, string | null, string][] = [
    [801, 'water', '4 hours', 'Tank cleaning in progress', '1 hour'],
    [803, 'power', '3 hours', 'Transformer repair, BSES says 3 hours', '40 minutes'],
    [805, 'lift', '1 day', 'Lift B: motor being replaced', '3 hours'],
  ];
  for (const [n, kind, eta, note, ago] of live) {
    await q(
      `INSERT INTO status_updates (id, neighbourhood_id, kind, state, eta, note, created_by, updated_by, by_rwa,
         expires_at, created_at)
       VALUES ($1, $2, $3, 'issue', now() + $4::interval, $5, $6, $6, true, now() + interval '12 hours',
         now() - $7::interval)
       ON CONFLICT (id) DO UPDATE SET state = 'issue', eta = EXCLUDED.eta, expires_at = EXCLUDED.expires_at,
         created_at = EXCLUDED.created_at, updated_at = now(), closed_at = NULL`,
      [id(n), NBHD, kind, eta, note, admin, ago],
    );
    await q(
      `INSERT INTO status_events (id, status_id, neighbourhood_id, kind, state, user_id, by_rwa, created_at)
       VALUES ($1, $2, $3, $4, 'issue', $5, true, now() - $6::interval)
       ON CONFLICT (id) DO UPDATE SET created_at = EXCLUDED.created_at`,
      [id(n + 1), id(n), NBHD, kind, admin, ago],
    );
  }
  await q(
    `INSERT INTO colony_timings (neighbourhood_id, items, updated_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [
      NBHD,
      JSON.stringify([
        { id: id(901), label: 'Water supply', time: '06:30', days: [] },
        { id: id(902), label: 'Milk delivery', time: '07:00', days: [] },
        { id: id(903), label: 'Garbage van', time: '08:30', days: ['mon', 'wed', 'fri'] },
      ]),
      admin,
    ],
  );

  await q('COMMIT');
  console.log(
    `seeded demo: Shanti Vihar Society, ${labels.length} flats, ${people.length} people ` +
      `(${PENDING.length + 1} join requests), ${notices.length} notices, ${posts.length} posts, ${tickets.length} complaints`,
  );
  console.log('Logins (code = DEV_TEST_OTP):');
  for (const p of LOGINS)
    console.log(
      `  ${p.phone}  ${p.name.padEnd(13)} ${
        p.ops
          ? 'Padosi team (ops, sets up an authenticator first)'
          : p.worker
            ? 'worker'
            : `${p.flat} ${p.role}${p.admin ? `, RWA ${p.admin[0]}` : ''}${p.status === 'pending' ? ', waiting for approval' : ''}`
      }`,
    );
  console.log('  9000000008, 9000000009  free: new sign-up');
  const listed = (process.env.DEV_TEST_PHONES ?? '').split(',').map((s) => s.trim());
  if (!LOGINS.every((p) => listed.includes(p.phone!)))
    console.log(
      'Note: DEV_TEST_PHONES in .env does not list all of them yet (see the top of scripts/seed-demo.ts).',
    );
} catch (err) {
  await q('ROLLBACK').catch(() => undefined);
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
