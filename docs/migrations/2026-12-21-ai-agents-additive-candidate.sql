-- REVIEW CANDIDATE ONLY. NOT REGISTERED IN DRIZZLE MIGRATION JOURNAL.
-- Requires existing status, file_entity_type enums, files table and gen_random_uuid().
-- Compare with actual isolated Neon schema before running. Do not run on production.
-- This is deliberately not IF NOT EXISTS: a conflicting partial schema must fail.
BEGIN;

CREATE TYPE ai_agent_environment AS ENUM ('live', 'test');
CREATE TYPE audit_actor_kind AS ENUM ('human', 'agent', 'system');
CREATE TYPE audit_outcome AS ENUM ('succeeded', 'denied', 'failed');
CREATE TYPE ai_submission_operation AS ENUM ('create', 'alter');

CREATE TABLE ai_agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL, description text, scopes text[] NOT NULL,
  enabled boolean NOT NULL DEFAULT false, created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz
);

CREATE TABLE ai_agent_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid NOT NULL REFERENCES ai_agents(id) ON DELETE RESTRICT,
  name text NOT NULL, public_id text NOT NULL UNIQUE, token_hash text NOT NULL,
  environment ai_agent_environment NOT NULL, scopes text[] NOT NULL, created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
  last_used_at timestamptz, revoked_at timestamptz, revoked_by text
);
CREATE INDEX ai_agent_tokens_agent_id_idx ON ai_agent_tokens(agent_id);
CREATE UNIQUE INDEX ai_agent_tokens_agent_token_uq ON ai_agent_tokens(agent_id, id);

CREATE TABLE audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_kind audit_actor_kind NOT NULL, actor_id text NOT NULL, credential_id uuid,
  action text NOT NULL, target_type text NOT NULL, target_id uuid NOT NULL,
  outcome audit_outcome NOT NULL, metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_actor_idx ON audit_events(actor_kind, actor_id, created_at);
CREATE INDEX audit_events_target_idx ON audit_events(target_type, target_id, created_at);

ALTER TABLE files ADD COLUMN photo_attribution text,
  ADD COLUMN photo_source_url text, ADD COLUMN photo_license text, ADD COLUMN photo_license_url text;

