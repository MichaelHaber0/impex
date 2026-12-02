// Circuit Breaker & Event Bus Resilience Engine

export class CircuitBreaker {
    constructor({ failureThreshold = 3, resetTimeoutMs = 1000 }) {
        this.failureThreshold = failureThreshold;
        this.resetTimeoutMs = resetTimeoutMs;
        this.state = 'CLOSED'; // CLOSED, OPEN, HALF-OPEN
        this.failures = 0;
        this.nextAttempt = Date.now();
    }

    async execute(asyncFn) {
        if (this.state === 'OPEN') {
            if (Date.now() >= this.nextAttempt) {
                this.state = 'HALF-OPEN';
            } else {
                throw new Error('CircuitBreaker is OPEN: request rejected fast');
            }
        }

        try {
            const result = await asyncFn();
            this.onSuccess();
            return result;
        } catch (error) {
            this.onFailure();
            throw error;
        }
    }

    onSuccess() {
        this.failures = 0;
        this.state = 'CLOSED';
    }

    onFailure() {
        this.failures++;
        if (this.failures >= this.failureThreshold || this.state === 'HALF-OPEN') {
            this.state = 'OPEN';
            this.nextAttempt = Date.now() + this.resetTimeoutMs;
            throw new Error('CircuitBreaker is OPEN: request rejected fast');
        }
    }
}

export class AsyncEventBus {
    constructor() {
        this.subscribers = new Map();
    }

    subscribe(eventType, handler) {
        if (!this.subscribers.has(eventType)) {
            this.subscribers.set(eventType, new Set());
        }
        this.subscribers.get(eventType).add(handler);

        return () => {
            this.subscribers.get(eventType).delete(handler);
        };
    }

    async publish(eventType, payload) {
        const handlers = this.subscribers.get(eventType);
        if (!handlers || handlers.size === 0) return;

        const promises = [];
        for (const handler of handlers) {
            promises.push(Promise.resolve().then(() => handler(payload)));
        }

        await Promise.all(promises);
    }
}
