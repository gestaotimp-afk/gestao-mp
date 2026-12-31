# Security Specification — Meri Pobo TI Portal

## 1. Data Invariants
1. **Authenticated Access & Verified Admin Gate**: Every read, list, create, update, and delete requires an authenticated Firebase user (`isSignedIn()`), and all TI Admin / spreadsheet / planning / admin privileges strictly enforce `request.auth.token.email_verified == true` (`isVerified()` + `isAdmin()`), preventing unverified Email/Password signups from spoofing admin identities.
2. **Ownership & Admin Isolation**: Every `ti_records` document belongs to a valid `ownerId` matching `request.auth.uid` on creation; list/get queries are strictly constrained to `resource.data.ownerId == request.auth.uid || isAdmin()`.
3. **PII Separation**: Email addresses and login identifiers are isolated in `/users/{userId}/private/info` and readable/writable only by `userId == request.auth.uid` or `isAdmin()`; only `isAdmin()` can list non-PII `/users` directory profiles.
4. **Strict Schema & Size Bounds**: Every string field (`c1`..`c8`, `notes`, `moduleId`) has explicit type and `.size()` bounds; unknown keys are rejected via `hasAll` + `hasOnly`.
5. **Immutable Audit Fields & Server Timestamps**: `ownerId` and `createdAt` are immutable; `createdAt` (create) and `updatedAt` (create/update) must equal `request.time`.
6. **Terminal State Protection**: Once `status == 'desativado'`, non-admin users cannot update the record.

7. **Ticket Lifecycle & Role Separation (`ti_tickets`)**: Collaborators can only create tickets with `ownerId == request.auth.uid`, initial `status == 'aberto'`, and empty `assignedTo` / `resolution`. Collaborators can read/list only their own tickets and cannot modify `assignedTo`, `resolution`, or mark a ticket `'em_atendimento'`/`'resolvido'`; only `isAdmin()` can triage, assign, resolve, or read all collaborators' tickets.
8. **Ticket Messages Isolation (`ti_tickets/{ticketId}/messages`)**: Messages are immutable (`update: if false`), bounded (`body <= 2000`), and strictly enforce role integrity (`senderRole == 'admin'` requires `isAdmin()`, while ticket owners can only post with `senderRole == 'collaborator'` on active tickets).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated List**: Query `ti_records` with `request.auth == null` -> `PERMISSION_DENIED`.
2. **Unverified Emailspoof**: Auth token with admin email string but `email_verified: false` -> `PERMISSION_DENIED`.
3. **Ghost Field Injection (Shadow Update)**: Create `ti_records` with valid fields plus `isAdmin: true` -> `PERMISSION_DENIED`.
4. **Identity Spoofing on Create**: Create `ti_records` with `ownerId: "victim-uid"` while signed in as `"attacker-uid"` -> `PERMISSION_DENIED`.
5. **ID Poisoning**: Create `ti_records/bad$id` with invalid characters or 500-char ID -> `PERMISSION_DENIED`.
6. **Oversized Payload (Denial of Wallet)**: Create `ti_records` with `c1` or `notes` exceeding max length -> `PERMISSION_DENIED`.
7. **Invalid Module Enum**: Create `ti_records` with `moduleId: "unknown_tab"` -> `PERMISSION_DENIED`.
8. **Client Timestamp Forgery**: Create `ti_records` with client-supplied `createdAt` != `request.time` -> `PERMISSION_DENIED`.
9. **Owner Transfer on Update**: Update `ti_records` attempting to change `ownerId` -> `PERMISSION_DENIED`.
10. **Terminal State Bypass**: Non-admin attempting to update a record whose existing `status == 'desativado'` or resolved/canceled ticket -> `PERMISSION_DENIED`.
11. **Cross-User PII & Ticket Read**: Non-admin user reading `/users/otherUid/private/info` or listing/getting another collaborator's `/ti_tickets/{id}` -> `PERMISSION_DENIED`.
12. **Self-Role Escalation & Ticket Triage Forgery**: Non-admin user writing `/admins/{uid}` or updating `assignedTo`/`resolution`/`status: 'resolvido'` on `ti_tickets` -> `PERMISSION_DENIED`.
