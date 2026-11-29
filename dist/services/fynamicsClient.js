"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.fynamicsGet = fynamicsGet;
const axios_1 = __importDefault(require("axios"));
const fynamicsAuth_1 = require("./fynamicsAuth");
async function fynamicsGet(path, params) {
    const token = await (0, fynamicsAuth_1.getFynamicsToken)();
    const res = await axios_1.default.get(`${process.env.FYNAMICS_BASE_URL}${path}`, {
        headers: {
            Authorization: `Bearer ${token}`,
        },
        params,
        timeout: 10000,
    });
    return res.data;
}
