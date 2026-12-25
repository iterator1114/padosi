-- 0024: reminders for homes that have not read a notice (Figma RWA-07; BE-35, BR-20).
-- Normal and important notices: an app reminder (push), at most every 6 hours.
-- Urgent notices: one SMS to each home that has not read it, sent by the RWA or by itself after 24 hours.

ALTER TABLE notices
  ADD COLUMN push_reminded_at timestamptz,
  ADD COLUMN sms_sent_at      timestamptz,
  -- Who started the SMS round: an RWA admin, or the 24-hour job.
  ADD COLUMN sms_sent_by      text CHECK (sms_sent_by IN ('rwa', 'auto')),
  ADD CHECK ((sms_sent_at IS NULL) = (sms_sent_by IS NULL));

-- Urgent notices still waiting for the 24-hour SMS.
CREATE INDEX ix_notices_sms_due ON notices (published_at)
  WHERE priority = 'urgent' AND status = 'published' AND sms_sent_at IS NULL AND deleted_at IS NULL;

-- One row per SMS sent. Attempt 2 is the fallback vendor, used when attempt 1 failed or no delivery
-- report came in time. No phone number here: it is read from users when sending.
CREATE TABLE sms_messages (
  id               uuid PRIMARY KEY,
  purpose          text NOT NULL CHECK (purpose IN ('notice')),
  notice_id        uuid NOT NULL REFERENCES notices,
  neighbourhood_id uuid NOT NULL REFERENCES neighbourhoods,
  user_id          uuid NOT NULL REFERENCES users,
  attempt          smallint NOT NULL CHECK (attempt IN (1, 2)),
  vendor           text NOT NULL CHECK (vendor IN ('console', 'memory', 'messagecentral', 'msg91')),
  -- The vendor's id for the message; delivery reports find the row by it.
  provider_ref     text,
  status           text NOT NULL DEFAULT 'sending'
                   CHECK (status IN ('sending', 'sent', 'delivered', 'failed', 'no_receipt')),
  error            text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz,
  receipt_at       timestamptz,
  UNIQUE (notice_id, user_id, attempt)
);
CREATE INDEX ix_sms_messages_ref ON sms_messages (vendor, provider_ref) WHERE provider_ref IS NOT NULL;
CREATE INDEX ix_sms_messages_waiting ON sms_messages (sent_at) WHERE attempt = 1 AND status IN ('sent', 'failed');
CREATE INDEX ix_sms_messages_notice ON sms_messages (notice_id);

-- Written and read by the workers and the delivery-report webhook only (staff mode).
ALTER TABLE sms_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY sms_messages_staff ON sms_messages USING (app_is_staff()) WITH CHECK (app_is_staff());
