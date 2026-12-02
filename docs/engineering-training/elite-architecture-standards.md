# Elite Architectural Standards & Design Patterns Library

## 1. Core Architectural Principles
- **SOLID & Beyond**: Single Responsibility, Open-Closed, Liskov Substitution, Interface Segregation, Dependency Inversion, plus Law of Demeter and Command-Query Separation (CQS).
- **Separation of Concerns (SoC)**: Strict decoupling between Domain Logic (pure business rules), Application Services (orchestration/transactions), Interface Adapters (controllers/presenters), and Frameworks/Drivers (DB/HTTP).
- **Domain-Driven Design (DDD)**: Ubiquitous language, bounded contexts, entities, value objects, aggregates, repositories, and domain events.

## 2. Advanced Design Patterns Catalog

### A. Resiliency & Fault Tolerance Patterns
- **Circuit Breaker**: Prevent cascading failures by failing fast when downstream services degrade. States: *Closed* -> *Open* -> *Half-Open*.
- **Bulkhead**: Isolate resources (pools, threads, memory) so a failure in one subsystem doesn't starve others.
- **Retry with Exponential Backoff & Jitter**: Gracefully handle transient network errors while preventing thundering herd problems.
- **Rate Limiter / Token Bucket**: Protect APIs and resources from traffic spikes and abuse.

### B. Structural & Behavioral Patterns in Distributed Systems
- **Sidecar & Ambassador**: Augment container functionality (logging, proxying, security) without touching application code.
- **Strangler Fig Pattern**: Incrementally migrate legacy monolithic systems by routing specific domains/routes to new microservices.
- **Event-Carried State Transfer**: Publish domain events containing complete state payloads to eliminate synchronous cross-service queries.
- **Saga Pattern (Orchestration vs. Choreography)**: Manage distributed transactions across multiple services with compensating actions for rollback.

## 3. Clean Code & Maintainability Guidelines
- **Immutability by Default**: Prefer immutable data structures and readonly properties to eliminate side effects and race conditions.
- **Fail-Fast Error Handling**: Validate preconditions immediately; use explicit Result/Either types or structured exceptions rather than silent error codes or null returns.
- **Clean Functions**: Single level of abstraction per function, max 20-30 lines, minimal arguments (use parameter objects for >3 params).
