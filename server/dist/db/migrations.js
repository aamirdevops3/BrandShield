"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.migrations = void 0;
const initialSchema = `
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  email_verified_at TEXT,
  is_platform_admin INTEGER NOT NULL DEFAULT 0,
  mfa_enabled INTEGER NOT NULL DEFAULT 0,
  mfa_secret TEXT,
  notification_prefs_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  user_agent TEXT,
  ip TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE email_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('verify_email','reset_password')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  price_monthly_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  limits_json TEXT NOT NULL,
  features_json TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  plan_id TEXT NOT NULL REFERENCES plans(id),
  status TEXT NOT NULL DEFAULT 'trialing' CHECK (status IN ('trialing','active','past_due','cancelled','suspended')),
  trial_ends_at TEXT,
  data_region TEXT NOT NULL DEFAULT 'eu-west',
  settings_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE memberships (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','manager','reviewer','legal_approver','viewer')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  invited_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, user_id)
);
CREATE INDEX idx_memberships_user ON memberships(user_id);
CREATE INDEX idx_memberships_tenant ON memberships(tenant_id);

CREATE TABLE invitations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL COLLATE NOCASE,
  role TEXT NOT NULL CHECK (role IN ('owner','manager','reviewer','legal_approver','viewer')),
  token_hash TEXT NOT NULL UNIQUE,
  invited_by TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_invitations_tenant ON invitations(tenant_id);

CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES plans(id),
  status TEXT NOT NULL CHECK (status IN ('trialing','active','past_due','cancelled','suspended')),
  provider TEXT NOT NULL DEFAULT 'sandbox',
  provider_customer_id TEXT,
  current_period_start TEXT NOT NULL,
  current_period_end TEXT NOT NULL,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE brands (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_name TEXT NOT NULL,
  slug TEXT NOT NULL,
  website TEXT,
  legal_entity TEXT,
  country TEXT,
  contact_email TEXT,
  contact_phone TEXT,
  contact_address TEXT,
  description TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, slug)
);
CREATE INDEX idx_brands_tenant ON brands(tenant_id);

CREATE TABLE claimant_authorizations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id TEXT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  authority_type TEXT NOT NULL CHECK (authority_type IN ('copyright_owner','authorized_agent','trademark_owner','other')),
  registration_reference TEXT,
  valid_from TEXT,
  valid_until TEXT,
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending','approved','rejected','expired')),
  notes TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_authorizations_tenant ON claimant_authorizations(tenant_id);
CREATE INDEX idx_authorizations_brand ON claimant_authorizations(brand_id);

CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id TEXT REFERENCES brands(id) ON DELETE CASCADE,
  authorization_id TEXT REFERENCES claimant_authorizations(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  doc_type TEXT NOT NULL,
  object_key TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  checksum_sha256 TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_documents_tenant ON documents(tenant_id);
CREATE INDEX idx_documents_brand ON documents(brand_id);

CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id TEXT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  asset_type TEXT NOT NULL CHECK (asset_type IN ('product_photo','campaign_image','logo','artwork','textile_print','design_drawing','product_description','other')),
  title TEXT NOT NULL,
  sku TEXT,
  collection TEXT,
  season TEXT,
  description TEXT,
  rights_notes TEXT,
  status TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','ready','failed')),
  current_version INTEGER NOT NULL DEFAULT 1,
  width INTEGER,
  height INTEGER,
  dhash TEXT,
  ahash TEXT,
  avg_color TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_assets_tenant ON assets(tenant_id);
CREATE INDEX idx_assets_brand ON assets(brand_id);

CREATE TABLE asset_versions (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  object_key TEXT NOT NULL,
  thumb_key TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  checksum_sha256 TEXT NOT NULL,
  uploaded_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (asset_id, version)
);
CREATE INDEX idx_asset_versions_tenant ON asset_versions(tenant_id);

CREATE TABLE scan_schedules (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id TEXT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'mock',
  cadence TEXT NOT NULL CHECK (cadence IN ('daily','weekly')),
  enabled INTEGER NOT NULL DEFAULT 1,
  next_run_at TEXT NOT NULL,
  last_run_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_schedules_due ON scan_schedules(enabled, next_run_at);

CREATE TABLE scans (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id TEXT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  mode TEXT NOT NULL DEFAULT 'manual' CHECK (mode IN ('manual','scheduled')),
  provider TEXT NOT NULL,
  provider_is_mock INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed','cancelled')),
  query_json TEXT NOT NULL DEFAULT '{}',
  scheduled_at TEXT,
  started_at TEXT,
  finished_at TEXT,
  usage_credits INTEGER NOT NULL DEFAULT 0,
  result_count INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  coverage_note TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_scans_tenant ON scans(tenant_id);
CREATE INDEX idx_scans_brand ON scans(brand_id);

CREATE TABLE scan_results (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  found_url TEXT NOT NULL,
  domain TEXT NOT NULL,
  page_title TEXT,
  image_url TEXT,
  image_object_key TEXT,
  discovered_at TEXT NOT NULL,
  provider_ref TEXT,
  is_mock INTEGER NOT NULL DEFAULT 0,
  raw_json TEXT NOT NULL DEFAULT '{}',
  UNIQUE (scan_id, found_url)
);
CREATE INDEX idx_scan_results_tenant ON scan_results(tenant_id);
CREATE INDEX idx_scan_results_scan ON scan_results(scan_id);

CREATE TABLE matches (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  scan_result_id TEXT NOT NULL REFERENCES scan_results(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  score REAL NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('high','medium','low')),
  signals_json TEXT NOT NULL,
  model_version TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending','confirmed','false_positive','authorized','needs_info','duplicate','escalated')),
  reviewed_by TEXT,
  reviewed_at TEXT,
  review_reason TEXT,
  review_notes TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (scan_result_id, asset_id)
);
CREATE INDEX idx_matches_tenant ON matches(tenant_id);
CREATE INDEX idx_matches_status ON matches(tenant_id, review_status);
CREATE INDEX idx_matches_asset ON matches(asset_id);

CREATE TABLE cases (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id TEXT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  case_number TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  summary TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','investigating','preparing_request','awaiting_response','resolved','closed')),
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('high','medium','low')),
  owner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  closed_reason TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_cases_tenant ON cases(tenant_id);
CREATE INDEX idx_cases_brand ON cases(brand_id);

CREATE TABLE case_detections (
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  added_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (case_id, match_id)
);

CREATE TABLE case_notes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_case_notes_case ON case_notes(case_id);

CREATE TABLE evidence_items (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  match_id TEXT REFERENCES matches(id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  object_key TEXT NOT NULL,
  attachment_key TEXT,
  checksum_sha256 TEXT NOT NULL,
  attachment_checksum TEXT,
  captured_at TEXT NOT NULL,
  source_url TEXT NOT NULL,
  image_url TEXT,
  http_status INTEGER,
  capture_method TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  limitations TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_evidence_tenant ON evidence_items(tenant_id);
CREATE INDEX idx_evidence_case ON evidence_items(case_id);
CREATE UNIQUE INDEX idx_evidence_match ON evidence_items(case_id, match_id) WHERE match_id IS NOT NULL;

CREATE TABLE requests (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  recipient_type TEXT NOT NULL CHECK (recipient_type IN ('google_search','google_product','host_platform','marketplace','other')),
  recipient_name TEXT NOT NULL,
  legal_basis TEXT NOT NULL CHECK (legal_basis IN ('copyright','trademark','counterfeit','other')),
  reporting_route TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','ready_for_approval','approved','submitted','submission_unconfirmed','acknowledged','more_info_requested','action_taken','rejected','closed')),
  google_form_url TEXT NOT NULL,
  claimant_json TEXT NOT NULL DEFAULT '{}',
  package_json TEXT NOT NULL DEFAULT '{}',
  validation_json TEXT NOT NULL DEFAULT '{"errors":[],"warnings":[]}',
  assigned_approver_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  handoff_started_at TEXT,
  submitted_at TEXT,
  external_reference TEXT,
  outcome_notes TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_requests_tenant ON requests(tenant_id);
CREATE INDEX idx_requests_case ON requests(case_id);

CREATE TABLE request_urls (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
  match_id TEXT REFERENCES matches(id) ON DELETE SET NULL,
  evidence_item_id TEXT REFERENCES evidence_items(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_request_urls_request ON request_urls(request_id);

CREATE TABLE approvals (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  approver_id TEXT NOT NULL REFERENCES users(id),
  decision TEXT NOT NULL CHECK (decision IN ('approved','rejected')),
  declaration_version TEXT NOT NULL,
  declarations_json TEXT NOT NULL,
  notes TEXT,
  decided_at TEXT NOT NULL,
  ip TEXT
);
CREATE INDEX idx_approvals_request ON approvals(request_id);

CREATE TABLE communications (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  request_id TEXT REFERENCES requests(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  summary TEXT NOT NULL,
  body TEXT,
  occurred_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_communications_case ON communications(case_id);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  read_at TEXT,
  delivery_status TEXT NOT NULL DEFAULT 'in_app',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_notifications_user ON notifications(user_id, read_at);

CREATE TABLE usage_records (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  metric TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  source_id TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_usage_tenant_metric ON usage_records(tenant_id, metric, created_at);

CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
  actor_id TEXT,
  actor_email TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  ip TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_audit_tenant ON audit_logs(tenant_id, created_at);
CREATE INDEX idx_audit_entity ON audit_logs(entity_type, entity_id);

CREATE TABLE email_outbox (
  id TEXT PRIMARY KEY,
  tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  template TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed')),
  error TEXT,
  sent_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_email_outbox_created ON email_outbox(created_at);

CREATE TABLE feature_flags (
  key TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE provider_health (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  status TEXT NOT NULL,
  is_mock INTEGER NOT NULL DEFAULT 0,
  last_checked_at TEXT NOT NULL,
  detail TEXT
);

CREATE TABLE google_forms (
  route TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  url TEXT NOT NULL,
  instructions TEXT NOT NULL,
  verified_at TEXT,
  verified_by TEXT
);

CREATE TABLE abuse_reports (
  id TEXT PRIMARY KEY,
  tenant_id TEXT,
  reporter_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  details TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewing','actioned','dismissed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;
const seedReferenceData = `
INSERT INTO plans (id, name, price_monthly_cents, currency, limits_json, features_json, sort_order) VALUES
('starter','Starter',19900,'USD',
 '{"brands":1,"assets":25,"seats":2,"scanCreditsPerMonth":100,"storageMb":1024,"retentionDays":365,"approvers":1,"scheduledScans":false,"reports":true}',
 '["1 brand","25 protected assets","100 scan credits / month","Core review and case workflow","In-app notifications"]',1),
