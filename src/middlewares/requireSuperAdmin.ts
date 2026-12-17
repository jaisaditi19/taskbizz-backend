import { Request, Response, NextFunction } from "express";

export function requireSuperAdmin(
  req: Request & { user?: any },
  res: Response,
  next: NextFunction
) {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  if (req.user.email !== process.env.SUPER_ADMIN_EMAIL) {
    return res.status(403).json({ message: "Forbidden" });
  }

  next();
}
