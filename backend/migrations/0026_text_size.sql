-- 0026: text size setting on the resident Settings screen (Figma RES-24; BE-43).
-- Normal / Large / Extra large. The app picks the scale; the server only keeps the choice.

ALTER TABLE users
  ADD COLUMN text_size text NOT NULL DEFAULT 'normal'
    CHECK (text_size IN ('normal', 'large', 'extra_large'));
