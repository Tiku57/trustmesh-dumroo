import crypto from 'node:crypto';
import { getConfig } from '../config.js';
import { POLICY } from '../../shared/policy.js';

export interface GeneratedAgentKeys {
  publicKeyPem: string;
  keyFingerprint: string;
  encryptedPrivateKey: string;
}

export interface HandoffEnvelopeFields {
  senderId: string;
  recipientId: string;
  sandboxId: string;
  runId: string;
  action: string;
  artifactDigest: string;
  timestampIso: string;
  nonce: string;
}

export interface HandoffVerificationContext {
  envelope: HandoffEnvelopeFields;
  signatureB64: string;
  actualArtifactContent: unknown;
  expectedSandboxId: string;
  expectedRunId: string;
  expectedRecipientId: string;
  expectedAssignedSenderId?: string | null;
  claimedSenderRecord: {
    id: string;
    sandboxId: string;
    handle: string;
    publicKeyPem: string;
    permittedActions: string[];
    isFrozen: boolean;
  } | null;
  nowMs?: number;
}

export interface HandoffVerificationResult {
  valid: boolean;
  code:
    | 'ok'
    | 'unknown_sender'
    | 'sandbox_mismatch'
    | 'run_mismatch'
    | 'recipient_mismatch'
    | 'sender_frozen'
    | 'permission_denied'
    | 'assignment_mismatch'
    | 'artifact_digest_mismatch'
    | 'timestamp_invalid'
    | 'timestamp_stale'
    | 'signature_invalid';
  reason: string;
}

export function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj).sort();
  const out: Record<string, unknown> = {};
  for (const key of sortedKeys) {
    const val = obj[key];
    if (val !== undefined) {
      out[key] = canonicalizeValue(val);
    }
  }
  return out;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

export function sha256CanonicalJson(value: unknown): string {
  return crypto.createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
}

export function computeKeyFingerprint(publicKeyPem: string): string {
  const pubKeyObj = crypto.createPublicKey(publicKeyPem);
  const der = pubKeyObj.export({ type: 'spki', format: 'der' });
  const digest = crypto.createHash('sha256').update(der).digest('hex');
  return `ed25519:${digest.slice(0, 16)}`;
}

