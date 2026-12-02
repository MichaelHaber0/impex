package systems

import (
	"sync"
	"sync/atomic"
	"testing"
)

func TestBoundedRingBuffer_Basic(t *testing.T) {
	rb := NewBoundedRingBuffer[int](4)

	err := rb.Push(10)
	if err != nil {
		t.Fatalf("unexpected push error: %v", err)
	}

	err = rb.Push(20)
	if err != nil {
		t.Fatalf("unexpected push error: %v", err)
	}

	val, err := rb.Pop()
	if err != nil || val != 10 {
		t.Fatalf("expected 10, got %v (err: %v)", val, err)
	}

	val, err = rb.Pop()
	if err != nil || val != 20 {
		t.Fatalf("expected 20, got %v (err: %v)", val, err)
	}
}

func TestBoundedRingBuffer_Concurrent(t *testing.T) {
	rb := NewBoundedRingBuffer[int](16)
	var wg sync.WaitGroup
	producers := 4
	itemsPerProducer := 50

	// Producers
	for p := 0; p < producers; p++ {
		wg.Add(1)
		go func(base int) {
			defer wg.Done()
			for i := 0; i < itemsPerProducer; i++ {
				_ = rb.Push(base + i)
			}
		}(p * 1000)
	}

	// Consumers
	var totalPopped atomicInt
	consumers := 2
	totalItems := producers * itemsPerProducer

	for c := 0; c < consumers; c++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				_, err := rb.Pop()
				if err != nil {
					return
				}
				if totalPopped.Add(1) >= int32(totalItems) {
					rb.Close()
					return
				}
			}
		}()
	}

	wg.Wait()
}

type atomicInt struct {
	v int32
}

func (a *atomicInt) Add(delta int32) int32 {
	return atomicAddInt32(&a.v, delta)
}

func atomicAddInt32(addr *int32, delta int32) int32 {
	return syncAddInt32(addr, delta)
}

// simple helper wrapper
func syncAddInt32(addr *int32, delta int32) int32 {
	// using standard mutex or atomic if needed, but standard library sync/atomic is cleaner:
	return atomic.AddInt32(addr, delta)
}