('growth','Growth',49900,'USD',
 '{"brands":3,"assets":250,"seats":5,"scanCreditsPerMonth":500,"storageMb":10240,"retentionDays":730,"approvers":2,"scheduledScans":true,"reports":true}',
 '["3 brands","250 protected assets","500 scan credits / month","Scheduled scans","Team roles and approvals","CSV/PDF reports"]',2),
('professional','Professional',129900,'USD',
 '{"brands":10,"assets":2000,"seats":15,"scanCreditsPerMonth":2000,"storageMb":51200,"retentionDays":1095,"approvers":5,"scheduledScans":true,"reports":true}',
 '["10 brands","2,000 protected assets","2,000 scan credits / month","Multiple legal approvers","Evidence bundles and exports","Priority support"]',3),
('enterprise','Enterprise',0,'USD',
 '{"brands":100,"assets":100000,"seats":100,"scanCreditsPerMonth":50000,"storageMb":512000,"retentionDays":2555,"approvers":99,"scheduledScans":true,"reports":true}',
 '["Custom quotas","SSO option (roadmap)","Dedicated support","Custom retention (counsel review)"]',4);

INSERT INTO feature_flags (key, description, enabled, updated_at) VALUES
('mock_discovery','Mock discovery provider available for local demos (results labelled MOCK)',1,datetime('now')),
('outbound_fetch','Outbound fetching of user-supplied public URLs with SSRF guards',1,datetime('now')),
('browser_autofill','Browser-assisted Google form autofill (not implemented; requires compliance review)',0,datetime('now')),
('google_automated_submission','Automated submission to Google (prohibited unless an official permitted method is verified)',0,datetime('now')),
('scheduled_scans','Background scan scheduler',1,datetime('now'));

