"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.REVIEW_STATUS_LABELS = exports.CASE_STATUS_LABELS = exports.REQUEST_STATUS_LABELS = void 0;
exports.REQUEST_STATUS_LABELS = {
    draft: "Draft",
    ready_for_approval: "Ready for approval",
    approved: "Approved",
    submitted: "Submitted",
    submission_unconfirmed: "Submission unconfirmed",
    acknowledged: "Acknowledged",
    more_info_requested: "More information requested",
    action_taken: "Action taken",
    rejected: "Rejected",
    closed: "Closed",
};
exports.CASE_STATUS_LABELS = {
    open: "Open",
    investigating: "Investigating",
    preparing_request: "Preparing request",
    awaiting_response: "Awaiting response",
    resolved: "Resolved",
    closed: "Closed",
};
exports.REVIEW_STATUS_LABELS = {
    pending: "Pending review",
    confirmed: "Confirmed for investigation",
    false_positive: "False positive",
    authorized: "Authorized use",
    needs_info: "Needs more information",
    duplicate: "Duplicate",
    escalated: "Escalated",
};
//# sourceMappingURL=types.js.map