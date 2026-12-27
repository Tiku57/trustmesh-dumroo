import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  generateAgentKeyPair,
  sha256CanonicalJson,
  signHandoffEnvelope,
  verifyHandoffEnvelope,
  type HandoffEnvelopeFields,
} from '../../src/server/identity/crypto.js';

describe('Ed25519 handoff identity and verification', () => {
  const testKey = crypto.createHash('sha256').update('unit-test-encryption-key').digest();

  function buildFixture() {
    const aliceKeys = generateAgentKeyPair(testKey);
    const malloryKeys = generateAgentKeyPair(testKey);
    const artifact = { netRevenueCents: 4500, topRegion: 'East' };
    const envelope: HandoffEnvelopeFields = {
      senderId: 'agent-alice',
      recipientId: 'agent-auditor',
      sandboxId: 'sandbox-1',
      runId: 'run-1',
      action: 'dispatch_handoff',
      artifactDigest: sha256CanonicalJson(artifact),
      timestampIso: new Date().toISOString(),
      nonce: crypto.randomBytes(16).toString('hex'),
    };
    const claimedSenderRecord = {
      id: 'agent-alice',
      sandboxId: 'sandbox-1',
      handle: 'analyst-nova',
      publicKeyPem: aliceKeys.publicKeyPem,
      permittedActions: ['compute_report', 'dispatch_handoff'],
      isFrozen: false,
    };
    return { aliceKeys, malloryKeys, artifact, envelope, claimedSenderRecord };
  }

  it('verifies a genuine Ed25519 signed handoff', () => {
    const { aliceKeys, artifact, envelope, claimedSenderRecord } = buildFixture();
    const signatureB64 = signHandoffEnvelope(envelope, aliceKeys.encryptedPrivateKey, testKey);

    const res = verifyHandoffEnvelope({
      envelope,
      signatureB64,
      actualArtifactContent: artifact,
      expectedSandboxId: 'sandbox-1',
      expectedRunId: 'run-1',
      expectedRecipientId: 'agent-auditor',
      expectedAssignedSenderId: 'agent-alice',
      claimedSenderRecord,
    });

    expect(res.valid).toBe(true);
    expect(res.code).toBe('ok');
  });

  it('rejects impersonation when signed with another agent private key', () => {
    const { malloryKeys, artifact, envelope, claimedSenderRecord } = buildFixture();
    const forgedSig = signHandoffEnvelope(envelope, malloryKeys.encryptedPrivateKey, testKey);

    const res = verifyHandoffEnvelope({
      envelope,
      signatureB64: forgedSig,
      actualArtifactContent: artifact,
      expectedSandboxId: 'sandbox-1',
      expectedRunId: 'run-1',
      expectedRecipientId: 'agent-auditor',
      claimedSenderRecord,
    });

    expect(res.valid).toBe(false);
    expect(res.code).toBe('signature_invalid');
  });

  it('rejects tampered artifact content (SHA-256 digest mismatch)', () => {
    const { aliceKeys, artifact, envelope, claimedSenderRecord } = buildFixture();
    const sig = signHandoffEnvelope(envelope, aliceKeys.encryptedPrivateKey, testKey);

    const res = verifyHandoffEnvelope({
      envelope,
      signatureB64: sig,
      actualArtifactContent: { ...artifact, netRevenueCents: 9999 },
      expectedSandboxId: 'sandbox-1',
      expectedRunId: 'run-1',
      expectedRecipientId: 'agent-auditor',
      claimedSenderRecord,
    });

    expect(res.valid).toBe(false);
    expect(res.code).toBe('artifact_digest_mismatch');
  });

  it('rejects stale timestamps, frozen senders, and missing permissions', () => {
    const { aliceKeys, artifact, envelope, claimedSenderRecord } = buildFixture();

    const staleEnvelope = {
      ...envelope,
      timestampIso: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    };
    const staleSig = signHandoffEnvelope(staleEnvelope, aliceKeys.encryptedPrivateKey, testKey);
    expect(
      verifyHandoffEnvelope({
        envelope: staleEnvelope,
        signatureB64: staleSig,
        actualArtifactContent: artifact,
        expectedSandboxId: 'sandbox-1',
        expectedRunId: 'run-1',
        expectedRecipientId: 'agent-auditor',
        claimedSenderRecord,
      }).code
    ).toBe('timestamp_stale');

    const freshSig = signHandoffEnvelope(envelope, aliceKeys.encryptedPrivateKey, testKey);
    expect(
      verifyHandoffEnvelope({
        envelope,
        signatureB64: freshSig,
        actualArtifactContent: artifact,
        expectedSandboxId: 'sandbox-1',
        expectedRunId: 'run-1',
        expectedRecipientId: 'agent-auditor',
        claimedSenderRecord: { ...claimedSenderRecord, isFrozen: true },
      }).code
    ).toBe('sender_frozen');

    expect(
      verifyHandoffEnvelope({
        envelope,
        signatureB64: freshSig,
        actualArtifactContent: artifact,
        expectedSandboxId: 'sandbox-1',
        expectedRunId: 'run-1',
        expectedRecipientId: 'agent-auditor',
        claimedSenderRecord: { ...claimedSenderRecord, permittedActions: ['compute_report'] },
      }).code
    ).toBe('permission_denied');
  });
});