INSERT INTO provider_health (id, provider, label, status, is_mock, last_checked_at, detail) VALUES
('ph_mock','mock','Mock discovery provider','healthy',1,datetime('now'),'Simulated results generated locally. Clearly labelled MOCK throughout the UI.'),
('ph_manual','manual','Manual URL inspection','healthy',0,datetime('now'),'Fetches a public page/image URL supplied by the user, with SSRF protection. No crawling.');
`;
exports.migrations = [
    {
        version: 1,
        name: "initial_schema_and_reference_data",
        sql: initialSchema + seedReferenceData,
    },
    {
        version: 2,
        name: "official_form_routes",
        sql: `
INSERT OR IGNORE INTO google_forms (route, label, url, instructions, verified_at, verified_by) VALUES
('google_search','Google Search delisting','https://support.google.com/legal/answer/3110420',
 'Open Google''s legal removal page and choose the copyright route for Search. Report the exact source URLs that appear in Search results. Google decides whether to delist; delisting does not remove the source page. Verify this URL and its instructions before use.',NULL,NULL),
('google_product','Google product reporting','https://support.google.com/legal/answer/3110420',
 'Use the Google legal removal page to identify the correct route for the specific Google product (for example YouTube or Blogger). Report impugned URLs within that product. Do not use a Search delisting form for content hosted on a Google product.',NULL,NULL),
