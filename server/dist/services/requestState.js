"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OUTCOME_STATUSES = void 0;
exports.canTransition = canTransition;
exports.allowedNext = allowedNext;
exports.requiresApproval = requiresApproval;
exports.requiresSubmissionRecord = requiresSubmissionRecord;
exports.isTerminal = isTerminal;
const TRANSITIONS = {
    draft: ["ready_for_approval", "closed"],
    ready_for_approval: ["approved", "draft", "closed"],
    approved: ["draft", "closed"],
    submitted: ["acknowledged", "more_info_requested", "action_taken", "rejected", "closed"],
    submission_unconfirmed: ["submitted", "acknowledged", "more_info_requested", "action_taken", "rejected", "closed"],
    acknowledged: ["more_info_requested", "action_taken", "rejected", "closed"],
    more_info_requested: ["acknowledged", "action_taken", "rejected", "closed"],
    action_taken: ["closed"],
    rejected: ["closed", "draft"],
    closed: ["draft"],
};
function canTransition(from, to) {
    return TRANSITIONS[from]?.includes(to) ?? false;
}
function allowedNext(from) {
    return TRANSITIONS[from] ?? [];
}
/** Outcomes that can never be reached through the generic status endpoint. */
function requiresApproval(from, to) {
    return to === "approved" && from === "ready_for_approval";
}
function requiresSubmissionRecord(from, to) {
    return to === "submitted" || (to === "submission_unconfirmed" && from === "approved");
}
const TERMINAL = ["closed"];
function isTerminal(status) {
    return TERMINAL.includes(status);
}
exports.OUTCOME_STATUSES = [
    "acknowledged",
    "more_info_requested",
    "action_taken",
    "rejected",
    "closed",
];
//# sourceMappingURL=requestState.js.map