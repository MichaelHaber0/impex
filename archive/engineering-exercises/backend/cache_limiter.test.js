import test from 'node:test';
import assert from 'node:assert';
import { LRUCache, TokenBucketRateLimiter } from './cache_limiter.js';

test('LRUCache basic operations and eviction', () => {
    const lru = new LRUCache(2);
    lru.put('a', 1);
    lru.put('b', 2);
    assert.strictEqual(lru.get('a'), 1);

    // Evict 'b' since 'a' was recently accessed
    lru.put('c', 3);
    assert.strictEqual(lru.get('b'), undefined);
    assert.strictEqual(lru.get('c'), 3);
    assert.strictEqual(lru.get('a'), 1);
});

test('TokenBucketRateLimiter token consumption and refill', async () => {
    const limiter = new TokenBucketRateLimiter(5, 10); // 5 capacity, 10 tokens/sec
    assert.strictEqual(limiter.consume(3), true);
    assert.strictEqual(limiter.consume(3), false); // only 2 left

    // Wait 400ms for refill (~4 tokens)
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.strictEqual(limiter.consume(3), true);
});
