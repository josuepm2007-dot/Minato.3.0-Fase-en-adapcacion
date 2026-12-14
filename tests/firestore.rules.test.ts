import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const RULES_PATH = path.join(ROOT, 'firestore.rules');
const BLUEPRINT_PATH = path.join(ROOT, 'firebase-blueprint.json');

describe('Firestore security rules & schema blueprint hardening', () => {
  const rulesText = fs.readFileSync(RULES_PATH, 'utf-8');
  const blueprint = JSON.parse(fs.readFileSync(BLUEPRINT_PATH, 'utf-8')) as {
    entities: Record<string, { properties?: Record<string, unknown> }>;
    firestore: Record<string, unknown>;
  };

  it('enforces global default-deny safety net and verified ownership checks', () => {
    expect(rulesText).toContain('match /{document=**} {\n      allow read, write: if false;');
    expect(rulesText).toContain('function isVerifiedUser()');
    expect(rulesText).toContain('request.auth.token.email_verified == true');
    expect(rulesText).toContain('function isOwner(userId)');
    expect(rulesText).toContain('allow list: if false;');
  });

  it('enforces immutable ownerId/createdAt and strict affectedKeys() allowlists on all mutable collections', () => {
    const requiredUpdateChecks = [
      "affectedKeys().hasOnly(['email', 'displayName', 'selectedProvider', 'updatedAt'])",
      "affectedKeys().hasOnly(['name', 'type', 'url', 'model', 'key', 'backupKeys', 'enabled', 'priority', 'updatedAt'])",
      "affectedKeys().hasOnly(['name', 'role', 'specialty', 'providerName', 'modelId', 'systemInstructions', 'canWriteFiles', 'enabled', 'updatedAt'])",
      "affectedKeys().hasOnly(['scope', 'scopeId', 'tier', 'title', 'content', 'pinned', 'updatedAt'])",
      "affectedKeys().hasOnly(['title', 'mode', 'maxRounds', 'freeModeOnly', 'updatedAt'])",
    ];
    for (const check of requiredUpdateChecks) {
      expect(rulesText).toContain(check);
    }
    expect(rulesText).toContain('allow update: if false;');
    expect(rulesText).toContain('incoming().ownerId == existing().ownerId');
    expect(rulesText).toContain('incoming().createdAt == existing().createdAt');
    expect(rulesText).toContain('incoming().updatedAt == request.time');
  });

  it('keeps firebase-blueprint.json synchronized with Firestore collections and 3-tier memory', () => {
    expect(blueprint.entities.MemoryItemDoc.properties?.tier).toBeDefined();
    expect(blueprint.firestore['/users/{userId}']).toBeDefined();
    expect(blueprint.firestore['/users/{userId}/providers/{providerId}']).toBeDefined();
    expect(blueprint.firestore['/users/{userId}/agents/{agentId}']).toBeDefined();
    expect(blueprint.firestore['/users/{userId}/memory/{memoryId}']).toBeDefined();
    expect(blueprint.firestore['/users/{userId}/globalSessions/{sessionId}']).toBeDefined();
  });
});
