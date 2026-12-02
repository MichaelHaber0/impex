// High-performance LRU Cache with O(1) gets and puts
export class LRUCache {
    constructor(capacity) {
        if (capacity <= 0) throw new Error('Capacity must be greater than 0');
        this.capacity = capacity;
        this.map = new Map();
    }

    get(key) {
        if (!this.map.has(key)) return undefined;
        const val = this.map.get(key);
        // Refresh position in Map (Map preserves insertion order)
        this.map.delete(key);
        this.map.set(key, val);
        return val;
    }

    put(key, value) {
        if (this.map.has(key)) {
            this.map.delete(key);
        } else if (this.map.size >= this.capacity) {
            // Evict least recently used (first item in Map)
            const oldestKey = this.map.keys().next().value;
            this.map.delete(oldestKey);
        }
        this.map.set(key, value);
    }

    size() {
        return this.map.size;
    }
}

// Token Bucket Rate Limiter
export class TokenBucketRateLimiter {
    constructor(capacity, refillRatePerSecond) {
        this.capacity = capacity;
        this.tokens = capacity;
        this.refillRate = refillRatePerSecond;
        this.lastRefill = Date.now();
    }

    _refill() {
        const now = Date.now();
        const elapsedSeconds = (now - this.lastRefill) / 1000;
        if (elapsedSeconds > 0) {
            const tokensToAdd = elapsedSeconds * this.refillRate;
            this.tokens = Math.min(this.capacity, this.tokens + tokensToAdd);
            this.lastRefill = now;
        }
    }

    consume(tokens = 1) {
        this._refill();
        if (this.tokens >= tokens) {
            this.tokens -= tokens;
            return true;
        }
        return false;
    }
}
