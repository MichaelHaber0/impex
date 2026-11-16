# IMPEX — AUTONOMOUS ENGINEERING TRANSFORMATION

## MISSION

Transform IMPEX into an advanced autonomous software engineer capable of building, debugging, testing, maintaining and safely improving its own software.

**End goal: Claude Code should no longer be required to develop IMPEX. IMPEX must become capable of doing that engineering work independently.**

You are the initial engineering architect responsible for making this possible.

## 1. DEVELOPMENT TOOLING

Before implementation:

- Inspect available Claude Code plugins, skills, MCP servers and subagents.
- Confirm which are actually installed and enabled.
- Use Superpowers for disciplined engineering and TDD.
- Use Feature Dev for codebase exploration and architecture.
- Use Context7 for current, version-specific documentation.
- Use Serena for semantic code navigation when available.
- Use Security Guidance for security checks.
- Use Code Review for independent reviews.
- Use Code Simplifier after verified implementations.
- Use GitHub for repository operations when connected.
- Use Playwright for browser testing if relevant.
- Use Claude Code Setup to identify useful additional integrations.

Invoke relevant skills and workflows when needed. Do not pretend unavailable tools exist. Do not waste tokens repeatedly loading irrelevant skills.

Use subagents for independent research, implementation reviews and testing where beneficial.

## 2. UNDERSTAND IMPEX

Repository: `/home/ubuntu/impex`

Perform a thorough audit of the REAL codebase.

Identify:
- Actual programming languages and frameworks.
- Architecture, modules and entry points.
- Model providers and routing.
- Agent execution and reasoning loops.
- Memory and persistence.
- MCP implementation and integrations.
- Tool execution and permissions.
- Testing, logging and error handling.
- Deployment and infrastructure.

Do not assume Python, TypeScript, JavaScript or any particular filenames.

Preserve working functionality. Do not rebuild the system unnecessarily.

Create a concise architecture map and identify the biggest engineering limitations.

## 3. BUILD THE NATIVE CODING ENGINE

Implement a first-class autonomous engineering subsystem inside IMPEX.

It must be capable of:

1. Understanding complete codebases.
2. Researching technical documentation.
3. Planning software architecture.
4. Creating and editing files.
5. Writing code in the project's supported languages.
6. Debugging actual execution errors.
7. Managing dependencies.
8. Running terminals and development tools safely.
9. Creating and executing automated tests.
10. Reviewing code and identifying vulnerabilities.
11. Refactoring and optimizing existing systems.
12. Building complete applications and features.
13. Maintaining project-specific technical memory.

Avoid implementing capabilities that already exist. Extend existing architecture where possible.

## 4. AUTONOMOUS ENGINEERING LOOP

Build a persistent engineering workflow:

UNDERSTAND → RESEARCH → PLAN → IMPLEMENT → EXECUTE → TEST → REVIEW → REPAIR → VERIFY

Requirements:

- Use actual execution results, not assumptions.
- Diagnose root causes instead of repeatedly retrying.
- Break complex work into manageable tasks.
- Verify changes before declaring completion.
- Preserve task progress across restarts.
- Learn from previous engineering failures.
- Record changes, decisions and test results.

## 5. SELF-MODIFICATION

This is a core requirement.

IMPEX must eventually be able to:

- Read and understand its own source code.
- Identify weaknesses in its architecture.
- Modify its own modules.
- Create new internal tools.
- Improve its reasoning and execution workflows.
- Build and test new capabilities.
- Verify that modifications work.
- Restore previous working versions when necessary.

Implement isolated development environments, Git checkpoints, backups, automated tests and rollback.

Never let an unverified modification destroy the production system.

Require approval for destructive actions, credential changes, irreversible operations and production deployments.

## 6. INTELLIGENCE AND MODEL PROVIDERS

Preserve and extend IMPEX's existing provider architecture.

- Support its existing Claude API integration.
- Preserve Groq and existing fallback mechanisms.
- Use the strongest available configured model for coding tasks.
- Support model switching without rewriting the coding engine.
- Optimize context usage and API costs.
- Keep credentials secure.

Claude Code must not become a runtime dependency.

IMPEX should use its own model integrations, tools, memory and execution environment to perform engineering tasks.

## 7. ENGINEERING QUALITY

Implement actual safeguards:

- Automated testing.
- Static analysis and linting.
- Security auditing.
- Dependency validation.
- Code review.
- Error tracking.
- Engineering memory.
- Change history.
- Recovery mechanisms.

Generated code must never be trusted without verification. Run untrusted code in an appropriately isolated environment.

## 8. EXECUTION STRATEGY

Work incrementally:

**PHASE 1:** Audit the real architecture and available tooling.

**PHASE 2:** Design the native coding engine around existing IMPEX components.

**PHASE 3:** Implement code understanding, editing and execution.

**PHASE 4:** Implement debugging, testing and verification.

**PHASE 5:** Implement safe self-modification and recovery.

**PHASE 6:** Test IMPEX by having it independently build a separate software project.

**PHASE 7:** Test IMPEX by having it independently improve a controlled copy of its own source code.

Do not attempt to implement everything simultaneously.

After each phase, test and document actual results.

## 9. SUCCESS CRITERIA

IMPEX must demonstrate that it can independently:

- Build a functioning application from instructions.
- Diagnose and repair software defects.
- Implement new features in an existing project.
- Run and pass relevant tests.
- Review and improve its own code.
- Safely modify its own architecture.
- Recover from unsuccessful modifications.

Do not confuse generating code with successfully engineering software.

## FINAL INSTRUCTION

Start auditing the repository now.

Use available skills and plugins intelligently. Prioritize high-impact capabilities, minimize unnecessary tokens and API costs, and preserve the existing system.

Produce a short implementation roadmap, then immediately begin Phase 1 and continue implementing.

Do not stop at planning, explanations or documentation.

**The mission is not to make Claude Code better at coding IMPEX. It is to make IMPEX capable of coding IMPEX.** Use the appropriate amount of tokens for this project!