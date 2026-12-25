-- 0020: colony PIN code (Figma CON-03 "PIN code") and where a join came from (BE-15): the colony's
-- invite link or QR, and which neighbour shared it (RES-22 "Invite neighbours", CON-04 "214 joins
-- came from this link").

ALTER TABLE neighbourhoods ADD COLUMN pincode text CHECK (pincode ~ '^[1-9][0-9]{5}$');
CREATE INDEX ix_neighbourhoods_pincode ON neighbourhoods (pincode) WHERE pincode IS NOT NULL;

ALTER TABLE memberships
  -- The colony invite code the user opened before joining; null = found the colony by search.
  ADD COLUMN joined_via text CHECK (joined_via ~ '^[A-Z0-9]{6,12}$'),
  -- The neighbour whose personal link it was.
  ADD COLUMN invited_by uuid REFERENCES users,
  -- This member's own link: <invite link>?r=<invite_ref>. Made the first time they open RES-22.
  ADD COLUMN invite_ref text CHECK (invite_ref ~ '^[A-Z0-9]{6,12}$');
CREATE UNIQUE INDEX ux_memberships_invite_ref ON memberships (invite_ref) WHERE invite_ref IS NOT NULL;
CREATE INDEX ix_memberships_joined_via ON memberships (neighbourhood_id, joined_via) WHERE joined_via IS NOT NULL;
CREATE INDEX ix_memberships_invited_by ON memberships (invited_by) WHERE invited_by IS NOT NULL;
