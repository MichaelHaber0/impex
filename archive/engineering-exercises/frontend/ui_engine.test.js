import test from 'node:test';
import assert from 'node:assert';
import { createSignal, createEffect, VirtualizedListEngine } from './ui_engine.js';

test('createSignal basic read and write', () => {
    const [read, write] = createSignal(0);
    assert.strictEqual(read(), 0);
    write(42);
    assert.strictEqual(read(), 42);
});

test('createSignal triggers subscribers on change', () => {
    const [read, write] = createSignal(0);
    let notified = false;
    createEffect(() => {
        read();
        notified = true;
    });
    assert.strictEqual(notified, true);
    notified = false;
    write(5);
    assert.strictEqual(notified, true);
});

test('VirtualizedListEngine calculates correct range', () => {
    const engine = new VirtualizedListEngine({
        totalItems: 1000,
        itemHeight: 50,
        viewportHeight: 400
    });

    const range = engine.calculateRange(0);
    assert.strictEqual(range.startIndex, 0);
    assert.strictEqual(range.endIndex, 12); // 400/50 + 4 = 12
    assert.strictEqual(range.offsetY, 0);
    assert.strictEqual(range.totalHeight, 50000);

    // Scroll down
    const range2 = engine.calculateRange(500);
    assert.strictEqual(range2.startIndex, 8); // 500/50 - 2 = 8
    assert.strictEqual(range2.endIndex, 20);
    assert.strictEqual(range2.offsetY, 400);
});

test('VirtualizedListEngine clamps at boundaries', () => {
    const engine = new VirtualizedListEngine({
        totalItems: 10,
        itemHeight: 50,
        viewportHeight: 400
    });

    const range = engine.calculateRange(5000);
    // When scrolling past end, should show last items
    assert.strictEqual(range.startIndex, 9);
    assert.strictEqual(range.endIndex, 10);
    assert.strictEqual(range.offsetY, 450);
});