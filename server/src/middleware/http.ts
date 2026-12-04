import type { NextFunction, Request, Response } from "express";
import { ZodError, type ZodSchema, type z } from "zod";
import { AppError } from "../lib/errors";

export function requestIdMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const incoming = req.header("x-request-id");
  req.requestId = incoming && /^[a-zA-Z0-9-]{6,80}$/.test(incoming) ? incoming : `req_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  next();
}

/**
 * CSRF defence: unsafe methods must carry the custom X-CSRF header. Browsers
 * cannot add that header cross-origin without a CORS preflight, which this API
 * never grants. SameSite=Lax cookies provide a second layer.
 */
export function csrfGuard(req: Request, _res: Response, next: NextFunction): void {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (req.header("x-csrf") !== "1") {
    return next(new AppError(403, "forbidden", "Missing CSRF header on a state-changing request."));
  }
  next();
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    error: {
      code: "not_found",
      message: `No route for ${req.method} ${req.path}.`,
      requestId: req.requestId,
    },
  });
}

export function errorHandler(error: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    (error as { code?: string }).code === "LIMIT_FILE_SIZE"
  ) {
    res.status(413).json({
      error: {
        code: "payload_too_large",
        message: "That file is larger than the allowed upload size.",
        requestId: req.requestId,
      },
    });
    return;
  }
  if (error instanceof ZodError) {
    res.status(422).json({
      error: {
        code: "validation_failed",
        message: "Some fields are invalid.",
        details: error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
        requestId: req.requestId,
      },
    });
    return;
  }
  if (error instanceof AppError) {
    const status = error.status;
    if (status >= 500) {
      console.error(
        JSON.stringify({ level: "error", requestId: req.requestId, code: error.code, message: error.message }),
      );
    }
    res.status(status).json({
      error: {
        code: error.code,
        message: error.message,
        details: error.details,
        requestId: req.requestId,
      },
    });
    return;
  }
  console.error(
    JSON.stringify({
      level: "error",
      requestId: req.requestId,
      message: error instanceof Error ? error.message : "Unknown error",
      stack: error instanceof Error ? error.stack : undefined,
    }),
  );
  res.status(500).json({
    error: {
      code: "internal",
      message: "Something went wrong. The request has been logged.",
      requestId: req.requestId,
    },
  });
}

export function parse<S extends ZodSchema>(schema: S, value: unknown): z.output<S> {
  return schema.parse(value) as z.output<S>;
}

export function clientIp(req: Request): string | null {
  return req.ip ?? null;
}
