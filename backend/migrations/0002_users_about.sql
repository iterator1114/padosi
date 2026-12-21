-- 0002: optional "About you" line on the profile (RES-12 Profile setup).
ALTER TABLE users ADD COLUMN about text CHECK (char_length(about) <= 160);
