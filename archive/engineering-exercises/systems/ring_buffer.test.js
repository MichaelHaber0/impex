import test from 'node:test';
import assert from 'node:assert';

class BoundedRingBuffer {
    constructor(capacity) {
        let cap = 1;
        while (cap < capacity) cap *= 2;
        this.capacity = cap;
        this.mask = cap - 1;
        this.buffer = new Array(cap);
        this.head = 0;
        this.tail = 0;
        this.size = 0;
    }

    push(item) {
        if (this.size >= this.capacity) {
            throw new Error('Ring buffer is full');
        }
        this.buffer[this.tail & this.mask] = item;
        this.tail++;
        this.size++;
    }

    pop() {
        if (this.size === 0) {
            throw new Error('Ring buffer is empty');
        }
        const item = this.buffer[this.head & this.mask];
        this.buffer[this.head & this.mask] = undefined;
        this.head++;
        this.size--;
        return item;
    }
}

test('BoundedRingBuffer basic push and pop', () => {
    const rb = new BoundedRingBuffer(4);
    rb.push(10);
    rb.push(20);
    assert.strictEqual(rb.pop(), 10);
    assert.strictEqual(rb.pop(), 20);
    assert.strictEqual(rb.size, 0);
});

test('BoundedRingBuffer capacity wrapping', () => {
    const rb = new BoundedRingBuffer(2);
    rb.push('a');
    rb.push('b');
    assert.throws(() => rb.push('c'), /full/);
    assert.strictEqual(rb.pop(), 'a');
    rb.push('c');
    assert.strictEqual(rb.pop(), 'b');
    assert.strictEqual(rb.pop(), 'c');
    assert.strictEqual(rb.size, 0);
});