('host_platform','Host / platform complaint','https://support.google.com/legal/answer/3110420',
 'Host complaints must go to the hosting provider''s published abuse or legal contact, not to Google. Use the case evidence and package fields to contact the host. Track the host response separately from any Google outcome. This placeholder must be replaced by an administrator with the approved guidance URL for each market.',NULL,NULL);
`,
    },
    {
        version: 3,
        name: "live_discovery_schedules",
        sql: `
ALTER TABLE scan_schedules ADD COLUMN query_json TEXT NOT NULL DEFAULT '{}';
INSERT OR IGNORE INTO provider_health (id, provider, label, status, is_mock, last_checked_at, detail) VALUES
('ph_crawl','crawl','Live public-page crawl','healthy',0,datetime('now'),'Fetches public seed pages, same-origin links and referenced images with robots.txt checks, rate limiting and SSRF protection. Coverage is limited to the supplied seeds.');
`,
    },
    {
        version: 4,
        name: "scan_coverage_details",
        sql: `
ALTER TABLE scans ADD COLUMN coverage_json TEXT NOT NULL DEFAULT '{}';
`,
    },
    {
        version: 5,
        name: "tenant_search_integrations",
        sql: `
CREATE TABLE search_integrations (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('none','bing','serpapi','google_cse')),
  api_key_encrypted TEXT,
  engine_id TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`,
    },
    {
        version: 6,
        name: "email_only_takedowns_no_cases",
        // Removes Cases and the Google request/approval workflow. A takedown request is now one row per
        // detection that is emailed to the owner's private mailbox. Evidence is re-keyed to the detection.
        // Child tables are dropped before their parents.
        sql: `
DROP TABLE IF EXISTS communications;
DROP TABLE IF EXISTS approvals;
DROP TABLE IF EXISTS request_urls;
DROP TABLE IF EXISTS requests;
DROP TABLE IF EXISTS evidence_items;
DROP TABLE IF EXISTS case_notes;
DROP TABLE IF EXISTS case_detections;
DROP TABLE IF EXISTS cases;
DROP TABLE IF EXISTS google_forms;

CREATE TABLE evidence_items (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  object_key TEXT NOT NULL,
  attachment_key TEXT,
  checksum_sha256 TEXT NOT NULL,
  attachment_checksum TEXT,
  captured_at TEXT NOT NULL,
  source_url TEXT NOT NULL,
  image_url TEXT,
  http_status INTEGER,
  capture_method TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  limitations TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_evidence_tenant ON evidence_items(tenant_id);
CREATE UNIQUE INDEX idx_evidence_match ON evidence_items(match_id);

CREATE TABLE takedown_requests (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id TEXT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL UNIQUE REFERENCES matches(id) ON DELETE CASCADE,
  scan_id TEXT,
  found_url TEXT NOT NULL,
  domain TEXT NOT NULL,
  score REAL NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('auto','reviewer')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','emailed','email_failed')),
  recipient_email TEXT,
  emailed_at TEXT,
  email_message_id TEXT,
  email_error TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_takedown_tenant ON takedown_requests(tenant_id, status);
CREATE INDEX idx_takedown_brand ON takedown_requests(brand_id);
`,
    },
    {
        version: 7,
        name: "takedown_form_submission",
        // Product URL of the brand's original page (sent to the takedown Google Form) and the form submission outcome.
        sql: `
ALTER TABLE assets ADD COLUMN product_url TEXT;
ALTER TABLE takedown_requests ADD COLUMN form_status TEXT;
ALTER TABLE takedown_requests ADD COLUMN form_submitted_at TEXT;
ALTER TABLE takedown_requests ADD COLUMN form_error TEXT;
`,
    },
    {
        version: 8,
        name: "users_email_case_insensitive",
        // SQLite used COLLATE NOCASE; Postgres uses a unique index on lower(email) instead.
        sql: `
CREATE UNIQUE INDEX idx_users_email_ci ON users (lower(email));
CREATE INDEX idx_invitations_email_ci ON invitations (lower(email));
`,
    },
    {
        version: 9,
        name: "stored_files",
        // Object store inside Postgres, used on Vercel when no Blob store is available (STORAGE_BACKEND=postgres).
        sql: `
CREATE TABLE stored_files (
  key TEXT PRIMARY KEY,
  content BYTEA NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
`,
    },
];
//# sourceMappingURL=migrations.js.map