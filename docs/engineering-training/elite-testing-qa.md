# Elite Testing, Quality Assurance & TDD Guide

## 1. Testing Pyramid & Strategy
- **Unit Tests (70%)**: Fast, isolated, deterministic; target pure functions and domain logic.
- **Integration Tests (20%)**: Validate boundaries between modules, databases, external APIs.
- **Contract Tests (5%)**: Ensure consumer-driven contracts between services (Pact).
- **E2E Tests (5%)**: Critical user journeys only; run in CI with realistic data.

## 2. Advanced Testing Techniques
- **Property-Based Testing**: Generate thousands of random inputs to verify invariants always hold (e.g., fast-check, jqwik). Essential for algorithmic code, serializers, and state machines.
- **Mutation Testing**: Inject faults into source to verify test suite kills mutants; target >80% mutation score.
- **Snapshot & Visual Regression**: Detect unintended UI changes via deterministic render outputs.

## 3. Test Architecture & Patterns
- **Test Doubles Hierarchy**: Prefer fakes > stubs > spies > mocks. Use dependency injection for swappable implementations.
- **Deterministic Test Data**: Use builders/factories over fixtures; support scenario composition.
- **Parallel & Flake-Resistant Execution**: Isolate state, seed randomness, retry with exponential backoff for flaky external dependencies.