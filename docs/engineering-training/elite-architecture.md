# Elite Enterprise Architecture & System Design Guide

## 1. Architectural Styles & Patterns
- **Microservices vs. Modular Monolith**: Start with a well-structured modular monolith to minimize network boundaries and operational overhead; extract microservices strictly when domain boundaries and scaling requirements demand independent deployment.
- **Event-Driven Architecture (EDA)**: Decouple services using asynchronous message brokers (Kafka, RabbitMQ, NATS). Ensure idempotency and at-least-once delivery semantics.
- **Hexagonal Architecture (Ports & Adapters)**: Isolate core business logic from external concerns (databases, HTTP frameworks, UI) via clear interfaces (ports) and adapters.

## 2. Distributed System Resilience
- **Circuit Breakers**: Protect failing downstream dependencies by failing fast (Closed -> Open -> Half-Open states).
- **Bulkheads & Rate Limiting**: Isolate resource pools so high traffic in one domain cannot exhaust system-wide threads or database connections.
- **Graceful Degradation & Fallbacks**: Serve cached or default responses when core services degrade under load.

## 3. Scalability & Data Consistency
- **CAP Theorem & PACELC**: Understand trade-offs between Consistency, Availability, Partition Tolerance, Latency, and Consistency under normal operation.
- **Distributed Transactions**: Prefer Saga pattern (orchestration or choreography) or event-sourcing over two-phase commit (2PC) for loosely coupled microservices.
