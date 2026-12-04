"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ROLE_DESCRIPTIONS = exports.ASSIGNABLE_ROLES = exports.ROLE_LABELS = exports.ACTIONS = exports.ROLES = void 0;
exports.can = can;
exports.permissionsFor = permissionsFor;
exports.toStoredRole = toStoredRole;
const config_1 = require("../config");
exports.ROLES = ["owner", "manager", "reviewer", "legal_approver", "viewer"];
exports.ACTIONS = [
    "org.view",
    "org.manage",
    "members.view",
    "members.manage",
    "billing.view",
    "billing.manage",
    "brands.view",
    "brands.manage",
    "authorizations.manage",
    "assets.view",
    "assets.manage",
    "scans.view",
    "scans.manage",
    "matches.view",
    "matches.review",
    "evidence.view",
    "evidence.manage",
    "requests.view",
    "requests.prepare",
    "reports.view",
    "reports.export",
    "audit.view",
];
const VIEW_ACTIONS = [
    "org.view",
    "members.view",
    "brands.view",
    "assets.view",
    "scans.view",
    "matches.view",
    "evidence.view",
    "requests.view",
];
const MATRIX = {
    owner: new Set(exports.ACTIONS),
    manager: new Set([
        ...VIEW_ACTIONS,
        "org.manage",
        "members.manage",
        "billing.view",
        "brands.manage",
        "authorizations.manage",
        "assets.manage",
        "scans.manage",
        "matches.review",
        "evidence.manage",
        "requests.prepare",
        "reports.view",
        "reports.export",
        "audit.view",
    ]),
    reviewer: new Set([
        ...VIEW_ACTIONS,
        "scans.manage",
        "matches.review",
        "evidence.manage",
        "reports.view",
        "reports.export",
    ]),
    legal_approver: new Set([
        ...VIEW_ACTIONS,
        "reports.view",
        "reports.export",
        "audit.view",
    ]),
    viewer: new Set(VIEW_ACTIONS),
};
// Reviewers can create takedown requests (the Detection Review "send to takedown" action).
MATRIX.reviewer.add("requests.prepare");
function can(role, action) {
    return MATRIX[role]?.has(action) ?? false;
}
function permissionsFor(role) {
    return [...(MATRIX[role] ?? new Set())];
}
exports.ROLE_LABELS = config_1.config.singleCompany
    ? { owner: "Admin", manager: "Admin", reviewer: "User", legal_approver: "Admin", viewer: "User" }
    : {
        owner: "Brand Owner",
        manager: "Brand Manager",
        reviewer: "Reviewer / Analyst",
        legal_approver: "Legal Approver",
        viewer: "Read-only Viewer",
    };
/** Roles an admin may assign through invitations / member updates. */
exports.ASSIGNABLE_ROLES = config_1.config.singleCompany
    ? ["admin", "user"]
    : [...exports.ROLES];
/** Convert an assignable role from the API ("admin"/"user") into the stored role. */
function toStoredRole(role) {
    if (config_1.config.singleCompany)
        return role === "admin" ? "owner" : "reviewer";
    return role;
}
exports.ROLE_DESCRIPTIONS = {
    owner: "Full access, including billing, members and tenant ownership.",
    manager: "Manage brands, assets, scans, detection reviews and takedown requests. Cannot change billing.",
    reviewer: "Review detections and send them to takedown. Cannot manage members or billing.",
    legal_approver: "Read-only access to detections, takedown requests and reports.",
    viewer: "Read-only access to dashboards, detections, takedown requests and reports.",
};
//# sourceMappingURL=permissions.js.map