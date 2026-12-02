// Property-Based Testing Framework & Assertion Engine
import { randomBytes } from 'node:crypto';

// Deterministic seeded pseudo-random generator
class SeededRandom {
    constructor(seed = Date.now()) {
        this.seed = seed >>> 0;
    }

    next() {
        this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
        return this.seed / 0x100000000;
    }

    nextInt(min, max) {
        return Math.floor(this.next() * (max - min + 1)) + min;
    }

    nextBool() {
        return this.next() < 0.5;
    }

    pick(array) {
        return array[this.nextInt(0, array.length - 1)];
    }
}

// Primitive generators for property-based testing
export const Arbitrary = {
    int(min = -1000, max = 1000) {
        return {
            generate: (rng) => rng.nextInt(min, max),
            shrink: (value) => {
                const result = [];
                if (value !== 0) result.push(0);
                if (value > min) result.push(Math.floor(value / 2));
                return result;
            }
        };
    },

    string(minLen = 0, maxLen = 20) {
        const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
        return {
            generate: (rng) => {
                const len = rng.nextInt(minLen, maxLen);
                let str = '';
                for (let i = 0; i < len; i++) {
                    str += rng.pick(chars);
                }
                return str;
            },
            shrink: (value) => value.length > 0 ? [value.slice(0, -1), ''] : []
        };
    },

    array(gen, minLen = 0, maxLen = 10) {
        return {
            generate: (rng) => {
                const len = rng.nextInt(minLen, maxLen);
                return Array.from({ length: len }, () => gen.generate(rng));
            },
            shrink: (value) => {
                if (value.length <= minLen) return [];
                return [value.slice(1), value.slice(0, -1)];
            }
        };
    },

    oneOf(...gens) {
        return {
            generate: (rng) => rng.pick(gens).generate(rng),
            shrink: (value) => gens.flatMap(g => g.shrink ? g.shrink(value) : [])
        };
    }
};

// Property test runner
export async function check(property, config = {}) {
    const { numTests = 100, seed, verbose = false } = config;
    const rng = new SeededRandom(seed);

    for (let i = 0; i < numTests; i++) {
        const testRng = new SeededRandom(rng.nextInt(0, 0xFFFFFFFF));
        try {
            const result = await property(testRng);
            if (result === false) {
                return { passed: false, counterexample: 'Property returned false', shrunk: false };
            }
        } catch (error) {
            // Attempt shrinking
            let minimalError = error;
            let shrunk = false;
            // Note: Full shrinking requires the generator; simplified here
            return { passed: false, counterexample: error.message, shrunk, error: minimalError };
        }
    }

    return { passed: true, testsRun: numTests };
}

// Assertion Engine
export const Assert = {
    equal(actual, expected, message = '') {
        if (actual !== expected) {
            throw new Error(`Assertion failed: ${message}\nExpected: ${JSON.stringify(expected)}\nActual: ${JSON.stringify(actual)}`);
        }
    },

    deepEqual(actual, expected, message = '') {
        const aStr = JSON.stringify(actual);
        const eStr = JSON.stringify(expected);
        if (aStr !== eStr) {
            throw new Error(`Deep equality failed: ${message}\nExpected: ${eStr}\nActual: ${aStr}`);
        }
    },

    throws(fn, expectedError, message = '') {
        try {
            fn();
            throw new Error(`Expected function to throw: ${message}`);
        } catch (e) {
            if (expectedError && !(e instanceof expectedError)) {
                throw new Error(`Wrong error type: ${message}\nExpected: ${expectedError.name}\nGot: ${e.constructor.name}: ${e.message}`);
            }
        }
    },

    true(value, message = '') {
        if (value !== true) {
            throw new Error(`Expected true: ${message}\nGot: ${JSON.stringify(value)}`);
        }
    },

    false(value, message = '') {
        if (value !== false) {
            throw new Error(`Expected false: ${message}\nGot: ${JSON.stringify(value)}`);
        }
    },

    isArray(value, message = '') {
        if (!Array.isArray(value)) {
            throw new Error(`Expected array: ${message}\nGot: ${JSON.stringify(value)}`);
        }
    },

    length(value, expectedLen, message = '') {
        if (value.length !== expectedLen) {
            throw new Error(`Length mismatch: ${message}\nExpected: ${expectedLen}\nActual: ${value.length}`);
        }
    }
};

// Test runner helper
export function describe(name, fn) {
    console.log(`\n📋 ${name}`);
    return fn();
}

export function it(name, fn) {
    try {
        fn();
        console.log(`  ✅ ${name}`);
        return { passed: true };
    } catch (e) {
        console.log(`  ❌ ${name}`);
        console.log(`     ${e.message}`);
        return { passed: false, error: e };
    }
}

export function expect(actual) {
    return {
        toBe: (expected) => Assert.equal(actual, expected),
        toEqual: (expected) => Assert.deepEqual(actual, expected),
        toThrow: (error) => Assert.throws(actual, error),
        toBeTrue: () => Assert.true(actual),
        toBeFalse: () => Assert.false(actual),
        toHaveLength: (len) => Assert.length(actual, len)
    };
}