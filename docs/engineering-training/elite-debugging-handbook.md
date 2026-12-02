# Elite Debugging & Performance Profiling Handbook

## 1. Advanced Scientific Debugging Methodology
- **Reproduce & Isolate**: Create a minimal reproducible test case (MRE). Never guess at root causes; verify via controlled instrumentation.
- **Binary Search Debugging (Git Bisect)**: Pinpoint the exact commit introducing a regression in $O(\log N)$ steps.
- **Trace Analysis & Core Dumps**: Utilize `strace`, `dtrace`, `gdb`, `lldb`, and Node/V8 CPU/Heap snapshots to analyze memory leaks, race conditions, and deadlocks.
- **Logging & Telemetry Standards**: Inject structured context (correlation IDs, timestamps, component tags) rather than vague print statements.

## 2. Memory Safety & Leak Detection
- **Systems Level**: Use AddressSanitizer (ASan), MemorySanitizer (MSan), ThreadSanitizer (TSan), and Valgrind (`valgrind --leak-check=full`).
- **Managed Runtimes**: Detect closure leaks, event listener retention, circular references, and detached DOM nodes in V8/Node.js/Python.

## 3. Performance Profiling & Optimization
- **Bottleneck Identification**: Profile CPU flame graphs, memory allocation rates, lock contention, and I/O latency before optimizing.
- **Algorithmic Complexity Reduction**: Audit time and space complexity ($O(N \log N)$ vs $O(N^2)$), optimize cache locality, and minimize GC pressure through object pooling.
- **Asynchronous Optimization**: Eliminate blocking synchronous I/O in event loops, batch database queries, and leverage connection pooling and caching layers (Redis/Memcached).
