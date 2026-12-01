import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { IUser } from '../models/User';
import env from '../config/env';

export interface JwtPayload {
  id: string;
  email: string;
  role: string;
  customerId?: string;
  jti?: string;
  iat?: number;
  exp?: number;
  iatMs?: number;
}

export const generateToken = (user: IUser): string => {
  const payload: JwtPayload = {
    id: user._id.toString(),
    email: user.email,
    role: user.role,
    customerId: user.customerId,
    iatMs: Date.now(),
  };
  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: (env.JWT_EXPIRES_IN || '15m') as jwt.SignOptions['expiresIn'],
    jwtid: crypto.randomUUID(),
  });
};

export const verifyToken = (token: string): JwtPayload =>
  jwt.verify(token, env.JWT_SECRET) as JwtPayload;

export const generateRefreshToken = (user: IUser): string => {
  const payload: JwtPayload = {
    id: user._id.toString(),
    email: user.email,
    role: user.role,
    customerId: user.customerId,
    iatMs: Date.now(),
  };
  return jwt.sign(payload, env.JWT_REFRESH_SECRET, {
    expiresIn: (env.JWT_REFRESH_EXPIRES_IN || '7d') as jwt.SignOptions['expiresIn'],
    jwtid: crypto.randomUUID(),
  });
};

export const verifyRefreshToken = (token: string): JwtPayload =>
  jwt.verify(token, env.JWT_REFRESH_SECRET) as JwtPayload;
