import { BadRequestError } from './errors.js';

export const MIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_LENGTH = 128;

/** The passwords everybody tries first (compared in lower case). */
const COMMON = new Set([
  'password', 'password1', 'password12', 'password123', 'password1234', 'passw0rd123', 'qwertyuiop', 'qwerty12345', 'qwerty123456',
  '1234567890', '12345678910', '0123456789', '1q2w3e4r5t', 'iloveyou123', 'welcome1234', 'admin12345', 'letmein1234', 'abc1234567',
  'stitchnship', 'stitchnship1', 'stitchship123', 'pakistan123', 'lahore12345',
]);

/** Why a new password is refused (null when it is fine). Applied to passwords people choose for themselves. */
export const passwordProblem = (password, { email = '' } = {}) => {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Password must be at most ${MAX_PASSWORD_LENGTH} characters long.`;
  if (/^(.)\1+$/.test(password)) return 'Choose a password that is not one repeated character.';
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return 'This password is too common. Choose another one.';
  const local = String(email || '').split('@')[0].toLowerCase();
  if (local.length >= 4 && lower.includes(local)) return 'Do not use your email address in your password.';
  return null;
};

export const assertPasswordOk = (password, options) => {
  const problem = passwordProblem(password, options);
  if (problem) throw new BadRequestError(problem);
};
