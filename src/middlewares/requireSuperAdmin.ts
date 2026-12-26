import { Request, Response, NextFunction } from "express";
import { getCorePrisma } from "../di/container";

export async function requireSuperAdmin(
  req: Request & { user?: any },
  res: Response,
  next: NextFunction
) {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const superAdminEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  if (!superAdminEmail) {
    return res.status(403).json({ message: "Forbidden" });
  }

  let email = req.user.email ? String(req.user.email).trim().toLowerCase() : "";

  if (!email && req.user.id) {
    try {
      const core = getCorePrisma();
      const user = await core.user.findUnique({
        where: { id: String(req.user.id) },
        select: { email: true },
      });
      email = user?.email ? user.email.trim().toLowerCase() : "";
    } catch {
      email = "";
    }
  }

  if (!email || email !== superAdminEmail) {
    return res.status(403).json({ message: "Forbidden" });
  }

  next();
}
