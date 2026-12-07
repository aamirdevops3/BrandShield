"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const sharp_1 = __importDefault(require("sharp"));
const config_1 = require("../config");
const crypto_1 = require("../lib/crypto");
const passwords_1 = require("../lib/passwords");
const images_1 = require("../services/images");
const storage_1 = require("../services/storage");
const audit_1 = require("../services/audit");
const discovery_1 = require("../services/discovery");
const notifications_1 = require("../services/notifications");
const index_1 = require("./index");
const DEMO_PASSWORD = "DemoPass123!";
const ADMIN_PASSWORD = "AdminPass123!";
function isoDaysAgo(days, hour = 10) {
    const date = new Date();
    date.setUTCDate(date.getUTCDate() - days);
    date.setUTCHours(hour, 0, 0, 0);
    return date.toISOString();
}
async function insertUser(input) {
    const id = (0, crypto_1.newId)("usr");
    const created = isoDaysAgo(40);
    await (0, index_1.run)(`INSERT INTO users (id, email, password_hash, display_name, status, email_verified_at, is_platform_admin,
       mfa_enabled, notification_prefs_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', ?, ?, 0, '{"emailNotifications":true}', ?, ?)`, id, input.email, (0, passwords_1.hashPassword)(input.password), input.displayName, created, input.platformAdmin ? 1 : 0, created, created);
    return id;
}
async function insertMembership(tenantId, userId, role, createdAt) {
    await (0, index_1.run)("INSERT INTO memberships (id, tenant_id, user_id, role, status, created_at) VALUES (?, ?, ?, ?, 'active', ?)", (0, crypto_1.newId)("mem"), tenantId, userId, role, createdAt);
}
async function insertTenant(input) {
    const id = (0, crypto_1.newId)("ten");
    await (0, index_1.run)(`INSERT INTO tenants (id, name, slug, plan_id, status, trial_ends_at, data_region, settings_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'eu-west', ?, ?, ?)`, id, input.name, input.slug, input.planId, input.status, isoDaysAgo(-30), JSON.stringify(input.settings), input.createdAt, input.createdAt);
    const periodEnd = new Date(Date.now() + 25 * 24 * 60 * 60 * 1000).toISOString();
    await (0, index_1.run)(`INSERT INTO subscriptions (id, tenant_id, plan_id, status, provider, current_period_start, current_period_end, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'sandbox', ?, ?, ?, ?)`, (0, crypto_1.newId)("sub"), id, input.planId, input.status === "trialing" ? "trialing" : "active", isoDaysAgo(5), periodEnd, input.createdAt, input.createdAt);
    return id;
}
async function insertAsset(input) {
    const buffer = await (0, images_1.generateDemoImage)({
        title: input.title,
        palette: input.palette,
        motif: input.motif,
        seed: input.seed,
    });
    const inspected = await (0, images_1.inspectImage)(buffer);
    const features = await (0, images_1.extractFeatures)(buffer);
    const thumb = await (0, images_1.makeThumbnail)(buffer);
    const assetId = (0, crypto_1.newId)("ast");
    const extension = "jpg";
    const objectKey = `tenants/${input.tenantId}/assets/${assetId}/v1.${extension}`;
    const thumbKey = `tenants/${input.tenantId}/assets/${assetId}/thumb-v1.webp`;
    await (0, storage_1.saveBuffer)(objectKey, buffer);
    await (0, storage_1.saveBuffer)(thumbKey, thumb);
    const createdAt = input.createdAt ?? isoDaysAgo(9);
    const checksum = (0, crypto_1.sha256)(buffer);
    await (0, index_1.run)(`INSERT INTO assets (id, tenant_id, brand_id, asset_type, title, sku, collection, season, description, rights_notes,
       status, current_version, width, height, dhash, ahash, avg_color, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', 1, ?, ?, ?, ?, ?, ?, ?, ?)`, assetId, input.tenantId, input.brandId, input.assetType, input.title, input.sku ?? null, input.collection ?? null, input.season ?? null, input.description ?? null, input.rightsNotes ?? null, inspected.width, inspected.height, features.dhash, features.ahash, (0, images_1.colourFor)(features), input.uploadedBy, createdAt, createdAt);
    await (0, index_1.run)(`INSERT INTO asset_versions (id, asset_id, tenant_id, version, object_key, thumb_key, original_name, mime,
       size_bytes, checksum_sha256, uploaded_by, created_at)
     VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`, (0, crypto_1.newId)("ver"), assetId, input.tenantId, objectKey, thumbKey, `${input.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.jpg`, inspected.mime, buffer.length, checksum, input.uploadedBy, createdAt);
    await (0, audit_1.recordAudit)({
        tenantId: input.tenantId,
        actor: { id: input.uploadedBy, email: "owner@asterrow.test" },
        action: "asset.uploaded",
        entityType: "asset",
        entityId: assetId,
        metadata: { title: input.title, sha256: checksum, dimensions: `${inspected.width}x${inspected.height}`, seed: true },
    });
    return { assetId, objectKey };
}
async function makeAuthorizationDocument(tenantId, brandId, authorizationId, userId) {
    const docId = (0, crypto_1.newId)("doc");
    const svg = `<svg width="1240" height="1754" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="#fbf8f2"/>
    <rect x="70" y="70" width="1100" height="1614" fill="none" stroke="#c9bda9" stroke-width="2"/>
    <text x="120" y="180" font-family="Georgia, serif" font-size="44" fill="#12202f">Aster &amp; Row Apparel Ltd</text>
    <text x="120" y="228" font-family="Arial" font-size="20" letter-spacing="4" fill="#6b7280">DEMO DOCUMENT — NOT A REAL AUTHORISATION</text>
    <text x="120" y="340" font-family="Arial" font-size="25" fill="#12202f">Statement of authority and copyright ownership</text>
    <text x="120" y="400" font-family="Arial" font-size="19" fill="#374151">This demonstration document records that the named claimant is</text>
    <text x="120" y="432" font-family="Arial" font-size="19" fill="#374151">authorised to act for Aster &amp; Row Apparel Ltd in relation to</text>
    <text x="120" y="464" font-family="Arial" font-size="19" fill="#374151">its original product photography, artwork and textile designs.</text>
    <text x="120" y="560" font-family="Arial" font-size="18" fill="#374151">• Authority type: copyright owner / authorised representative</text>
    <text x="120" y="602" font-family="Arial" font-size="18" fill="#374151">• Works: SS26 apparel photography, Bloom print, wordmark</text>
    <text x="120" y="644" font-family="Arial" font-size="18" fill="#374151">• Valid from: 1 January 2026 — valid until: 31 December 2027</text>
    <text x="120" y="780" font-family="Georgia, serif" font-size="26" fill="#12202f">Signature (demo)</text>
    <path d="M120 830 Q200 780 260 830 T400 820" fill="none" stroke="#1f3b57" stroke-width="4"/>
    <text x="120" y="880" font-family="Arial" font-size="17" fill="#6b7280">Generated for the BrandShield demo workspace. Not legal evidence.</text>
  </svg>`;
    const buffer = await (0, sharp_1.default)(Buffer.from(svg)).png().toBuffer();
    const key = `tenants/${tenantId}/brands/${brandId}/documents/${docId}.png`;
    await (0, storage_1.saveBuffer)(key, buffer);
    await (0, index_1.run)(`INSERT INTO documents (id, tenant_id, brand_id, authorization_id, title, doc_type, object_key, original_name,
       mime, size_bytes, checksum_sha256, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, 'authorization_letter', ?, ?, 'image/png', ?, ?, ?, ?)`, docId, tenantId, brandId, authorizationId, "Demo authority letter (generated)", key, "demo-authority-letter.png", buffer.length, (0, crypto_1.sha256)(buffer), userId, isoDaysAgo(9));
    return docId;
}
async function main() {
    console.log("Resetting local BrandShield database and demo storage…");
    if (config_1.config.dbPath !== ":memory:") {
        // Local development database (PGlite) lives in a "pglite" folder next to DB_PATH.
        node_fs_1.default.rmSync(node_path_1.default.join(node_path_1.default.dirname(config_1.config.dbPath), "pglite"), { recursive: true, force: true });
    }
    node_fs_1.default.rmSync(config_1.config.storageDir, { recursive: true, force: true });
    node_fs_1.default.mkdirSync(config_1.config.storageDir, { recursive: true });
    await (0, index_1.getDb)();
    /* --------------------------------- users -------------------------------- */
    const owner = await insertUser({ email: "owner@asterrow.test", displayName: "Mara Ellison", password: DEMO_PASSWORD });
    const manager = await insertUser({ email: "manager@asterrow.test", displayName: "Theo Marsh", password: DEMO_PASSWORD });
    const reviewer = await insertUser({ email: "reviewer@asterrow.test", displayName: "Ines Okafor", password: DEMO_PASSWORD });
    const legal = await insertUser({ email: "legal@asterrow.test", displayName: "Priya Raman", password: DEMO_PASSWORD });
    const viewer = await insertUser({ email: "viewer@asterrow.test", displayName: "Sam Whitfield", password: DEMO_PASSWORD });
    const northOwner = await insertUser({ email: "owner@northloom.test", displayName: "Ada North", password: DEMO_PASSWORD });
    const admin = await insertUser({
        email: "admin@brandshield.test",
        displayName: "Platform Admin",
        password: ADMIN_PASSWORD,
        platformAdmin: true,
    });
    /* -------------------------------- tenants -------------------------------- */
    const asterTenant = await insertTenant({
        name: "Aster & Row",
        slug: "aster-and-row",
        planId: "professional",
        status: "active",
        settings: {
            notifyHighPriority: true,
            notifyWeeklyDigest: true,
            matchThresholdHigh: 84,
            matchThresholdMedium: 68,
            senderName: "Aster & Row Brand Protection",
            senderEmail: "protection@asterrow.test",
        },
        createdAt: isoDaysAgo(38),
    });
    await insertMembership(asterTenant, owner, "owner", isoDaysAgo(38));
    await insertMembership(asterTenant, manager, "manager", isoDaysAgo(31));
    await insertMembership(asterTenant, reviewer, "reviewer", isoDaysAgo(30));
    await insertMembership(asterTenant, legal, "legal_approver", isoDaysAgo(28));
    await insertMembership(asterTenant, viewer, "viewer", isoDaysAgo(21));
    const northTenant = await insertTenant({
        name: "Northloom Studio",
        slug: "northloom-studio",
        planId: "growth",
        status: "active",
        settings: { notifyHighPriority: true, matchThresholdHigh: 85, matchThresholdMedium: 70 },
        createdAt: isoDaysAgo(24),
    });
    await insertMembership(northTenant, northOwner, "owner", isoDaysAgo(24));
    /* --------------------------------- brands -------------------------------- */
    const asterBrand = (0, crypto_1.newId)("brd");
    await (0, index_1.run)(`INSERT INTO brands (id, tenant_id, brand_name, slug, website, legal_entity, country, contact_email, contact_phone,
       contact_address, description, created_at, updated_at)
     VALUES (?, ?, 'Aster & Row', 'aster-and-row', 'https://asterandrow.example', 'Aster & Row Apparel Ltd',
       'United Kingdom', 'owner@asterrow.test', '+44 20 7946 0301',
       '17 Loom Street, London EC2A 4NE, United Kingdom',
       'Contemporary womenswear label producing small-run garments, original textile prints and seasonal campaign photography.',
       ?, ?)`, asterBrand, asterTenant, isoDaysAgo(37), isoDaysAgo(37));
    const fieldnoteBrand = (0, crypto_1.newId)("brd");
    await (0, index_1.run)(`INSERT INTO brands (id, tenant_id, brand_name, slug, website, legal_entity, country, contact_email,
       contact_address, description, created_at, updated_at)
     VALUES (?, ?, 'Fieldnote', 'fieldnote', 'https://fieldnote.example', 'Fieldnote Studio Ltd', 'United Kingdom',
       'owner@asterrow.test', '4 Kiln Yard, Manchester M4 1AB, United Kingdom',
       'Outdoor-inspired accessories and printed goods; a secondary brand in the Aster & Row workspace.', ?, ?)`, fieldnoteBrand, asterTenant, isoDaysAgo(20), isoDaysAgo(20));
    const northBrand = (0, crypto_1.newId)("brd");
    await (0, index_1.run)(`INSERT INTO brands (id, tenant_id, brand_name, slug, website, legal_entity, country, contact_email, contact_address,
       description, created_at, updated_at)
     VALUES (?, ?, 'Northloom', 'northloom', 'https://northloom.example', 'Northloom Studio Ltd', 'Ireland',
       'owner@northloom.test', '12 Mill Lane, Galway, Ireland',
       'Handwoven knitwear and limited-run scarf collections.', ?, ?)`, northBrand, northTenant, isoDaysAgo(23), isoDaysAgo(23));
    /* ----------------------- claimant authorisation --------------------------- */
    const authorizationId = (0, crypto_1.newId)("aut");
    await (0, index_1.run)(`INSERT INTO claimant_authorizations (id, tenant_id, brand_id, user_id, authority_type, registration_reference,
       valid_from, valid_until, approval_status, notes, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'copyright_owner', 'UK-CR-DEMO-2026-091', '2026-01-01', '2027-12-31', 'approved', ?, ?, ?, ?)`, authorizationId, asterTenant, asterBrand, owner, "Demo authority record. Owner confirmed as copyright owner / authorised representative for Aster & Row works.", owner, isoDaysAgo(9), isoDaysAgo(8));
    await makeAuthorizationDocument(asterTenant, asterBrand, authorizationId, owner);
    /* --------------------------------- assets -------------------------------- */
    const mainAsset = await insertAsset({
        tenantId: asterTenant,
        brandId: asterBrand,
        title: "Linen Overshirt — Sage",
        assetType: "product_photo",
        sku: "AR-LIN-014",
        collection: "SS26 Atelier",
        season: "Spring/Summer 2026",
        description: "Original studio flat-lay photograph of the sage linen overshirt, shot for the SS26 collection.",
        rightsNotes: "Photographed in-house. Model and photographer releases held in the rights folder.",
        palette: ["#dde6dc", "#8aa38d", "#22352b"],
        motif: "garment",
        seed: 5,
        uploadedBy: owner,
        createdAt: isoDaysAgo(9),
    });
    const printAsset = await insertAsset({
        tenantId: asterTenant,
        brandId: asterBrand,
        title: "Bloom Study 04 — Textile Print",
        assetType: "textile_print",
        sku: "AR-PRT-004",
        collection: "SS26 Atelier",
        season: "Spring/Summer 2026",
        description: "Hand-drawn floral repeat, digitised for organic cotton poplin. Original artwork retained.",
        rightsNotes: "Artist assignment on file. Do not license without written approval.",
        palette: ["#f3e4d2", "#c96a55", "#473a34"],
        motif: "print",
        seed: 2,
        uploadedBy: manager,
        createdAt: isoDaysAgo(8),
    });
    await insertAsset({
        tenantId: asterTenant,
        brandId: asterBrand,
        title: "Aster & Row Wordmark",
        assetType: "logo",
        sku: "AR-BRAND-001",
        collection: "Brand",
        description: "Primary shield-and-wordmark lockup used on labelling and campaign assets.",
        rightsNotes: "Designed by Studio Pell in 2024 under a full IP assignment.",
        palette: ["#e7ecef", "#123a3d", "#0f1f26"],
        motif: "logo",
        seed: 8,
        uploadedBy: owner,
        createdAt: isoDaysAgo(7),
    });
    await insertAsset({
        tenantId: asterTenant,
        brandId: asterBrand,
        title: "Atelier Campaign — Light Study",
        assetType: "campaign_image",
        sku: "AR-CMP-002",
        collection: "SS26 Atelier",
        season: "Spring/Summer 2026",
        description: "Campaign still from the SS26 studio series, featuring the linen capsule.",
        rightsNotes: "Model release expiring 2027. Photographer licence is perpetual.",
        palette: ["#eee7dd", "#d2a679", "#3b2d26"],
        motif: "garment",
        seed: 1,
        uploadedBy: manager,
        createdAt: isoDaysAgo(6),
    });
    await insertAsset({
        tenantId: asterTenant,
        brandId: fieldnoteBrand,
        title: "Fieldnote Trail Scarf — Rust",
        assetType: "product_photo",
        sku: "FN-SCF-011",
        collection: "Autumn Trails",
        description: "Original product photograph of the rust trail scarf.",
        palette: ["#f0e6d8", "#a34f32", "#3e2a20"],
        motif: "print",
        seed: 4,
        uploadedBy: owner,
        createdAt: isoDaysAgo(5),
    });
    await insertAsset({
        tenantId: northTenant,
        brandId: northBrand,
        title: "Northloom Aran Cardigan — Oat",
        assetType: "product_photo",
        sku: "NL-ARD-003",
        description: "Original hand-knit cardigan photograph. Separate tenant evidence for isolation testing.",
        palette: ["#efe9df", "#c8b79b", "#4a3f33"],
        motif: "garment",
        seed: 6,
        uploadedBy: northOwner,
        createdAt: isoDaysAgo(22),
    });
    /* ---------------------------- demo scan: recent -------------------------- */
    const recentScan = await (0, discovery_1.createAndRunScan)({
        tenantId: asterTenant,
        brandId: asterBrand,
        mode: "manual",
        provider: "mock",
        actor: { id: owner, email: "owner@asterrow.test" },
    });
    await (0, index_1.run)("UPDATE scans SET created_at = ?, started_at = ?, finished_at = ?, scheduled_at = NULL WHERE id = ?", isoDaysAgo(2, 9), isoDaysAgo(2, 9), isoDaysAgo(2, 9), recentScan.scanId);
    await (0, index_1.run)("UPDATE scan_results SET discovered_at = ? WHERE scan_id = ?", isoDaysAgo(2, 9), recentScan.scanId);
    await (0, index_1.run)("UPDATE matches SET created_at = ? WHERE scan_result_id IN (SELECT id FROM scan_results WHERE scan_id = ?)", isoDaysAgo(2, 9), recentScan.scanId);
    const recentMatches = await getRecentMatches(recentScan.scanId, asterTenant);
    const reviewPlan = [
        { status: "confirmed", reason: "Visually matches the original garment photo; no licence found on the listing." },
        { status: "confirmed", reason: "Printed textile design reproduced on an unaffiliated product listing." },
        { status: "false_positive", reason: "Different garment cut and colourway. Similar palette only." },
        { status: "authorized", reason: "Authorised retailer under the SS26 stockist agreement." },
    ];
    for (const [index, match] of recentMatches.entries()) {
        const plan = reviewPlan[index];
        if (!plan)
            continue;
        (0, index_1.run)("UPDATE matches SET review_status = ?, reviewed_by = ?, reviewed_at = ?, review_reason = ? WHERE id = ?", plan.status, reviewer, isoDaysAgo(1, 14), plan.reason, match.id);
        (0, audit_1.recordAudit)({
            tenantId: asterTenant,
            actor: { id: reviewer, email: "reviewer@asterrow.test" },
            action: "match.reviewed",
            entityType: "match",
            entityId: match.id,
            metadata: { before: "pending", after: plan.status, reason: plan.reason, seed: true },
        });
    }
    const confirmed = (await getRecentMatches(recentScan.scanId, asterTenant)).filter((match) => match.review_status === "confirmed");
    if (confirmed.length < 1)
        throw new Error("Seed failed: no confirmed matches produced by the mock scan.");
    /* ------------------------------ northloom data --------------------------- */
    const northScan = await (0, discovery_1.createAndRunScan)({
        tenantId: northTenant,
        brandId: northBrand,
        mode: "manual",
        provider: "mock",
        actor: { id: northOwner, email: "owner@northloom.test" },
    });
    await (0, index_1.run)("UPDATE scans SET created_at = ?, started_at = ?, finished_at = ? WHERE id = ?", isoDaysAgo(3, 11), isoDaysAgo(3, 11), isoDaysAgo(3, 11), northScan.scanId);
    await (0, index_1.run)("UPDATE scan_results SET discovered_at = ? WHERE scan_id = ?", isoDaysAgo(3, 11), northScan.scanId);
    await (0, index_1.run)("UPDATE matches SET created_at = ? WHERE scan_result_id IN (SELECT id FROM scan_results WHERE scan_id = ?)", isoDaysAgo(3, 11), northScan.scanId);
    /* ------------------------------- invitation ------------------------------ */
    const inviteToken = node_crypto_1.default.randomBytes(18).toString("base64url");
    await (0, index_1.run)(`INSERT INTO invitations (id, tenant_id, email, role, token_hash, invited_by, expires_at, created_at)
     VALUES (?, ?, 'designops@asterrow.test', 'reviewer', ?, ?, ?, ?)`, (0, crypto_1.newId)("inv"), asterTenant, (0, crypto_1.sha256)(inviteToken), owner, new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(), isoDaysAgo(2));
    await (0, notifications_1.enqueueEmail)({
        tenantId: asterTenant,
        to: "designops@asterrow.test",
        subject: "Mara Ellison invited you to Aster & Row on BrandShield",
        body: `Accept your invitation (dev link): ${config_1.config.appOrigin}/invite?token=${inviteToken}`,
        template: "member_invitation",
    });
    const counts = {
        tenants: 2,
        users: (await (0, index_1.get)("SELECT COUNT(*) AS count FROM users"))?.count ?? 0,
        assets: (await (0, index_1.get)("SELECT COUNT(*) AS count FROM assets"))?.count ?? 0,
        scans: (await (0, index_1.get)("SELECT COUNT(*) AS count FROM scans"))?.count ?? 0,
        matches: (await (0, index_1.get)("SELECT COUNT(*) AS count FROM matches"))?.count ?? 0,
    };
    console.log("");
    console.log("BrandShield demo data seeded.");
    console.log(`  ${counts.tenants} tenants · ${counts.users} users · ${counts.assets} assets · ${counts.scans} scans · ${counts.matches} candidate matches`);
    console.log("");
    console.log("Demo accounts (password: DemoPass123!)");
    console.log("  owner@asterrow.test      Brand Owner (Aster & Row)");
    console.log("  manager@asterrow.test    Brand Manager");
    console.log("  reviewer@asterrow.test   Reviewer / Analyst");
    console.log("  legal@asterrow.test      Legal Approver");
    console.log("  viewer@asterrow.test     Read-only Viewer");
    console.log("  owner@northloom.test     Owner, isolated second tenant");
    console.log("");
    console.log("Platform admin (password: AdminPass123!)");
    console.log("  admin@brandshield.test");
    console.log("");
    console.log(`Pending invitation dev link: ${config_1.config.appOrigin}/invite?token=${inviteToken}`);
    console.log("Mock discovery results are simulated and labelled MOCK. No request was submitted.");
}
async function getRecentMatches(scanId, tenantId) {
    return await (0, index_1.all)(`SELECT m.id, m.review_status, m.score FROM matches m JOIN scan_results sr ON sr.id = m.scan_result_id
     WHERE sr.scan_id = ? AND m.tenant_id = ? ORDER BY m.score DESC`, scanId, tenantId);
}
main().catch((error) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
});
//# sourceMappingURL=seed.js.map