export function encryptPrivateKey(privateKeyPem: string, keyOverride?: Buffer): string {
  const key = keyOverride ?? getConfig().keyEncryptionKey;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(privateKeyPem, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

export function decryptPrivateKey(ciphertext: string, keyOverride?: Buffer): string {
  const key = keyOverride ?? getConfig().keyEncryptionKey;
  const parts = ciphertext.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted private key envelope');
  }
  const [ivB64, tagB64, encB64] = parts as [string, string, string];
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const encrypted = Buffer.from(encB64, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

export function generateAgentKeyPair(keyOverride?: Buffer): GeneratedAgentKeys {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return {
    publicKeyPem,
    keyFingerprint: computeKeyFingerprint(publicKeyPem),
    encryptedPrivateKey: encryptPrivateKey(privateKeyPem, keyOverride),
  };
}

export function encodeHandoffEnvelope(envelope: HandoffEnvelopeFields): string {
  return canonicalJson({
    v: 1,
    action: envelope.action,
    artifactDigest: envelope.artifactDigest,
    nonce: envelope.nonce,
    recipientId: envelope.recipientId,
    runId: envelope.runId,
    sandboxId: envelope.sandboxId,
    senderId: envelope.senderId,
    timestampIso: envelope.timestampIso,
  });
}

export function signHandoffEnvelope(
  envelope: HandoffEnvelopeFields,
  encryptedPrivateKey: string,
  keyOverride?: Buffer
): string {
  const privateKeyPem = decryptPrivateKey(encryptedPrivateKey, keyOverride);
  const privateKey = crypto.createPrivateKey(privateKeyPem);
  const message = Buffer.from(encodeHandoffEnvelope(envelope), 'utf8');
  const sig = crypto.sign(null, message, privateKey);
  return sig.toString('base64');
}

export function verifyHandoffEnvelope(ctx: HandoffVerificationContext): HandoffVerificationResult {
  const { envelope, claimedSenderRecord } = ctx;

  if (!claimedSenderRecord) {
    return {
      valid: false,
      code: 'unknown_sender',
      reason: 'Claimed sender is not registered in this sandbox.',
    };
  }

  if (
    envelope.sandboxId !== ctx.expectedSandboxId ||
    claimedSenderRecord.sandboxId !== ctx.expectedSandboxId
  ) {
    return {
      valid: false,
      code: 'sandbox_mismatch',
      reason: 'Handoff sandbox scope does not match the active sandbox.',
    };
  }

  if (envelope.runId !== ctx.expectedRunId) {
    return {
      valid: false,
      code: 'run_mismatch',
      reason: 'Handoff run ID does not match the active run.',
    };
  }

  if (envelope.recipientId !== ctx.expectedRecipientId) {
    return {
      valid: false,
      code: 'recipient_mismatch',
      reason: 'Handoff recipient does not match the intended stage recipient.',
    };
  }

  if (claimedSenderRecord.isFrozen) {
    return {
      valid: false,
      code: 'sender_frozen',
      reason: `Claimed sender ${claimedSenderRecord.handle} is frozen by human control.`,
    };
  }

  if (!claimedSenderRecord.permittedActions.includes(envelope.action)) {
    return {
      valid: false,
      code: 'permission_denied',
      reason: `Sender ${claimedSenderRecord.handle} is not permitted to perform "${envelope.action}".`,
    };
  }

  if (
    ctx.expectedAssignedSenderId &&
    envelope.senderId !== ctx.expectedAssignedSenderId
  ) {
    return {
      valid: false,
      code: 'assignment_mismatch',
      reason: 'Claimed sender does not match the active assignment for this stage.',
    };
  }

  const computedDigest = sha256CanonicalJson(ctx.actualArtifactContent);
  if (computedDigest !== envelope.artifactDigest) {
    return {
      valid: false,
      code: 'artifact_digest_mismatch',
      reason: 'Payload SHA-256 digest does not match the signed artifact digest.',
    };
  }

  const tsMs = Date.parse(envelope.timestampIso);
  if (!Number.isFinite(tsMs)) {
    return {
      valid: false,
      code: 'timestamp_invalid',
      reason: 'Handoff timestamp is not a valid ISO-8601 date.',
    };
  }

  const nowMs = ctx.nowMs ?? Date.now();
  if (
    nowMs - tsMs > POLICY.HANDOFF_MAX_AGE_MS ||
    tsMs - nowMs > POLICY.HANDOFF_MAX_FUTURE_SKEW_MS
  ) {
    return {
      valid: false,
      code: 'timestamp_stale',
      reason: 'Handoff timestamp falls outside the freshness window.',
    };
  }

  try {
    const publicKey = crypto.createPublicKey(claimedSenderRecord.publicKeyPem);
    const message = Buffer.from(encodeHandoffEnvelope(envelope), 'utf8');
    const signature = Buffer.from(ctx.signatureB64, 'base64');
    const ok = crypto.verify(null, message, publicKey, signature);
    if (!ok) {
      return {
        valid: false,
        code: 'signature_invalid',
        reason: `Ed25519 signature does not verify against ${claimedSenderRecord.handle}'s registered public key.`,
      };
    }
  } catch {
    return {
      valid: false,
      code: 'signature_invalid',
      reason: `Malformed Ed25519 signature for claimed identity ${claimedSenderRecord.handle}.`,
    };
  }

  return {
    valid: true,
    code: 'ok',
    reason: `Verified Ed25519 signature, digest, scope, permissions, freshness, and nonce for ${claimedSenderRecord.handle}.`,
  };
}
