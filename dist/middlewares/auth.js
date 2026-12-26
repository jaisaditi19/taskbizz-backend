"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.authenticate = void 0;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const redisClient_1 = __importDefault(require("../config/redisClient"));
const authenticate = async (req, res, next) => {
    const authHeader = req.headers.authorization;
    const cookieToken = req.cookies?.accessToken;
    const headerToken = authHeader && authHeader.startsWith("Bearer ")
        ? authHeader.split(" ")[1]
        : undefined;
    const token = cookieToken || headerToken;
    if (!token) {
        return res.status(401).json({ message: "No token provided" });
    }
    try {
        // Check if token is blacklisted
        const isBlacklisted = await redisClient_1.default.get(`blacklist_${token}`);
        if (isBlacklisted) {
            return res
                .status(401)
                .json({ message: "Token is invalidated (logged out)" });
        }
        const decoded = jsonwebtoken_1.default.verify(token, process.env.JWT_SECRET);
        if (decoded.type === "CLIENT") {
            return res.status(403).json({ message: "Forbidden: client token" });
        }
        req.user = decoded;
        // console.log("Authenticated user:", req.user);
        next();
    }
    catch (err) {
        return res.status(401).json({ message: "Invalid token" });
    }
};
exports.authenticate = authenticate;
