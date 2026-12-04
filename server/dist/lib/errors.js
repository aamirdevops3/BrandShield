"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.stateConflict = exports.quotaExceeded = exports.conflict = exports.notFound = exports.forbidden = exports.unauthorized = exports.badRequest = exports.AppError = void 0;
class AppError extends Error {
    status;
    code;
    details;
    constructor(status, code, message, details) {
        super(message);
        this.status = status;
        this.code = code;
        this.details = details;
    }
}
exports.AppError = AppError;
const badRequest = (message, details) => new AppError(400, "bad_request", message, details);
exports.badRequest = badRequest;
const unauthorized = (message = "Sign in required.") => new AppError(401, "unauthorized", message);
exports.unauthorized = unauthorized;
const forbidden = (message = "You do not have permission to do that.") => new AppError(403, "forbidden", message);
exports.forbidden = forbidden;
const notFound = (message = "Not found.") => new AppError(404, "not_found", message);
exports.notFound = notFound;
const conflict = (message, details) => new AppError(409, "conflict", message, details);
exports.conflict = conflict;
const quotaExceeded = (message, details) => new AppError(403, "quota_exceeded", message, details);
exports.quotaExceeded = quotaExceeded;
const stateConflict = (message, details) => new AppError(409, "state_conflict", message, details);
exports.stateConflict = stateConflict;
//# sourceMappingURL=errors.js.map