CREATE TABLE photo_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type file_entity_type NOT NULL, entity_id uuid NOT NULL,
  agent_id uuid REFERENCES ai_agents(id) ON DELETE RESTRICT,
  submitted_by text, submission_id uuid, idempotency_key text, request_hash text, storage_key text NOT NULL UNIQUE, checksum text NOT NULL,
  mime_type text NOT NULL, file_size integer NOT NULL, source_url text NOT NULL,
  license text NOT NULL, license_evidence_url text NOT NULL, creator text NOT NULL,
  rights_holder text NOT NULL, attribution text NOT NULL, verified_at text NOT NULL,
  status status NOT NULL DEFAULT 'pending', reviewed_by text, reviewed_at timestamptz,
  rejection_reason text, approved_file_id uuid REFERENCES files(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX photo_submissions_status_idx ON photo_submissions(status, created_at);
CREATE INDEX photo_submissions_target_idx ON photo_submissions(entity_type, entity_id);
CREATE INDEX photo_submissions_agent_idx ON photo_submissions(agent_id);

CREATE TABLE ai_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid NOT NULL REFERENCES ai_agents(id) ON DELETE RESTRICT,
  credential_id uuid NOT NULL REFERENCES ai_agent_tokens(id) ON DELETE RESTRICT,
  run_id text NOT NULL, operation ai_submission_operation NOT NULL, entity_type file_entity_type NOT NULL,
  target_id uuid, expected_updated_at timestamptz, observed_value jsonb,
  fields jsonb NOT NULL, evidence jsonb NOT NULL, status status NOT NULL DEFAULT 'pending',
  idempotency_key text NOT NULL, request_hash text NOT NULL, reviewed_by text, reviewed_at timestamptz,
  rejection_reason text, approved_entity_id uuid, created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_submissions_agent_token_fk FOREIGN KEY (agent_id, credential_id) REFERENCES ai_agent_tokens(agent_id, id) ON DELETE RESTRICT,
  CONSTRAINT ai_submissions_key_ck CHECK (idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' AND run_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  CONSTRAINT ai_submissions_target_ck CHECK (
    (operation = 'create' AND target_id IS NULL AND expected_updated_at IS NULL AND observed_value IS NULL) OR
    (operation = 'alter' AND target_id IS NOT NULL AND expected_updated_at IS NOT NULL AND observed_value IS NOT NULL)
  ),
  CONSTRAINT ai_submissions_hash_ck CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ai_submissions_payload_ck CHECK (
    jsonb_typeof(fields) = 'object' AND jsonb_typeof(evidence) = 'array' AND jsonb_array_length(evidence) BETWEEN 1 AND 100
  ),
  CONSTRAINT ai_submissions_review_ck CHECK (
    (status = 'pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND rejection_reason IS NULL AND approved_entity_id IS NULL) OR
    (status = 'approved' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND rejection_reason IS NULL AND approved_entity_id IS NOT NULL) OR
    (status = 'rejected' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND rejection_reason IS NOT NULL AND length(trim(rejection_reason)) > 0 AND approved_entity_id IS NULL)
  )
);
CREATE UNIQUE INDEX ai_submissions_agent_key_uq ON ai_submissions(agent_id, idempotency_key);
CREATE INDEX ai_submissions_pending_idx ON ai_submissions(status, created_at);
CREATE INDEX ai_submissions_agent_run_idx ON ai_submissions(agent_id, run_id, created_at);
CREATE INDEX ai_submissions_target_idx ON ai_submissions(entity_type, target_id);

CREATE UNIQUE INDEX ai_submissions_photo_target_uq ON ai_submissions(id, agent_id, entity_type, approved_entity_id);
CREATE INDEX ai_submissions_approved_entity_idx ON ai_submissions(entity_type, approved_entity_id);
ALTER TABLE photo_submissions ADD CONSTRAINT photo_submissions_approved_target_fk
  FOREIGN KEY (submission_id, agent_id, entity_type, entity_id)
  REFERENCES ai_submissions(id, agent_id, entity_type, approved_entity_id) ON DELETE RESTRICT,
  ADD CONSTRAINT photo_submissions_identity_ck CHECK (
    (agent_id IS NULL AND submitted_by IS NOT NULL AND submission_id IS NULL AND idempotency_key IS NULL AND request_hash IS NULL)
    OR (agent_id IS NOT NULL AND submitted_by IS NULL AND submission_id IS NOT NULL AND idempotency_key IS NOT NULL
      AND request_hash IS NOT NULL AND request_hash ~ '^[0-9a-f]{64}$')
  );
CREATE UNIQUE INDEX photo_submissions_agent_key_uq ON photo_submissions(agent_id, idempotency_key);

CREATE TABLE listing_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES ai_submissions(id) ON DELETE RESTRICT,
  ordinal integer NOT NULL, url text NOT NULL, organization text NOT NULL, page_title text NOT NULL,
  verified_date text NOT NULL, excerpt text NOT NULL, reviewed_by text NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT listing_sources_ordinal_ck CHECK (ordinal >= 0 AND ordinal < 100)
);
CREATE UNIQUE INDEX listing_sources_submission_ordinal_uq ON listing_sources(submission_id, ordinal);

CREATE TABLE listing_field_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES listing_sources(id) ON DELETE RESTRICT,
  entity_type file_entity_type NOT NULL, entity_id uuid NOT NULL, field_path text NOT NULL,
  observed_value jsonb NOT NULL, listing_version timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT listing_field_sources_value_ck CHECK (jsonb_typeof(observed_value) <> 'null')
);
CREATE UNIQUE INDEX listing_field_sources_source_field_uq ON listing_field_sources(source_id, field_path);
CREATE INDEX listing_field_sources_target_idx ON listing_field_sources(entity_type, entity_id, field_path, listing_version);

COMMIT;
