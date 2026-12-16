import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_OFFICE_DATA_SLICES,
  CORE_OFFICE_DATA_SLICES,
  DEFAULT_AI_INTERACTIONS_LIMIT,
  DEFAULT_AUDIT_LOGS_LIMIT,
  DEFAULT_TIMELINE_LIMIT,
  DEFERRED_OFFICE_DATA_SLICES,
  MODULE_REFRESH_SLICES,
} from '../src/lib/firestoreService';

describe('Firestore Read Quota Efficiency — Scoped Slices & Deferred Heavy Logs', () => {
  it('excludes heavy/rare collections (auditLogs, aiInteractions, invites, backupStatus) from initial core login load', () => {
    const coreSet = new Set(CORE_OFFICE_DATA_SLICES);
    for (const deferred of DEFERRED_OFFICE_DATA_SLICES) {
      assert.equal(
        coreSet.has(deferred),
        false,
        `Deferred slice ${deferred} must NOT be loaded on initial login`
      );
    }
    assert.deepEqual(
      new Set([...CORE_OFFICE_DATA_SLICES, ...DEFERRED_OFFICE_DATA_SLICES]),
      new Set(ALL_OFFICE_DATA_SLICES)
    );
  });

  it('maps day-to-day modules to minimal 1-2 slice refreshes instead of reloading all 18 slices', () => {
    assert.deepEqual(MODULE_REFRESH_SLICES.tasks, ['tasks']);
    assert.deepEqual(MODULE_REFRESH_SLICES.ai_assistant, ['aiInteractions']);
    assert.deepEqual(MODULE_REFRESH_SLICES.audit_logs, ['auditLogs']);
    assert.deepEqual(MODULE_REFRESH_SLICES.clients, ['clients', 'opponents']);
    assert.deepEqual(MODULE_REFRESH_SLICES.hearings, ['hearings', 'timeline']);
    assert.deepEqual(MODULE_REFRESH_SLICES.procedures, ['procedures', 'timeline']);
    assert.deepEqual(MODULE_REFRESH_SLICES.documents, ['documents', 'timeline']);
    assert.deepEqual(MODULE_REFRESH_SLICES.poa, ['poas', 'timeline']);
    assert.deepEqual(MODULE_REFRESH_SLICES.finances, ['financialEntries', 'timeline']);
    assert.deepEqual(MODULE_REFRESH_SLICES.users, ['users', 'invites']);

    // No operational module refresh should ever needlessly pull auditLogs or aiInteractions
    for (const mod of [
      'clients',
      'cases',
      'hearings',
      'procedures',
      'documents',
      'poa',
      'tasks',
      'finances',
      'users',
      'settings',
    ]) {
      assert.equal(
        MODULE_REFRESH_SLICES[mod].includes('auditLogs'),
        false,
        `Module ${mod} refresh must not re-read auditLogs`
      );
      assert.equal(
        MODULE_REFRESH_SLICES[mod].includes('aiInteractions'),
        false,
        `Module ${mod} refresh must not re-read aiInteractions`
      );
    }
  });

  it('applies bounded positive limits on growing log/timeline collections', () => {
    assert.ok(DEFAULT_AUDIT_LOGS_LIMIT > 0 && DEFAULT_AUDIT_LOGS_LIMIT <= 250);
    assert.ok(DEFAULT_AI_INTERACTIONS_LIMIT > 0 && DEFAULT_AI_INTERACTIONS_LIMIT <= 250);
    assert.ok(DEFAULT_TIMELINE_LIMIT > 0 && DEFAULT_TIMELINE_LIMIT <= 300);
  });
});
