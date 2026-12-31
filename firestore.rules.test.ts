/**
 * Adversarial payload verification matrix for firestore.rules.
 * Documents the 12 "Dirty Dozen" security assertions enforced by firestore.rules.
 */
export const DIRTY_DOZEN_CASES = [
  { name: 'Unauthenticated list on ti_records', expected: 'PERMISSION_DENIED' },
  { name: 'Unverified email spoofing admin', expected: 'PERMISSION_DENIED' },
  { name: 'Shadow update with ghost field isAdmin', expected: 'PERMISSION_DENIED' },
  { name: 'Identity spoofing ownerId on create', expected: 'PERMISSION_DENIED' },
  { name: 'ID poisoning with invalid characters', expected: 'PERMISSION_DENIED' },
  { name: 'Oversized c1 field (>300 chars)', expected: 'PERMISSION_DENIED' },
  { name: 'Invalid moduleId enum value', expected: 'PERMISSION_DENIED' },
  { name: 'Forged client timestamp != request.time', expected: 'PERMISSION_DENIED' },
  { name: 'Owner transfer attempt on update', expected: 'PERMISSION_DENIED' },
  { name: 'Non-admin update on desativado record', expected: 'PERMISSION_DENIED' },
  { name: 'Cross-user read on private/info PII or ti_tickets', expected: 'PERMISSION_DENIED' },
  { name: 'Self-role escalation write on /admins or ticket resolution forgery', expected: 'PERMISSION_DENIED' },
  { name: 'Non-admin update on resolved/canceled ti_ticket', expected: 'PERMISSION_DENIED' },
] as const;
