import test from 'node:test';
import assert from 'node:assert';
import { CircuitBreaker, AsyncEventBus } from './resilience.js';

test('CircuitBreaker starts CLOSED and allows requests', async () => {
    const cb = new CircuitBreaker({ failureThreshold: 2, resetTimeoutMs: 100 });
    const result = await cb.execute(async () => 'success');
    assert.strictEqual(result, 'success');
});

test('CircuitBreaker opens after threshold failures', async () => {
    const cb = new CircuitBreaker({ failureThreshold: 2, resetTimeoutMs: 100 });

    try { await cb.execute(async () => { throw new Error('fail'); }); } catch {}
    try { await cb.execute(async () => { throw new Error('fail'); }); } catch {}

    try {
        await cb.execute(async () => 'should not reach');
        assert.fail('Should have thrown');
    } catch (e) {
        assert.match(e.message, /OPEN/);
    }
});

test('CircuitBreaker transitions to HALF-OPEN after reset timeout', async () => {
    const cb = new CircuitBreaker({ failureThreshold: 1, resetTimeoutMs: 50 });

    try { await cb.execute(async () => { throw new Error('fail'); }); } catch {}

    // Wait for reset timeout
    await new Promise(r => setTimeout(r, 60));

    // Should allow request in HALF-OPEN
    const result = await cb.execute(async () => 'recovered');
    assert.strictEqual(result, 'recovered');
    assert.strictEqual(cb.state, 'CLOSED');
});

test('CircuitBreaker reopens on failure in HALF-OPEN', async () => {
    const cb = new CircuitBreaker({ failureThreshold: 1, resetTimeoutMs: 50 });

    try { await cb.execute(async () => { throw new Error('fail'); }); } catch {}
    await new Promise(r => setTimeout(r, 60));

    try {
        await cb.execute(async () => { throw new Error('fail again'); });
        assert.fail('Should have thrown');
    } catch (e) {
        assert.match(e.message, /OPEN/);
    }
});

test('AsyncEventBus subscribes and publishes to handlers', async () => {
    const bus = new AsyncEventBus();
    const received = [];

    bus.subscribe('user.created', (payload) => {
        received.push(payload);
    });

    await bus.publish('user.created', { id: 1, name: 'Alice' });
    assert.deepStrictEqual(received, [{ id: 1, name: 'Alice' }]);
});

test('AsyncEventBus handles multiple subscribers', async () => {
    const bus = new AsyncEventBus();
    const counts = { a: 0, b: 0 };

    bus.subscribe('event', () => { counts.a++; });
    bus.subscribe('event', () => { counts.b++; });

    await bus.publish('event', {});
    assert.strictEqual(counts.a, 1);
    assert.strictEqual(counts.b, 1);
});

test('AsyncEventBus handles unsubscribe', async () => {
    const bus = new AsyncEventBus();
    let count = 0;

    const unsubscribe = bus.subscribe('event', () => { count++; });

    await bus.publish('event', {});
    assert.strictEqual(count, 1);

    unsubscribe();
    await bus.publish('event', {});
    assert.strictEqual(count, 1);
});