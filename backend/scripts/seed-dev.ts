import pg from 'pg';

/**
 * Local sample data: India config, Gurgaon → Sector 56 → one colony with two blocks and a few flats.
 * Fixed ids + ON CONFLICT DO NOTHING, so it is safe to run again. Never run against staging/prod.
 */
if (process.env.APP_ENV && !['local', 'dev'].includes(process.env.APP_ENV)) {
  console.error('seed-dev only runs with APP_ENV=local or dev');
  process.exit(1);
}

const client = new pg.Client({
  connectionString: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL,
});
await client.connect();

const ID = {
  city: '01900000-0000-7000-8000-000000000001',
  area: '01900000-0000-7000-8000-000000000002',
  place: '01900000-0000-7000-8000-000000000003',
  blockA: '01900000-0000-7000-8000-000000000004',
  blockB: '01900000-0000-7000-8000-000000000005',
  nbhd: '01900000-0000-7000-8000-000000000010',
};

try {
  await client.query('BEGIN');
  await client.query(
    `INSERT INTO country_config (country_code, default_locale, currency, timezone, hierarchy, phone_rules,
       emergency_numbers, kyc_providers, payment_providers, data_region)
     VALUES ('IN', 'hi-IN', 'INR', 'Asia/Kolkata',
       '["city","area","neighbourhood","block","unit"]', '{"e164_prefix":"+91","mobile_regex":"^[6-9]\\\\d{9}$"}',
       '{"police":"112","ambulance":"108","women":"1091"}', '{digilocker}', '{razorpay}', 'ap-south-1')
     ON CONFLICT DO NOTHING`,
  );
  const places: [string, string | null, string, string, string][] = [
    [ID.city, null, 'city', 'Gurgaon', 'गुड़गांव'],
    [ID.area, ID.city, 'area', 'Sector 56', 'सेक्टर 56'],
    [ID.place, ID.area, 'neighbourhood', 'Sushant Lok Phase 2', 'सुशांत लोक फेज़ 2'],
    [ID.blockA, ID.place, 'block', 'Block A', 'ब्लॉक A'],
    [ID.blockB, ID.place, 'block', 'Block C', 'ब्लॉक C'],
  ];
  for (const [id, parent, level, en, hi] of places) {
    await client.query(
      `INSERT INTO places (id, country_code, parent_id, level, name) VALUES ($1, 'IN', $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [id, parent, level, JSON.stringify({ en, hi })],
    );
  }
  await client.query(
    `INSERT INTO neighbourhoods (id, place_id, status, kind) VALUES ($1, $2, 'pilot', 'gated') ON CONFLICT DO NOTHING`,
    [ID.nbhd, ID.place],
  );
  let n = 0;
  for (const [block, prefix] of [
    [ID.blockA, 'A'],
    [ID.blockB, 'C'],
  ] as const) {
    for (const floor of [1, 2, 3, 4]) {
      for (const flat of [1, 2]) {
        n++;
        await client.query(
          `INSERT INTO units (id, neighbourhood_id, block_place_id, label, type)
           VALUES ($1, $2, $3, $4, 'flat') ON CONFLICT DO NOTHING`,
          [
            `01900000-0000-7000-8000-${String(100 + n).padStart(12, '0')}`,
            ID.nbhd,
            block,
            `${prefix}-${floor}0${flat}`,
          ],
        );
      }
    }
  }
  // Sample neighbours, verified 40 days ago, so "Pick verified neighbours" and the RWA option show up.
  // They have no real phone number and cannot log in. To approve or vouch yourself: npm run dev:make-admin.
  const neighbours: [string, string, string, string[]][] = [
    ['01900000-0000-7000-8000-000000000201', 'Anita Verma', 'C-202', []],
    ['01900000-0000-7000-8000-000000000202', 'Rohit Gupta', 'C-302', []],
    ['01900000-0000-7000-8000-000000000203', 'Sunil Sharma', 'A-201', []],
    ['01900000-0000-7000-8000-000000000204', 'Rakesh Mehta', 'A-401', ['secretary']],
  ];
  for (const [id, name, flat, adminRoles] of neighbours) {
    await client.query(
      `INSERT INTO users (id, phone_hash, phone_enc, country_code, name, roles, active_mode)
       VALUES ($1::uuid, sha256(convert_to('padosi-sample:' || $1::text, 'UTF8')), convert_to('sample', 'UTF8'), 'IN', $2,
         '{resident}', 'resident')
       ON CONFLICT DO NOTHING`,
      [id, name],
    );
    await client.query(
      `INSERT INTO memberships (id, user_id, neighbourhood_id, unit_id, role, admin_roles, status,
         verification_method, verified_at, consent_at, created_at)
       SELECT $1, $1, $2, u.id, 'owner', $4, 'verified', 'founding', now() - interval '40 days',
         now() - interval '40 days', now() - interval '41 days'
       FROM units u WHERE u.neighbourhood_id = $2 AND u.label = $3
       ON CONFLICT DO NOTHING`,
      [id, ID.nbhd, flat, adminRoles],
    );
  }

  await client.query('COMMIT');
  console.log(`seeded: India config, 1 colony, ${n} flats, ${neighbours.length} sample neighbours`);
} catch (err) {
  await client.query('ROLLBACK');
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
