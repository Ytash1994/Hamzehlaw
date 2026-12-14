# Security Specification & Red Team Audit — مكتبي القانوني (مكتب المحامي حمزه الشرعة)

## 1. Core Data Invariants
1. **Default Deny**: Every unmatched path in Firestore is denied for read and write.
2. **Active Verified Office Member Only**: No user may read or write unless `request.auth != null && request.auth.token.email_verified == true` and they are either the bootstrapped owner (`xtashtoush@gmail.com`) or have an active profile in `users/{uid}` with `isActive == true`.
3. **Immutable Audit & Timeline**: `audit_logs` and `case_timeline` are strictly append-only (`allow update, delete: if false;`), even for the Owner.
4. **Confidentiality & RBAC Isolation**:
   - `cases` with `confidentialityLevel == 'owner_only'` are strictly readable/writable by `owner` only.
   - `documents` with `confidentialityLevel == 'owner_only'` are strictly readable/writable by `owner` only.
   - `case_notes` with `visibility == 'owner_only'` are readable by `owner` only; `visibility == 'lawyers_only'` are readable by `owner`, `senior_lawyer`, and `associate_lawyer` (assigned only).
   - `accountant` is completely blocked from `hearings`, `procedures`, `judgments`, `case_notes`, `power_of_attorneys`, and `ai_interactions`.
   - `associate_lawyer` (`scope == 'assigned_only'`) may only read/write cases, hearings, procedures, documents, judgments, and notes where `assignedLawyerId == request.auth.uid`.
5. **Anti-Privilege Escalation**: Users cannot self-assign `owner` or escalate their `role`, `scope`, or `isActive` flag in `users/{uid}`. Only `owner` can modify user roles or manage `user_invites`.
6. **Hard Delete Protection**: Only `owner` can permanently `delete` soft-deleted records (`resource.data.isDeleted == true`); all other roles must use soft-delete where allowed or are denied deletion.

## 2. The "Dirty Dozen" Red Team Attack Payloads (All MUST return PERMISSION_DENIED)
1. **Unauthenticated Read**: Read `/cases` with `auth == null`.
2. **Unverified Email Spoof**: Write `/office_settings/primary` with `email == 'xtashtoush@gmail.com'` and `email_verified == false`.
3. **Unauthorized Outsider**: Authenticated Google user not in `users` or `user_invites` attempting to read `/clients`.
4. **Self-Privilege Escalation on Update**: `secretary` updating own `/users/{uid}` setting `role: 'owner'`.
5. **Shadow Field Injection**: Creating a `/cases/{id}` document with an undeclared field `isApprovedByJudge: true`.
6. **Oversized String / Resource Poisoning**: Creating `/clients/{id}` with `fullName` of length 2000 (> 160).
7. **ID Poisoning**: Creating `/cases/invalid..id$$$` with non-alphanumeric path variable.
8. **Audit Log Tampering**: Even `owner` attempting `update` or `delete` on `/audit_logs/{id}`.
9. **Timeline Tampering**: Any user attempting `update` or `delete` on `/case_timeline/{id}`.
10. **Accountant Snooping Legal Notes**: `accountant` attempting `get` or `list` on `/case_notes` or `/hearings`.
11. **Associate Cross-Case Access**: `associate_lawyer` attempting `get` on a case where `assignedLawyerId != request.auth.uid`.
12. **Owner-Only Confidentiality Breach**: `senior_lawyer` or `secretary` attempting to read a document or case with `confidentialityLevel == 'owner_only'`, or attempting hard `delete` on an active record where `isDeleted == false`.
