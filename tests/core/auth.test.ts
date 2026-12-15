import { describe, expect, it } from 'vitest';
import { checkAccess } from '../../src/core/auth';

const list = { emails: ['ana@gmail.com', 'root@gmail.com'], admins: ['root@gmail.com', 'solo@gmail.com'] };

describe('checkAccess', () => {
  it('permite un correo de la lista', () => {
    expect(checkAccess('ana@gmail.com', list)).toBe('allowed');
  });
  it('reconoce a los administradores', () => {
    expect(checkAccess('root@gmail.com', list)).toBe('admin');
  });
  it('deniega a un admin que no está en emails', () => {
    expect(checkAccess('solo@gmail.com', list)).toBe('denied');
  });
  it('ignora mayúsculas y espacios', () => {
    expect(checkAccess(' Ana@Gmail.com ', list)).toBe('allowed');
  });
  it('deniega correo ausente de la lista', () => {
    expect(checkAccess('otro@gmail.com', list)).toBe('denied');
  });
  it('deniega con email o lista nulos', () => {
    expect(checkAccess(null, list)).toBe('denied');
    expect(checkAccess('ana@gmail.com', null)).toBe('denied');
  });
});
