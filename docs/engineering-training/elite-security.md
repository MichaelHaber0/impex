# Elite Cybersecurity & Defensive Programming Guide

## 1. Core Security Principles
- **Zero Trust Architecture**: Never trust, always verify. Authenticate and authorize every request regardless of network boundary.
- **Defense in Depth**: Layer multiple independent security controls (e.g., WAF, rate limiting, authentication, input validation, output encoding) so failure of one does not breach the system.
- **Least Privilege**: Grant processes, users, and API tokens the absolute minimum permissions required to perform their function.

## 2. Common Vulnerabilities & Mitigation (OWASP Top 10)
- **Injection (SQL, NoSQL, Command)**: Use parameterized queries, prepared statements, and strict allowlist validation; never concatenate raw strings into execution contexts.
- **Broken Authentication**: Enforce robust password hashing (Argon2id, bcrypt), multi-factor authentication, secure session rotation, and JWT signature verification.
- **Cross-Site Scripting (XSS)**: Context-aware output encoding, strict Content Security Policy (CSP) headers, and HTTP-only cookies.
- **Insecure Deserialization**: Avoid native object deserialization formats; use safe serialization standards (JSON, Protocol Buffers) with schema validation.

## 3. Cryptographic Standards
- **At Rest**: AES-256-GCM authenticated encryption.
- **In Transit**: TLS 1.3 with strong cipher suites and HSTS enforcement.
- **Integrity & Hashing**: SHA-256 for checksums, HMAC-SHA256 for message authentication.
