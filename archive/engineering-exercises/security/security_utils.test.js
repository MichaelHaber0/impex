import test from 'node:test';
import assert from 'node:assert';
import { SecurityToolkit, InputSanitizer } from './security_utils.js';

test('SecurityToolkit computes and verifies HMAC signatures', () => {
    const secret = 'super-secret-key';
    const message = 'payload-data-123';

    const sig = SecurityToolkit.sign(secret, message);
    assert.strictEqual(typeof sig, 'string');
    assert.strictEqual(sig.length, 64); // SHA-256 hex length

    const isValid = SecurityToolkit.verifySignature(secret, message, sig);
    assert.strictEqual(isValid, true);

    const isInvalid = SecurityToolkit.verifySignature(secret, 'tampered-message', sig);
    assert.strictEqual(isInvalid, false);
});

test('SecurityToolkit computes SHA-256 hashes', () => {
    const h = SecurityToolkit.hash('hello world');
    assert.strictEqual(h.length, 64);
});

test('InputSanitizer encodes HTML characters', () => {
    const malicious = '<script>alert("XSS")</script>';
    const sanitized = InputSanitizer.sanitizeHtml(malicious);
    assert.strictEqual(sanitized, '&lt;script&gt;alert(&quot;XSS&quot;)&lt;&#x2F;script&gt;');
});

test('InputSanitizer prevents directory traversal', () => {
    const traversal = '../../../etc/passwd';
    const sanitized = InputSanitizer.sanitizePath(traversal);
    assert.strictEqual(sanitized, '/etc/passwd');
});

test('InputSanitizer validates email formats', () => {
    assert.strictEqual(InputSanitizer.isValidEmail('test@example.com'), true);
    assert.strictEqual(InputSanitizer.isValidEmail('invalid-email'), false);
    assert.strictEqual(InputSanitizer.isValidEmail('user@domain.co.uk'), true);
});
