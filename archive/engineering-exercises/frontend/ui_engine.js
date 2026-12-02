// Fine-grained Reactive Signal Store
export function createSignal(initialValue) {
    let value = initialValue;
    const subscribers = new Set();

    const read = () => {
        // If inside a reactive computation context, track dependency
        if (currentContext) {
            subscribers.add(currentContext);
        }
        return value;
    };

    const write = (newValue) => {
        if (value !== newValue) {
            value = newValue;
            // Notify all subscribers
            for (const sub of subscribers) {
                sub();
            }
        }
    };

    return [read, write];
}

let currentContext = null;
export function createEffect(fn) {
    const execute = () => {
        currentContext = execute;
        try {
            fn();
        } finally {
            currentContext = null;
        }
    };
    execute();
}

// High-Performance Virtualized List Engine
export class VirtualizedListEngine {
    constructor({ totalItems, itemHeight, viewportHeight }) {
        this.totalItems = totalItems;
        this.itemHeight = itemHeight;
        this.viewportHeight = viewportHeight;
    }

    calculateRange(scrollTop) {
        const totalHeight = this.totalItems * this.itemHeight;
        const startIndex = Math.max(0, Math.floor(scrollTop / this.itemHeight) - 2);
        // Clamp startIndex so that we don't exceed totalItems
        const clampedStartIndex = Math.min(startIndex, Math.max(0, this.totalItems - 1));
        const visibleCount = Math.ceil(this.viewportHeight / this.itemHeight) + 4;
        const endIndex = Math.min(this.totalItems, clampedStartIndex + visibleCount);
        const offsetY = clampedStartIndex * this.itemHeight;

        return {
            startIndex: clampedStartIndex,
            endIndex,
            totalHeight,
            offsetY
        };
    }
}
