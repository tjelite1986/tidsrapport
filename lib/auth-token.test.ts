import { describe, expect, it } from 'vitest';
import { passwordFingerprint, refreshToken } from './auth-token';

const user = {
  id: 7,
  name: 'Anna',
  email: 'anna@example.com',
  role: 'admin',
  passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
};
const token = { id: '7', role: 'admin', pwd: passwordFingerprint(user.passwordHash) };

describe('refreshToken', () => {
  it('keeps the session and refreshes the role from the database', () => {
    const demoted = { ...user, role: 'user' };
    expect(refreshToken(token, demoted)).toMatchObject({ id: '7', role: 'user' });
  });

  it('revokes when the user was deleted', () => {
    expect(refreshToken(token, null)).toBeNull();
    expect(refreshToken(token, undefined)).toBeNull();
  });

  it('revokes when the password changed since login', () => {
    const reset = { ...user, passwordHash: '$2a$10$zyxwvutsrqponmlkjihgfe' };
    expect(refreshToken(token, reset)).toBeNull();
  });

  it('revokes tokens issued before fingerprints existed', () => {
    expect(refreshToken({ id: '7', role: 'admin' }, user)).toBeNull();
  });
});
