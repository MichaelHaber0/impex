// Cryptographic Security Toolkit & Input Sanitizer
import { createHmac, createHash, timingSafeEqual } from 'node:crypto';

export class SecurityToolkit {
    /**
     * Compute HMAC-SHA256 signature for message authentication
     */
    static sign(secret, message) {
        return createHmac('sha256', secret)
            .update(message)
            .digest('hex');
    }

    /**
     * Verify HMAC signature in constant time to prevent timing attacks
     */
    static verifySignature(secret, message, signatureHex) {
        try {
            const computedSig = SecurityToolkit.sign(secret, message);
            const sigBuf = Buffer.from(signatureHex, 'hex');
            const compBuf = Buffer.from(computedSig, 'hex');

            if (sigBuf.length !== compBuf.length) return false;
            return timingSafeEqual(sigBuf, compBuf);
        } catch {
            return false;
        }
    }

    /**
     * Compute SHA-256 hash for checksums or tokens
     */
    static hash(data) {
        return createHash('sha256')
            .update(data)
            .digest('hex');
    }
}

export class InputSanitizer {
    /**
     * Sanitize string input against HTML/XSS injection
     */
    static sanitizeHtml(input) {
        if (typeof input !== 'string') return '';
        return input
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#x27;')
            .replace(/\//g, '&#x2F;');
    }

    /**
     * Validate and sanitize path to prevent directory traversal attacks
     */
    static sanitizePath(filePath) {
        if (typeof filePath !== 'string') return '';
        // Remove null bytes and prevent traversal
        return filePath
            .replace(/\0/g, '')
            .replace(/\.\./g, '')
            .replace(/[\/\\]+/g, '/');
    }

    /**
     * Validate email format with strict regex
     */
    static isValidEmail(email) {
        if (typeof email !== 'string') return false;
        const emailRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
        return emailRegex.test(email) && email.length <= 254;
    }
}
