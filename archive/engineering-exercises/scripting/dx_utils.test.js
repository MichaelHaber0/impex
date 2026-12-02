import test from 'node:test';
import assert from 'node:assert';
import { ConfigValidator, DiagnosticLogger } from './dx_utils.js';

test('ConfigValidator validates required fields and types', () => {
    const schema = {
        name: { required: true, type: 'string' },
        age: { required: true, type: 'number', min: 0, max: 150 },
        role: { required: true, enum: ['admin', 'user', 'guest'] }
    };
    const validator = new ConfigValidator(schema);

    const result = validator.validate({ name: 'Alice', age: 30, role: 'admin' });
    assert.strictEqual(result.valid, true);
    assert.deepStrictEqual(result.errors, []);
});

test('ConfigValidator catches missing required and invalid type', () => {
    const schema = {
        port: { required: true, type: 'number', min: 1, max: 65535 }
    };
    const validator = new ConfigValidator(schema);

    let result = validator.validate({});
    assert.strictEqual(result.valid, false);
    assert.strictEqual(result.errors.length, 1);
    assert.match(result.errors[0], /Missing required/);

    result = validator.validate({ port: '8080' });
    assert.strictEqual(result.valid, false);
    assert.match(result.errors[0], /type.*number/);
});

test('ConfigValidator validates min/max bounds', () => {
    const schema = { timeout: { type: 'number', min: 100, max: 30000 } };
    const validator = new ConfigValidator(schema);

    assert.strictEqual(validator.validate({ timeout: 50 }).valid, false);
    assert.strictEqual(validator.validate({ timeout: 50000 }).valid, false);
    assert.strictEqual(validator.validate({ timeout: 5000 }).valid, true);
});

test('DiagnosticLogger captures structured logs with metadata', () => {
    const logger = new DiagnosticLogger('test-component');
    logger.info('Service started', { port: 8080 });
    logger.warn('High latency', { ms: 250 });
    logger.error('Connection failed', { host: 'db.local' });

    const logs = logger.getLogs();
    assert.strictEqual(logs.length, 3);
    assert.strictEqual(logs[0].level, 'INFO');
    assert.strictEqual(logs[1].level, 'WARN');
    assert.strictEqual(logs[2].level, 'ERROR');
    assert.strictEqual(logs[0].meta.port, 8080);
});