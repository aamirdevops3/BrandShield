"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LEGAL_BASIS_LABELS = exports.RECIPIENT_LABELS = exports.DECLARATIONS = exports.DECLARATION_VERSION = void 0;
exports.classifyUrl = classifyUrl;
exports.reportingRouteFor = reportingRouteFor;
exports.defaultFormUrl = defaultFormUrl;
exports.formForRoute = formForRoute;
exports.urlProblems = urlProblems;
exports.isHomepage = isHomepage;
exports.validatePackage = validatePackage;
exports.buildPackage = buildPackage;
exports.packageToPlainText = packageToPlainText;
exports.buildRequestNumber = buildRequestNumber;
exports.emptyValidation = emptyValidation;
const db_1 = require("../db");
const crypto_1 = require("../lib/crypto");
const config_1 = require("../config");
exports.DECLARATION_VERSION = "brandshield-google-copyright-working-copy/2026-11";
/**
 * Local working copy of the declarations a claimant is asked to make. The
 * authoritative wording is always the one shown on Google's current form.
 * The approver must read the live form; BrandShield records the version of this
 * working copy that was affirmed, plus a signed statement of affirmation.
 */
exports.DECLARATIONS = [
    {
        id: "good_faith",
        text: "I have a good-faith belief that the use of the material in the manner described is not authorised by the copyright owner, its agent, or the law.",
    },
    {
        id: "accuracy",
        text: "I declare that the information in this notice is accurate and that I understand it may be shared with the reported party and with relevant authorities.",
    },
    {
        id: "authority",
        text: "I am the copyright owner, or I am authorised to act on behalf of the owner, of an exclusive right that is allegedly infringed.",
    },
    {
        id: "jurisdiction",
        text: "I understand that I may be liable for damages (including costs and legal fees) if I knowingly make a material misrepresentation, and that I must consider exceptions such as fair use or fair dealing.",
    },
    {
        id: "human_review",
        text: "I have personally reviewed every reported URL and the supporting evidence, and I am making this request as an authorised human decision — not as an automated system action.",
    },
];
exports.RECIPIENT_LABELS = {
    google_search: "Google Search (delisting)",
    google_product: "Google product reporting",
    host_platform: "Website host / platform complaint",
    marketplace: "Marketplace complaint",
    other: "Other recipient",
};
exports.LEGAL_BASIS_LABELS = {
    copyright: "Copyright",
    trademark: "Trademark",
    counterfeit: "Counterfeit goods",
    other: "Other legal basis",
};
const MARKETPLACES = [
    "etsy.com",
    "ebay.com",
    "ebay.co.uk",
    "amazon.com",
    "amazon.co.uk",
    "aliexpress.com",
    "temu.com",
    "shein.com",
    "wish.com",
    "depop.com",
    "vinted.com",
    "poshmark.com",
    "redbubble.com",
    "teepublic.com",
];
const GOOGLE_PRODUCTS = [
    "youtube.com",
    "youtu.be",
    "blogspot.com",
    "sites.google.com",
    "drive.google.com",
    "docs.google.com",
    "photos.google.com",
    "maps.google.com",
    "play.google.com",
    "business.google.com",
    "googleusercontent.com",
];
function hostMatches(host, domain) {
    return host === domain || host.endsWith(`.${domain}`);
}
function classifyUrl(rawUrl) {
    let url;
    try {
        url = new URL(rawUrl);
    }
    catch {
        return { recipientType: "other", domain: "" };
    }
    const host = url.hostname.toLowerCase();
    if (hostMatches(host, "google.com") || /^google\.[a-z.]+$/.test(host)) {
        return { recipientType: "google_search", domain: host };
    }
    if (GOOGLE_PRODUCTS.some((domain) => hostMatches(host, domain))) {
        return { recipientType: "google_product", domain: host };
    }
    if (MARKETPLACES.some((domain) => hostMatches(host, domain))) {
        return { recipientType: "marketplace", domain: host };
    }
    return { recipientType: "host_platform", domain: host };
}
function reportingRouteFor(type) {
    return type;
}
function defaultFormUrl(recipientType) {
    switch (recipientType) {
        case "google_search":
        case "google_product":
        case "host_platform":
            return config_1.config.googleLegalHelpUrl;
        default:
            return config_1.config.googleLegalHelpUrl;
    }
}
function formForRoute(route) {
    const row = (0, db_1.get)("SELECT label, url, instructions FROM google_forms WHERE route = ?", route);
    if (row)
        return row;
    return {
        label: exports.RECIPIENT_LABELS[route in exports.RECIPIENT_LABELS ? route : "other"],
        url: config_1.config.googleLegalHelpUrl,
        instructions: "Open the official Google legal-removal help page, choose the route that matches your target and legal basis, and complete the form personally. BrandShield does not submit on your behalf.",
    };
}
function urlProblems(rawUrl) {
    let url;
    try {
        url = new URL(rawUrl);
    }
    catch {
        return "Not a valid absolute URL.";
    }
    if (!["http:", "https:"].includes(url.protocol))
        return "Only http/https URLs are accepted.";
    if (url.username || url.password)
        return "URLs must not contain credentials.";
    const path = url.pathname.replace(/\/+$/, "");
    if (path === "" || path === "/") {
        return "This is a homepage or bare domain. Google requires the exact URL of the allegedly infringing content.";
    }
    if (url.hostname.startsWith("www.") && path.split("/").length <= 2 && !url.search) {
        return "This looks like a section landing page rather than a specific piece of content.";
    }
    return null;
}
function isHomepage(rawUrl) {
    try {
        const url = new URL(rawUrl);
        return url.pathname.replace(/\/+$/, "") === "" && !url.search;
    }
    catch {
        return false;
    }
}
function validatePackage(input) {
    const errors = [];
    const warnings = [];
    const claimant = input.claimant;
    if (!claimant?.fullName || claimant.fullName.trim().length < 2) {
        errors.push({ code: "claimant_name", field: "claimant.fullName", message: "A claimant full name is required." });
    }
    if (!claimant?.capacity || !["copyright_owner", "authorized_agent", "trademark_owner", "other"].includes(claimant.capacity)) {
        errors.push({
            code: "claimant_capacity",
            field: "claimant.capacity",
            message: "Select the claimant's authority (copyright owner, authorised agent, trademark owner or other).",
        });
    }
    if (!claimant?.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claimant.email)) {
        errors.push({ code: "claimant_email", field: "claimant.email", message: "A valid claimant contact email is required." });
    }
    if (!claimant?.address || claimant.address.trim().length < 8) {
        errors.push({ code: "claimant_address", field: "claimant.address", message: "A postal/contact address is required for the notice." });
    }
    if (!claimant?.country) {
        errors.push({ code: "claimant_country", field: "claimant.country", message: "The claimant's country is required." });
    }
    if (claimant?.authorizationStatus !== "approved") {
        errors.push({
            code: "authorization_missing",
            field: "claimant.authorizationId",
            message: "An approved claimant authorisation record is required before approval.",
        });
    }
    if (claimant?.authorizationValidUntil && new Date(claimant.authorizationValidUntil) < new Date()) {
        errors.push({
            code: "authorization_expired",
            field: "claimant.authorizationValidUntil",
            message: "The claimant authorisation has expired. Upload a current document and re-approve it.",
        });
    }
    if (!claimant?.authorizationDocumentId) {
        warnings.push({
            code: "authorization_document",
            message: "No supporting authorisation document is attached to the claimant record. Attach one if available.",
        });
    }
    if (input.legalBasis !== "copyright") {
        errors.push({
            code: "legal_basis_route",
            field: "legalBasis",
            message: "This composer is for copyright requests only. Trademark, counterfeit and other legal bases must use the appropriate separate process.",
        });
    }
    if (input.recipientType === "google_search" || input.recipientType === "google_product") {
        if (!input.claimant.capacity || !["copyright_owner", "authorized_agent"].includes(input.claimant.capacity)) {
            warnings.push({
                code: "google_capacity",
                message: "Google copyright requests are made by the copyright owner or an authorised representative. Review capacity before affirming.",
            });
        }
    }
    if (!input.originalWorkDescription || input.originalWorkDescription.trim().length < 80) {
        errors.push({
            code: "original_work_description",
            field: "originalWorkDescription",
            message: "Describe the original work in at least 80 characters (what it is, when it was created/published and how it is original).",
        });
    }
    if (!input.originalWorkLocation) {
        errors.push({
            code: "original_work_location",
            field: "originalWorkLocation",
            message: "Provide the location of the original work (for example your official product page).",
        });
    }
    else if (urlProblems(input.originalWorkLocation)) {
        errors.push({
            code: "original_work_location",
            field: "originalWorkLocation",
            message: `The original-work location is not a usable public URL: ${urlProblems(input.originalWorkLocation)}`,
        });
    }
    if (!input.urls || input.urls.length === 0) {
        errors.push({
            code: "no_urls",
            field: "urls",
            message: "Add at least one exact URL of the reported content.",
        });
    }
    const seen = new Map();
    for (const entry of input.urls ?? []) {
        const normalized = entry.url.trim();
        const key = normalized.replace(/\/+$/, "").toLowerCase();
        seen.set(key, (seen.get(key) ?? 0) + 1);
        const problem = urlProblems(normalized);
        if (problem) {
            errors.push({ code: "url_invalid", field: "urls", message: problem, url: normalized });
        }
        if (!entry.evidenceItemId) {
            errors.push({
                code: "evidence_missing",
                field: "urls",
                message: "Capture and attach evidence for this URL before requesting approval.",
                url: normalized,
            });
        }
        if (!entry.assetId) {
            warnings.push({
                code: "asset_unlinked",
                message: "This URL is not linked to a protected asset. Confirm the original work reference.",
                url: normalized,
            });
        }
        if (!entry.matchId) {
            warnings.push({
                code: "detection_unlinked",
                message: "This URL is not linked to a reviewed detection. Confirm the source record.",
                url: normalized,
            });
        }
        const classification = classifyUrl(normalized);
        if (input.recipientType !== "google_search" && classification.recipientType !== input.recipientType) {
            warnings.push({
                code: "mixed_recipient",
                message: `This URL appears to belong to ${exports.RECIPIENT_LABELS[classification.recipientType]}, not ${exports.RECIPIENT_LABELS[input.recipientType]}. Track separate recipients as separate requests.`,
                url: normalized,
            });
        }
    }
    for (const [url, count] of seen) {
        if (count > 1) {
            errors.push({ code: "url_duplicate", field: "urls", message: `Duplicate URL in the package: ${url}`, url });
        }
    }
    if (!input.declaredAuthority) {
        warnings.push({
            code: "authority_declaration",
            message: "The claimant must confirm authority and review Google's current declarations before approval.",
        });
    }
    if (input.registrationReference) {
        warnings.push({
            code: "registration_not_proof",
            message: "A registration reference is supporting context only; it does not by itself establish ownership of the specific work.",
        });
    }
    const recipients = new Set((input.urls ?? []).map((entry) => classifyUrl(entry.url).recipientType));
    if (input.recipientType !== "google_search" && recipients.size > 1) {
        warnings.push({
            code: "multi_recipient_package",
            message: "The package mixes recipient types. Consider splitting into separate requests so each recipient's outcome is tracked separately.",
        });
    }
    return { errors, warnings, checkedAt: (0, crypto_1.nowIso)() };
}
function buildPackage(input, generatedBy) {
    return {
        recipient: {
            type: input.recipientType,
            label: exports.RECIPIENT_LABELS[input.recipientType],
            route: reportingRouteFor(input.recipientType),
        },
        legalBasis: input.legalBasis,
        claimant: input.claimant,
        brand: { name: input.brandName, website: input.brandWebsite ?? null },
        originalWork: {
            description: input.originalWorkDescription,
            location: input.originalWorkLocation,
            registrationReference: input.registrationReference ?? null,
        },
        reportedUrls: (input.urls ?? []).map((entry) => ({
            url: entry.url,
            assetTitle: entry.assetTitle ?? null,
            evidenceItemId: entry.evidenceItemId ?? null,
            notes: entry.notes ?? null,
        })),
        declarationVersion: exports.DECLARATION_VERSION,
        declarations: exports.DECLARATIONS,
        preparedAt: (0, crypto_1.nowIso)(),
        generatedBy,
        limitations: [
            "This package has NOT been submitted. Submission must be performed by an authorised human on the recipient's official form.",
            "Similarity scores are candidate-match signals, not findings of infringement.",
            "Google makes its own decision on every URL. BrandShield cannot guarantee removal or delisting.",
            "A Google Search delisting does not remove the underlying page from the source website.",
            "The claimant must review the current declarations on Google's official form before submitting.",
        ],
    };
}
function packageToPlainText(pkg) {
    const lines = [];
    lines.push("BRANDSHIELD — GOOGLE COPYRIGHT REQUEST PACKAGE (WORKING COPY)");
    lines.push(`Generated: ${pkg.preparedAt}`);
    lines.push("");
    lines.push(`Route: ${pkg.recipient.label} (${pkg.recipient.route})`);
    lines.push(`Legal basis: ${exports.LEGAL_BASIS_LABELS[pkg.legalBasis]}`);
    lines.push("");
    lines.push("CLAIMANT");
    lines.push(`Name: ${pkg.claimant.fullName}`);
    lines.push(`Capacity: ${pkg.claimant.capacity.replace(/_/g, " ")}`);
    lines.push(`Company: ${pkg.claimant.company}`);
    lines.push(`Email: ${pkg.claimant.email}`);
    lines.push(`Phone: ${pkg.claimant.phone}`);
    lines.push(`Address: ${pkg.claimant.address}, ${pkg.claimant.country}`);
    lines.push("");
    lines.push("ORIGINAL WORK");
    lines.push(pkg.originalWork.description);
    lines.push(`Original location: ${pkg.originalWork.location}`);
    if (pkg.originalWork.registrationReference) {
        lines.push(`Registration reference (supporting only): ${pkg.originalWork.registrationReference}`);
    }
    lines.push("");
    lines.push("REPORTED CONTENT URLS (exact)");
    pkg.reportedUrls.forEach((entry, index) => {
        lines.push(`${index + 1}. ${entry.url}`);
        if (entry.assetTitle)
            lines.push(`   Original work: ${entry.assetTitle}`);
        if (entry.notes)
            lines.push(`   Note: ${entry.notes}`);
    });
    lines.push("");
    lines.push("DECLARATIONS TO AFFIRM ON THE OFFICIAL FORM");
    pkg.declarations.forEach((declaration) => {
        lines.push(`- ${declaration.text}`);
    });
    lines.push("");
    lines.push("LIMITATIONS");
    pkg.limitations.forEach((limitation) => lines.push(`- ${limitation}`));
    lines.push("");
    lines.push("This package was prepared by BrandShield. It has NOT been submitted automatically.");
    return lines.join("\n");
}
function buildRequestNumber() {
    const year = new Date().getUTCFullYear();
    return (0, crypto_1.newId)(`req`).replace("req_", `REQ-${year}-`);
}
function emptyValidation() {
    return { errors: [], warnings: [], checkedAt: (0, crypto_1.nowIso)() };
}
//# sourceMappingURL=google.js.map