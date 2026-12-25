-- 0013: the Padosi team creates colonies (Figma CON-03) and shares their invite link and poster (CON-04).

-- Short code for the invite link and QR: 7 letters/digits without look-alikes (no 0/O, 1/I/L).
CREATE FUNCTION new_invite_code() RETURNS text LANGUAGE sql VOLATILE AS $$
  SELECT string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + floor(random() * 31)::int, 1), '')
  FROM generate_series(1, 7)
$$;

ALTER TABLE neighbourhoods
  ADD COLUMN invite_code text NOT NULL DEFAULT new_invite_code()
    CHECK (invite_code ~ '^[A-Z0-9]{6,12}$'),
  ADD COLUMN languages text[] NOT NULL DEFAULT '{en,hi}'
    CHECK (cardinality(languages) >= 1 AND languages <@ ARRAY['en', 'hi']),
  ADD COLUMN created_by uuid REFERENCES users;
CREATE UNIQUE INDEX ux_neighbourhoods_invite_code ON neighbourhoods (invite_code);
CREATE INDEX ix_neighbourhoods_created ON neighbourhoods (created_at DESC, id DESC);

-- Places, neighbourhoods and blocks are written by the console (staff checked in the API). Units keep
-- their tenant policy: the console scopes its transaction to the new colony to insert them.
