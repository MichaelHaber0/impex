package systems

import (
	"errors"
	"sync"
	"sync/atomic"
)

var (
	ErrFull   = errors.New("ring buffer is full")
	ErrEmpty  = errors.New("ring buffer is empty")
	ErrClosed = errors.New("ring buffer is closed")
)

// BoundedRingBuffer is a high-performance, thread-safe concurrent bounded ring buffer
// utilizing atomic state management and condition variables for zero-spin blocking.
type BoundedRingBuffer[T any] struct {
	capacity uint64
	mask     uint64
	buffer   []T
	head     atomic.Uint64
	tail     atomic.Uint64
	closed   atomic.Bool
	mu       sync.Mutex
	notFull  *sync.Cond
	notEmpty *sync.Cond
}

// NewBoundedRingBuffer initializes a ring buffer with power-of-2 capacity for bitwise masking.
func NewBoundedRingBuffer[T any](capacity uint64) *BoundedRingBuffer[T] {
	// Round up to nearest power of 2 for fast bitwise masking
	capPow2 := uint64(1)
	for capPow2 < capacity {
		capPow2 <<= 1
	}

	rb := &BoundedRingBuffer[T]{
		capacity: capPow2,
		mask:     capPow2 - 1,
		buffer:   make([]T, capPow2),
	}
	rb.notFull = sync.NewCond(&rb.mu)
	rb.notEmpty = sync.NewCond(&rb.mu)
	return rb
}

// Push adds an item to the buffer, blocking if full unless closed.
func (rb *BoundedRingBuffer[T]) Push(item T) error {
	rb.mu.Lock()
	defer rb.mu.Unlock()

	for {
		if rb.closed.Load() {
			return ErrClosed
		}

		head := rb.head.Load()
		tail := rb.tail.Load()

		if tail-head < rb.capacity {
			rb.buffer[tail&rb.mask] = item
			rb.tail.Store(tail + 1)
			rb.notEmpty.Signal()
			return nil
		}

		rb.notFull.Wait()
	}
}

// Pop removes and returns an item from the buffer, blocking if empty unless closed.
func (rb *BoundedRingBuffer[T]) Pop() (T, error) {
	rb.mu.Lock()
	defer rb.mu.Unlock()

	for {
		head := rb.head.Load()
		tail := rb.tail.Load()

		if head < tail {
			item := rb.buffer[head&rb.mask]
			// Clear reference for GC
			var zero T
			rb.buffer[head&rb.mask] = zero
			rb.head.Store(head + 1)
			rb.notFull.Signal()
			return item, nil
		}

		if rb.closed.Load() {
			var zero T
			return zero, ErrClosed
		}

		rb.notEmpty.Wait()
	}
}

// Close closes the ring buffer and wakes all waiting goroutines.
func (rb *BoundedRingBuffer[T]) Close() {
	rb.mu.Lock()
	defer rb.mu.Unlock()

	rb.closed.Store(true)
	rb.notFull.Broadcast()
	rb.notEmpty.Broadcast()
}
