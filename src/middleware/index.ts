import { Request, Response, NextFunction } from "express";

export function errorHandler(
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  console.error(err.stack);
  res.status(500).json({
    success: false,
    error: err.message || "Internal Server Error",
  });
}

export function jsonParser(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (req.headers["content-type"] === "application/json") {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
    });
    req.on("end", () => {
      try {
        (req as any).body = data ? JSON.parse(data) : {};
        next();
      } catch (err: any) {
        res.status(400).json({ success: false, error: "Invalid JSON" });
      }
    });
  } else {
    (req as any).body = {};
    next();
  }
}
