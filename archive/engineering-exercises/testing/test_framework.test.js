import test from 'node:test';
import assert from 'node:assert';
import { Arbitrary, check, Assert, describe, it, expect } from './test_framework.js';

test('Arbitrary int generates values within bounds', async () => {
    const gen = Arbitrary.int(10, 20);
    const result = await check(async (rng) => {
        const val = gen.generate(rng);
        assert.ok(val >= 10 && val <= 20);
    }, { numTests: 50 });
    assert.strictEqual(result.passed, true);
});

test('Arbitrary string generates valid strings within length', async () => {
    const gen = Arbitrary.string(5, 10);
    const result = await check(async (rng) => {
        const val = gen.generate(rng);
        assert.ok(val.length >= 5 && val.length <= 10);
    }, { numTests: 50 });
    assert.strictEqual(result.passed, true);
});

test('Arbitrary array generates correct lengths', async () => {
    const gen = Arbitrary.array(Arbitrary.int(1, 5), 2, 6);
    const result = await check(async (rng) => {
        const val = gen.generate(rng);
        assert.ok(val.length >= 2 && val.length <= 6);
    }, { numTests: 50 });
    assert.strictEqual(result.passed, true);
});

test('Property check catches failing invariant', async () => {
    const property = async (rng) => {
        const val = rng.nextInt(0, 10);
        return val < 5;
    };
    const result = await check(property, { numTests: 100, seed: 12345 });
    assert.strictEqual(result.passed, false);
});

test('Assertion Engine passes valid conditions and throws on invalid', () => {
    expect(10).toBe(10);
    expect([1, 2, 3]).toHaveLength(3);
    expect(true).toBeTrue();

    let threw = false;
    try {
        expect(10).toBe(20);
    } catch (e) {
        threw = true;
    }
    assert.strictEqual(threw, true);
});
