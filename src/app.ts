// Composition root: the only module that knows about concrete providers.
import { isDeepStrictEqual } from "node:util";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Config, Effort } from "./config/index.ts";
import { isClaudeHelper, paidAllowed as allowPaid, type PaidService } from "./config/paid.ts";
import { createSettings, type SettingsStore } from "./config/settings.ts";
import { findModel, freeModels } from "./models/catalog.ts";
import { GROQ_EFFORT, GroqProvider } from "./models/providers/groq.ts";
import { OpenAiCompatProvider } from "./models/providers/openai-compat.ts";
import { OllamaProvider } from "./models/providers/ollama.ts";
import { AGGREGATORS, FREE_PROVIDERS, GROQ_BASE_URL, KEY_NAMES, MODEL_HOST_PATIENCE_MS, PROVIDER_TERMS, eligibleModel, resolveBaseUrl, freeProvider, groqChatModels, isClaudeModel, keyRefused, listModelRecords, modelHostOf, modelVision, pickModels, secondNames, strength, type FreeProviderId } from "./models/free-providers.ts";
import { createLedger, type Ledger, type Limits } from "./models/limits.ts";
import { askOne } from "./models/ask-one.ts";
import { CALL_TIMEOUT_MS, STRESS_TOOL } from "./models/stress.ts";
import { createStressDesk, type StressAnswer, type StressRunOptions } from "./models/stress-desk.ts";
import { BUDGETS, emptyState, runScout, scoutChoice, summarize, type ScoutReport, type ScoutSource, type ScoutState } from "./models/scout.ts";
import { storeKey, storedKeys, storeKeys } from "./config/keys.ts";
import { DASHBOARD_DESCRIPTION, DASHBOARD_GRANTED, DASHBOARD_GROUP, dashboardTools } from "./tools/builtin/dashboard.ts";
import { hostModel, ownModelTools, type HostModel } from "./models/own-server.ts";
import { MODELS_DESCRIPTION, MODELS_GRANTED, MODELS_GROUP, modelTools } from "./models/tools.ts";
import { asksForModelTest } from "./shared/model-test-words.ts";
import { directTurn } from "./brain/direct-turn.ts";
import { createRegistry } from "./models/registry.ts";
import { OPEN_MODELS } from "./models/open-models.ts";
import { installedAt } from "./setup/installed.ts";
import { namedTools } from "./shared/owner-name.ts";
import { createPaidClaude, type PaidClaude } from "./models/paid/claude.ts";
import { accountLock, linkLock } from "./models/paid/lock.ts";
import { hideClaudeKeys } from "./models/paid/key.ts";
import { keepClaudeKeysOut } from "./chat/claude-key.ts";
import { createRouter, type ModelState, type Router } from "./models/router.ts";
import { createUsageTracker, type UsageTracker } from "./models/usage.ts";
import { CODING_PROMPT, createOrchestrator, MEMORY_IN_PROMPT, SELF_CODE_PROMPT, type ApprovalRequest, type Asked, type HandleOptions, type Orchestrator, type Session } from "./orchestrator.ts";
import { createMemoryStore, type MemoryStore } from "./memory/store.ts";
import { createPreferenceLearner } from "./memory/learn.ts";
import { CONTACTS_DESCRIPTION, CONTACTS_GROUP, contactTools, createContactStore, recordEmail, type Contact } from "./memory/contacts.ts";
import { createTalk, recentElsewhere } from "./memory/talk.ts";
import { savedForm } from "./memory/saved-form.ts";
import { createSessionStore, type SessionStore } from "./memory/sessions.ts";
import { deriveRecoveries } from "./memory/corrections.ts";
import { createExperience, type Experience } from "./memory/experience.ts";
import { createInsightStore, insightTools, keywords, LEARNING_DESCRIPTION, LEARNING_GROUP, type InsightStore } from "./memory/insights.ts";
import { appendTask, recentTasks } from "./memory/tasks.ts";
import { PROVIDER_NAMES, type TaskRecord } from "./brain/agent.ts";
import { pause } from "./shared/sleep.ts";
import { groupsFor, wantsOwnFolder } from "./brain/intent.ts";
import { makerGroups } from "./brain/deliverables.ts";
import { isCorrection, proposeLesson, worthPostmortem } from "./brain/postmortem.ts";
import { createSchedule, type Schedule } from "./scheduler/store.ts";
import { nextCron } from "./scheduler/cron.ts";
import { calendarApi, freeSlotsTool, googleEvents, googleSource, icsSource } from "./tools/builtin/google-calendar.ts";
import { cameFrom, sayDueTodos, withTodos } from "./scheduler/reschedule.ts";
import { SCHEDULE_DESCRIPTION, SCHEDULE_GRANTED, SCHEDULE_GROUP } from "./scheduler/tools.ts";
import { localScheduleService, remoteScheduleService, serviceScheduleTools, sshTransport, type ScheduleService } from "./scheduler/remote.ts";
import { WorkflowStore } from "./workflows/workflowStore.ts";
import { createSecretVault, type SecretVault } from "./secrets/vault.ts";
import { readSessionArchive, sessionArchiveDir, writeSessionArchive } from "./sessionlog/archive.ts";
import { serverKeySealer, windowsSealer, type Sealer } from "./secrets/seal.ts";
import { createAccount, type Account } from "./account/index.ts";
import { accountService } from "./account/service.ts";
import { createGoalStore, GOAL_RUN, type GoalStore } from "./goals/store.ts";
import { approvalQuestion, whatFor } from "./shared/approval.ts";
import { createHalt, type Halt } from "./shared/halt.ts";
import { besideAnother } from "./shared/running.ts";
import { setOwnerName } from "./shared/owner.ts";
import { RESTARTING } from "./shared/stopping.ts";
import { goalTools, GOALS_DESCRIPTION, GOALS_GRANTED, GOALS_GROUP } from "./goals/tools.ts";
import { goalCommand, goalLine, slashGoal } from "./goals/words.ts";
import { memoryTools, MEMORY_TOOL_NAMES } from "./memory/tools.ts";
import { createSkillStore, seedSkills, skillTools, type SkillStore } from "./memory/skills.ts";
import { createProposalStore, type ProposalStore } from "./memory/proposals.ts";
import { proposeSkill, worthReflecting } from "./brain/reflect.ts";
import { createCustomTools, TOOLMAKER_DESCRIPTION, TOOLMAKER_GROUP, runScript, type CustomTools, type ScriptRunner } from "./tools/custom.ts";
import { allowedHosts } from "./http/host-guard.ts";
import { hideOwnSecrets } from "./config/own-secrets.ts";
import { knowOwnDoor } from "./tools/builtin/own-door.ts";
import { fileWriteRefusal, ownChangeNote, guardedRunner, isOwnProgram, type ProtectedOptions } from "./tools/builtin/protected.ts";
import { isInside, isSensitivePath } from "./tools/builtin/pc.ts";
import { onLateChange, releaseOwn } from "./shared/own-files.ts";
import { createRehearsals } from "./brain/rehearsal.ts";
import { DELEGATION_DESCRIPTION, DELEGATION_GROUP, delegateTool, teamTool } from "./brain/delegate.ts";
import { ultracodeTool } from "./brain/ultracode.ts";
import { healthTool } from "./automations/health.ts";
import { cloudflarePagesTool, sitesTools } from "./http/sites.ts";
import { syncTarget } from "./cli/sync.ts";
import { detectMachine, type Machine } from "./execution/machine.ts";
import { placementRefusal, type ExecutionMode } from "./execution/placement.ts";
import { cloudGoals, executionTools, Machines, probeCloud, probePc, sshCloudRunner, EXECUTION_GROUP, EXECUTION_DESCRIPTION, type CloudRunner } from "./execution/tools.ts";
import { createLogger, redactCode, type Logger } from "./shared/logger.ts";
import { createSessionLog, type SessionLog } from "./sessionlog/index.ts";
import { guardEngineFolder } from "./tools/engine-folder.ts";
import { keepCarriersIn, noteWritten, setOwnGitOwners, setOwnPlaces } from "./tools/builtin/trust.ts";
import { keptPrivate, sincePrivate, taskHoldsPrivate } from "./models/private-data.ts";
import { keepPrivateFilesIn } from "./models/private-files.ts";
import { createToolRegistry, resultIsPrivate, type Risk, type Tool, type ToolRegistry } from "./tools/registry.ts";
import { McpClient } from "./mcp/client.ts";
import { loadMcpConfig } from "./mcp/config.ts";
import { createInternalBrowser, preferRemote, useInternalBrowser, type InternalBrowser } from "./browser/internal.ts";
import { preferLocalInstall } from "./mcp/local-install.ts";
import { mcpTools } from "./mcp/tools.ts";
import { artifactName, createArtifactTool, storeArtifact } from "./tools/builtin/artifacts.ts";
import { CARDS_DESCRIPTION, CARDS_GROUP, MOVING_DESCRIPTION, MOVING_GROUP, ownerMakers, PROGRAM_DESCRIPTION, PROGRAM_GROUP } from "./tools/builtin/makers.ts";
import { dateMath, getDatetime } from "./tools/builtin/datetime.ts";
import { egressProxy, fetchUrl } from "./tools/builtin/fetch-url.ts";
import { createWebSearch, searchUrls } from "./tools/builtin/web-search.ts";
import { connectedSearch, heldBackFrom, SEARCH_HELD_BACK, SEARCH_OFFER } from "./connections/search.ts";
import { calculate } from "./tools/builtin/calculate.ts";
import { getWeather } from "./tools/builtin/weather.ts";
import { OwnComputer } from "./computer/own.ts";
import { COMPUTER_DESCRIPTION, COMPUTER_GROUP, COMPUTER_TOOLS, computerTools } from "./computer/tools.ts";
import { PC_GRANTED, PC_GROUP, PC_GROUP_DESCRIPTION, MAC_GROUP_DESCRIPTION, SERVER_GROUP_DESCRIPTION, pcTools, type PcExec, runProcess } from "./tools/builtin/pc.ts";
import { createHands, type Hands } from "./tools/builtin/hands.ts";
import { WORLD_DESCRIPTION, WORLD_GROUP, worldTools } from "./tools/builtin/world.ts";
import { LINKS_DESCRIPTION, LINKS_GROUP, LOOKUP_DESCRIPTION, LOOKUP_GROUP, lookupTools } from "./tools/builtin/lookup.ts";
import { SONG_DESCRIPTION, SONG_GROUP, songCall, songCheck, SongDesk, songTool } from "./tools/builtin/song.ts";
import { bringMemoryTools, EDIT_DESCRIPTION, EDIT_GROUP, ownFileTools } from "./tools/builtin/own-files.ts";
import { asksToBring } from "./shared/memory-import.ts";
import { type Bringer, createBringer } from "./memory/bring.ts";
import { LIBRARY_DESCRIPTION, LIBRARY_GROUP, libraryTools } from "./tools/builtin/library.ts";
import { imageTools } from "./tools/builtin/image.ts";
import { officeTools } from "./tools/builtin/office.ts";
import { createMeetingPrep, fromFeed, fromGoogle, LOOK_MINUTES, MEETING_BRIEFS, MEETINGS_DESCRIPTION, MEETINGS_GROUP, meetingPrepTools, type Meeting, type MeetingCheck, type PrepOptions } from "./tools/builtin/meeting-prep.ts";
import { dayAt, minuteOf, momentOn, sayDue } from "./shared/due.ts";
import { comingUp, dateLine } from "./shared/people-dates.ts";
import { BILL_REMINDERS, BILLS_DESCRIPTION, BILLS_GROUP, billTools, createBills, type BillOptions, type Bills } from "./email/bills.ts";
import { createFollowUps, createFollowUpStore, followUpTools, MORNING_LOOK, type FollowUpOptions, type FollowUps } from "./email/followups.ts";
import { deliverLater, isNow, laterLabel, type LaterMail, type LaterResult, type LaterRun } from "./email/later.ts";
import { createScans } from "./tools/scan.ts";
import { compareTool } from "./tools/builtin/compare.ts";
import { DATA_DESCRIPTION, DATA_GROUP, dataTools } from "./tools/builtin/data.ts";
import { playbookTools } from "./playbooks/tools.ts";
import { orderedIn, withPlaybookHolds, wordsOf } from "./playbooks/gate.ts";
import { privateRoutes, withPrivateRouteHold, type PrivateRoutesReport } from "./models/private-routes.ts";
import { applyGoAheadMessage, createGoAheadStore, goAheadNote } from "./playbooks/standing.ts";
import { documentTools, transcribeTool } from "./tools/builtin/docs.ts";
import { capabilitiesTool } from "./tools/builtin/capabilities.ts";
import { ADAPTER_GROUP, ADAPTER_GROUP_DESCRIPTION, adapterTools, createAdapterStore } from "./capabilities/adapters.ts";
import { capabilityEntries, describeRoute, routeFor } from "./capabilities/registry.ts";
import { KNOWN_SERVICES, namesService } from "./connections/known.ts";
import { categoryOf, createStrategyLedger, type Category } from "./strategy/ledger.ts";
import { selfStatusTool } from "./self/status.ts";
import { checkHealth, healthText } from "./automations/health.ts";
import { CodexAgent, codexCommand } from "./executive/agents.ts";
import { secondOpinionTool, SECOND_OPINION_TOOL, type OpinionSource } from "./tools/builtin/second-opinion.ts";
import { assistantTools, driveTools, googleCalendarTools, spotifyTools } from "./tools/builtin/extras.ts";
import { githubTools } from "./tools/builtin/github.ts";
import { hostExec, powershell } from "./tools/builtin/pc.ts";
import { CODE_DESCRIPTION, CODE_GRANTED, CODE_GROUP, codeTools, type GitRunner } from "./tools/builtin/code.ts";
import { createProcessManager, processTools, type ProcessManager } from "./tools/builtin/processes.ts";
import { createHooks, type Hooks } from "./hooks/hooks.ts";
import { SITE_DESCRIPTION, SITE_GROUP, SITE_PROMPT, siteTools } from "./sitebuilder/tools.ts";
import { inItsDescription } from "./sitebuilder/hand-edits.ts";
import { BIZOPS_DESCRIPTION, BIZOPS_GROUP, BIZOPS_PROMPT, bizopsTools } from "./bizops/tools.ts";
import { repairCover } from "./maintenance/grant.ts";
import type { ActionCall } from "./directives/store.ts";
import { createMaintenance } from "./maintenance/cycle.ts";
import { maintenanceCycleJob } from "./maintenance/job.ts";
import { MAINTENANCE_DESCRIPTION, MAINTENANCE_GROUP, maintenanceTools } from "./maintenance/tools.ts";
import { scopeRefusal, type Scope } from "./pc-scopes.ts";
import { WorkspaceBrowsers } from "./workspace/browser.ts";
import { browserTools, SANDBOX_BROWSER_DESCRIPTION, SANDBOX_BROWSER_GROUP } from "./workspace/browser-tools.ts";
import { CapabilityRegistry } from "./workspace/capabilities.ts";
import { ContainerBackend, NodePermissionBackend } from "./workspace/sandbox.ts";
import { type TenantWorkspaces, WorkspaceStore } from "./workspace/store.ts";
import { WORKSPACE_DESCRIPTION, WORKSPACE_GROUP, workspaceTools } from "./workspace/tools.ts";
import { createApproved, guardChangesIn } from "./self/approved.ts";
import { createJournal, type Journal } from "./self/journal.ts";
import { reloading } from "./memory/reload.ts";
import { checkpoint } from "./self/checkpoint.ts";
import { SELF_DESCRIPTION, SELF_GRANTED, SELF_GROUP, selfTools, type Restarter, type Runner } from "./self/tools.ts";
import { createGuardrails, diveWithoutQuestions, type Guardrails } from "./override/guardrails.ts";
import { createSafeword, type Safeword } from "./override/safeword.ts";
import { guardChanged, LEVEL_FULL } from "./override/says.ts";
import { sweepWord, withoutWord } from "./override/sweep.ts";
import { cleanBackups } from "./recovery/backup.ts";
import { createGmailClient, type GmailClient } from "./email/gmail.ts";
import { emailTools } from "./email/tools.ts";
import { createMailAccounts, startAccountSignIn, type MailAccounts } from "./email/accounts.ts";
import { peopleBook } from "./governor-recipients.ts";
import { createWritingStyle, createWritingStyleDesk } from "./email/writing-style.ts";
import { createSentLedger } from "./email/sent-ledger.ts";
import { createDirectiveStore, shortRules, type DirectiveStore } from "./directives/store.ts";
import { createDive, type Dive } from "./dive/dive.ts";
import { humanize, type Ask } from "./humanize/humanize.ts";
import { humanizeTool, WRITING_DESCRIPTION, WRITING_GROUP } from "./humanize/tool.ts";
import { startHands, type HandsEvent } from "./dive/hands.ts";
import { noLinuxHands } from "./dive/linux/apps.ts";
import { createLiveBrain } from "./dive/live.ts";
import { standingRule } from "./dive/policy.ts";
import { createPrivateBrain } from "./dive/private.ts";
import { createFinder, createTeacher } from "./dive/learn.ts";
import { createThinker } from "./dive/think.ts";
import { createPictureMaker } from "./dive/picture.ts";
import { aboutFrom } from "./dive/about.ts";
import { createDiveStore } from "./dive/store.ts";
import { applyOwnerMessage, changeNote } from "./directives/owner.ts";
import { applyMuteMessage, createMuteStore, muteNote, muteTools, termMatches, type MuteStore } from "./notify/mutes.ts";
import { ruleTools, RULES_DESCRIPTION, RULES_GROUP } from "./directives/tools.ts";
import { createEngine, type Engine, type Signal } from "./proactive/engine.ts";
import { proactiveTools } from "./proactive/tools.ts";
import { createRecovery, type Recovery } from "./recovery/store.ts";
import type { ResumeDesk } from "./cli/resume.ts";
import { createStandingStore, type StandingStore } from "./authz/store.ts";
import { standingGate } from "./authz/gate.ts";
import { authzTools, applyAuthMessage, revokedNote } from "./authz/tools.ts";
import { unreadClauses } from "./business-os/constitution.ts";
import { createBusinessOs, unsafeReason, type BusinessContext, type BusinessOs } from "./business-os/index.ts";
import { BUSINESS_GROUP, businessTools } from "./business-os/tools.ts";
import { RESEARCH_GROUP, researchTools } from "./research/tools.ts";
import { createResearchCache } from "./research/cache.ts";
import { createKnowledgeStore, type KnowledgeStore } from "./knowledge/store.ts";
import { KNOWLEDGE_DESCRIPTION, KNOWLEDGE_GROUP, LEARN_WORDS, VIDEO_WORDS, knowledgeFits, knowledgeHint, knowledgeTools, pointsToKnowledge } from "./knowledge/tools.ts";
import { videoLearning } from "./knowledge/video.ts";
import { createPractice } from "./knowledge/practice.ts";
import { teacherWithMemory, sharedKnowledge, type SharedKnowledge } from "./knowledge/shared.ts";
import { connectProviders } from "./business-os/connect.ts";
import type { Providers as BusinessProviders } from "./business-os/runtime.ts";
import { currentTaskOrigin, fullAccessOpen, requestWords } from "./brain/initiative.ts";
import { handOn } from "./brain/paid-words.ts";
import { withoutSteer } from "./brain/steer.ts";
import type { DirectiveGate } from "./directives/store.ts";
import { emailAccountTools } from "./email/account-tools.ts";
import { createInbox, type Inbox } from "./notify/inbox.ts";
import { createCourier, hhmmCron, weeklyCron } from "./notify/courier.ts";
import { createNotifier, type Notifier } from "./notify/notifier.ts";
import { createByEmail, type ByEmail } from "./notify/by-email.ts";
import { createQuiet, type Quiet } from "./notify/quiet.ts";
import { localIso, localZone } from "./scheduler/time.ts";
import { ownerShortcutTools } from "./shortcuts/owner.ts";
import { SHORTCUTS_DESCRIPTION, SHORTCUTS_GROUP } from "./shortcuts/tools.ts";
import { createApprovalDesk, type ApprovalDesk } from "./notify/approvals.ts";
import { createSmsChannel } from "./notify/sms.ts";
import { createNtfyChannel } from "./notify/ntfy.ts";
import { createIMessageLink, type IMessageLink } from "./notify/imessage-link.ts";
import { createWebPush, type WebPush } from "./notify/webpush.ts";
import { createPrompts, promptTool, type Prompts } from "./notify/prompts.ts";
import { contactFileTools } from "./memory/contact-import.ts";
import { MapDesk } from "./tools/builtin/open-map.ts";
import { createPlaces, ownerLeaveTool, withLeaveNote } from "./memory/places.ts";
import { createMeetings, notesWith, ownerMeetingTools, type MeetingStore } from "./memory/meetings.ts";
import { createPeople, ownerPeopleTools, type PeopleStore } from "./memory/people.ts";
import { createLists, listTools, type ListStore } from "./memory/lists.ts";
import { createRecords, ownerRecordTools, RECORDS_DESCRIPTION, RECORDS_GROUP, sayHabitNudges, type RecordStore } from "./records/owner.ts";
import { createCards, ownerStudyTools, STUDY_DESCRIPTION, STUDY_GROUP } from "./study/owner.ts";
import { STUDY_TOOLS } from "./study/tools.ts";
import { linuxFence, programsOff, setFence, type Fence } from "./shell/fence.ts";
import { hiddenInput, hiddenPath } from "./shell/hidden.ts";
import { setOpenCheck, setWriteWatch } from "./shell/opened.ts";
import { createChanges, type Changes } from "./undo/changes.ts";
import { recordStores, TOUCHES } from "./undo/stores.ts";
import { type ActivityLog, activityTool, createActivityLog } from "./tools/builtin/activity.ts";
import { backupTools } from "./tools/builtin/backup.ts";
import { undoCommand, undoTools, UNDO_DESCRIPTION, UNDO_GROUP } from "./undo/tools.ts";
import { BRIDGE_PORT, OWN_CODE_REFUSAL, editsOwnCode, pcBridgeTool, pcFetch, serverShellTool, tellPc } from "./bridge.ts";
import { createPcControl, type PcControl } from "./pc-control.ts";
import { NOTIFY_TOOL, notifyTools } from "./notify/tools.ts";
import { createPrivateWords } from "./voice/private-words.ts";
import { createVoice, isPhantom, type Voice } from "./voice/voice.ts";
import { type CallDesk, createCallDesk } from "./call/desk.ts";
import { createConnections, type Connections } from "./connections/manager.ts";
import { createInitiativeLedger, restrained, type InitiativeKind, type InitiativeMode } from "./brain/initiative.ts";
import { createConnectionSetup, extrasFor, isGoogle, type ConnectionSetup } from "./connections/setup.ts";
import { createAccounts, forDive, type Accounts } from "./accounts/registry.ts";
import { createGoOn, type GoOn } from "./accounts/go-on.ts";
import { YOUTUBE_GROUP, youtubeTools } from "./tools/builtin/youtube.ts";
import { NotAttempted } from "./tools/outcome.ts";
import { createObserver, type Observer } from "./observer/observer.ts";
import { OBSERVE_DESCRIPTION, OBSERVE_GRANTED, OBSERVE_GROUP, observerTools } from "./observer/tools.ts";
import { CONNECTIONS_DESCRIPTION, CONNECTIONS_GRANTED, CONNECTIONS_GROUP, connectionTools } from "./connections/tools.ts";
import type { Autonomy } from "./governor.ts";
import type { CatalogEntry, ProviderAdapter, ProviderId } from "./models/types.ts";

export interface App {
  config: Config;
  /** IMPEX's own folders, which no folder watch may look into (ADR-0431). */
  folderPlaces: { selfRoot?: string | undefined; dataDir: string };
  /** The owner's own iMessage line, once its channel runs (E-357): what the web chat can say about it. */
  imessage?: { describe(): string; summary(): { state: string; replies: Record<string, number>; neverDelivered: number } };
  /** A saved contact by name, email or id: who a text from his iPhone goes to (ADR-0316). */
  contactNamed(name: string): Contact | undefined;
  /** He said yes to a text to this number of a contact, which he had not confirmed before (E-1205). */
  contactPhoneConfirmed(id: string, number: string): void;
  /** The record and review of Michael's own conversations (ADR-0185); absent when IMPEX_SESSION_LOG is off. */
  sessionLog?: SessionLog;
  /** This machine and the other one (computer and cloud server), as measured (ADR-0097). */
  machines: Machines;
  orchestrator: Orchestrator;
  usage: UsageTracker;
  router: Router;
  logger: Logger;
  memory: MemoryStore;
  /** What another assistant knew of him, brought over and taken out again: the chat and the Memory page share it (ADR-0503). */
  bring: Bringer;
  /** Saved procedures (data/skills.json). */
  skills: SkillStore;
  /** What IMPEX and Dive studied and kept (data/knowledge.json, ADR-0509). */
  knowledge: KnowledgeStore;
  /** The same store as Dive uses it. */
  sharedKnowledge: SharedKnowledge;
  /** Skill and lesson drafts from reflection, waiting for Michael (ADR-0019, ADR-0021). */
  proposals: ProposalStore;
  /** Accept or discard a draft. Returns what was saved, or undefined when the draft is gone. */
  decideProposal(id: string, accept: boolean): { saved: boolean; kind: "skill" | "lesson" } | undefined;
  /** Resolves when no reflection is running (for tests and a clean shutdown). */
  settled(): Promise<void>;
  sessions: SessionStore;
  experience: Experience;
  /** Lessons learned from mistakes, corrections and research (data/insights.json). */
  insights: InsightStore;
  /** Task history, newest first (data/tasks.jsonl). */
  recentTasks(limit: number): TaskRecord[];
  /** What IMPEX did, from its records (GitHub 304). */
  activity: ActivityLog;
  schedule: Schedule;
  /** Where scheduled tasks live: on the PC this is the server's schedule (so they run while the PC is off), with
   * this PC's own file as the fallback; on the server, its own. The tools and the Scheduled panel use it. */
  schedules: ScheduleService;
  /** Long-running background goals (data/goals.json). */
  goals: GoalStore;
  /** The owner's project workspaces: a goal looks up what its sessions made there (ADR-0363). */
  workspaces: TenantWorkspaces;
  /** Where files handed to him are also copied, so a chat channel can attach them (ADR-0093). */
  workspaceOutputs: string;
  /** Michael's emergency stop (ADR-0200): while on, nothing that changes anything runs. */
  halt: Halt;
  /** Daily prompted workflows (data/workflows.json). */
  workflows: WorkflowStore;
  /** Passphrase-locked local store for user credentials (data/vault.json). */
  vault: SecretVault;
  tools: ToolRegistry;
  /** Scripts IMPEX wrote for itself, when that is switched on. */
  customTools?: CustomTools;
  /** The default model effort and remaining daily budget. */
  modelPlan(): ModelPlan;
  grants: ReadonlySet<string>;
  readonly providers: ProviderId[];
  /** The model a provider is using right now (its first, when it has several in the rotation). */
  modelOf(provider: ProviderId): string;
  /** Ask each provider for its model list and settle on its best few (ADR-0027, ADR-0028). Never throws. */
  discoverModels(): Promise<Array<{ provider: ProviderId; model: string }>>;
  /**
   * The model scout (ADR-0089): read every free provider's list, test what is new with one tool call and one answer,
   * keep the result in data/model-scout.json and, when IMPEX_MODEL_SCOUT is on, use the models that pass.
   * `sweep` spends the larger test budgets (the one-time big sweep).
   */
  runModelScout(opts?: { sweep?: boolean; trial?: "skip" | "keep" }): Promise<ScoutReport & { summary: string }>;
  /** The two paid Claude models on his organization's key (ADR-0401): the key, the switch, what was spent. Off until he enters a key. */
  claude: PaidClaude;
  /**
   * The stress test of every free model in the rotation (ADR-0398): real work at once, checked, at $0. A result of the last
   * hour is given again unless `again`; one test at a time, a second caller waits for the one under way.
   */
  stressTest(opts?: StressRunOptions): Promise<StressAnswer>;
  /** What IMPEX has learned about each model's allowance (data/model-limits.json). */
  ledger: Ledger;
  /** Every model in the rotation with its state, limits and use, in the order they are tried. */
  models(): ModelRow[];
  /** Which route can take Michael's private business data right now, and what he can add for free when none can (E-610, ADR-0221). */
  privateRoutes(o?: { ollamaSeen?: readonly string[] }): PrivateRoutesReport;
  /** Every provider IMPEX knows: on or off, and how to switch it on. Never includes a key. */
  modelProviders(): ProviderRow[];
  /** Curated model cards and their current runtime status. */
  openModels(): OpenModelRow[];
  /** Switch a provider on with a key Michael pasted. It is checked against the provider first and kept in data/model-keys.json. */
  addKey(provider: string, key: string): Promise<{ ok: true; models: string[] } | { ok: false; error: string }>;
  /** Take the owner's own model server out: nothing is sent there any more (its address may belong to somebody else later). */
  disconnectModelHost(): { ok: true; note?: string } | { ok: false; error: string };
  /** Telegram key setup: store the key only in the unlocked encrypted vault. */
  addVaultKey(provider: string, key: string): Promise<{ ok: true; models: string[] } | { ok: false; error: string }>;
  /** Activate model-provider keys already stored in the unlocked vault. */
  activateVaultKeys(): Promise<number>;
  /** Michael's Gmail, when connected (GMAIL_* settings). */
  gmail?: GmailClient;
  /** All of Michael's Gmail accounts: the main one (`gmail`) and those added with email_accounts (ADR-0085). */
  mailAccounts: MailAccounts;
  /** What IMPEX said on its own initiative, for the chat window (data/inbox.json). */
  inbox: Inbox;
  /** Reaches Michael without being asked: the inbox plus whatever channels are running. */
  notifier: Notifier;
  /** Quiet hours (ADR-0223). */
  quiet: Quiet;
  /** What IMPEX may email him on its own (ADR-0481). */
  byEmail: ByEmail;
  /** The switch, consent and audit log of controlling his PC from the phone (ADR-0181). On the server that has the bridge. */
  pcControl?: PcControl;
  /** What a job from Michael's phone may touch on this computer (ADR-0254): set per conversation by the HTTP route, enforced in the registry. */
  pcScopes: { set(sessionId: string, scopes: readonly Scope[] | undefined): void };
  /** Michael's standing rules (ADR-0090). */
  directives: DirectiveStore;
  /** What Michael allowed in advance, per mission (ADR-0244). */
  standing: StandingStore;
  /** Failure streaks, bounded retries and what each failure taught (ADR-0243). */
  recovery: Recovery;
  /** Scores what IMPEX notices against what Michael already has, and tells him only the worthwhile ones (ADR-0242). */
  proactive: Engine;
  /** Subjects Michael does not want to be told about (ADR-0107, data/alert-mutes.json). */
  mutes: MuteStore;
  /** The businesses IMPEX operates: registry, constitution, emergency stop, policy engine (ADR-0091). */
  businessOs: BusinessOs;
  /** The real services connected for one business (ADR-0091). */
  businessProviders: (ctx: BusinessContext) => BusinessProviders;
  /** The check before every action: Michael's standing rules, then the business policy engine. */
  gate: DirectiveGate;
  /** Michael's lists: to-dos, groceries and others (ADR-0056). */
  lists: ListStore;
  /** Yearly days and whom he wants to stay in touch with (ADR-0433). */
  people: PeopleStore;
  /** Who owes whom, spending, habits, hours, saved links and his journal, by day (ADR-0430). */
  records?: RecordStore;
  /** Notes of his meetings (ADR-0439). */
  meetings: MeetingStore;
  /** Puts what there is to say about due to-dos and habits into the schedule; the loop that runs the schedule calls it (ADR-0422). */
  dueTodos?(): void;
  /** What IMPEX changed in his files and its own records, for "undo that" (E-2232). */
  changes?: Changes;
  /** Sends a mail he ordered for later, when its time has come (E-2229). */
  sendLater?(m: LaterMail, o: LaterRun): Promise<LaterResult | undefined>;
  /** The look at mails that wait for an answer, for its scheduled jobs (E-2230). */
  followUps?: FollowUps;
  /** A scheduled look by plain code at his mail or calendar: what there is to tell him now (E-2230, E-2323, E-2324). */
  lookFor(c: NonNullable<import("./scheduler/store.ts").Job["check"]>, signal: AbortSignal): Promise<{ text: string; said(): void } | undefined>;
  bills: Pick<Bills, "today">;
  /** Pop-up questions for Michael that a task is waiting on (ADR-0051). */
  prompts: Prompts;
  /** A Google access token (Gmail, Drive, Calendar) when Michael's Google account is connected. */
  googleToken?: (signal?: AbortSignal) => Promise<string>;
  /** A command showed him private data that no store here marks (his calendar): an inline reply to it stays private (E-1498). */
  toldPrivate(text: string): void;
  /** Browser notifications on the PC and the iPhone app (ADR-0045). */
  webPush: WebPush;
  /** His phone by iMessage (ADR-0519): the link to his chat on the IMPEX number, its state, and what waits. */
  imessageLink: IMessageLink;
  /** Questions waiting for Michael in the chat window. */
  approvals: ApprovalDesk;
  /** Ask Michael to approve an action of background work (a goal, a schedule): on his phone when a channel can ask, else in the chat window. */
  askMichael(req: ApprovalRequest, context: string): Promise<boolean>;
  /** Settings Michael changes while IMPEX runs (data/settings.json). */
  settings: SettingsStore;
  /** The autonomy level in force right now: "full" while the guardrails are off, else the chat window's setting, else IMPEX_AUTONOMY. */
  autonomy(): Autonomy;
  voice: Voice;
  /** Live voice calls opened from the owner's iMessage chat (ADR-0320). */
  calls: CallDesk;
  /** IMPEX Dive: works on this computer's screen while the user talks or types (ADR-0393). */
  dive: Dive;
  /** IMPEX's own Chrome (ADR-0063): shown live in the app's Browser panel, driven by its browser tools. */
  browser: InternalBrowser;
  /** Hosted services IMPEX is connected to (data/connections.json). */
  connections: Connections;
  /** The IMPEX account he can log in to from the window (ADR-0424). */
  account: Account;
  connectionSetup: ConnectionSetup;
  /** Every account of his IMPEX can act with, in one list (ADR-0514). */
  accounts: Accounts;
  /** Watch-only connections (ADR-0186): API tokens, feeds, a mailbox, a webhook; they can read, never change. */
  observer: Observer;
  /** The local web server's address once it is listening (sign-ins come back to it), or undefined. */
  setLocalUrl(url: string | undefined): void;
  localUrl(): string | undefined;
  /** The chat window is open: called on each of its polls. */
  windowSeen(): void;
  windowOpen(): boolean;
  /** The owner's safeword and the full access it opens (ADR-0404). */
  safeword: Safeword;
  /** His no-guardrails setting (ADR-0478): only his window and his phone turn it on. */
  guardrails: Guardrails;
  /** IMPEX's own source code and the undo journal of its changes to it, when self-editing is on (ADR-0029) or he has a safeword (ADR-0404). */
  self?: { root: string; journal: Journal };
  /** Called once with `self`: now when it is there, else when he sets a safeword. */
  onSelf(then: (self: { root: string; journal: Journal }) => void): void;
  /** How IMPEX restarts itself, set by the interface that can do it (the local web server). */
  setRestarter(fn: Restarter | undefined): void;
  /** Restart IMPEX (Michael's own button in the window). Undefined where it cannot restart itself. */
  restart(note: string): Promise<string> | undefined;
  /** A task is running right now. */
  busy(): boolean;
  /**
   * The tool servers are connecting (E-2980): until `work` ends, a job that begins waits for it, so it starts with the tools it
   * would have had when the whole start waited. The interfaces themselves are open at once.
   */
  toolsComing(work: Promise<unknown>): void;
  /** Register cleanup (e.g. stopping an MCP server); run by close(). */
  onClose(fn: () => void): void;
  /** Stop child processes (MCP servers). */
  close(): void;
  /** Background processes the code tools started (ADR-0095). */
  processes?: ProcessManager;
  /** When IMPEX itself pressed keys or buttons on this PC (ADR-0408). */
  hands: Hands;
  /** Set by the HTTP server while it runs: work in a conversation takes its turn there, shows as busy and Stop ends it (ADR-0095). */
  sessionRunner?: <T>(sessionId: string, work: (signal: AbortSignal) => Promise<T>) => Promise<T>;
  /** Tasks a restart cut off that IMPEX carries on by itself (ADR-0301); set by the long-running entry point. */
  resumes?: ResumeDesk;
  /** Jobs that wait until he has signed in again (ADR-0514, part 3). */
  goOn?: GoOn;
}

export interface AppOverrides {
  /** Tests: a stand-in for the Windows account sealer behind "remember this device". */
  vaultSeal?: Sealer;
  /** Tests: a stand-in for the Windows account sealer around the Claude key; null: a computer that has none. */
  claudeSeal?: Sealer | null;
  /** Tests: a stand-in for IMPEX's own browser. */
  browser?: InternalBrowser;
  /** Where delivered workspace files are also copied for the chat channels (default workspace/outputs). */
  workspaceOutputs?: string;
  /** The workspace browser manager (tests point it at local pages). */
  workspaceBrowsers?: WorkspaceBrowsers;
  /** Tests: how the computer reaches the cloud server's IMPEX (instead of SSH), and the machines it sees. */
  cloudRunner?: CloudRunner;
  machines?: Machines;
  adapters?: ProviderAdapter[];
  now?: () => number;
  stderr?: { write(s: string): unknown };
  extraTools?: Tool<any>[];
  /** Who answers `second_opinion` (tests); by default the Codex app on the PC, when PC control is on and it is installed. */
  opinionSource?: OpinionSource;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  gmail?: GmailClient;
  /** Runs self-written tools; tests pass a fake. */
  scriptRunner?: ScriptRunner;
  /** Runs PowerShell for the PC tools; tests pass a fake. */
  pcExec?: PcExec;
  /** The kernel fence around processes on the server (ADR-0091); null: none; an error: it did not come on. Default: tried when it is needed. */
  fence?: Fence | { error: string } | null;
  /** Tests: what happens to a reminder, task or goal Michael did not ask for (otherwise IMPEX_INITIATIVE). */
  initiative?: InitiativeMode;
  /** Network access for voice, SMS and connections; tests pass a stub. */
  fetch?: typeof globalThis.fetch;
  /** Where IMPEX's own source is; tests point it at a throwaway folder. */
  selfRoot?: string;
  /** Runs node for self_check, and starts the changed program for it; tests pass fakes. */
  selfRun?: Runner;
  selfBoot?: (signal: AbortSignal) => Promise<{ ok: boolean; detail: string }>;
  /** Runs git for the code tools; tests pass a fake. */
  git?: GitRunner;
  /** Opens a page in Michael's browser (a connection's sign-in); tests pass a recorder. */
  openUrl?: (url: string) => void;
  /** Which computer this is; tests set it to check the PC and the server tool sets on any host. */
  platform?: NodeJS.Platform;
}

/** One model of the rotation for the Models page. */
export interface ModelRow extends ModelState {
  providerName: string;
  limits: Limits;
  minute: { requests: number; tokens: number };
  day: { requests: number; tokens: number };
  calls: number;
  refusals: number;
  why?: string;
}

export interface ProviderRow {
  id: string;
  name: string;
  on: boolean;
  keyless: boolean;
  /** It takes a key Michael can paste on the Models page. */
  takesKey: boolean;
  keyUrl: string;
  free: string;
  models: string[];
}

type OpenModelRow = (typeof OPEN_MODELS)[number] & { status: "Configured" | "In rotation" | "Setup needed" };

/** Default model effort and remaining daily budget. */
export interface ModelPlan {
  effort: Effort;
  /** Share of today's budget still unspent, 0..1. */
  budgetLeft: number;
}

function realAdapters(config: Config): ProviderAdapter[] {
  const adapters: ProviderAdapter[] = [];
  const { groqApiKey, customApiKey } = config.secrets;
  // The router passes the effort for each call; this is only the adapters' own default.
  const effort: Effort = config.modelEffort;
  if (config.custom) {
    adapters.push(new OpenAiCompatProvider({ baseUrl: config.custom.baseUrl, maxHistoryChars: config.custom.historyChars, ...(customApiKey ? { apiKey: customApiKey } : {}) }));
  }
  if (groqApiKey) {
    adapters.push(new GroqProvider({ apiKey: groqApiKey, reasoningEffort: GROQ_EFFORT[effort], timeoutMs: config.timeoutMs }));
  }
  // The free and open-model providers all speak the OpenAI chat API (ADR-0027); the local Ollama its own (ADR-0111).
  for (const p of config.freeProviders) adapters.push(freeAdapter(p, undefined, config.ollamaContext));
  return adapters;
}

/** The adapter for one free provider (exported for tests). */
export function freeAdapter(p: { id: FreeProviderId; baseUrl: string; apiKey?: string }, fetchFn?: typeof globalThis.fetch, ollamaContext: number | "auto" = "auto"): ProviderAdapter {
  const fp = freeProvider(p.id);
  // The local Ollama through its own API, the only one that takes a context size per request (E-129, ADR-0111).
  if (p.id === "ollama") return new OllamaProvider({ baseUrl: p.baseUrl, maxHistoryChars: fp!.requestChars, maxContextTokens: ollamaContext, ...(fetchFn ? { fetch: fetchFn } : {}) });
  // The owner's own model server speaks the same API behind its key; it sets the context itself (ADR-0416).
  if (p.id === "modelhost") return new OllamaProvider({ id: "modelhost", noThinking: true, baseUrl: p.baseUrl, maxHistoryChars: fp!.requestChars, maxContextTokens: 0, ...(p.apiKey ? { apiKey: p.apiKey } : {}), ...(fetchFn ? { fetch: fetchFn } : {}) });
  const disableParallel = fp?.id === "ovh"; // OVHcloud only supports one tool call at a time
  return new OpenAiCompatProvider({ id: p.id, baseUrl: p.baseUrl, maxHistoryChars: fp!.requestChars, parallelToolCalls: !disableParallel, ...(fp!.stream ? { stream: true } : {}), ...(p.apiKey ? { apiKey: p.apiKey } : {}), ...(fetchFn ? { fetch: fetchFn } : {}) });
}

const FREE_PRICE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
/** The most models of one provider the scout puts in the rotation. */
const MAX_SCOUTED = 40;
/** The small-window prompt's memory (ADR-0282): at most this many notes (standing instructions first) in this many characters. */
const COMPACT_MEMORY_NOTES = 8;
const COMPACT_MEMORY_CHARS = 1_200;

function entry(provider: ProviderId, id: string): CatalogEntry {
  const e = findModel(provider, id);
  if (!e) throw new Error(`Model not in catalog: ${provider}/${id}`); // loadConfig already validates this
  return e;
}

/** The custom provider's one model, described by .env instead of the catalog (ADR-0020). */
function customEntry(c: NonNullable<Config["custom"]>): CatalogEntry {
  return {
    provider: "custom",
    id: c.model,
    maxOutputTokens: c.maxOutputTokens,
    priceUsdPerMTok: { input: c.priceIn, output: c.priceOut, cacheRead: c.priceIn, cacheWrite: c.priceIn },
    vision: c.vision,
    ...(c.keepsPrivate ? { keepsPrivate: true as const } : {}),
    pricesCheckedOn: "set in .env",
  };
}

/** Open a web page in Michael's default browser. */
function openInBrowser(url: string): void {
  if (!/^https:\/\//i.test(url)) return;
  const [file, args] =
    process.platform === "win32" ? ["rundll32.exe", ["url.dll,FileProtocolHandler", url]]
    : process.platform === "darwin" ? ["open", [url]]
    : ["xdg-open", [url]];
  const child = spawn(file as string, args as string[], { detached: true, stdio: "ignore" });
  child.on("error", () => {}); // no browser: the Connections page still shows the link
  child.unref();
}

/** "Right now it is Wednesday, November 18, 2026, 3:52 PM (America/New_York)." in Michael's time zone, also on the UTC server (E-1737). */
export function clockLine(t: number): string {
  const zone = localZone();
  const when = new Date(t).toLocaleString("en-US", { timeZone: zone, weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
  // The coming week spelled out, so a weekday is looked up, never counted (2026-11-18: "Tuesday" became a Wednesday).
  const today = Date.parse(`${localIso(t, zone).slice(0, 10)}T00:00:00Z`);
  const week = Array.from({ length: 8 }, (_, d) => new Date(today + d * 86_400_000)).map((day) => `${day.toISOString().slice(0, 10)} ${day.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short" })}`).join(", ");
  return `Right now it is ${when} (${zone}). Next days: ${week}. Use these for "today", "tomorrow", weekdays and dates; never guess or count one.`;
}

/** Writes a Business OS support reply. A customer's message and the business's facts (S-02): only to providers that keep them private. */
export function businessComposer(router: Pick<Router, "complete">): (p: { system: string; user: string }) => Promise<string> {
  return async (p) => (await router.complete({ system: p.system, messages: [{ role: "user", text: p.user }], maxTokens: 700, sessionId: "business-support", privateData: true })).text;
}

export { REFERS_BACK, recentElsewhere } from "./memory/talk.ts"; // what was said in his other chats (ADR-0055, ADR-0387)

export function createApp(config: Config, overrides: AppOverrides = {}): App {
  setOwnGitOwners(config.ownGitOwners);
  setOwnerName(config.ownerName ?? ""); // before the tools are built: their descriptions say the name
  const secrets = [
    config.secrets.groqApiKey, config.secrets.apiToken, process.env.IMPEX_PC_TOKEN?.trim(), config.secrets.telegramToken,
    config.secrets.gmailClient?.clientSecret, config.secrets.gmail?.refreshToken,
    config.secrets.retiredWhatsApp?.token, config.secrets.retiredWhatsApp?.appSecret, config.secrets.retiredWhatsApp?.verifyToken,
    config.secrets.customApiKey, config.secrets.openaiApiKey, config.secrets.twilio?.authToken, config.secrets.elevenLabsApiKey,
    ...config.freeProviders.map((p) => p.apiKey),
  ].filter((s): s is string => Boolean(s));
  const now = overrides.now ?? Date.now;
  // The owner's safeword (ADR-0404; the service itself is made further down): once he has said it, no log line, saved
  // conversation, model request or answer can hold it, wherever the text came from.
  let hideWord = (text: string): string => text;
  // Log lines always go to data/log.jsonl. They are echoed to the terminal only in debug mode;
  // otherwise the CLI's own notices and error lines tell the user what happened.
  const stderr = overrides.stderr ?? (config.logLevel === "debug" ? process.stderr : undefined);
  const logger = createLogger({
    file: path.join(config.dataDir, "log.jsonl"),
    level: config.logLevel,
    secrets,
    hide: (text) => hideWord(text),
    ...(stderr ? { stderr } : {}),
  });
  const usage = createUsageTracker({ file: path.join(config.dataDir, "usage.jsonl"), logger, now });
  const registry = createRegistry((overrides.adapters ?? realAdapters(config)).filter((adapter) => adapter.id !== "anthropic"));
  if (config.custom) PROVIDER_NAMES.custom = config.custom.name;
  function modelPlan(): ModelPlan {
    return {
      effort: config.modelEffort,
      budgetLeft: config.dailyBudgetUsd === 0 ? 0 : Math.min(1, Math.max(0, 1 - usage.todaySpentUsd() / config.dailyBudgetUsd)),
    };
  }
  // How each model did on coding tasks (ADR-0036): +1 for a finished task whose checks passed, -1 for a failed one.
  const scoresFile = path.join(config.dataDir, "code-scores.json");
  const codeScores: Record<string, number> = (() => {
    try {
      return JSON.parse(fs.readFileSync(scoresFile, "utf8")) as Record<string, number>;
    } catch {
      return {};
    }
  })();
  // What each model allows and how much of it is used, learned from the providers' own replies (ADR-0028).
  const ledger = createLedger({
    file: path.join(config.dataDir, "model-limits.json"), now,
    defaults: (key) => {
      const id = key.slice(0, key.indexOf("/"));
      // Measured: tool lists are token-dense there. Groq states its daily token allowance in no header: its published figure is the first guess.
      // Its free plan's 8,000 tokens a minute (console.groq.com/docs/rate-limits, read 2026-12-16) is not set here: the first
      // reply's headers say it, and the Groq adapter's own 15,000-character cap already sends the small-window form (ADR-0282).
      if (id === "groq") return { charsPerToken: 2.7, limits: { tpd: 200_000 } };
      const known = freeProvider(id);
      return known?.limits || known?.ceiling ? { ...(known.limits ? { limits: known.limits } : {}), ...(known.ceiling ? { ceiling: known.ceiling } : {}) } : undefined;
    },
  });
  // Order: Configured providers in IMPEX_MODEL_ORDER. Each contributes every model it has for IMPEX
  // (each model has its own allowance), so one model at its limit is never the end of the road.
  let groqChain = [entry("groq", config.groq.model), ...freeModels("groq").filter((m) => m.id !== config.groq.model)];
  let groqKeyAdded: string | undefined;
  const custom = config.custom ? [customEntry(config.custom)] : [];
  // The free providers that are on. Michael can add one while IMPEX runs (a key pasted on the Models page).
  // A fixed model Kilo or OpenRouter may not serve production from (a router, an nvidia/ endpoint: `eligibleModel`,
  // E-43) is not kept, whoever made the configuration: the provider's models are then chosen as if none was set.
  const freeOn: Array<{ id: FreeProviderId; baseUrl: string; apiKey?: string; model?: string }> = config.freeProviders.map((p) => {
    if (!p.model || eligibleModel(p.id, p.model)) return p;
    logger.warn("model_override_ignored", { provider: p.id });
    return { id: p.id, baseUrl: p.baseUrl, ...(p.apiKey ? { apiKey: p.apiKey } : {}) };
  });
  // What the model scout found (ADR-0089). Used only while IMPEX_MODEL_SCOUT is on; otherwise the choice by name stands.
  const scoutFile = path.join(config.dataDir, "model-scout.json");
  const readScout = (): ScoutState | undefined => {
    try {
      const s = JSON.parse(fs.readFileSync(scoutFile, "utf8")) as ScoutState;
      return s?.version === 1 && s.models && s.providers ? s : undefined;
    } catch {
      return undefined;
    }
  };
  let scoutState = config.modelScout ? readScout() : undefined;
  const scoutSays = (id: string): string[] | undefined => (config.modelScout ? scoutChoice(scoutState, id, config.scoutTrial)?.slice(0, MAX_SCOUTED) : undefined);
  // Each one's models: the one Michael fixed, else what the scout verified, else the provider's best few as found in its own list.
  const freeChosen = new Map<string, string[]>();
  /** The only way a provider's models are set: nothing Kilo or OpenRouter may not serve production from gets in (E-43). */
  // A provider whose own terms allow testing and evaluation only (NVIDIA, verdict "trial") serves production only when
  // Michael keeps trial models on purpose (IMPEX_SCOUT_TRIAL=keep): E-250, its key alone put it in the chain.
  const trialHeld = (id: string): boolean => PROVIDER_TERMS[id as ProviderId]?.verdict === "trial" && config.scoutTrial !== "keep";
  const choose = (id: string, models: string[]): void => void freeChosen.set(id, trialHeld(id) ? [] : models.filter((model) => eligibleModel(id, model)));
  /**
   * What a provider serves before its list has been read in this process. On a gateway only today's list shows that
   * a model is free, concrete and not a trial endpoint, so nothing remembered or configured is used before it: not
   * the scout's file from an earlier day, not a model fixed in .env (E-43 audit). OpenRouter then has no model (its
   * other models bill the account); Kilo, which is used without an account, has its built-in concrete fallback
   * unless Michael fixed a model, which waits for the list like OpenRouter's.
   */
  const beforeList = (p: { id: FreeProviderId; model?: string }): string[] => {
    const meta = freeProvider(p.id)!;
    if (AGGREGATORS.has(p.id)) return meta.keyless && !p.model ? [meta.fallbackModel] : [];
    return p.model ? [p.model] : scoutSays(p.id) ?? (p.id === "ollama" ? [] : [meta.fallbackModel]);
  };
  for (const p of freeOn) choose(p.id, beforeList(p));
  /** Dispatch-time rule: a gateway model is called only while it is in today's choice (a refresh may have removed it mid-request). */
  const mayCall = (e: CatalogEntry): boolean => !AGGREGATORS.has(e.provider) || (eligibleModel(e.provider, e.id) && (freeChosen.get(e.provider) ?? []).includes(e.id));
  let openRouterVision = new Map<string, boolean>();
  let installedOllama = new Set<string>();
  /** Everything the owner's own model server offers (ADR-0416); its few best ones are its "choice", asked when nobody else can. */
  let hostModels: HostModel[] = [];
  const freeEntry = (id: string, only?: string[]): CatalogEntry[] => {
    const p = freeProvider(id);
    if (!p) return [];
    return (only ?? freeChosen.get(id) ?? []).map((model) => ({ provider: p.id, id: model, maxOutputTokens: p.maxOutputTokens, priceUsdPerMTok: FREE_PRICE, vision: (p.id === "openrouter" ? openRouterVision.get(model) : undefined) ?? (p.vision || modelVision(model) || /omni|gemma-?3|qwen.*vl|kimi-vl/i.test(model)), ...(p.timeoutMs ? { timeoutMs: p.timeoutMs } : {}), pricesCheckedOn: "free tier" }));
  };
  const modelCandidates = (): CatalogEntry[] => config.modelOrder.flatMap((id) => (id === "groq" ? groqChain : id === "custom" ? custom : freeEntry(id)));
  // Runtime settings (ADR-0020): Michael's own switches in the chat window, some of which the router reads.
  const settings = createSettings(path.join(config.dataDir, "settings.json"));
  // What past tasks showed, by kind of task (ADR-0252): counts only, never the words of a task.
  const strategy = createStrategyLedger({ file: path.join(config.dataDir, "strategy.jsonl"), warn: (detail) => logger.warn("strategy_ledger", { detail }) });
  const plainRouter = createRouter({
    speedFile: path.join(config.dataDir, "model-speed.json"),
    candidates: process.env.IMPEX_OLLAMA_ONLY === "1" ? () => freeEntry("ollama") : modelCandidates,
    mayCall,
    ownServer: (model) => freeEntry("modelhost", model === undefined ? undefined : hostModels.filter((m) => m.id === model).map((m) => m.id)).map((e) => ({ ...e, patientMs: MODEL_HOST_PATIENCE_MS })),
    effort: () => modelPlan().effort,
    registry,
    usage,
    logger,
    ledger,
    hide: (text) => hideClaudeKeys(hideWord(text)), // his safeword (ADR-0404), and whatever printed a key: a tool, a note, a file he sent (ADR-0401)
    switchAt: config.switchAt,
    codeScore: (k) => codeScores[k] ?? 0,
    taskScore: (k, category) => strategy.modelScore(k, category as Category),
    quickTimeoutMs: 20_000, // a model slower than this is passed over while another can answer (ADR-0032)
    timeoutMs: config.timeoutMs,
    dailyBudgetUsd: config.dailyBudgetUsd,
    now,
    retry: { attempts: 1, delayMs: 1000 },
    runKind: () => { const o = currentTaskOrigin(); return o?.unattended ? { background: true, ...(o.often ? { recurring: true } : {}), ...(o.roomFirst ? { run: o } : {}) } : {}; },
    // Every model at its limit: wait for the first to free up rather than fail the task (IMPEX_MAX_WAIT_MIN).
    maxRateLimitWaitMs: config.maxWaitMs,
    // Michael's business data stays on providers that do not train on it unless he switches that off (S-02).
    privateRouting: () => settings.get().privateRouting ?? "strict",
    ...(overrides.sleep ? { sleep: overrides.sleep } : {}),
  });
  const named = namedTools(config.ownerName);
  const router: Router = { ...plainRouter, complete: (req) => plainRouter.complete(named(req)) };
  // Model lists are read over the network: never in a unit test, unless it brought its own fetch.
  const canDiscover = config.discover && (!overrides.adapters || Boolean(overrides.fetch));
  // Refreshes of one provider can overlap (the 6-hourly timer, the Models page, a key just added, the end of a scout
  // run). Only the one started last may set the choice: an older list that arrives late must not put back a model the
  // newer list dropped, and a list read with a key that has since been replaced says nothing (E-43 audit).
  const discoverTurn = new Map<string, number>();
  async function discoverFree(p: (typeof freeOn)[number]): Promise<string[] | undefined> {
    const meta = freeProvider(p.id)!;
    // A fixed model is used as set, except on a gateway: there its list must show it free and not a trial endpoint.
    if (p.model && !AGGREGATORS.has(p.id)) return [p.model];
    const turn = (discoverTurn.get(p.id) ?? 0) + 1;
    discoverTurn.set(p.id, turn);
    const superseded = () => discoverTurn.get(p.id) !== turn || freeOn.find((on) => on.id === p.id) !== p;
    try {
      const records = await listModelRecords(p.baseUrl, p.apiKey, overrides.fetch);
      if (superseded()) return freeChosen.get(p.id);
      const usable = meta.usable ?? ((m: Record<string, unknown>) => !Array.isArray(m.supported_parameters) || m.supported_parameters.includes("tools"));
      // A list can name one model twice. It counts only when every entry of that id is usable: a free entry beside a
      // priced or trial one for the same id does not make the model free (E-43 audit, conflicting price records).
      const listed = new Map<string, Record<string, unknown>>();
      const refused = new Set<string>();
      for (const m of records) {
        const model = typeof m.id === "string" ? m.id : typeof m.name === "string" ? m.name : undefined;
        if (!model || refused.has(model)) continue;
        if (usable(m)) {
          if (!listed.has(model)) listed.set(model, m);
        } else {
          refused.add(model);
          listed.delete(model);
        }
      }
      const ids = [...listed.keys()];
      // The scout's verdict covers every model it saw, including those the provider's `usable` leaves out of `listed`.
      const onList = new Set(records.flatMap((m) => (typeof m.id === "string" ? [m.id] : typeof m.name === "string" ? [m.name] : [])).map((id) => id.replace(/^models\//, "")));
      // Not so for Kilo and OpenRouter: there only what today's list itself shows as free, concrete and not a trial
      // endpoint counts, so a model the scout verified on an earlier day leaves when its price or terms change (E-43).
      const offered = AGGREGATORS.has(p.id) ? listed : onList;
      // A model the list holds under two names is taken once, under its own (E-1731).
      const again = secondNames(listed.values());
      const scouted = p.model ? undefined : scoutSays(p.id)?.filter((model) => offered.has(model) && !again.has(model));
      const best = p.model ? (listed.has(p.model) ? [p.model] : []) : scouted ?? pickModels(meta, ids.filter((model) => !isClaudeModel(model) && !again.has(model)));
      if (p.id === "ollama") installedOllama = new Set(ids);
      if (p.id === "modelhost") hostModels = records.flatMap(hostModel);
      if (p.id === "openrouter") openRouterVision = new Map(best.map((model) => [model, modelVision(model, listed.get(model) ?? records.find((m) => m.id === model))]));
      // A gateway whose list was read and offers nothing eligible is left with no model: its fallback is not on that
      // list, so nothing says it is free and concrete there (E-43).
      if (best.length || p.id === "ollama" || AGGREGATORS.has(p.id) || scouted) choose(p.id, best);
      logger.info("models_chosen", { provider: p.id, models: freeChosen.get(p.id) });
      return freeChosen.get(p.id);
    } catch (e) {
      if (superseded()) return freeChosen.get(p.id);
      // Local availability ends when the server disconnects.
      if (p.id === "ollama") installedOllama.clear();
      if (p.id === "openrouter") openRouterVision.clear();
      if (p.id === "ollama" || p.id === "openrouter") choose(p.id, []);
      logger.warn("model_list_failed", { provider: p.id, detail: logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200) });
      return undefined;
    }
  }
  /** Tell Michael, in the window, when a provider IMPEX already uses offers a model it did not have before (ADR-0031). */
  const rotationFile = path.join(config.dataDir, "model-rotation.json");
  function noteRotation(): void {
    const current: Record<string, string[]> = {};
    if (registry.has("groq")) current.groq = groqChain.map((m) => m.id);
    for (const [id, ids] of freeChosen) if (registry.has(id as ProviderId)) current[id] = ids;
    let before: Record<string, string[]> | undefined;
    try {
      before = JSON.parse(fs.readFileSync(rotationFile, "utf8")) as Record<string, string[]>;
    } catch {
      // first run: nothing to compare with
    }
    const fresh = before
      ? Object.entries(current).flatMap(([p, ids]) => (Array.isArray(before![p]) ? ids.filter((id) => !before![p]!.includes(id)).map((id) => `${PROVIDER_NAMES[p as ProviderId]} ${id}`) : []))
      : [];
    try {
      // With the scout on, its daily summary says what joined and what left (once, not twice).
      if (fresh.length && !config.modelScout) inbox.add({ kind: "message", title: "New models", text: `New in my rotation: ${fresh.join(", ")}. I use them automatically.` });
      fs.mkdirSync(config.dataDir, { recursive: true });
      fs.writeFileSync(rotationFile, JSON.stringify(current, null, 1), "utf8");
    } catch (e) {
      logger.warn("rotation_note_failed", { detail: e instanceof Error ? e.message : String(e) });
    }
  }
  /** Groq's rotation from its own list: models it stopped serving leave, new ones join after the known ones. */
  async function discoverGroq(): Promise<void> {
    const apiKey = groqKeyAdded ?? config.secrets.groqApiKey;
    if (!apiKey || !registry.has("groq")) return;
    try {
      const live = groqChatModels(await listModelRecords(GROQ_BASE_URL, apiKey, overrides.fetch)).filter((model) => !isClaudeModel(model.id));
      if (live.length === 0) return;
      const known = [entry("groq", config.groq.model), ...freeModels("groq").filter((m) => m.id !== config.groq.model)];
      const kept = known.filter((m) => live.some((l) => l.id === m.id));
      const fresh = live.filter((l) => !known.some((m) => m.id === l.id)).sort((x, y) => strength(y.id) - strength(x.id))
        .map((l): CatalogEntry => ({ provider: "groq", id: l.id, maxOutputTokens: l.maxOutputTokens, priceUsdPerMTok: FREE_PRICE, vision: modelVision(l.id), discovered: true, pricesCheckedOn: "free tier" }));
      groqChain = [...kept, ...fresh];
      // The scout's verified Groq models, the configured one first, when it has any that Groq still lists.
      const said = scoutSays("groq")?.filter((id) => live.some((l) => l.id === id));
      if (said?.length) {
        const byId = new Map(groqChain.map((m) => [m.id, m]));
        groqChain = [...said].sort((a, b) => Number(b === config.groq.model) - Number(a === config.groq.model))
          .map((id) => byId.get(id) ?? { provider: "groq", id, maxOutputTokens: live.find((l) => l.id === id)!.maxOutputTokens, priceUsdPerMTok: FREE_PRICE, vision: modelVision(id), discovered: true, pricesCheckedOn: "free tier" });
      }
      logger.info("models_chosen", { provider: "groq", models: groqChain.map((m) => m.id) });
    } catch (e) {
      logger.warn("model_list_failed", { provider: "groq", detail: logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200) });
    }
  }
  const legacyGmail = overrides.gmail ?? (config.secrets.gmail ? createGmailClient(config.secrets.gmail) : undefined);

  // The ways IMPEX reaches Michael by itself (ADR-0020); the runtime settings are read before the router is made.
  const chosenLevel = (): Autonomy => settings.get().autonomy ?? config.autonomy;
  const autonomy = (): Autonomy => (settings.get().guardrails === "off" ? "full" : chosenLevel());
  const inbox = createInbox(path.join(config.dataDir, "inbox.json"), now);
  const byEmail = createByEmail({ file: path.join(config.dataDir, "email-wish.json"), now, warn: (detail) => logger.warn("email_wish_file", { detail }) });
  const quiet = createQuiet({ file: path.join(config.dataDir, "quiet-hours.json"), zone: localZone(), ...(config.quietHours ? { initial: config.quietHours } : {}), now });
  // The courier (ADR-0240) decides whether, when and how often a message goes out, and keeps the history; goals exist a little later.
  let goalsRef: GoalStore | undefined;
  const courier = createCourier({
    file: path.join(config.dataDir, "notify-history.json"), prefsFile: path.join(config.dataDir, "notify-prefs.json"), now,
    redact: (t) => logger.redact(t), ratePerHour: config.notify.ratePerHour,
    ...(config.notify.daily ? { daily: hhmmCron(config.notify.daily) } : {}), ...(config.notify.weekly ? { weekly: weeklyCron(config.notify.weekly) } : {}),
    warn: (detail) => logger.warn("notify_history_problem", { detail }),
    describeMission: (id) => goalsRef?.get(id)?.title,
    missionLines: () => (goalsRef?.list() ?? []).filter((g) => g.status === "active" || g.status === "blocked").map((g) => ({ text: goalLine(g, { now: now(), halted: Boolean(halt.refusal("background")) }), private: g.private })),
  });
  const notifier = createNotifier({
    inbox, logger, quiet, heldFile: path.join(config.dataDir, "quiet-held.json"), now, courier,
    // Conversations and their words are set up further down; nothing is told before then but what is IMPEX's own.
    sessionIsPrivate: (id) => sessionHoldsPrivate(id), onPrivate: (text) => privateWords.note(text),
  });
  // What quiet hours held back goes out as one summary once they end (ADR-0223); checked every minute.
  const quietTimer = setInterval(() => void notifier.flushHeld().catch(() => {}), 60_000);
  quietTimer.unref();
  // A task waiting on Michael also reaches his phone, so he knows to open IMPEX. Neither told nor at an open window: the task
  // does not wait for him (E-1407). A window in a background tab shows life about once a minute, hence the 90 seconds.
  const prompts = createPrompts({
    reach: async (p) => {
      const r = await notifier.deliver(`${p.question}\n\nReply in Telegram with /answer ${p.id} <your answer>, or use the pop-up in the IMPEX window.`, { title: "IMPEX needs you", category: "approval" })
        .catch((e: unknown) => { logger.warn("question_not_told", { error: e instanceof Error ? e.name : "unknown" }); return undefined; });
      return (r?.delivered.length ?? 0) > 0 || now() - windowSeenAt < 90_000;
    },
    read: (text) => safeword.clean(text),
  });
  // Per-use paid services stay off unless Michael named them, whatever the budget (ADR-0094, E-85, E-89; src/config/paid.ts):
  // channels are wired only when allowed, and the tool registry refuses any paid tool call the same rule holds back.
  const paidAllowed = (service: PaidService) => allowPaid(config, service);
  if (config.sms && config.secrets.twilio && paidAllowed("sms")) {
    notifier.addChannel(createSmsChannel({ ...config.secrets.twilio, ...config.sms, ...(overrides.fetch ? { fetch: overrides.fetch } : {}) }));
  }
  const webPush = createWebPush({ file: path.join(config.dataDir, "push.json"), ...(overrides.fetch ? { fetch: overrides.fetch } : {}), warn: (event, detail) => logger.warn(event, { detail }), onChange: () => pushOn() });
  // The channel exists once a device has turned notifications on.
  let pushChannel = false;
  function pushOn() {
    if (pushChannel || !webPush.count()) return;
    pushChannel = true;
    notifier.addChannel(webPush.channel());
  }
  pushOn();
  if (config.ntfyTopic) notifier.addChannel(createNtfyChannel({ topic: config.ntfyTopic, ...(overrides.fetch ? { fetch: overrides.fetch } : {}) }));
  // His phone by iMessage (ADR-0519): the first way a reminder goes, once he has linked his number. The channel exists only while the link does.
  const linkSealer = overrides.vaultSeal ?? windowsSealer() ?? serverKeySealer();
  let leaveIMessage: (() => void) | undefined;
  const imessageLink = createIMessageLink({
    file: path.join(config.dataDir, "imessage-link.json"), ...(config.imessageUrl ? { origin: config.imessageUrl } : {}), ...(linkSealer ? { sealer: linkSealer } : {}),
    ...(overrides.fetch ? { fetch: overrides.fetch } : {}), now, warn: (event, data) => logger.warn(event, data),
    tell: (title, text) => { try { inbox.add({ kind: "alert", title, text }); } catch (e) { logger.error("inbox_failed", { detail: e instanceof Error ? e.message : String(e) }); } },
    confirmed: (key, state) => { courier.confirm(key, "imessage", state); },
    onLinked: (on) => { leaveIMessage?.(); leaveIMessage = on ? notifier.addChannel(imessageLink.channel) : undefined; },
  });
  imessageLink.start();
  const approvals = createApprovalDesk({ now });
  const askMichael = (req: ApprovalRequest, context: string): Promise<boolean> => {
    if (notifier.canAsk()) return notifier.ask(req, context);
    // No phone channel can ask: the question waits in the chat window, and a notification says so.
    // Every question is news, also when it reads like the one before it (E-1700).
    void notifier.deliver(`${whatFor(req)} This is for ${context}. Open the IMPEX window to answer.`, { title: "IMPEX needs your yes or no", category: "approval", key: `approval:${randomUUID()}` });
    return approvals.ask("background", req, { context, ...(req.signal ? { signal: req.signal } : {}) });
  };
  /** On the server: what goes to his PC over the bridge, with the key that shows it is from here (ADR-0408). */
  const toPc: typeof fetch = pcFetch(config.dataDir, (url, init) => (overrides.fetch ?? globalThis.fetch)(url, init));
  // Controlling his PC from the phone (ADR-0181): on only where the bridge to the PC is set up.
  const pcControl = process.env.IMPEX_PC_TOKEN?.trim()
    ? createPcControl({
      dataDir: config.dataDir, now, warn: (detail) => logger.warn("pc_control_file", { detail }),
      reachable: async () => {
        try { return (await (overrides.fetch ?? globalThis.fetch)(`http://127.0.0.1:${BRIDGE_PORT}/health`, { signal: AbortSignal.timeout(4000) })).ok; } catch { return false; }
      },
    })
    : undefined;
  let localUrl: string | undefined;
  let windowSeenAt = -Infinity;
  // The local open-source voice, when it has been installed into data/piper.
  const piperExe = path.join(config.dataDir, "piper", "piper", process.platform === "win32" ? "piper.exe" : "piper");
  const piperModel = path.join(config.dataDir, "piper", "voice.onnx");
  const voiceFile = () => {
    const chosen = piperModel; // one voice only (Michael, 2026-11-16)
    return fs.existsSync(chosen) ? chosen : piperModel;
  };
  // IMPEX's own voice (ADR-0039): Kokoro with a blended original voice, when installed in data/kokoro; else Piper.
  const kokoroPy = path.join(config.dataDir, "kokoro", "venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  const kokoroScript = path.join(config.dataDir, "kokoro", "speak.py");
  const kokoroOn = fs.existsSync(kokoroPy) && fs.existsSync(kokoroScript);
  const kokoroPort = Number(process.env.IMPEX_KOKORO_PORT) || 7790;
  if (kokoroOn && !overrides.pcExec && process.env.NODE_ENV !== "test") {
    void import("node:child_process").then(({ spawn }) => {
      const child = spawn(kokoroPy, [kokoroScript, "--serve", String(kokoroPort)], { windowsHide: true, stdio: "ignore" });
      child.on("error", () => {});
      process.once("exit", () => child.kill());
    });
  }
  const kokoro = kokoroOn ? { exe: kokoroPy, pre: [kokoroScript], model: "blend", serveUrl: `http://127.0.0.1:${kokoroPort}/` } : undefined;
  const piper = !config.voice.enabled || overrides.fetch ? undefined : kokoro ?? (fs.existsSync(piperExe) && fs.existsSync(piperModel) ? { exe: piperExe, model: voiceFile } : undefined);
  const cloudflareVoiceKey = config.freeProviders.find((p) => p.id === "cloudflare")?.apiKey;
  // Answers and alerts made with his private business data are not spoken by an online voice whose terms are unknown (E-1481), and
  // a quote of one keeps the mark (E-1498). Those from before this start are read from the conversations and the inbox; what a task
  // asked him to approve stands there as the call it was about.
  const privateWords = createPrivateWords(() => [
    ...sessions.list(60).flatMap(({ id }) => {
      const said = sincePrivate(sessions.load(id)?.messages ?? []);
      const asked = (tool: string, input: unknown): string[] => {
        const risk = tools.get(tool)?.risk ?? "consequential";
        return risk === "read_only" ? [] : [approvalQuestion({ tool, input, risk, reason: "" }).slice(0, 4000)];
      };
      return said.flatMap((m) => (m.role !== "assistant" ? [] : [...(m.text ? [m.text] : []), ...(m.toolCalls ?? []).flatMap((c) => asked(c.name, c.input))]));
    }),
    ...inbox.after(0, 200).flatMap((i) => (i.private ? [`${i.title ?? ""}\n${i.text}`] : [])),
  ], () => [
    ...goals.list().flatMap((g) => (g.private ? [g.title, g.needs ?? "", g.notes ?? ""] : [])),
    ...schedule.list().flatMap((j) => (j.private ? [j.message ?? j.objective] : [])),
    ...lists.all().flatMap((i) => (i.private ? [i.text] : [])),
    ...meetingStore.read().flatMap((n) => (n.private ? [n.title, n.summary ?? "", ...[...n.decisions, ...n.actions].map((x) => x.text)] : [])),
    ...records.entries().flatMap((e) => (e.private ? [[e.text, e.who, e.note].filter(Boolean).join(" ")] : [])),
    ...cards.cards().flatMap((c) => (c.private ? [`${c.front} ${c.back}`] : [])),
  ]);
  const speaksPrivate = (text: string): boolean => {
    if (settings.get().privateRouting === "off") return false;
    try { return privateWords.has(text); } catch { return true; } // the conversations could not be read: keep it here
  };
  const voice = createVoice({
    isPrivate: speaksPrivate,
    ...(piper ? { piper } : {}),
    ...(piper && piper === kokoro && fs.existsSync(piperExe) && fs.existsSync(piperModel) ? { spare: { exe: piperExe, model: voiceFile } } : {}),
    ...(config.voice.enabled && config.secrets.groqApiKey ? { groqApiKey: config.secrets.groqApiKey } : {}),
    ...(config.voice.enabled && config.secrets.elevenLabsApiKey && paidAllowed("elevenlabs") ? { elevenLabsApiKey: config.secrets.elevenLabsApiKey } : {}),
    ...(config.voice.enabled && config.voice.localStt ? { localStt: config.voice.localStt } : {}),
    // Free Cloudflare voice for spoken replies (ADR-0176): only with the key and account the models already use.
    ...(config.voice.enabled && cloudflareVoiceKey && config.cloudflareAccountId ? { cloudflare: { accountId: config.cloudflareAccountId, apiToken: cloudflareVoiceKey } } : {}),
    ...(config.voice.elevenLabsVoiceId ? { elevenLabsVoiceId: config.voice.elevenLabsVoiceId } : {}),
    sttModel: config.voice.sttModel, ttsModel: config.voice.ttsModel, ttsVoice: config.voice.ttsVoice, logger,
    ...(overrides.fetch ? { fetch: overrides.fetch } : {}),
  });

  const tasksFile = path.join(config.dataDir, "tasks.jsonl");
  const sessions = createSessionStore(path.join(config.dataDir, "sessions"), now, (detail) => logger.warn("session_damaged", { detail }));
  const records = createRecords(path.join(config.dataDir, "records.json"), now, (detail) => logger.warn("records_damaged", { detail }));
  const cards = createCards(path.join(config.dataDir, "flashcards.json"), (detail) => logger.warn("flashcards_damaged", { detail }));
  const meetingStore = createMeetings(path.join(config.dataDir, "meetings.json"), (detail) => logger.warn("meetings_damaged", { detail }));
  const lists = reloading(path.join(config.dataDir, "lists.json"), () => createLists(path.join(config.dataDir, "lists.json")));
  /** E-93: the conversation, or the task it runs in, already holds Michael's private business data, so private notes may be shown in it. */
  function sessionHoldsPrivate(id?: string): boolean {
    try { return taskHoldsPrivate() || Boolean(id && sessions.load(id)?.messages.some((m) => m.privateData === true)); } catch { return false; }
  }
  const talk = createTalk({ dir: path.join(config.dataDir, "sessions"), forgotten: path.join(config.dataDir, "forgotten-talk.json"), now, zone: () => localZone(), warn: (detail) => logger.warn("forgotten_talk", { detail }) });
  talk.warm();
  /** Context is a bonus: a request never fails over it. */
  const orNothing = (read: () => string): string => {
    try { return read(); } catch (e) { logger.warn("earlier_talk_failed", { detail: e instanceof Error ? e.name : "unknown" }); return ""; }
  };
  // The three stores the sync shares between PC and server reload when their file changes (ADR-0037).
  const memory = reloading(path.join(config.dataDir, "memory.json"), () => createMemoryStore(path.join(config.dataDir, "memory.json"), now));
  // How Michael likes to be answered, read from his own messages (ADR-0135); saved as preference notes in memory.json.
  const learner = createPreferenceLearner({ memory: () => memory, file: path.join(config.dataDir, "learning.json"), mode: () => config.memoryLearning, now, who: config.ownerName });
  const skills = reloading(path.join(config.dataDir, "skills.json"), () => createSkillStore(path.join(config.dataDir, "skills.json"), now));
  const contacts = reloading(path.join(config.dataDir, "contacts.json"), () => createContactStore(path.join(config.dataDir, "contacts.json"), now));
  const people = reloading(path.join(config.dataDir, "people.json"), () => createPeople(path.join(config.dataDir, "people.json"), contacts));
  const knowledge = reloading(path.join(config.dataDir, "knowledge.json"), () => createKnowledgeStore(path.join(config.dataDir, "knowledge.json"), now, (detail) => logger.warn("knowledge_file", { detail })));
  const videos = videoLearning({ now });
  // What a note is worth after it was used is read from what the task did (ADR-0511).
  const shared = sharedKnowledge(knowledge, now);
  const practice = createPractice({ store: knowledge, canResearch: () => tools.get("web_search") !== undefined, log: (event, data) => logger.info(event, data) });
  const proposals = createProposalStore(path.join(config.dataDir, "skill-proposals.json"), now);
  // The starter lessons and the built-in skills come with self-improvement (ADR-0021, ADR-0025).
  const insights = reloading(path.join(config.dataDir, "insights.json"), () => createInsightStore(path.join(config.dataDir, "insights.json"), now, { seed: config.selfImprove }));
  if (config.selfImprove) seedSkills(skills);
  // PC control (ADR-0018): the whole desktop on Windows; on the Linux server (IMPEX_PC_CONTROL=on or
  // IMPEX_SERVER_CONTROL=on) and on a Mac (ADR-0445) everything that works headless (commands, files, code, self-edit), in bash.
  const platform = overrides.platform ?? process.platform;
  const pcOn = config.pcControl && platform === "win32";
  const codex = pcOn && !overrides.opinionSource ? codexCommand() : [];
  const opinionSource: OpinionSource | undefined = overrides.opinionSource ?? (codex.length ? new CodexAgent("gpt", { command: codex, sandbox: "read-only", textOnly: true }) : undefined);
  const serverOn = platform === "linux" && (config.pcControl || process.env.IMPEX_SERVER_CONTROL === "on");
  const macOn = platform === "darwin" && config.pcControl;
  const hostOn = pcOn || serverOn || macOn;
  const onServerHere = Boolean(process.env.IMPEX_PUBLIC_URL?.trim());
  // Computer control on the server (ADR-0091, ADR-0408): every process IMPEX starts is fenced by the kernel from its rules,
  // keys and state, and its own tools refuse those paths. Where it cannot be proven the server starts no program at all (E-2046),
  // and the Business OS refuses to run beside control. A Linux desktop, where he works in the same home folder, has none.
  const ownRoot = overrides.selfRoot ?? path.resolve(import.meta.dirname, "..");
  const folders = { root: ownRoot, home: os.homedir(), dataDir: path.resolve(config.dataDir), workspace: path.resolve("workspace") };
  let tried = overrides.fence ?? undefined;
  if (overrides.fence === undefined && serverOn && process.platform === "linux" && (process.env.IMPEX_BUSINESS_OS === "on" || process.env.IMPEX_SERVER_CONTROL === "on" || onServerHere)) {
    tried = linuxFence(folders);
    if (!("error" in tried)) logger.info("fence_on", {});
  }
  const noFence = tried && "error" in tried ? tried.error : undefined;
  if (noFence !== undefined) logger.warn("fence_unavailable", { detail: noFence });
  const fence = tried && !("error" in tried) ? tried : undefined;
  const shut = noFence !== undefined && serverOn && (process.env.IMPEX_SERVER_CONTROL === "on" || onServerHere);
  setFence(fence, shut ? noFence : undefined);
  // The in-process tools also check the file they actually opened, so a link swapped after the path check leads nowhere (E-11).
  setOpenCheck(fence || shut ? (real, write) => hiddenPath(real, folders, write) : undefined);
  const guard = fence || shut ? (name: string, input: unknown, risk: Risk): string | undefined =>
    name === "pc_do" && process.env.IMPEX_BUSINESS_OS === "on" && currentTaskOrigin()?.unattended
      ? "Michael's PC is not fenced from his business rules, so only a task he started himself may be sent there."
      : hiddenInput(input, folders, risk) : undefined;
  // Where work runs (ADR-0097): Michael's computer (computer use) or the always-on cloud server, from measured specs and
  // his setting. The setting is enforced before every tool call, whoever asks; "both" refuses nothing.
  const executionMode = (): ExecutionMode => settings.get().executionMode ?? "both";
  const linkedServer = onServerHere ? undefined : syncTarget();
  let cloudRunner = overrides.cloudRunner;
  if (!cloudRunner && linkedServer) {
    try { cloudRunner = sshCloudRunner(linkedServer); } catch (e) { logger.warn("cloud_link_unusable", { detail: (e as Error).message }); }
  }
  const pcLinkToken = onServerHere ? process.env.IMPEX_PC_TOKEN?.trim() : undefined;
  // The one exception to $0 (ADR-0401): Claude Opus 5.6 and Sonnet 5.6 on the key of his organization. Only the task loop may
  // ask for them; the router never sees them. A PC keeps a second copy of the count outside the project; the server may
  // write only in its data folder. The key lies locked in both: on the PC by Windows, elsewhere and on the way between them by
  // the password both have (the PC's API token).
  const linkOfKey = linkLock(pcLinkToken ?? config.secrets.apiToken ?? path.resolve(config.dataDir));
  const claudeSeal = overrides.claudeSeal === undefined ? windowsSealer() : overrides.claudeSeal;
  const claude = createPaidClaude({
    lock: claudeSeal ? accountLock(claudeSeal) : linkOfKey, link: linkOfKey,
    dataDir: config.dataDir, role: linkedServer ? "pc" : "server", linked: Boolean(linkedServer || pcLinkToken),
    ...(onServerHere ? {} : { copyDir: process.env.IMPEX_LOCK_DIR?.trim() || path.join(os.homedir(), ".impex") }),
    usage, logger, now, ...(overrides.fetch ? { fetch: overrides.fetch } : {}), taskUsd: config.limits.maxCostUsd,
    tell: (text) => void notifier.notify(text, { title: "IMPEX: Claude", kind: "alert", category: "problem" }).catch(() => {}),
  });
  let hereSeen: { m: Machine; at: number } | undefined;
  const machines = overrides.machines ?? new Machines({
    here: () => {
      if (!hereSeen || now() - hereSeen.at > 30_000) hereSeen = { m: detectMachine({ dataDir: config.dataDir, pcControl: config.pcControl, ownComputer: registry.has("modelhost") }), at: now() };
      return hereSeen.m;
    },
    ...(cloudRunner ? { probeOther: probeCloud(cloudRunner) }
      : pcLinkToken ? { probeOther: probePc({ token: pcLinkToken, port: BRIDGE_PORT, fetch: toPc }) } : {}),
  });
  const herePlace = machines.place();
  const handoff = herePlace === "computer" ? (cloudRunner ? "cloud_do" as const : undefined) : (process.env.IMPEX_PC_TOKEN?.trim() ? "pc_do" as const : undefined);
  const halt = createHalt(path.join(config.dataDir, "halt.json"), now, (detail) => logger.warn("halt_file_problem", { detail }));
  // His no-guardrails setting (ADR-0478), for both of his computers: a change here is carried to the other one.
  const guardrails = createGuardrails({
    settings, now, changed: (off) => logger.warn("guardrails_changed", { off }),
    tell: (text) => void notifier.notify(text, { title: "IMPEX: guardrails", kind: "alert", urgent: true }).catch(() => {}),
    ...(cloudRunner ? { other: { name: "server", send: async (off: boolean) => {
      const said = JSON.parse((await cloudRunner!("guardrails", JSON.stringify({ off }), { timeoutMs: 30_000 })).trim().split("\n").pop() ?? "{}") as { ok?: boolean; error?: string };
      if (said.ok !== true) throw new Error(said.error ?? "no answer");
    } } } : pcLinkToken ? { other: { name: "PC", send: async (off: boolean) => {
      const r = await toPc(`http://127.0.0.1:${BRIDGE_PORT}/v1/settings`, { method: "POST", headers: { authorization: `Bearer ${pcLinkToken}`, "content-type": "application/json" }, body: JSON.stringify({ guardrails: off ? "off" : "on", relayed: true }), signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
    } } } : {}),
  });
  // The owner's safeword (ADR-0404): heard only by the code of his own chats, never by a model or a tool.
  const safeword = createSafeword({
    dataDir: config.dataDir, now, zone: localZone, home: !onServerHere,
    warn: (detail) => logger.warn("safeword", { detail }),
    other: onServerHere ? (pcLinkToken ? "pc" : undefined) : linkedServer ? "server" : undefined,
    guardrails,
    level: () => (autonomy() === "full" ? LEVEL_FULL : undefined),
    beside: besideAnother(config.dataDir),
    // Not to the chat where he reads the answer anyway.
    alert: (text, not) => void notifier.notify(text, { title: "IMPEX: your safeword", kind: "alert", urgent: true, ...(not === "imessage" ? { skipChannels: ["photon"] } : {}) }).catch(() => {}),
    forget: (word, since) => {
      const work = (async () => {
        const r = await sweepWord({ dir: config.dataDir, word, ...(since ? { since } : {}), warn: (detail) => logger.warn("safeword_cleaning", { detail }) });
        // The backups hold what stood there before, and one of them put back would bring it again (ADR-0419).
        const copies = r.common ? { cleaned: 0, removed: 0, left: 0 } : await cleanBackups({ dataDir: config.dataDir, dir: config.backups.dir, clean: withoutWord(word), ...(since ? { since } : {}) });
        const n = (k: number, what: string) => `${k} ${what}${k === 1 ? "" : "s"}`, where = [r.places ? n(r.places, "place") : "", copies.cleaned ? n(copies.cleaned, "backup") : ""].filter(Boolean).join(" and ");
        if (where || copies.removed || copies.left) {
          logger.info("safeword_cleaned", { places: r.places, files: r.files, left: r.common, backups: copies.cleaned, backupsRemoved: copies.removed, backupsLeft: copies.left });
          const text = r.common
            ? `Your safeword stands ${r.places} times in what I have saved, so it is a word you use. I left those texts as they are. A rarer word is safer: say "change my safeword".`
            : [
              where ? `Your safeword stood in what I had saved before (chats, notes, logs), and I took it out of ${where}.` : "",
              copies.left ? `${where ? "It" : "Your safeword"} may still be in ${n(copies.left, "backup")} that I could not read or write anew just now. I try again the next time you say it.` : "",
              copies.removed ? `I also found ${n(copies.removed, "damaged backup")} that could not be put back any more, and deleted ${copies.removed === 1 ? "it" : "them"}, because your safeword may be in there.` : "",
              "What your phone and other apps keep of those messages is out of my reach: delete them there, or change your safeword.",
            ].filter(Boolean).join(" ");
          if (!since || r.common) void notifier.notify(text, { title: "IMPEX: your safeword", kind: "message" }).catch(() => {}); // a later look: the log is enough
        }
        if (copies.left) throw new Error(`${n(copies.left, "backup")} could not be written anew`); // so it is not marked as done
      })();
      background(work, "safeword_cleaning");
      return work;
    },
  });
  hideWord = safeword.hide;
  const placed = (name: string, input: unknown, risk: Risk): string | undefined => {
    // The emergency stop is enforced here, at the tool boundary, whoever asks and whatever the model was told (ADR-0200).
    if (risk !== "read_only") { const stopped = halt.refusal("tool"); if (stopped) return stopped; }
    const t = tools.get(name);
    return placementRefusal({ name, group: t?.group, runsOnHost: t?.runsOnHost }, executionMode(), herePlace, handoff) ?? guard?.(name, input, risk);
  };
  // What no program IMPEX starts may change (ADR-0281, ADR-0408): its safety code, and what it keeps for itself in its data folder.
  const protect: ProtectedOptions = { selfRoot: ownRoot, dataDir: path.resolve(config.dataDir), linked: onServerHere, keep: (file, was) => keepOwn(file, was) };
  const forgetDoor = knowOwnDoor({ port: config.apiPort, names: allowedHosts({ configured: config.web.hosts, tunnel: false, machine: os.hostname() }).names });
  let toldOfChange = -Infinity;
  onLateChange(protect.dataDir!, (changes) => {
    logger.warn("own_files_changed", { files: [...new Set(changes.map((c) => `${c.name} (${c.how})`))].slice(0, 20) });
    const note = ownChangeNote(changes, "A program I had started");
    if (!note || now() - toldOfChange < 10 * 60_000) return; // a program that goes on is told once
    toldOfChange = now();
    void notifier.notify(note, { title: "A program changed IMPEX's own files", kind: "alert", urgent: true }).catch(() => {});
  });
  const baseShell = overrides.pcExec ?? hostExec(platform);
  // On the server and on a Mac IMPEX's own code changes only through edit_code and self_check, never a shell edit (as server_shell).
  const hostShell: PcExec = serverOn || macOn
    ? (script, o) => (editsOwnCode(script) ? Promise.reject(new Error(OWN_CODE_REFUSAL)) : baseShell(script, o))
    : baseShell;
  // Self-written tools run code on this computer, so they need both switches (ADR-0019).
  const customTools = config.selfImprove && (config.pcControl || serverOn)
    ? createCustomTools({ dir: path.join(config.dataDir, "tools"), cwd: path.resolve("workspace"), now, runner: guardedRunner(protect, overrides.scriptRunner ?? runScript) })
    : undefined;
  // Adapters built for a capability no tool has (ADR-0251): reviewed, sandbox-tested, registered restricted. Same two switches as self-written tools.
  const adapterStore = customTools ? createAdapterStore({ dir: path.join(config.dataDir, "adapters"), now, warn: (detail) => logger.warn("adapter_store", { detail }) }) : undefined;
  const reflecting = new Set<Promise<void>>();
  const schedule = createSchedule(path.join(config.dataDir, "schedule.json"), now, (detail) => logger.warn("schedule_file_problem", { detail }));
  const goals = createGoalStore(path.join(config.dataDir, "goals.json"), now, (detail) => logger.warn("goals_file_problem", { detail }));
  goalsRef = goals;
  const workflows = new WorkflowStore(config.dataDir);
  workflows.ensureScheduled(schedule, now());
  // One schedule, on the always-on server (2026-11-26): the PC reaches it over the sync SSH link.
  const folderPlaces = { selfRoot: ownRoot, dataDir: path.resolve(config.dataDir) };
  const cameHere = () => cameFrom(inbox.after(0, 200));
  const schedules: ScheduleService = (() => {
    const t = process.env.IMPEX_PUBLIC_URL?.trim() || process.env.IMPEX_SCHEDULE_ON_SERVER === "off" ? undefined : syncTarget();
    if (!t) return localScheduleService(schedule, cameHere, folderPlaces);
    return remoteScheduleService({
      local: schedule, send: sshTransport(t), logger, now, places: folderPlaces,
      keepLocal: (j) => j.mail !== undefined || j.check !== undefined || workflows.list().some((w) => w.scheduleId === j.id), // workflows are this PC's (data/workflows.json)
    });
  })();
  const vault = createSecretVault(path.join(config.dataDir, "vault.json"), { seal: overrides.vaultSeal ?? windowsSealer() ?? serverKeySealer() });
  // "Remember this device" (opt-in): the vault opens by itself with the key sealed to this Windows account, before any connection starts.
  try {
    const opened = vault.unlockRemembered();
    if (opened !== undefined) logger.info("vault_unlocked_by_device", { secrets: opened });
  } catch (e) {
    logger.warn("vault_unlock_by_device_failed", { detail: e instanceof Error ? e.message : String(e) });
  }
  // Michael's Gmail accounts (ADR-0085): the main one is whichever client the email tools use now.
  let mailPrimary: GmailClient | undefined = legacyGmail;
  const mailAccounts = createMailAccounts({ vault, primary: () => mailPrimary,
    onSignIn: (label, outcome) => (outcome.ok ? accounts?.worked(`gmail:${label}`) : accounts?.failed(`gmail:${label}`, outcome.error)) });
  /** A file of its own source is kept as it was. `was`: what it held, when a command has changed it already. */
  function keepOwn(file: string, was?: Buffer | null): void {
    if (!journal) return;
    if (was === undefined && journal.pending().length === 0) {
      try {
        checkpoint(selfRoot, "before a self-change", now);
      } catch (e) {
        logger.warn("checkpoint_failed", { detail: e instanceof Error ? e.message : String(e) });
      }
    }
    journal.before(file, was);
  }
  const hands = createHands();
  const pc = hostOn
    ? pcTools({ hands, workspace: path.resolve("workspace"), shotsDir: path.join(config.dataDir, "screenshots"), canSee: () => router.canSee(), platform, exec: hostShell, selfRoot: ownRoot, dataDir: config.dataDir, linked: onServerHere, keep: keepOwn })
    : [];
  // Software engineering (ADR-0029): the code tools work on any project; with self-improvement on, or with his full access
  // open (ADR-0404), they may also change IMPEX's own source, every changed file journalled first so it can be put back.
  const selfRoot = ownRoot;
  // IMPEX's own folders are never "where others' text lands", whatever their parents are called (E-326).
  setOwnPlaces([selfRoot, path.resolve("workspace")]);
  keepCarriersIn(path.join(config.dataDir, "outside-text.json")); // what a task wrote after reading outside text (E-1290)
  keepPrivateFilesIn(path.join(config.dataDir, "private-files.json"), path.resolve("workspace")); // what a task that held private data wrote (E-93)
  // The installed app gets its code from releases (ADR-0412): what IMPEX changed there would be gone with the next one.
  const journal = hostOn && !installedAt(selfRoot) ? createJournal(selfRoot, path.join(config.dataDir, "self-backups"), now) : undefined;
  const approved = journal ? createApproved(selfRoot) : undefined; // ADR-0404
  let restarter: Restarter | undefined;
  const code = hostOn
    ? codeTools({
        workspace: path.resolve("workspace"), selfRoot, dataDir: config.dataDir, linked: onServerHere, platform, exec: hostShell,
        ...(overrides.git ? { git: overrides.git } : {}),
        onBeforeWrite: (file) => {
          if (installedAt(selfRoot)) throw new Error("This is the downloaded IMPEX app: its code comes from its releases and is not changed here.");
          if (!config.selfImprove && !fullAccessOpen()) throw new Error("Changing IMPEX's own code is switched off. IMPEX_SELF_IMPROVE=on in .env turns it on.");
          const name = path.relative(selfRoot, file).split(path.sep).join("/");
          // His yes is for this change, not for what something else wrote into the file before it.
          if (approved?.changed().includes(name)) throw new Error(`${name} was changed on the disk by something else, and Michael was not asked about that. Tell him; self_undo puts it back.`);
          keepOwn(file);
        },
        onWritten: (file) => approved?.accept([file]),
        keep: keepOwn,
      })
    : [];
  // Background processes (dev servers, watchers) belong to the conversation that started them (ADR-0095).
  const processes = createProcessManager({ platform, protect, maxLifetimeMs: Math.max(1, Number(process.env.IMPEX_PROCESS_MAX_MIN) || 120) * 60_000 });
  if (hostOn) code.push(...processTools(processes));
  // The tools to check, restart and undo: with self-improvement on, or from the moment he has a safeword.
  let selfOn = Boolean(journal) && (config.selfImprove || safeword.isSet());
  const selfWaits: Array<Parameters<App["onSelf"]>[0]> = [];
  const selfEdit = journal
    ? selfTools({ root: selfRoot, journal, platform, restarter: () => restarter, ...(approved ? { approved } : {}), open: fullAccessOpen,
        tell: (text) => void notifier.notify(text, { title: "IMPEX: my own program", kind: "alert", urgent: true }).catch(() => {}), run: guardedRunner(protect, overrides.selfRun ?? ((file, args, o) => runProcess(file, args, o))), ...(overrides.selfBoot ? { boot: overrides.selfBoot } : {}) })
    : [];
  // Reversible tools that run without asking (until the task reads untrusted text). Consequential tools
  // always ask, whatever is listed here (governor).
  const grants: ReadonlySet<string> = new Set<string>(
    [
      "create_artifact", "workspace_deliver", "make_shortcut",
      ...MEMORY_TOOL_NAMES, ...SCHEDULE_GRANTED, ...GOALS_GRANTED, ...CONNECTIONS_GRANTED, ...OBSERVE_GRANTED, ...MODELS_GRANTED, ...DASHBOARD_GRANTED, NOTIFY_TOOL, "learn_lesson", "forget_lesson",
      "generate_image", "spotify", "ask_chatgpt", SECOND_OPINION_TOOL, "github_search", "github_read", "install_repo", "download_file", "ask_michael", "list_add", "list_done", "list_show", "list_clear", ...STUDY_TOOLS, "pc_do", "server_shell", ...(pcOn ? PC_GRANTED : []), ...(hostOn ? CODE_GRANTED : []), ...(hostOn ? SELF_GRANTED : []), ...config.grants.add,
    ].filter((t) => !config.grants.remove.includes(t)),
  );
  const scans = createScans((req) => router.complete(req)); // scanned pages and photos of paper (E-2226)
  const sentLedger = createSentLedger(path.join(config.dataDir, "email-sent.json"), now, (detail) => logger.warn("sent_ledger_damaged", { detail }));
  const laterSends = {
    same: (m: LaterMail) => { const j = schedule.list().find((x) => x.mail?.address === m.address && isDeepStrictEqual(x.mail.mail, m.mail)); return j && { id: j.id, at: Date.parse(j.nextRunAt) }; },
    add: (at: number, m: LaterMail) => schedule.add({ objective: laterLabel(m), message: laterLabel(m), mail: m, at, repeat: "none" }),
    ...(schedules.remote ? { note: "It goes out from this computer, which must be on then; up to 12 hours late it still goes, after that I ask him." } : {}),
  };
  const sendLater = async (m: LaterMail, o: LaterRun) => {
    const call = { tool: "email_send", input: { account: m.address, ...m.mail }, risk: "consequential" as const };
    const r = await deliverLater(m, { accounts: mailAccounts, ledger: sentLedger, now, held: () => { const h = gate.check(call); return h?.his ? `It is held, because ${h.his}.` : h?.text; } }, o);
    if (r?.state !== "sent") return r;
    gate.ran?.(call, true);
    const at = new Date(now()).toISOString(); // no model and no task sent it, so it is written down here (E-2300)
    appendTask(tasksFile, { id: randomUUID(), sessionId: "schedule", objective: laterLabel(m), status: "done", startedAt: at, endedAt: at, modelCalls: 0, tokens: { input: 0, output: 0 }, costUsd: 0, unattended: "schedule",
      steps: [{ tool: "email_send", input: { to: m.mail.to, ...(m.mail.cc ? { cc: m.mail.cc } : {}), subject: m.mail.subject }, ok: true, output: "Sent at its time.", latencyMs: 0, risk: "consequential" }] }, (t) => logger.redact(t));
    try { recordEmail(contacts, [m.mail.to, m.mail.cc].filter(Boolean).join(", "), m.mail.subject, config.email.address, false); } catch (e) { logger.warn("contact_record_failed", { detail: e instanceof Error ? e.message : String(e) }); }
    return r;
  };
  // Who waits for an answer, by mail (E-2230): its morning look is off until he switches it on.
  const morningLook = () => schedule.list().find((j) => j.check?.kind === "followups" && !j.check.thread);
  const followUpOptions: FollowUpOptions = {
    accounts: mailAccounts, now,
    store: createFollowUpStore(path.join(config.dataDir, "followups.json"), now, (detail) => logger.warn("followups_damaged", { detail })),
    nameFor: (email) => contacts.resolve(email)?.name,
    own: () => [...config.email.owner, ...(config.email.address ? [config.email.address] : []), ...mailAccounts.list().flatMap((a) => (a.address ? [a.address] : []))],
    muted: (from) => Boolean(mutes.muted(from)),
    jobs: {
      morning(hour) {
        const cron = `0 ${hour} * * 1-5`, on = morningLook();
        if (on?.cron === cron) return { at: Date.parse(on.nextRunAt), already: true };
        if (on) schedule.cancel(on.id);
        const at = nextCron(cron, now());
        schedule.add({ objective: MORNING_LOOK, message: MORNING_LOOK, check: { kind: "followups" }, at, repeat: "none", cron, private: true });
        return { at, already: false };
      },
      stopMorning() { const on = morningLook(); return on !== undefined && schedule.cancel(on.id); },
      again: (at, w) => void schedule.add({ objective: w.words, message: w.words, check: w.check, at, repeat: "none", private: true }),
      forget(thread, account) { for (const j of schedule.list()) if (j.check?.kind === "followups" && j.check.thread?.id === thread && j.check.thread.account === account) schedule.cancel(j.id); },
      ...(schedules.remote ? { note: "This computer does it, so it must be on then." } : {}),
    },
  };
  const followUps = createFollowUps(followUpOptions);
  // What is known before a meeting (ADR-0435), and the same by itself before each one: off until he asks for it.
  const prepOptions: PrepOptions = {
    now, contacts,
    meetings: () => tools.get("google_calendar_events") && activeGoogleClient
      ? async (from, to, signal) => (await googleEvents(calendarApi((s) => activeGoogleClient!.token(s), overrides.fetch), from, to, signal)).map((e) => fromGoogle(e, localZone()))
      : config.calendarIcs ? async (from, to, signal) => (await icsSource(config.calendarIcs!, overrides.fetch)(from, to, signal)).events.map(fromFeed) : undefined,
    get talks() { return mailAccounts.list().length ? followUps.withPerson : undefined; },
    todos: () => lists.entries().filter((e) => !e.item.done).map(({ list, item }) => ({ text: item.text, list, ...(item.due ? { due: item.due } : {}) })),
    async past(words, signal) {
      const tool = tools.get("recall_past");
      if (!tool) return [];
      const out = await tool.run({ query: words, max_results: 6 }, { signal, now, fetch: overrides.fetch ?? globalThis.fetch });
      return (typeof out === "string" ? out : out.text).split("\n").filter((l) => /^(?:- )?\S/.test(l) && !/\b(?:prep|brief)\w* me\b|^Nothing in past/i.test(l)).map((l) => l.replace(/^- /, ""));
    },
    about(c) {
      const p = people.read(), today = dayAt(now(), localZone()), t = p.touch.find((x) => x.ref === c.id);
      return [...notesWith(meetingStore, lists, c, now(), config.ownerName), ...comingUp(p.dates.filter((d) => d.ref === c.id), today, 21).map((x) => dateLine(x.date, x.on, today)), ...(t?.last && (!c.lastContact || t.last.at > Date.parse(c.lastContact.at)) ? [`Last in touch: ${sayDue({ day: dayAt(t.last.at, localZone()) }, now(), localZone())} (${t.last.how})`] : [])];
    },
  };
  const prep = createMeetingPrep(prepOptions);
  const briefJob = () => schedule.list().find((j) => j.check?.kind === "meetings");
  const briefJobs = {
    on(minutes: number) {
      this.off();
      schedule.add({ objective: MEETING_BRIEFS, message: MEETING_BRIEFS, check: { kind: "meetings", minutes }, at: now() + 60_000, repeat: "none", everyMs: LOOK_MINUTES * 60_000, private: true });
    },
    off() { const on = briefJob(); return on !== undefined && schedule.cancel(on.id); },
    ...(schedules.remote ? { note: "This computer does it, so it must be on then." } : {}),
  };
  // Bills, renewals, appointments and deliveries out of the automated mail (E-2324): read when he asks, and once a day while he wants reminders.
  const billOptions: BillOptions = {
    file: path.join(config.dataDir, "obligations.json"), accounts: mailAccounts, now, own: followUpOptions.own!, muted: (from) => Boolean(mutes.muted(from)),
    warn: (detail) => logger.warn("obligations_damaged", { detail }),
    async onCalendar(day, signal) { const from = momentOn(day, 0, localZone()); return (await prepOptions.meetings()?.(from, from + 86_400_000, signal) ?? []).map((m) => ({ title: m.title, minute: m.allDay ? -1 : minuteOf(m.start, localZone()) })); },
  };
  const bills = createBills(billOptions);
  const billJob = () => schedule.list().find((j) => j.check?.kind === "bills");
  const billJobs = {
    on(days: number, hour: number) {
      this.off();
      const cron = `0 ${hour} * * *`, at = nextCron(cron, now());
      schedule.add({ objective: BILL_REMINDERS, message: BILL_REMINDERS, check: { kind: "bills", days }, at, repeat: "none", cron, private: true });
      return at;
    },
    off() { const on = billJob(); return on !== undefined && schedule.cancel(on.id); },
    ...(schedules.remote ? { note: "This computer does it, so it must be on then." } : {}),
  };
  const lookFor: App["lookFor"] = (c, signal) => {
    if (c.kind === "meetings") return meetings.check(c, signal);
    if (!mailAccounts.list().length) throw new Error("No Gmail account is connected.");
    return c.kind === "bills" ? bills.check(c, signal) : followUps.check(c, signal);
  };
  /** The scheduled look: the meetings that are near and that he was not told of. */
  const meetings = {
    async check(c: MeetingCheck, signal: AbortSignal): Promise<{ text: string; said(): void } | undefined> {
      const mark = (m: Meeting) => ({ key: `meeting/${m.id ?? m.title}`, last: new Date(m.start).toISOString() });
      const news = (await prep.soon(c.minutes, signal)).filter((m) => { const k = mark(m); return !followUpOptions.store.told(k.key, k.last); }).slice(0, 3); // the rest at the next look
      if (!news.length) return undefined;
      const parts: string[] = [];
      for (const m of news) parts.push(await prep.brief(m, signal, false));
      return { text: `Your next meeting${news.length > 1 ? "s" : ""}:\n${parts.join("\n\n---\n\n")}`, said: () => followUpOptions.store.tell(news.map(mark)) };
    },
  };
  // How he writes mails himself (ADR-0440): learned from what he sent, and his own rules.
  const styleStore = createWritingStyle(path.join(config.dataDir, "writing-style.json"), (detail) => logger.warn("writing_style_damaged", { detail }));
  const writingStyle = createWritingStyleDesk({ store: styleStore, accounts: mailAccounts, now, warn: (detail) => logger.warn("writing_style_failed", { detail }) });
  const placesStore = createPlaces(path.join(config.dataDir, "places.json"), (detail) => logger.warn("places_damaged", { detail })); // when he has to leave (ADR-0441)
  const mapDesk = new MapDesk({ fetch: (...a) => fetch(...a) }); // one for every tool, so that all questions to the free map wait in one line
  const styleFor = (request: string, sessionId?: string) => orNothing(() => (tools.get("email_draft") ? writingStyle.note(request, { private: sessionHoldsPrivate(sessionId) }) : ""));
  // Set once the account list exists (below): until then a Google call is not recorded.
  let accounts: Accounts | undefined;
  let goOn: GoOn | undefined;
  function googleTools(client: GmailClient, access: { gmail: boolean; driveRead: boolean; driveFile: boolean; calendar: boolean; youtube?: boolean; youtubeManage?: boolean } = { gmail: true, driveRead: true, driveFile: true, calendar: true }) {
    // His YouTube account, only with the permission he gave for it (ADR-0514). What its calls say about the sign-in is kept for the account list.
    const youtube = access.youtube ? youtubeTools({ token: (signal, refused) => client.token(signal, refused), manage: access.youtubeManage === true, ...(overrides.fetch ? { fetch: overrides.fetch } : {}) })
      .map((t) => ({ ...t, run: async (i: unknown, ctx: Parameters<typeof t.run>[1]) => { try { return await t.run(i, ctx); } catch (e) { if (!(e instanceof NotAttempted)) accounts?.failed("google", e instanceof Error ? e.message : String(e)); throw e; } } })) : []; // "no playlist of that name" is no word about the sign-in (E-2861)
    // Everyone IMPEX emails becomes a contact, with the last contact recorded (ADR-0077).
    // Sent emails are remembered (hashes only) so no later task, retry or restart sends the same one again (audit P8).
    const mail = access.gmail ? emailTools(mailAccounts, { ledger: sentLedger, later: laterSends, scans, style: writingStyle, saveIn: path.resolve("workspace", "downloads"), own: config.email.owner,
      keepOut: () => { const id = currentTaskOrigin()?.job; return id !== undefined && byEmail.holds(schedule.list().find((j) => j.id === id)); }, ...(config.email.address ? { selfAddress: config.email.address } : {}) }).map((t) => t.name !== "email_send" ? t : {
      ...t,
      run: async (i: { to: string; cc?: string; subject: string; at?: string }, ctx: Parameters<typeof t.run>[1]) => {
        const out = await t.run(i, ctx);
        if (i.at && !isNow(i.at)) return out; // he has not written to them yet
        try { recordEmail(contacts, [i.to, i.cc].filter(Boolean).join(", "), i.subject, config.email.address, ctx.tainted === true); } catch (e) { logger.warn("contact_record_failed", { detail: e instanceof Error ? e.message : String(e) }); }
        return out;
      },
    }) : [];
    const drive = driveTools((signal) => client.token(signal), { backupFile: path.join(config.dataDir, "vault.json"), ...(overrides.fetch ? { fetch: overrides.fetch } : {}) })
      .filter((t) => t.name === "drive_vault_backup" ? access.driveFile : access.driveRead);
    return [...mail, ...(access.gmail ? [writingStyle.tool] : []), ...(access.gmail ? [...followUpTools(followUps, followUpOptions), ...billTools(bills, billOptions, billJobs)].map(restrain) : []), ...drive, ...(access.calendar ? googleCalendarTools((signal) => client.token(signal), overrides.fetch).map((t) => withLeaveNote(t, schedules)) : []), ...youtube];
  }
  // Work IMPEX would give itself (ADR-0086): a reminder, task, goal or list item Michael did not ask for needs his yes
  // at every autonomy level, a run nobody watches cannot create one, and each of IMPEX's own ideas is counted and told.
  const ownIdeas = createInitiativeLedger(path.join(config.dataDir, "initiative.json"), now);
  const initiativeMode = (): InitiativeMode => {
    if (overrides.initiative) return overrides.initiative;
    const m = process.env.IMPEX_INITIATIVE?.trim().toLowerCase();
    return m === "ask" || m === "allow" ? m : "never";
  };
  const DESCRIBE: Record<string, { kind: InitiativeKind; sets?: (i: Record<string, unknown>) => boolean; describe: (i: Record<string, unknown>) => string }> = {
    schedule_task: { kind: "schedule", describe: (i) => `${i.cron || i.repeat || i.every_minutes || i.trigger ? "a repeating task" : "a reminder"}: ${String(i.message ?? i.objective ?? "")}` },
    start_goal: { kind: "goal", describe: (i) => `a background goal "${String(i.title ?? "")}"` },
    followup_set: { kind: "schedule", describe: (i) => (i.as === "later" ? "a later look at an email" : i.as === "morning_check_on" ? "a morning check of emails that wait" : `mark emails as ${String(i.as)}`) },
    meeting_brief: { kind: "schedule", sets: (i) => i.minutes !== 0, describe: (i) => `a brief ${String(i.minutes)} minutes before every meeting` },
    obligation_set: { kind: "schedule", sets: (i) => i.as === "reminders_on", describe: () => "a daily look at his emails for bills that come due" },
    important_dates: { kind: "people", sets: (i) => i.action === "add", describe: (i) => `keep ${[i.who, i.what ?? "birthday"].filter(Boolean).join(": ")}, ${String(i.date ?? "")}` },
    keep_in_touch: { kind: "people", sets: (i) => i.action === "set", describe: (i) => `remind him to stay in touch with ${String(i.who ?? "")}` },
    leave_by: { kind: "schedule", sets: (i) => i.remind === true && (i.to !== undefined || i.event !== undefined || i.arrive_at !== undefined), describe: (i) => `a reminder to leave for ${String(i.about ?? i.event ?? i.to ?? "")}` },
    list_add: { kind: "list", describe: (i) => `add to the ${String(i.list ?? "to-do")} list: ${Array.isArray(i.items) ? i.items.join(", ") : ""}` },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const restrain = (t: Tool<any>): Tool<any> => {
    const d = DESCRIBE[t.name];
    return d ? restrained(t, {
      ...d, ledger: ownIdeas, mode: initiativeMode, maxPerDay: Math.max(0, Number(process.env.IMPEX_INITIATIVE_MAX ?? 3) || 0),
      onOwnIdea: (idea) => {
        logger.info("own_idea", { kind: idea.kind });
        const text = `${idea.what}\nWhy: ${idea.why}\nYou did not ask for this. Tell me to cancel it if you do not want it.`;
        if (taskHoldsPrivate()) privateWords.note(text);
        inbox.add({ kind: "message", title: "IMPEX set something up on its own", text, ...(taskHoldsPrivate() ? { private: true } : {}) });
      },
    }) : t;
  };
  const legacyGoogleTools = legacyGmail ? googleTools(legacyGmail) : [];
  // Michael's standing rules (ADR-0090): kept in data/, enforced in the agent loop and the Business OS.
  const directives = createDirectiveStore({ dataDir: config.dataDir, now, asked: () => {
    // His own words for this task and, when he says yes to it, the question IMPEX asked; never the rest of its message or what he said before.
    const task = currentTaskOrigin(), question = /[^.!?\n]*\?\s*$/.exec(task?.answered?.slice(-600) ?? "")?.[0];
    return task && !task.unattended ? [...(task.request?.() ?? []), ...(question && task.said.slice(1).some((s) => s.endsWith(question)) ? [question] : [])] : undefined;
  }, ordered: () => {
    const task = currentTaskOrigin();
    return task && !task.unattended ? orderedIn(task) : undefined;
  } });
  const recovery = createRecovery({ dataDir: config.dataDir, now, redact: (t) => logger.redact(t), warn: (d) => logger.warn("recovery_file", { detail: d }) });
  const standing = createStandingStore({ dataDir: config.dataDir, now, warn: (d) => logger.warn("authorizations_file", { detail: d }) });
  const mutes = createMuteStore({ dataDir: config.dataDir, now, env: process.env.IMPEX_ALERT_MUTE });
  // The Business OS (ADR-0091). Its policy engine is part of the check before every tool call; it does nothing by
  // itself until the owner registers and activates a business.
  const businessOs = createBusinessOs({ dataDir: config.dataDir, now });
  businessOs.serviceOn = () => process.env.IMPEX_BUSINESS_OS === "on";
  businessOs.unsafe = () => unsafeReason(hostOn, autonomy(), Boolean(fence));
  // Business playbooks hold what they prepare (sends, posts, payments) until Michael's own words ask for it (ADR-0101),
  // or a standing go-ahead he gave lets a playbook's routine sends run, a few a day (ADR-0105).
  const goAheads = createGoAheadStore({ dataDir: config.dataDir, now });
  // Which private-safe model route can answer (E-610): the same rotation the router uses, read when asked, never cached.
  const privateReport = (o: { ollamaSeen?: readonly string[] } = {}): PrivateRoutesReport => privateRoutes({
    ...(o.ollamaSeen?.length ? { ollamaSeen: o.ollamaSeen } : {}),
    mode: settings.get().privateRouting ?? "strict",
    on: new Set((["ollama", "groq", "cerebras", "cloudflare", "ovh", "modelhost", "custom"] as const).filter((id) => registry.has(id))),
    // His own model server stands outside the rotation and has no allowance to use up (ADR-0416).
    models: [...(registry.has("modelhost") ? freeEntry("modelhost").map((e) => ({ provider: e.provider, model: e.id, state: "ready" as const, readyInMs: 0, keepsPrivate: true })) : []), ...router.models().map((m) => ({ provider: m.provider, model: m.model, state: m.state, readyInMs: m.readyInMs, keepsPrivate: m.keepsPrivate, limits: ledger.limitsOf(`${m.provider}/${m.model}`), ...(m.reason ? { reason: m.reason } : {}) }))],
  });
  // A task that is about to read mail, contacts or customer records is stopped first, plainly, while no model that keeps
  // them private can answer: it used to read them, hold them, and only then find no model to think with (E-610).
  const gate = withPrivateRouteHold(
    withPlaybookHolds(businessOs.gate(directives, () => (currentTaskOrigin()?.unattended ? "agent" : "owner")), currentTaskOrigin, goAheads),
    {
      isPrivateTool: (name, input) => resultIsPrivate(tools.get(name), input), report: () => privateReport(),
      // A mail he dictates is not private (E-1463): only when his own words give an address, and only with a mailbox.
      stillRuns: () => {
        const origin = currentTaskOrigin();
        return origin && tools.get("email_send") && /[^\s@<>"]@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/i.test(wordsOf(origin))
          ? "A new mail to the address he wrote, with what he said, needs none of it: email_send sends it (email_draft for a draft)." : undefined;
      },
    },
  );
  // The businesses IMPEX runs work for; a rule naming one covers only that business.
  const businessIds = () => [...new Set([...(config.ownerName ? [] : ["saunders"]), ...businessOs.ids()])];
  // Project workspaces (ADR-0093): Michael's own tenant; files under data/workspaces (out of reach of the host code
  // tools), runs in the Node permission sandbox, delivered files also copied to workspace/outputs for the chat channels.
  const workspaceStore = new WorkspaceStore({ root: path.join(config.dataDir, "workspaces"), now });
  const workspaceOutputs = overrides.workspaceOutputs ?? path.resolve("workspace", "outputs");
  try { workspaceStore.expireAll(); } catch (e) { stderr?.write(`workspace expiry failed: ${(e as Error).message}\n`); }
  const workspaceCapabilities = new CapabilityRegistry();
  const workspace = workspaceTools({
    store: workspaceStore, tenant: "owner", dataDir: config.dataDir, registry: workspaceCapabilities,
    backends: [new NodePermissionBackend(), new ContainerBackend()], outputsDir: workspaceOutputs,
  });
  // Its private browser: started on first use only, behind the SSRF-blocking proxy (chained to IMPEX_WORKSPACE_PROXY when
  // set, else to the egress proxy this process itself must use, as on the server).
  const liveBrowsers = Number(process.env.IMPEX_WORKSPACE_BROWSERS);
  const upstreamProxy = process.env.IMPEX_WORKSPACE_PROXY?.trim() || egressProxy();
  // The site builder's preview servers (127.0.0.1): their ports are the only local ones the workspace browser may open (E-490).
  const previewPorts: number[] = [];
  const siteClosers: Array<() => void> = [];
  // IMPEX's own computer (ADR-0469): behind the door of his model server, so connected and disconnected with it.
  const ownComputer = new OwnComputer({ where: () => { const p = registry.has("modelhost") ? freeOn.find((x) => x.id === "modelhost") : undefined; return p?.apiKey ? { url: p.baseUrl.replace(/\/v1\/?$/, ""), key: p.apiKey } : undefined; }, fetch: overrides.fetch });
  const workspaceBrowsers = overrides.workspaceBrowsers ?? new WorkspaceBrowsers({
    far: ownComputer,
    policy: { localPorts: previewPorts },
    ...(upstreamProxy ? { upstreamProxy } : {}),
    ...(Number.isInteger(liveBrowsers) && liveBrowsers >= 1 && liveBrowsers <= 8 ? { maxLive: liveBrowsers } : {}),
  });
  void workspaceBrowsers.closeLeftovers(path.join(config.dataDir, "workspaces", "owner"));
  const webTools = browserTools({ store: workspaceStore, tenant: "owner", browsers: workspaceBrowsers, registry: workspaceCapabilities });
  const siteBuilder = siteTools({ store: workspaceStore, tenant: "owner", previewPorts, registry: workspaceCapabilities, closers: siteClosers, outputsDir: workspaceOutputs, now: () => new Date(now()),
    // Which facts on a site are his (E-1414): what he wrote in this conversation or asked an unattended run for, and IMPEX's notes about him.
    ownerWords: () => { const t = currentTaskOrigin(); return t && { said: [...(t.everWrote?.() ?? t.said), t.objective ?? ""].join("\n"), noted: memory.current().map((m) => m.text).join("\n") }; }, requestWords });
  // Business analyses that only read files in a workspace and write a report (ADR-0270): nothing is sent, paid or changed outside.
  const bizops = bizopsTools({ store: workspaceStore, tenant: "owner", now: () => new Date(now()) });
  // Watched products (ADR-0273): a health cycle, a repair goal under his standing permission, his own re-check, one message.
  const maintenance = createMaintenance({
    dataDir: config.dataDir, tenant: "owner",
    roots: [path.join(config.dataDir, "workspaces", "owner"), workspaceOutputs],
    workspaceRoot: path.join(config.dataDir, "workspaces", "owner"),
    goals: {
      create: (g) => goals.add({ ...g, own: true }),
      status: (id) => goals.get(id)?.status,
      find: (marker) => goals.list().find((g) => g.title.includes(marker))?.id,
      needs: (id) => goals.get(id)?.needs,
    },
    notify: (text, o) => notifier.notify(text, { title: o.title, kind: "result", category: o.category, priority: o.priority, key: o.key, missionId: o.missionId, ...(o.skipChannels ? { skipChannels: o.skipChannels } : {}) }),
    standing, recovery, now, everyMs: config.maintenance.everyMs,
    warn: (d) => logger.warn("maintenance", { detail: d }),
  });
  const maintenanceJob = maintenanceCycleJob({ tenants: () => [maintenance], now, enabled: () => config.maintenance.enabled, halted: () => Boolean(halt.refusal("background")), warn: (d) => logger.warn("maintenance", { detail: d }) });
  goals.watchAll((g) => maintenanceJob.goalChanged(g.id, g.status));
  // A repair goal runs under the product's own grant, and only for what provably stays inside the product's folder (E-870, E-871, E-889).
  const repairSubject = (mission: string, call: ActionCall): { job: string; call: ActionCall } | undefined => {
    if (!config.maintenance.enabled) return undefined;
    const pid = maintenance.productForGoal(mission);
    const folder = pid ? maintenance.get(pid)?.folder : undefined;
    return pid && folder ? repairCover(folder, maintenance.subjectOf(pid), call) : undefined;
  };
  // Michael's lifecycle hooks (ADR-0095): data/hooks.json, read again whenever it changes.
  const hooks = createHooks({ file: path.join(config.dataDir, "hooks.json"), redact: (t) => logger.redact(t), warn: (e, d) => logger.warn(e, d), platform });
  // What a phone job may touch here (ADR-0254): a call outside the scopes the server sent is refused in code before any hook
  // or approval, and a hook can never widen it.
  const sessionScopes = new Map<string, readonly Scope[]>();
  const scopedHooks: Hooks = {
    ...hooks,
    after: (tool, input, result, sessionId) => { practice.after(tool, result.ok, sessionId); hooks.after(tool, input, result, sessionId); },
    before: async (tool, input, risk, sessionId) => { practice.before(tool, risk as Risk, sessionId); return await scopeGate(tool, input, risk, sessionId); },
  };
  const scopeGate: Hooks["before"] = async (tool, input, risk, sessionId) => (sessionId ? scopeRefusal(sessionScopes.get(sessionId), tool) : undefined) ?? (keepsHere() ? heldBackFrom(tool) : undefined) ?? hooks.before(tool, input, risk, sessionId);
  // A background goal's shell command with no cwd may not write build files or git history into the engine's own checkout (E-373).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const guardFolder = (t: Tool<any>): Tool<any> => guardEngineFolder(t, { selfRoot, unattended: () => currentTaskOrigin()?.unattended, goalRun: GOAL_RUN });
  // What he wrote for the task that runs now (a program works on it, ADR-0400).
  /** A text to write again (ADR-0486): free models only, the better ones first. */
  const humanAsk = (sessionId: string, secret = false): Ask => (system, text, maxTokens, signal) => router.complete({
    system, messages: [{ role: "user", text, untrusted: true, ...(secret ? { privateData: true } : {}) }], tools: [], maxTokens, sessionId, signal, strongFirst: true, freeOnly: true,
    maxRateLimitWaitMs: 15_000, ...(secret ? { privateData: true, privateAlways: true } : {}),
  });
  const bring = createBringer({ memory, file: path.join(config.dataDir, "memory-import.json") });
  const hisWords = (): string => { const o = currentTaskOrigin(); return withoutSteer(o?.unattended ? o.objective ?? "" : o?.said[0] ?? ""); };
  // Research ledger (ADR-0256): sources read, claims checked against their quotes, one ledger per conversation.
  const research = researchTools({ cache: createResearchCache({ file: path.join(config.dataDir, "research-cache.json"), now, warn: (detail) => logger.warn("research_cache", { detail }) }), now });
  const songs = new SongDesk(); // the song each conversation is about, for "continue" and "no" (ADR-0378)
  // A service that keeps what it is sent for its own use gets no words from a task that holds his private data (E-93).
  const keepsHere = () => taskHoldsPrivate() && settings.get().privateRouting !== "off";
  const searchService = {
    keepsHere,
    connected: () => connectedSearch(tools),
    offer: () => {
      const connected = connectedSearch(tools);
      if (keepsHere()) return connected && SEARCH_HELD_BACK;
      return !connected && tools.get("connect_service") ? SEARCH_OFFER : undefined;
    },
  };
  const webSearch = createWebSearch(searchService);
  // What IMPEX changes in his files and its own records, so that "undo that" can take it back (E-2232, ADR-0418).
  const ownFolder = path.resolve("workspace");
  const changes = createChanges({
    dir: config.dataDir, now, touches: TOUCHES, stores: recordStores({ lists, memory, contacts, skills, schedule, people, bills, records, cards, meetings: meetingStore, style: styleStore, places: placesStore, now }),
    skips: (file) => isInside(config.dataDir, file) || isOwnProgram(selfRoot, file),
    secret: isSensitivePath,
    refusal: (file) => fileWriteRefusal({ selfRoot, dataDir: config.dataDir }, file),
    warn: (event, detail) => logger.warn(event, { detail: logger.redact(detail).slice(0, 200) }),
  });
  setWriteWatch((file) => changes.writing(file));
  const activity = createActivityLog({ file: tasksFile, now, changes: () => changes.list(), redact: (t) => logger.redact(t) });
  const tools = createToolRegistry([
    ...ruleTools(directives, { now, businesses: () => businessIds() }),
    ...research.tools, ...knowledgeTools({
      store: knowledge, ledgerFor: research.ledgerFor, now, otherSources: videos.sourcesFor, practice,
      async readSource(url, ctx) {
        const l = research.ledgerFor(ctx.sessionId), before = l.sources.length;
        await research.tools[0]!.run({ url }, ctx);
        return l.source(url) ?? (l.sources.length > before ? l.sources.at(-1) : undefined); // a redirect files it under where it landed
      },
    }), videos.tool, practice.tool,
    ...authzTools(standing, { now, knows: (kind, id) => (kind === "mission" ? goalsRef?.get(id)?.title : kind === "job" && id.startsWith("maint-") ? maintenance.get(id.slice(6))?.name : schedule.list().find((j) => j.id === id)?.objective) }),
    ...muteTools(mutes, RULES_GROUP),
    ...businessTools(businessOs, { origin: () => (currentTaskOrigin()?.unattended ? "agent" : "owner") }),
    getDatetime, dateMath, calculate, createArtifactTool(config.dataDir), ...ownerMakers({ dataDir: config.dataDir, said: hisWords }), humanizeTool({ ask: humanAsk("humanize"), said: hisWords, group: WRITING_GROUP }), ...bringMemoryTools({ bring, said: hisWords }), getWeather, createWebSearch({ agentSearch: true, encyclopedia: true, ...searchService }), fetchUrl,
    ...memoryTools(memory, undefined, { crossProject: () => config.crossProjectLinks, talk, privateOpen: () => settings.get().privateRouting === "off", justSaid: (id) => learner.justSaid(id) }).map((t) => pointsToKnowledge(t as Tool<{ text: string }>) as typeof t), ...contactTools(contacts), ...ownerPeopleTools(people, contacts).map(restrain),
    ...contactFileTools({ store: contacts, people, workspace: path.resolve("workspace"), keep(f) {
      const name = artifactName(f.name), kept = storeArtifact(config.dataDir, { name, bytes: f.bytes, contentType: f.mime, tenant: "owner" });
      noteWritten(kept.path, f.outside);
      return { text: `[${name}](${kept.path})`, artifact: { name, path: kept.path } };
    } }), ...skillTools(skills), ...notifyTools(notifier, quiet, byEmail),
    ...serviceScheduleTools(schedule, schedules).map((t) => withTodos(t, lists, schedule, cameHere)).map(restrain), freeSlotsTool(() => (tools.get("google_calendar_events") && activeGoogleClient ? googleSource(calendarApi((signal) => activeGoogleClient!.token(signal), overrides.fetch)) : config.calendarIcs ? icsSource(config.calendarIcs, overrides.fetch) : undefined)), ...meetingPrepTools(prep, briefJobs).map(restrain), ...ownerMeetingTools(meetingStore, { contacts, lists, listAdd: listTools(lists).find((t) => t.name === "list_add")!, ...(config.ownerName ? { owner: config.ownerName } : {}) }), ...goalTools(goals, { maxRounds: config.goals.maxRounds, maxHours: config.goals.maxHours }, herePlace === "computer" && cloudRunner ? cloudGoals(cloudRunner, executionMode) : undefined).map(restrain), ...worldTools(), ...lookupTools(path.resolve("workspace"), keepsHere, mapDesk), restrain(ownerLeaveTool(placesStore, { schedules, events: () => prepOptions.meetings(), map: mapDesk })), songTool(songs, { keepsHere: (words) => keepsHere() && keptPrivate(words).private === true }),
    ...ownerShortcutTools({ dataDir: config.dataDir, workspace: path.resolve("workspace"), signer: config.shortcutSigner, zone: localZone, ...(overrides.fetch ? { fetch: overrides.fetch } : {}) }),
    ...imageTools(path.resolve("workspace"), {
      getApiKey: () => process.env.POLLINATIONS_API_KEY?.trim() || (vault.state() === "unlocked" ? vault.get("pollinations-api-key") : undefined),
    }),
    ...dataTools({ workspace: path.resolve("workspace"), selfRoot, dataDir: config.dataDir }), ...playbookTools({ workspace: path.resolve("workspace") }),
    ...officeTools({ scans, ...(hostOn ? { exec: hostShell, platform } : {}), ...(config.calendarIcs ? { calendarIcs: config.calendarIcs } : {}) }),
    ...libraryTools({ reposDir: path.resolve("workspace", "repos"), dataDir: config.dataDir, forgotten: talk.forgotten }),
    ...(config.selfImprove ? insightTools(insights) : []),
    ...legacyGoogleTools,
    ...(pcOn ? spotifyTools(overrides.pcExec ?? powershell) : []),
    ...githubTools({ protect, reposDir: path.resolve("workspace", "repos"), getToken: () => vault.state() === "unlocked" ? vault.get("github-token") : undefined }), // private reads use a read-only token held in the encrypted vault
    cloudflarePagesTool({ workspace: path.resolve("workspace") }),
    promptTool(prompts),
    ...ownerRecordTools(records, { dataDir: config.dataDir }),
    ...ownerStudyTools(cards, { dataDir: config.dataDir }),
    ...listTools(lists).map(restrain).map((t) => ({ ...t, group: SCHEDULE_GROUP })), // to-do and grocery lists load with the schedule group (E-419)
    // The server reaches Michael's PC through the bridge, and may run commands on itself (ADR-0057).
    ...(process.env.IMPEX_PC_TOKEN?.trim() ? [pcBridgeTool({
      token: process.env.IMPEX_PC_TOKEN.trim(), fetch: toPc,
      ...(pcControl ? { control: pcControl } : {}),
      // A question the PC's own rules put to Michael goes to his phone, never answered by a model.
      ask: askMichael, saveDir: path.join(config.dataDir, "screenshots"), attended: () => !currentTaskOrigin()?.unattended, often: () => currentTaskOrigin()?.often,
      fullAccess: () => currentTaskOrigin()?.fullAccess, proof: safeword.proof,
      paid: () => handOn(currentTaskOrigin()),
    })] : []),
    ...(platform === "linux" && process.env.IMPEX_SERVER_CONTROL === "on" ? [serverShellTool(protect)] : []),
    // ask_chatgpt bills the OpenAI API per call: offered only when the paid rule allows it (E-85).
    ...assistantTools({
      ...(config.secrets.openaiApiKey && paidAllowed("openai") ? { openaiApiKey: config.secrets.openaiApiKey } : {}),
    }),
    // ChatGPT through his own official sign-in on this PC (ADR-0356): only where that program is installed.
    ...(opinionSource ? [secondOpinionTool({ source: opinionSource, file: path.join(config.dataDir, "second-opinion.json"), unattended: () => Boolean(currentTaskOrigin()?.unattended) })] : []),
    ...pc.map(guardFolder), ...code.map(guardFolder), ...(selfOn ? selfEdit : []), ...(customTools?.tools ?? []), ...(adapterStore ? adapterTools(adapterStore) : []), ...(overrides.extraTools ?? []),
    ...workspace.map((t) => inItsDescription(t, (id) => workspaceStore.forTenant("owner").get(id))), ...webTools, ...siteBuilder, ...bizops, ...maintenanceTools(maintenance, { onChange: () => maintenanceJob.wake() }).map(restrain),
    ...executionTools({ machines, mode: executionMode, ...(cloudRunner ? { cloud: cloudRunner } : {}) }),
    activityTool(activity, UNDO_GROUP), ...undoTools(changes, { now, inside: (file) => isInside(ownFolder, file) && !isSensitivePath(file) }),
  ], { guard: placed, hooks: scopedHooks, paid: paidAllowed, conceal: (text) => hideOwnSecrets(text, protect), around: (tool, run) => changes.around(tool, run), stuck: (m) => practice.stuck(m) });
  tools.describeGroup(EXECUTION_GROUP, EXECUTION_DESCRIPTION);
  tools.describeGroup(WORKSPACE_GROUP, WORKSPACE_DESCRIPTION);
  tools.describeGroup(SANDBOX_BROWSER_GROUP, SANDBOX_BROWSER_DESCRIPTION);
  tools.describeGroup(SITE_GROUP, SITE_DESCRIPTION);
  tools.describeGroup(BIZOPS_GROUP, BIZOPS_DESCRIPTION);
  tools.describeGroup(MAINTENANCE_GROUP, MAINTENANCE_DESCRIPTION);
  tools.describeGroup(CODE_GROUP, CODE_DESCRIPTION);
  tools.describeGroup(SELF_GROUP, SELF_DESCRIPTION);
  const switchOnSelf = () => {
    if (selfOn || !journal || !safeword.isSet()) return;
    selfOn = true;
    tools.add(selfEdit);
    for (const then of selfWaits.splice(0)) then({ root: selfRoot, journal });
  };
  safeword.onChange(switchOnSelf);
  safeword.access.onOpen(switchOnSelf); // set on his other computer
  const pcNews = process.env.IMPEX_PC_TOKEN?.trim() ? tellPc({
    token: process.env.IMPEX_PC_TOKEN.trim(), fetch: toPc, // with the PC's key: the sign-in code alone changes nothing there (ADR-0408)
    tell: (text) => void notifier.notify(text, { title: "IMPEX: your safeword", kind: "alert", urgent: true }).catch(() => {}),
  }) : undefined;
  if (pcNews) { safeword.access.onClose(pcNews.closed); safeword.onChange(pcNews.changed); }
  // What another program wrote into the file with the fingerprint is put back soon, whether he writes or not.
  const wordWatch = setInterval(() => safeword.check(), 30_000);
  wordWatch.unref();
  tools.describeGroup(PC_GROUP, pcOn ? PC_GROUP_DESCRIPTION : macOn ? MAC_GROUP_DESCRIPTION : SERVER_GROUP_DESCRIPTION);
  tools.describeGroup(TOOLMAKER_GROUP, TOOLMAKER_DESCRIPTION);
  tools.describeGroup(ADAPTER_GROUP, ADAPTER_GROUP_DESCRIPTION);
  tools.describeGroup(SCHEDULE_GROUP, SCHEDULE_DESCRIPTION);
  tools.describeGroup(DELEGATION_GROUP, DELEGATION_DESCRIPTION);
  tools.describeGroup(DATA_GROUP, DATA_DESCRIPTION);
  tools.describeGroup(PROGRAM_GROUP, PROGRAM_DESCRIPTION);
  tools.describeGroup(MOVING_GROUP, MOVING_DESCRIPTION);
  tools.describeGroup(CARDS_GROUP, CARDS_DESCRIPTION);
  tools.describeGroup(WRITING_GROUP, WRITING_DESCRIPTION);
  tools.describeGroup(CONTACTS_GROUP, CONTACTS_DESCRIPTION);
  tools.describeGroup(MEETINGS_GROUP, MEETINGS_DESCRIPTION);
  tools.describeGroup(BILLS_GROUP, BILLS_DESCRIPTION);
  tools.describeGroup(GOALS_GROUP, GOALS_DESCRIPTION);
  tools.describeGroup(WORLD_GROUP, WORLD_DESCRIPTION);
  tools.describeGroup(LOOKUP_GROUP, LOOKUP_DESCRIPTION);
  tools.describeGroup(SONG_GROUP, SONG_DESCRIPTION);
  tools.describeGroup(LINKS_GROUP, LINKS_DESCRIPTION);
  tools.describeGroup(LIBRARY_GROUP, LIBRARY_DESCRIPTION);
  tools.describeGroup(UNDO_GROUP, UNDO_DESCRIPTION);
  tools.describeGroup(RECORDS_GROUP, RECORDS_DESCRIPTION);
  tools.describeGroup(STUDY_GROUP, STUDY_DESCRIPTION);
  tools.describeGroup(SHORTCUTS_GROUP, SHORTCUTS_DESCRIPTION);
  tools.describeGroup(LEARNING_GROUP, LEARNING_DESCRIPTION);
  tools.describeGroup(RULES_GROUP, RULES_DESCRIPTION);
  tools.describeGroup(CONNECTIONS_GROUP, CONNECTIONS_DESCRIPTION);
  tools.describeGroup(OBSERVE_GROUP, OBSERVE_DESCRIPTION);
  tools.describeGroup(MODELS_GROUP, MODELS_DESCRIPTION);
  tools.describeGroup(DASHBOARD_GROUP, DASHBOARD_DESCRIPTION);
  tools.describeGroup(RESEARCH_GROUP, "reports from several checked sources, not for one quick fact");
  tools.describeGroup(KNOWLEDGE_GROUP, KNOWLEDGE_DESCRIPTION);
  tools.describeGroup(BUSINESS_GROUP, "the businesses IMPEX runs: reports, customers, spending, lead and campaign review, setup, stop");
  // The sub-agent borrows the registry's read-only tools at call time, so it is added after the registry exists.
  tools.add([healthTool({ config })]);
  // Publishing websites (ADR-0071): on the server they are served from data/sites; from the PC they are sent there.
  {
    const onServer = Boolean(process.env.IMPEX_PUBLIC_URL?.trim());
    const remote = onServer ? undefined : syncTarget();
    if (onServer || remote) tools.add(sitesTools({
      sitesDir: path.join(config.dataDir, "sites"), workspace: path.resolve("workspace"),
      publicUrl: process.env.IMPEX_PUBLIC_URL?.trim() || process.env.IMPEX_SITES_URL?.trim() || "https://theimpex.duckdns.org",
      ...(remote ? { remote } : {}),
    }));
  }
  {
    const deps = {
      router, tools, logger, tasksFile, limits: config.limits, maxTokens: config.maxTokens,
      // A team is shown with what has been measured for this kind of job, so it is not mistaken for a better way (ADR-0252).
      measure: (goal: string) => {
        const v = strategy.teamVerdict(categoryOf(goal));
        return v.verdict === "unproven" ? `a team has not been shown to beat one agent for this kind of job (${v.reason}).` : v.verdict === "use" ? `for this kind of job, ${v.reason}.` : `for this kind of job a team did worse than one agent (${v.reason}); do the next one yourself.`;
      },
      allowTool: (tool: string, sessionId: string | undefined) => !sessionId || !scopeRefusal(sessionScopes.get(sessionId), tool),
    };
    // Sub-agents load by the words that ask for them (E-419); ultracode keeps its place with the code tools.
    tools.add([{ ...delegateTool(deps), group: DELEGATION_GROUP }, { ...teamTool(deps), group: DELEGATION_GROUP }, ultracodeTool(deps)]);
  }
  const hostedConnections = createConnections({
    file: path.join(config.dataDir, "connections.json"), tools, logger, now, vault,
    redirectUri: () => (localUrl ? `${localUrl}/oauth/callback` : undefined),
    openUrl: overrides.openUrl ?? openInBrowser,
    ...(overrides.fetch ? { fetch: overrides.fetch } : {}),
  });
  // Each connection is a capability with its real state (ADR-0092/0093): connected and verified, waiting for Michael, or broken.
  workspaceCapabilities.addSource(() => hostedConnections.list().map((c) => ({
    id: `connector:${c.name}`, kind: "connector" as const, cost: "free" as const,
    does: `${c.title} (${c.route ?? "mcp"}): ${c.about}`,
    status: () => c.status === "connected"
      ? { state: "available" as const, reason: c.verified ? "connected; a real request succeeded" : "connected; not yet proven by a real request" }
      : c.status === "sign_in" ? { state: "unauthorized" as const, reason: c.needs ?? "waiting for Michael to sign in" }
      : c.status === "configured" ? { state: "available" as const, reason: "configured; access is checked on the first request" }
      : { state: "failed" as const, reason: c.needs ?? c.error ?? "not working" },
  })));
  // Key-based connectors keep their key in the vault, which is locked after every restart: they come back the moment it opens.
  vault.onUnlock(() => void hostedConnections.reconnectLocked().catch((e: unknown) => logger.warn("connections_after_unlock_failed", { detail: logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200) })));
  let activeGoogleTools = legacyGoogleTools;
  let connectionSetupGmail: ((label: string) => Promise<string>) | undefined;
  let activeGoogleClient = legacyGmail;
  const googleId = process.env.IMPEX_GOOGLE_CLIENT_ID?.trim();
  const googleSecret = process.env.IMPEX_GOOGLE_CLIENT_SECRET?.trim();
  function refreshGoogleTools() {
    const account = connectionSetup.account();
    const client = account?.client ?? legacyGmail;
    if (client === activeGoogleClient) return;
    tools.remove(activeGoogleTools.map((t) => t.name));
    activeGoogleTools = account ? googleTools(account.client, account) : legacyGoogleTools;
    activeGoogleClient = client;
    mailPrimary = account ? (account.gmail ? account.client : undefined) : legacyGmail;
    tools.add(activeGoogleTools);
  }
  const connectionSetup: ConnectionSetup = createConnectionSetup({
    vault, connections: hostedConnections, baseUrl: () => localUrl, now, fetch: overrides.fetch, refreshTools: refreshGoogleTools,
    openWebsite: (url) => browser.act({ do: "go", to: url }),
    onGoogleSignIn: (outcome) => (outcome.ok ? accounts?.worked("google") : accounts?.failed("google", outcome.error)),
    startGmailAccount: (label) => {
      if (!connectionSetupGmail) throw new Error("No Gmail sign-in app is set up (GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in .env).");
      return connectionSetupGmail(label);
    },
    // The main account's address is learned first: a second label for the same mailbox is refused.
    addGmailAccount: async (label, grant, address) => { await mailAccounts.learnAddresses(); mailAccounts.add(label, grant, address); },
    onGmailAccount: (label, outcome) => {
      if ("address" in outcome) accounts?.worked(`gmail:${label}`);
      void notifier.deliver("address" in outcome
        ? `Gmail account ${label} <${outcome.address}> is connected. IMPEX can now read it and, with your approval, send from it.`
        : `Adding the Gmail account ${label} did not finish: ${outcome.error}`, { title: "Gmail" }).catch(() => {});
    },
    googleEnded: () => accounts?.list().find((a) => a.id === "google")?.status === "needs_sign_in",
    envMail: () => legacyGmail,
    ...(googleId && googleSecret ? { googleConfig: { clientId: googleId, clientSecret: googleSecret } } : {}),
  });
  const connections: Connections = {
    ...hostedConnections,
    list() {
      const google = connectionSetup.googleView();
      return [...(google ? [google] : []), ...hostedConnections.list()];
    },
    get(name) { return isGoogle(name) ? connectionSetup.googleView() ?? hostedConnections.get(name) : hostedConnections.get(name); },
    async add(spec) {
      if (isGoogle(spec.name) && !spec.url) {
        const google = connectionSetup.googleView();
        // Connected, and every permission this request names is held: nothing to ask. A permission he has not given yet gets its own question on Google's page.
        const ended = google?.status === "sign_in" && connectionSetup.account() !== undefined; // Google refused the sign-in: the same account signs in again
        return google?.status === "connected" && !connectionSetup.lacking(extrasFor(spec)).length ? google : connectionSetup.request({ ...spec, ...(ended ? { renew: true } : {}) });
      }
      return hostedConnections.add(spec);
    },
    async reconnect(name) {
      if (name === "google" && !hostedConnections.get(name)) return connectionSetup.request({ name, renew: true });
      return hostedConnections.reconnect(name);
    },
    remove(name) { return (name === "google" && connectionSetup.removeGoogle()) || hostedConnections.remove(name); },
  };
  // One list of his accounts for the model, the window and Dive (ADR-0514). It keeps no sign-in, only when each last worked.
  accounts = createAccounts({
    file: path.join(config.dataDir, "accounts-health.json"), now, vaultState: () => vault.state(),
    google: () => connectionSetup.account(),
    googleIdentity: (signal) => connectionSetup.identity(signal),
    // The main mailbox is the Google connection's, or the one of .env while there is none: then it stands here (E-2859).
    extraMail: () => { const d = mailAccounts.defaultLabel(), google = connectionSetup.account() !== undefined; return mailAccounts.list().filter((a) => !a.primary || !google).map((a) => ({ label: a.label, ...(a.address ? { address: a.address } : {}), isDefault: a.label === d, ...(a.primary ? { env: true } : {}) })); },
    mainMailIsDefault: () => { const d = mailAccounts.defaultLabel(); return mailAccounts.list().some((a) => a.primary && a.label === d); },
    connections: () => hostedConnections.list(),
    onBack: (id) => void goOn?.signedIn(id),
    warn: (detail) => logger.warn("accounts_health_file", { detail: logger.redact(detail).slice(0, 200) }),
  });
  tools.add([accounts.tool]);
  tools.describeGroup(YOUTUBE_GROUP, "His YouTube account and YouTube search");
  const account = createAccount({
    dataDir: config.dataDir, settings, env: process.env, now, sealer: overrides.vaultSeal ?? windowsSealer(),
    service: config.accountUrl ? accountService(config.accountUrl, overrides.fetch) : undefined,
    onChanged: () => {
      try { vault.reload(); } catch (e) { logger.warn("account_vault_reload_failed", { detail: e instanceof Error ? e.message : String(e) }); }
      void connections.refresh().catch((e: unknown) => logger.warn("connections_refresh_failed", { detail: logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200) }));
    },
    log: (event, data) => logger.info(event, Object.fromEntries(Object.entries(data ?? {}).map(([k, v]) => [k, typeof v === "string" ? logger.redact(v).slice(0, 200) : v]))),
  });
  // The vault may already be open ("remember this device"): use the Google connection's sign-in from the start, not the
  // .env one (whose OAuth client may be deleted). Before, this only happened after an unlock or a new sign-in.
  refreshGoogleTools();
  // An old Desktop-type client from .env (GMAIL_CLIENT_*) signs in through a one-time listener on 127.0.0.1; the current
  // one (the Google connection's, a Web client) through IMPEX's own callback page. The current one is preferred.
  const gmailOAuth = config.secrets.gmailClient;
  const loopbackSignIn = gmailOAuth ? (label: string) => startAccountSignIn(mailAccounts, label, { client: gmailOAuth }) : undefined;
  const signIn = async (label: string): Promise<{ url: string; done?: Promise<string> }> => {
    const url = connectionSetup.beginGmailAccount(label);
    if (url) return { url };
    if (loopbackSignIn) return loopbackSignIn(label);
    throw new Error(connectionSetup.clientConfig()
      ? "Google sign-in needs the IMPEX app running (its callback page). Open the IMPEX app and try again."
      : "No Google sign-in app is set up: connect Google Account first (it saves the OAuth client), or set IMPEX_GOOGLE_CLIENT_ID and IMPEX_GOOGLE_CLIENT_SECRET.");
  };
  connectionSetupGmail = loopbackSignIn ? async (label) => {
    const { url, done } = await loopbackSignIn(label);
    done.then((address) => void notifier.deliver(`Gmail account ${label} <${address}> is connected.`, { title: "Gmail" }).catch(() => {}),
      (e) => void notifier.deliver(`Adding the Gmail account ${label} did not finish: ${e instanceof Error ? e.message : String(e)}`, { title: "Gmail" }).catch(() => {}));
    return url;
  } : undefined;
  tools.add(emailAccountTools({
    accounts: mailAccounts, vaultState: () => vault.state(), group: CONNECTIONS_GROUP,
    startSignIn: signIn,
    setupLink: (label) => connectionSetup.requestGmailAccount(label),
    openUrl: overrides.openUrl ?? openInBrowser,
    report: (text) => void notifier.deliver(text, { title: "Gmail" }).catch(() => {}),
  }));
  tools.add(connectionTools(connections, { fetch: overrides.fetch, setup: connectionSetup.request, canSetup: () => Boolean(localUrl) }));
  // Watch-only connections (ADR-0186). A phone can open the setup link only when IMPEX has an address it can reach.
  const observerBase = () => process.env.IMPEX_PUBLIC_URL?.trim() || localUrl;
  // The proactive opportunity engine (ADR-0242): scores what IMPEX notices against a mission, task or source he already
  // has, and tells him only what is worth it, through the courier (priority, quiet hours, duplicates, rate limit).
  let observerRef: { list(): Array<{ id: string; title: string }> } | undefined;
  const HOUR = 3_600_000;
  const proactive: Engine = createEngine({
    dataDir: config.dataDir, now, enabled: () => config.proactive, warn: (d) => logger.warn("proactive", { detail: d }),
    resolve: (s) => {
      if (s.kind === "mission") { const g = goals.get(s.id); return g ? { title: g.title, active: g.status === "active" || g.status === "blocked", private: g.private } : undefined; }
      if (s.kind === "job") { const j = schedule.list().find((x) => x.id === s.id); return j ? { title: j.objective.slice(0, 60), active: true, private: j.private } : undefined; }
      const src = observerRef?.list().find((x) => x.id === s.id);
      return src ? { title: src.title, active: true } : undefined;
    },
    muted: (category) => courier.prefs().categories[category] === "off",
    tell: (text, o) => notifier.notify(text, { title: o.title, category: o.category, priority: o.priority, key: o.key, ...(o.missionId ? { missionId: o.missionId } : {}), ...(o.deferrable ? { deferrable: true } : {}), ...(o.private ? { private: true } : {}) }),
    deadlines: () => goals.list().filter((g) => g.dueAt && (g.status === "active" || g.status === "blocked") && !g.paused).map((g) => ({ id: g.id, title: g.title, dueAt: g.dueAt! })),
    signals: () => {
      const out: Signal[] = [];
      const t = now();
      for (const g of goals.list()) {
        if (g.status !== "active" && g.status !== "blocked") continue;
        const idleH = (t - Date.parse(g.updatedAt)) / HOUR;
        const subject = { kind: "mission" as const, id: g.id };
        if (g.dueAt && Date.parse(g.dueAt) < t) out.push({ kind: "deadline", subject, key: `overdue:${g.id}`, text: `"${g.title}" is past its due date and is not finished.`, urgency: 1, benefit: 0.8, confidence: 1, risk: 0, resources: 0 });
        else if (g.status === "blocked" && idleH >= 24) out.push({ kind: "blocked", subject, key: `waiting:${g.id}`, text: `"${g.title}" has been waiting for you for ${Math.round(idleH / 24)} day(s).`, urgency: 0.6, benefit: 0.7, confidence: 0.9, risk: 0, resources: 0 });
        else if (g.status === "active" && !g.paused && !g.running && idleH >= 48) out.push({ kind: "stalled", subject, key: `stalled:${g.id}`, text: `"${g.title}" has had no progress for ${Math.round(idleH / 24)} day(s).`, urgency: 0.5, benefit: 0.6, confidence: 0.8, risk: 0.1, resources: 0.2, action: "I can pick it back up." });
      }
      for (const s of recovery.streaks()) {
        if (!s.reported || !s.subject.startsWith("job:")) continue;
        out.push({ kind: "failing", subject: { kind: "job", id: s.subject.slice(4) }, key: `failing:${s.subject}`, text: `"${s.what}" keeps failing (${s.kind}).`, urgency: 0.5, benefit: 0.6, confidence: 0.9, risk: 0.1, resources: 0.1, action: "I can look into the cause." });
      }
      return out;
    },
  });
  goals.watchAll(() => proactive.arm());
  proactive.arm();
  maintenanceJob.start();
  const observer: Observer = createObserver({
    vault, file: path.join(config.dataDir, "observers.json"), hooksDir: path.join(config.dataDir, "observer-hooks"), baseUrl: observerBase, now,
    ...(overrides.fetch ? { fetch: overrides.fetch } : {}),
    onEvent: (id) => {
      const s = observer.list().find((x) => x.id === id);
      if (!s) return;
      // Counted, never read: what a webhook posted is untrusted. It waits for the summary unless he muted this.
      const hour = new Date(now()).toISOString().slice(0, 13);
      void proactive.ingest({ kind: "change", subject: { kind: "source", id }, key: `event:${id}:${hour}`, text: `New events arrived on "${s.title}". Say "Show me." to see them.`, urgency: 0.1, benefit: 0.3, confidence: 0.8, risk: 0, resources: 0 }).catch(() => {});
    },
  });
  tools.add(proactiveTools(proactive, { enabled: () => config.proactive }));
  observerRef = observer;
  tools.add(observerTools(observer, { canSetup: () => Boolean(observerBase()) }));
  workspaceCapabilities.addSource(() => observer.list().map((s) => ({
    id: `observer:${s.id}`, kind: "connector" as const, cost: "free" as const,
    does: `${s.title} (watch-only ${s.kind}): ${s.about}`,
    status: () => s.lastError ? { state: "failed" as const, reason: s.lastError }
      : s.needsVault ? { state: "unauthorized" as const, reason: "the vault is locked" }
      : { state: "available" as const, reason: s.verified ? "connected; a real read succeeded" : "connected; not yet proven by a read" },
  })));

  const experience = createExperience(tasksFile, (name) => tools.get(name) !== undefined);
  // A tool whose output is IMPEX's own (not third-party text): its error message may be shown to the reviewer.
  const trusted = (name: string) => {
    const t = tools.get(name);
    return t !== undefined && !t.untrustedOutput && !name.includes("__");
  };
  const lastRecord = new Map<string, TaskRecord>(); // session -> its latest task, for corrections
  const corrected = new Map<string, { record: TaskRecord; text: string }>(); // session -> the task Michael just said was wrong
  const background = (work: Promise<void>, what: string) => {
    const p: Promise<void> = work
      .catch((e: unknown) => logger.warn(`${what}_failed`, { detail: logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200) }))
      .finally(() => reflecting.delete(p));
    reflecting.add(p);
  };
  /** LEARN from a task that went badly (ADR-0021). What a task that read third-party text taught waits for Michael. */
  const postmortem = (r: TaskRecord, correction?: string) =>
    background(
      proposeLesson({ router, trusted }, r, insights.list().filter((i) => r.private || !i.private).map((i) => i.when), correction).then((draft) => {
        if (!draft) return;
        if (!r.tainted) {
          if (insights.add({ ...draft, source: correction ? "michael" : "self", ...(r.private ? { private: true as const } : {}) }).created) logger.info("lesson_learned", { from: correction ? "correction" : "failure" });
        } else if (proposals.add({ name: `lesson-${now().toString(36)}`, description: draft.when, steps: draft.advice }, r.objective, "lesson", r.private)) {
          logger.info("lesson_proposed", {});
        }
      }),
      "postmortem",
    );

  /** His standing rules, business rules, mutes and go-aheads, read from one of his own messages. `inPrivate`: the conversation holds private data. */
  const ownerRules = (text: string, inPrivate: boolean): string | undefined => {
    // A rule with a number in it ("never spend more than $100 a month") belongs to the business constitution:
    // the directive reader would keep it as "no spending".
    const business = businessOs.onOwnerMessage(text);
    if (business) {
      logger.info("constitution_changed", {});
      // Clauses the constitution reader cannot read exactly are the directive reader's too.
      const rest = business.startsWith("[Saved by code") ? unreadClauses(text).join(". ") : "";
      const also = rest ? applyOwnerMessage(directives, rest, { businesses: businessIds(), now: now() }) : undefined;
      return also ? `${business}\n${changeNote(also)}` : business;
    }
    // "Stop reminding me about venmo payments anymore" is about what IMPEX tells him, not a rule against paying:
    // the mute reader takes it first, and a message it took is not also read as a standing rule.
    const mute = applyMuteMessage(mutes, text);
    if (mute) {
      logger.info("alert_mute_changed", { kind: mute.kind });
      const about = mute.kind === "set" ? schedule.list().filter((j) => termMatches(mute.mute.term, `${j.objective} ${j.message ?? ""} ${j.trigger?.kind === "email" ? j.trigger.query : ""}`)).slice(0, 5).map((j) => `[${j.id}] ${j.private && !inPrivate ? "a private one, list_schedules shows it" : j.objective.slice(0, 80)}`) : [];
      return muteNote(mute, about);
    }
    const revoked = applyAuthMessage(standing, text);
    if (revoked) logger.info("authorization_revoked", { count: revoked.items.length });
    const change = applyOwnerMessage(directives, text, { businesses: businessIds(), now: now() });
    if (change) logger.info("directive_changed", { kind: change.kind, rules: change.kind === "set" ? [change.rule.n] : [...change.rules, ...(change.opened ?? []), ...(change.narrowed ?? []), ...(change.once ?? [])].map((d) => d.n) });
    // A message that set a rule is not also read as a go-ahead ("never send on your own" must not let anything go).
    const go = change?.kind === "set" ? undefined : applyGoAheadMessage(goAheads, text, { now: now() });
    if (go) logger.info("go_ahead_changed", { kind: go.kind, n: go.kind === "set" ? [go.goAhead.n] : go.goAheads.map((g) => g.n) });
    const notes = [change ? changeNote(change) : "", go ? goAheadNote(go) : "", revoked ? revokedNote(revoked) : ""].filter(Boolean);
    return notes.length ? notes.join("\n") : undefined;
  };

  let inFlight = 0;
  // IMPEX's own setting, never tool output; without it a model asked to work "in your workspace" guessed /home/impex/workspace,
  // /workspace or a temp path (E-321). The coding prompt holds it; any other job that names the workspace is told as well (E-1641).
  const workspaceLine = `Your workspace folder, where "your workspace" and new projects live: ${path.resolve("workspace")}. Use absolute paths under it.`;
  const workspaceFor = (objective: string) => hostOn && /\bworkspace\b/i.test(objective) && !groupsFor(objective, tools.groups()).some((g) => g === CODE_GROUP || g === SELF_GROUP) ? workspaceLine : "";
  // E-2980: a message that comes while the tool servers still connect waits for them (as long as the start itself used to wait), or for its own Stop.
  let toolsWork: Promise<unknown> | undefined;
  const toolsThere = (signal?: AbortSignal): Promise<void> | undefined => {
    const work = toolsWork;
    if (!work || signal?.aborted) return undefined;
    return new Promise<void>((resolve) => {
      const done = () => { signal?.removeEventListener("abort", done); resolve(); };
      signal?.addEventListener("abort", done, { once: true });
      void work.then(done, done);
    });
  };
  const inner = createOrchestrator({
    rehearsals: { store: createRehearsals(path.join(config.dataDir, "rehearsals.json"), now, (detail) => logger.warn("rehearsals_damaged", { detail })), roots: [path.resolve("workspace"), process.cwd()] },
    router, tools, logger, persist: { pause: overrides.sleep ?? pause }, maxTokens: config.maxTokens, limits: config.limits, paid: claude.lane, ...(overrides.fetch ? { fetch: overrides.fetch } : {}),
    tasksFile,
    ...(config.ownerName ? { ownerName: config.ownerName } : {}),
    standing: standingGate(standing, (mission, call) => repairSubject(mission, call)),
    // Whom "me" and a name he writes are, and the addresses every task may write to besides what it read (E-256, E-131).
    people: peopleBook({
      own: () => [...config.email.owner, ...mailAccounts.list().flatMap((a) => (a.address ? [a.address] : []))],
      contacts: () => contacts.list(),
      confirm: (addresses) => contacts.confirmEmails(addresses),
    }),
    quotesPrivate: (said) => privateWords.quotes(said),
    directives: {
      gate,
      onOwnerMessage: (text, sessionId) => {
        // How he likes to be answered (ADR-0135): read first, from his own words only, whatever else the message does.
        let learned: string | undefined;
        try { learned = learner.hear(sessionId, text); } catch (e) { logger.warn("preference_read_failed", { detail: logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200) }); }
        if (learned) logger.info("preference_learned", {});
        return [learned, ownerRules(text, sessionId !== undefined && sessionHoldsPrivate(sessionId))].filter(Boolean).join("\n") || undefined;
      },
    },
    lessonsBlock: (objective, sessionId) => {
      const show = { includePrivate: sessionHoldsPrivate(sessionId) };
      return [experience.promptBlock(5), ...(config.selfImprove ? [insights.promptBlock(objective, 3, show), experience.similarBlock(objective, 2, show)] : [])].filter(Boolean).join("\n\n");
    },
    onUserTurn: (sessionId, text, rejected) => {
      const previous = lastRecord.get(sessionId);
      // Michael says the last answer was wrong: review that task once this one has answered him.
      if (config.selfImprove && previous && (rejected || isCorrection(text))) corrected.set(sessionId, { record: previous, text });
    },
    onTaskRecord: (r) => {
      // Where a paid Claude model helped (ADR-0402), how it ended says nothing about the free models: none is rated by it.
      const rated = r.models?.some(isClaudeHelper) ? [] : (r.models ?? []);
      strategy.record({ ...r, models: rated }); // never throws
      try {
        hooks.taskEnded({ id: r.id, sessionId: r.sessionId, status: r.status, objective: r.objective, tools: r.steps.map((s) => s.tool) });
      } catch { /* a hook never fails a task */ }
      if (rated.length && r.steps.some((s) => s.tool === "run_checks" || s.tool === "self_check" || s.tool === "edit_code")) {
        const passed = r.steps.some((s) => (s.tool === "run_checks" || s.tool === "self_check") && s.ok && /^PASSED/.test(s.output));
        const delta = r.status === "done" && passed ? 1 : r.status === "failed" || r.status === "limit" ? -1 : 0;
        if (delta) {
          for (const m of rated) codeScores[m] = Math.max(-20, Math.min(20, (codeScores[m] ?? 0) + delta));
          try {
            fs.writeFileSync(scoresFile, JSON.stringify(codeScores, null, 1), "utf8");
          } catch {
            // scores are a hint; never fail a task over them
          }
        }
      }
      experience.add(r);
      try {
        for (const id of practice.taskEnded(r)) logger.info("knowledge_tried", { note: id, by: "record" });
        // It stopped at a sign-in the service ended: kept, and carried on when he has signed in again (ADR-0514, part 3).
        if (accounts && !r.unattended) { const w = goOn?.taskEnded(r, accounts.list().map((x) => x.id)); if (w) logger.info("task_waits_for_sign_in", { account: w.account, sessionId: w.sessionId }); }
      } catch { /* a note's standing never fails a task */ }
      const correction = corrected.get(r.sessionId);
      corrected.delete(r.sessionId);
      if (!r.sessionId.startsWith("sub-")) {
        lastRecord.set(r.sessionId, r);
        if (lastRecord.size > 200) lastRecord.delete(lastRecord.keys().next().value as string);
      }
      // A skill is judged by how the tasks that loaded it ended.
      for (const name of new Set(r.steps.filter((s) => s.tool === "use_skill" && s.ok).map((s) => (s.input as { name?: unknown } | null)?.name))) {
        if (typeof name === "string") skills.outcome(name, r.status === "done");
      }
      if (!config.selfImprove || r.sessionId.startsWith("sub-")) return;
      // A mistake fixed inside this very task is a lesson read straight from its steps (ADR-0258); no model is asked.
      for (const l of deriveRecoveries(r, (name) => tools.get(name) !== undefined)) {
        if (insights.add({ when: l.when, advice: l.advice, source: "self", learned: l.learned, ...(r.private ? { private: true as const } : {}) }).created) logger.info("lesson_learned", { from: "recovery" });
      }
      // Reflection never delays or fails the reply: it runs afterwards and only ever adds a note or a proposal.
      if (correction) postmortem(correction.record, correction.text);
      else if (worthPostmortem(r)) postmortem(r);
      else if (worthReflecting(r)) {
        background(
          proposeSkill({ router }, r, skills.list().filter((s) => r.private || !s.private).map((s) => s.name)).then((draft) => {
            if (draft && proposals.add(draft, r.objective, "skill", r.private)) logger.info("skill_proposed", { name: draft.name });
          }),
          "reflect",
        );
      }
    },
    grants, // IMPEX may edit its own memory without asking
    autonomy, chosenAutonomy: () => (guardrails.off() ? chosenLevel() : undefined),
    firstCall: ({ sessionId, ...m }) => songCall(songs, sessionId, m, now()) ?? (asksToBring(m.text) ? { name: "memory_request", input: {}, otherwise: "" } : undefined),
    checkAnswer: ({ sessionId, ...m }) => {
      const sung = songCheck(songs, sessionId, m, now());
      if (sung.look) return sung; // the runtime looks first, and the answer is checked again
      // E-2911: an answer that gives a unit he asked never to get goes back once, in a turn of its own (`form`): the one shared
      // turn about the answer is often spent by then. The song check comes first: it may change the text.
      let unit: string | undefined;
      try { unit = learner.breach(sung.text, m.asked, sessionId); } catch (e) { logger.warn("unit_check_failed", { detail: logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200) }); }
      return unit ? { ...sung, form: unit } : sung;
    },
    preload: (objective) => {
      // "dog" is an answer while a quiz waits for one (ADR-0437).
      const wanted = [...new Set([...groupsFor(objective, tools.groups()), ...(cards.asking(now()) ? [STUDY_GROUP] : [])])];
      // What was studied before is at hand when notes fit the request, and when it is research (what is learned gets kept): ADR-0509.
      const learning = LEARN_WORDS.test(objective);
      if (learning && !wanted.includes(RESEARCH_GROUP) && tools.groups().some((g) => g.name === RESEARCH_GROUP)) wanted.push(RESEARCH_GROUP);
      if (learning || wanted.includes(RESEARCH_GROUP) || VIDEO_WORDS.test(objective) || knowledgeFits(knowledge, objective, { includePrivate: true })) wanted.push(KNOWLEDGE_GROUP);
      return [...wanted, ...makerGroups(objective, wanted, tools.groups())];
    },
    command: async (text, { freeOnly, sessionId }) => slashGoal(goals, text, { now, freeOnly, sessionId, maxRounds: config.goals.maxRounds, halted: () => Boolean(halt.refusal("background")), elsewhere: () => Boolean(cloudRunner) && executionMode() === "cloud" })
      ?? goalCommand(goals, text, { now, freeOnly, halted: () => Boolean(halt.refusal("background")) })
      ?? activity.answer(text)
      // After an email or anything else that left the computer, "undo that" may mean that: the model says what can be done.
      ?? (halt.refusal("background") ? undefined : undoCommand(changes, sessionId, text, (recorded) => lastRecord.get(sessionId)?.steps.some((s) =>
        s.ok && (!recorded.has(s.tool) || (s.tool === "email_send" && isNow((s.input as { at?: string } | undefined)?.at ?? ""))) && tools.get(s.tool)?.risk === "consequential") === true)),
    // "Your workspace" is his folder; the group of that name is a separate store (E-1542). Without his folder it is the right place.
    groupMisfit: (group, objective) => group === WORKSPACE_GROUP && hostOn && wantsOwnFolder(objective)
      ? `the "${WORKSPACE_GROUP}" tools are IMPEX's own separate sandbox; files made there do not land in the user's folder. His workspace folder is ${path.resolve("workspace")}: write there with write_code or edit_code and test with run_checks, which you already have. Load this group again only if the job needs a sandbox, a Word, Excel, PowerPoint, PDF or ZIP file, or a website.`
      : undefined,
    groupPrompt: (groups) => [groups.includes(SITE_GROUP) ? SITE_PROMPT : "", groups.includes(BIZOPS_GROUP) ? BIZOPS_PROMPT : "", groups.includes(CODE_GROUP) || groups.includes(SELF_GROUP) ? [CODING_PROMPT, hostOn ? workspaceLine : "", selfOn ? SELF_CODE_PROMPT : ""].filter(Boolean).join("\n") : ""].filter(Boolean).join("\n"),
    // The clock goes in with every request (2026-11-18: dates were guessed wrong without it), then the memories.
    // Whether he refers back is read from his request alone: the prompt of a goal's session itself says "where you left off".
    prepare: async (request, signal) => { if (tools.get("email_draft")) await writingStyle.prepare(request, signal); },
    memoryBlock: (objective, sessionId, request = objective, asked) => [clockLine(now()), workspaceFor(request), orNothing(() => recentElsewhere(sessions, asked?.talk ?? sessionId, now(), request, asked?.messages, talk.forgotten)), learner.styleBlock(sessionId), memory.relevantBlock(objective, MEMORY_IN_PROMPT, undefined, { includePrivate: sessionHoldsPrivate(sessionId) }), styleFor(request, sessionId), directives.promptBlock(sessionHoldsPrivate(sessionId)), businessOs.constitution.promptBlock(sessionHoldsPrivate(sessionId))].filter(Boolean).join("\n\n"),
    // The small-window form (ADR-0282): the clock, fewer notes in less room, and every standing rule and constitution line.
    // Of how he likes to be answered only the unit he asked for is kept, as one line (E-2911): a wrong unit is a wrong answer to him.
    compactMemoryBlock: (objective, sessionId, request = objective) => [clockLine(now()), workspaceFor(request), orNothing(() => learner.unitLine(sessionId)), memory.relevantBlock(objective, COMPACT_MEMORY_NOTES, COMPACT_MEMORY_CHARS, { includePrivate: sessionHoldsPrivate(sessionId) }), styleFor(request, sessionId), directives.promptBlock(sessionHoldsPrivate(sessionId)), businessOs.constitution.promptBlock(sessionHoldsPrivate(sessionId))].filter(Boolean).join("\n\n"),
    // Private talk is quoted only where the conversation goes to providers that keep it private, or when he switched that rule off.
    earlierTalk: (asked, _sessionId, shown) => orNothing(() => talk.block(asked.said, {
      messages: asked.messages, ...(asked.pointsAt ? { pointsAt: asked.pointsAt } : {}), shown,
      private: settings.get().privateRouting === "off" || asked.messages.some((m) => m.privateData === true),
    })),
    skillsBlock: (objective, sessionId) => [skills.relevantBlock(objective, 4, { includePrivate: sessionHoldsPrivate(sessionId) }), knowledgeHint(knowledge, objective, { includePrivate: sessionHoldsPrivate(sessionId) }), customTools?.promptBlock() ?? ""].filter(Boolean).join("\n\n"),
    compactAboveChars: config.compactChars,
    onCompact: (id, replaced) => {
      // Nothing is lost: the full conversation is kept beside the sessions before the summary replaces it.
      // Redacted by pattern even with no secrets list (E-457).
      writeSessionArchive(sessionArchiveDir(config.dataDir), id, now(), replaced, (t) => logger.redact(t));
    },
    beforeSummary: (id) => readSessionArchive(sessionArchiveDir(config.dataDir), id),
    onSessionUpdated: (s) => sessions.save(savedForm(s, (t) => logger.redact(t), (t) => redactCode(t, secrets))),
    personality: () => { const s = settings.get(); return { responseLength: s.responseLength, friendliness: s.friendliness, customPersonality: s.customPersonality }; },
    ...(overrides.now ? { now: overrides.now } : {}),
  });
  /** What a private task asks him and the steps it shows him on the way are told to him like its answer: an inline reply to them stays private (E-1498). */
  const remembering = (h: HandleOptions): HandleOptions => ({
    ...h,
    ...(h.approve ? { approve: (req) => { if (taskHoldsPrivate()) privateWords.note(approvalQuestion(req)); return h.approve!(req); } } : {}),
    ...(h.onPlan ? { onPlan: (plan) => { if (taskHoldsPrivate()) for (const s of plan.steps) privateWords.name(s.title); h.onPlan!(plan); } } : {}),
  });
  /** "Email me ...", "... to my inbox": which address is his has to be known before a step is judged; after a start nobody had asked Gmail yet (E-2319). */
  let askedWhoHeIs = 0;
  const learnHim = async (text: string) => {
    if (!/\b(?:e-?mails?|mail|send|forward)\b/i.test(text) || !/\b(?:me|my|myself)\b/i.test(text) || now() - askedWhoHeIs < 10 * 60_000 || mailAccounts.list().every((a) => a.address)) return;
    askedWhoHeIs = now();
    await mailAccounts.learnAddresses(AbortSignal.timeout(4_000)).catch(() => undefined);
  };
  const handle = keepClaudeKeysOut(async (s, text, h) => { await learnHim(text); return inner.handle(s, text, h); }, { save: (s) => sessions.save(savedForm(s, (t) => logger.redact(t), (t) => redactCode(t, secrets))), logger, now, copy: Boolean(config.ownerName) });
  const testModels = (session: Session, text: string, test: { again: boolean }, h: HandleOptions = {}) => directTurn(session, text, {
    tool: STRESS_TOOL, input: { ...test },
    run: async () => {
      const r = await app.stressTest({
        again: test.again, ...(h.signal ? { signal: h.signal } : {}),
        onProgress: ({ services }) => h.onPlan?.({ steps: services.map((s) => ({ title: `Test ${s.total} ${s.service} ${s.total === 1 ? "model" : "models"}`, status: s.done === s.total ? "done" : "in_progress" })) }),
      });
      return { text: r.text, modelCalls: r.reused ? 0 : r.report.calls };
    },
  }, {
    now, save: (s) => sessions.save(savedForm(s, (t) => logger.redact(t), (t) => redactCode(t, secrets))), ...(h.onStep ? { onStep: h.onStep } : {}),
    record: (r) => {
      appendTask(tasksFile, r, (t) => logger.redact(t));
      experience.add(r);
      lastRecord.set(r.sessionId, r);
    },
  });
  // Counted so a restart can wait for the task that asked for it to finish its reply.
  const orchestrator: Orchestrator = {
    createSession: () => inner.createSession(),
    async handle(session, text, h) {
      inFlight++;
      try {
        await toolsThere(h?.signal); // before anything looks at the tools: "go ahead" on a shown list begins without a model's first call
        // The last place his safeword is taken out, whichever way the text came (ADR-0404); the chats did it before.
        const said = safeword.clean(text);
        // A test of his models is run by IMPEX itself: a model that is asked for it may be the one that is down (E-1840).
        const test = h?.unattended || h?.resume || h?.images?.length ? undefined : asksForModelTest(said);
        if (test) return await testModels(session, said, test, h);
        const reply = await changes.inTurn(session.id, () => handle(session, said, h && remembering(h.inbox ? { ...h, inbox: () => h.inbox!().map(safeword.clean) } : h)));
        if (reply.private) privateWords.note(reply.text);
        const own = guardChangesIn(reply.steps, selfRoot);
        return { ...reply, text: safeword.hide(reply.text), ...(own.length ? { notices: [...reply.notices, guardChanged(own)] } : {}) };
      } finally {
        safeword.check(); // a command of the task may have touched its file
        inFlight--;
      }
    },
  };
  logger.info("app_started", { providers: registry.ids(), groqModel: config.groq.model });
  const ownBrowser = overrides.browser ?? createInternalBrowser({ dataDir: config.dataDir, logger });
  // On the server, the Browser panel shows the PC's Chrome through the bridge while the PC is on.
  const pcToken = process.env.IMPEX_PC_TOKEN?.trim();
  const browser = pcToken && process.platform !== "win32" && !overrides.browser
    ? preferRemote(ownBrowser, { base: `http://127.0.0.1:${BRIDGE_PORT}`, token: pcToken, fetch: toPc })
    : ownBrowser;
  // ADR-0185: every conversation of Michael's own chats is recorded (redacted, local) and reviewed for defects when it ends.
  const sessionLog = config.sessionLog.enabled ? createSessionLog({
    dir: config.sessionLog.dir, idleMs: config.sessionLog.idleMs, redact: (t) => logger.redact(t), now,
    warn: (event, data) => logger.warn(event, data ?? {}),
    // On the server, the findings also go to the PC's IMPEX through the bridge, where the executive controller reads them.
    ...(process.env.IMPEX_PC_TOKEN?.trim() && process.platform !== "win32" && !overrides.browser ? { ship: async (review) => {
      const res = await toPc(`http://127.0.0.1:${BRIDGE_PORT}/v1/session-findings`, {
        method: "POST", headers: { authorization: `Bearer ${process.env.IMPEX_PC_TOKEN!.trim()}`, "content-type": "application/json" },
        body: JSON.stringify(review), signal: AbortSignal.timeout(10_000),
      });
      return res.ok;
    } } : {}),
    onReview: (r) => { if (r.findings.length) logger.info("session_reviewed", { channel: r.channel, findings: r.findings.length, worst: r.findings[0]!.severity }); },
  }) : undefined;
  const calls = createCallDesk({
    logger, now, ...(config.web.publicUrl ? { baseUrl: config.web.publicUrl } : {}),
    isPrivate: speaksPrivate,
    problem: () => !config.voice.calls ? "Live calls are switched off here (IMPEX_CALLS=off)."
      : !voice.canTranscribe() ? "I can't hear you on a call yet: speech-to-text isn't set up on this machine (a GROQ_API_KEY or a local Whisper server). Text works." : undefined,
  });
  // A job that stopped at an ended sign-in goes on by itself once he has signed in again (ADR-0514, part 3).
  const goOnStop = new AbortController();
  goOn = createGoOn({
    file: path.join(config.dataDir, "accounts-waiting.json"), now, signal: goOnStop.signal,
    endedAt: (id) => accounts?.endedAt(id), title: (id) => accounts?.list().find((x) => x.id === id)?.service ?? "The account", who: (id) => accounts?.list().find((x) => x.id === id)?.identity,
    load: (id) => sessions.load(id), redact: (t) => logger.redact(t),
    carryOn: (session, { say: _say, mode, signedIn, ...o }) => orchestrator.handle(session as Session, "continue", { ...o, ...(mode === "deepcode" ? { deepcode: true } : mode === "ultracode" ? { ultracode: true } : {}), resume: true, carriedOn: { signedIn } }),
    ask: askMichael, halted: () => halt.refusal("background"),
    tell: (text, title, session) => notifier.notify(text, { title, kind: "message", session }),
    runner: (id, work) => (app.sessionRunner ? app.sessionRunner(id, work) : work(goOnStop.signal)),
    warn: (event, detail) => logger.warn(event, { detail: logger.redact(detail).slice(0, 200) }),
  });
  const closers: Array<() => void> = [() => goOnStop.abort(RESTARTING), () => talk.close(), () => dive.close(), () => clearInterval(wordWatch), () => pcNews?.stop(), () => guardrails.stop(), () => calls.close(), () => clearInterval(quietTimer), () => imessageLink.close(), () => courier.stop(), () => proactive.stop(), () => sessionLog?.stop(), () => connections.close(), () => account.close(), () => browser.close(), () => void workspaceBrowsers.closeAll(), ...siteClosers, () => maintenanceJob.stop(), () => { processes.stopAll(); releaseOwn(protect.dataDir!); forgetDoor(); }];
  let closed = false;
  // Documents (ADR-0073): Word and web pages by code; PDFs printed by IMPEX's own Chrome.
  tools.add(ownFileTools({ dataDir: config.dataDir, workspace: path.resolve("workspace"), host: hostOn, ask: (req) => router.complete(req), hear: () => voice.canTranscribe() ? (a, m, s) => voice.transcribe(a, m, s) : undefined, watched: videos.watched }));
  tools.describeGroup(EDIT_GROUP, EDIT_DESCRIPTION);
  tools.add([transcribeTool({ workspace: path.resolve("workspace"), selfRoot, dataDir: config.dataDir, transcribe: (a, m, s) => voice.transcribe(a, m, s), can: () => voice.canTranscribe() })]);
  tools.add([compareTool({ workspace: path.resolve("workspace"), selfRoot, dataDir: config.dataDir, windows: platform === "win32", ...(hostOn ? { exec: hostShell } : {}) })]);
  tools.add(documentTools({ workspace: path.resolve("workspace"), selfRoot, dataDir: config.dataDir, ...(ownBrowser.printPdf ? { printPdf: (html: string) => ownBrowser.printPdf!(html) } : {}) }));
  /** Gives IMPEX the tools of its own computer once that is there. */
  let computerCame = (): void => undefined;
  async function installProviderKey(providerId: string, rawKey: string, storage: "legacy" | "vault" | "memory"): Promise<{ ok: true; models: string[] } | { ok: false; error: string }> {
    const key = rawKey.trim();
    const host = providerId === "modelhost" ? modelHostOf(key) : undefined;
    if (host && storage !== "legacy") return { ok: false, error: "Your own model server is connected on the Models page of the IMPEX window only." };
    if (providerId === "modelhost" && !host) return { ok: false, error: "That is not the line the setup command printed. It looks like 1-2-3-4.sslip.io:a-long-password." };
    if (providerId === "pollinations") {
      if (storage !== "vault" || vault.state() !== "unlocked") return { ok: false, error: "Unlock the encrypted vault first with /vault unlock; the Pollinations key is stored only in the vault." };
      if (!/^[\w.:-]{12,400}$/.test(key)) return { ok: false, error: "That does not look like a Pollinations API key." };
      vault.put("pollinations-api-key", key);
      secrets.push(key);
      logger.info("image_provider_key_added", { provider: "pollinations" });
      return { ok: true, models: ["image generation"] };
    }
    if (providerId === "anthropic" || providerId === "claude") return { ok: false, error: 'A Claude key costs money, so it has its own box: IMPEX window, Models page, "Paid help from Claude". There it is checked against the organization you name.' };
    const meta = freeProvider(providerId);
    const keyEnv = providerId === "groq" ? "GROQ_API_KEY" : meta?.keyEnv;
    if (!keyEnv || !KEY_NAMES.includes(keyEnv)) return { ok: false, error: "That provider takes no key here." };
    if (!/^[\w.:-]{12,400}$/.test(key)) return { ok: false, error: "That does not look like an API key." };
    // A provider whose key was refused is not "active": a new key replaces it, and the router forgets the refusal.
    if (registry.has(providerId as ProviderId) && router.providerStatus()[providerId as ProviderId] !== "disabled") return { ok: false, error: "That provider is already active." };
    const baseUrl = host ? host.baseUrl : providerId === "groq" ? GROQ_BASE_URL : (freeOn.find((p) => p.id === providerId)?.baseUrl ?? resolveBaseUrl(meta!.baseUrl, config.cloudflareAccountId));
    if (!baseUrl) return { ok: false, error: `${meta!.name} also needs its account ID: set CLOUDFLARE_ACCOUNT_ID (the 32-character ID on the Workers AI page; it is not a secret), then add the token again.` };
    try {
      await listModelRecords(baseUrl, host?.apiKey ?? key, overrides.fetch);
      if (meta?.openList && await keyRefused(baseUrl, key, overrides.fetch)) throw new Error("HTTP 401");
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      return { ok: false, error: /HTTP 40[13]/.test(detail) ? "The provider refused that key. Copy it again from its page." : `Could not reach the provider to check the key (${detail.slice(0, 80)}). Try again.` };
    }
    if (storage === "vault") vault.put(`provider.${providerId}`, key);
    else if (storage === "legacy") storeKey(config.dataDir, keyEnv, key);
    secrets.push(key, ...(host ? [host.apiKey] : [])); // never in a log line or a reply
    if (providerId === "groq") {
      groqKeyAdded = key;
      registry.add(new GroqProvider({ apiKey: key, reasoningEffort: GROQ_EFFORT[config.modelEffort], timeoutMs: config.timeoutMs, ...(overrides.fetch ? { fetch: overrides.fetch } : {}) }));
      if (config.discover) await discoverGroq();
      logger.info("provider_added", { provider: "groq" });
      return { ok: true, models: groqChain.map((m) => m.id) };
    }
    const mine = { id: meta!.id, baseUrl, apiKey: host?.apiKey ?? key };
    const at = freeOn.findIndex((p) => p.id === mine.id);
    if (at >= 0) freeOn[at] = mine;
    else freeOn.push(mine);
    if (!freeChosen.has(mine.id)) choose(mine.id, beforeList(mine));
    registry.add(freeAdapter(mine, overrides.fetch, config.ollamaContext));
    if (config.discover) await discoverFree(mine);
    if (host) computerCame();
    logger.info("provider_added", { provider: mine.id });
    return { ok: true, models: freeChosen.get(mine.id) ?? [] };
  }

  // What each business may reach (ADR-0091): its own keys and mailbox, the model router, and web search.
  const businessProviders = connectProviders({
    secret: (name) => (vault.state() === "unlocked" ? vault.get(name) : undefined),
    mail: mailAccounts,
    compose: businessComposer(router),
    search: (query) => searchUrls(webSearch, query, 8, { signal: AbortSignal.timeout(25_000), fetch: overrides.fetch ?? fetch, now }),
  });

  const askSingle = askOne({ registry, ledger, now, timeoutMs: CALL_TIMEOUT_MS });
  const stressDesk = createStressDesk({
    rows: () => app.models(), registry, ledger, call: askSingle, file: path.join(config.dataDir, "model-stress.json"), logger, now, timeZone: localZone,
    ...(overrides.sleep ? { sleep: overrides.sleep } : {}),
  });
  let scoutRun: Promise<ScoutReport & { summary: string }> | undefined;
  async function scoutOnce(opts: { sweep?: boolean; trial?: "skip" | "keep" }): Promise<ScoutReport & { summary: string }> {
    const sources: ScoutSource[] = [];
    const add = (id: string, baseUrl: string, apiKey: string | undefined) => {
      const b = BUDGETS[id];
      if (!b || !registry.has(id as ProviderId)) return;
      sources.push({ id, list: () => listModelRecords(baseUrl, apiKey, overrides.fetch, 20_000), budget: opts.sweep ? b.sweep : b.daily, gapMs: b.gapMs });
    };
    const groqKey = groqKeyAdded ?? config.secrets.groqApiKey;
    if (groqKey) add("groq", GROQ_BASE_URL, groqKey);
    for (const p of freeOn) if (!p.model || AGGREGATORS.has(p.id)) add(p.id, p.baseUrl, p.apiKey);
    const { state, report } = await runScout({
      sources, call: askSingle, state: readScout() ?? emptyState(), trial: opts.trial ?? config.scoutTrial, now, ...(opts.sweep ? { retryBusy: true } : {}),
      ...(overrides.sleep ? { sleep: overrides.sleep } : {}),
    });
    fs.mkdirSync(config.dataDir, { recursive: true });
    const tmp = `${scoutFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 1), "utf8");
    fs.renameSync(tmp, scoutFile);
    const summary = summarize(report);
    logger.info("model_scout", {
      verified: report.verified, added: report.added.length, gone: report.gone.length,
      probes: Object.values(report.providers).reduce((n, p) => n + p.probes, 0),
      providers: Object.fromEntries(Object.entries(report.providers).map(([id, p]) => [id, p.listError ? "list failed" : p.models.length])),
    });
    if (config.modelScout) {
      scoutState = state;
      await app.discoverModels();
    }
    return { ...report, summary };
  }

  // IMPEX Dive (ADR-0393). Its live model is no chat completion, so it is asked directly; every other model goes through the router.
  const liveKey = () => (registry.has("gemini") ? freeOn.find((p) => p.id === "gemini" && p.apiKey) : undefined);
  // On Linux (ADR-0501) its mouse, keyboard and reader need an X11 desktop; a server has none, and Wayland lets no program do that.
  const linuxDesk = platform === "linux" && !onServerHere, noLinux = linuxDesk ? noLinuxHands() : "a server has no desktop";
  const diveHere = platform === "win32" || platform === "darwin" || (linuxDesk && !noLinux);
  const linuxDive = linuxDesk && !noLinux && config.pcControl;
  const noHands = pcOn || macOn || linuxDive ? undefined : diveHere ? "computer control is off: IMPEX_PC_CONTROL=on in .env" : platform === "linux" ? noLinux : "the mouse and keyboard work only on Windows, on a Mac and on Linux";
  const dive = createDive({
    store: diveWithoutQuestions(createDiveStore(config.dataDir, { now, asksByDefault: () => autonomy() !== "full", warn: (detail) => logger.warn("dive_file", { detail }) }), guardrails.off),
    logger, now, autonomy, halted: () => halt.refusal("tool"), unsaid: (text) => safeword.clean(text),
    rules: () => forDive(shortRules(directives.active())),
    rule: standingRule({ gate, directives }),
    noLive: () => (liveKey() ? undefined : "it needs a free key from Google, once (aistudio.google.com/apikey)"),
    noHands, hears: voice.canTranscribe(),
    live(setup, tools, events) {
      const on = liveKey();
      return on ? createLiveBrain({ key: on.apiKey!, baseUrl: on.baseUrl, setup, tools, events, redact: (t) => logger.redact(t) }) : "there is no Gemini key, so I read the window's controls instead of looking.";
    },
    private: (setup, tools, events) => createPrivateBrain({
      setup, tools, events, isPhantom, redact: (t) => logger.redact(t), complete: (req) => router.complete(req),
      ...(voice.canTranscribe() ? { transcribe: async (wav: Buffer, signal: AbortSignal) => safeword.clean(await voice.transcribe(wav, "audio/wav", signal)) } : {}),
    }),
    // Learning and drawing (ADR-0444): general words go to a web search and a free model, and to the free picture service.
    teach: teacherWithMemory(createTeacher, {
      search: (query, signal) => searchUrls(webSearch, query, 5, { signal, fetch: overrides.fetch ?? fetch, now }),
      async read(url, signal) { const page = await fetchUrl.run({ url, maxChars: 5000 }, { signal, fetch: overrides.fetch ?? fetch, now }); return typeof page === "string" ? page : page.failed ? "" : page.text; },
      complete: (req) => router.complete(req),
    }, knowledge, now),
    // What Dive notes for itself after doing something is IMPEX's knowledge too (owner, 2026-12-31: "when Skydive learns something, IMPEX should benefit").
    found(task, how, o) {
      shared.found({ title: `How to ${task}`.slice(0, 120), subject: task.slice(0, 60), what: `How Dive did this with mouse and keyboard on the screen, noted in its own words ${o.shown ? "after the window changed following its steps" : "without a change seen on the screen"}.`, how, ...(o.shown ? { worked: "seen" as const } : {}), ...(o.secret ? { private: true } : {}) });
    },
    find: createFinder({
      search: (query, signal) => searchUrls(webSearch, query, 5, { signal, fetch: overrides.fetch ?? fetch, now }),
      async read(url, signal) { const page = await fetchUrl.run({ url, maxChars: 5000 }, { signal, fetch: overrides.fetch ?? fetch, now }); return typeof page === "string" ? page : page.failed ? "" : page.text; },
      complete: (req) => router.complete(req),
    }),
    // What long-term memory holds about the user (ADR-0135), for Dive's steps: to Google's model only what is not marked private.
    about: aboutFrom(memory),
    think: createThinker((req) => router.complete(req)),
    picture: createPictureMaker({ fetch: overrides.fetch ?? fetch }),
    humanize: (text, signal, secret, keep, student) => humanize(humanAsk("dive", secret), text, { signal, keep, ...(student ? { student } : {}) }),
    hands: (onEvent) => noHands ?? startHands({ onEvent }),
    // Computer control off is about the mouse and keyboard; whether passwords are on the screen has to be known all the same.
    ...(diveHere ? { eyes: (onEvent: (e: HandsEvent) => void) => startHands({ onEvent, eyesOnly: true }) } : {}),
  });

  const app: App = {
    dive, config, folderPlaces, machines, orchestrator, usage, router, logger, memory, bring, skills, knowledge, sharedKnowledge: shared, proposals, sessions, experience, insights, schedule, schedules, goals, workspaces: workspaceStore.forTenant("owner"), workspaceOutputs, halt, workflows, vault, tools, modelPlan, grants,
    get providers() { return registry.ids(); }, inbox, notifier, quiet, byEmail, directives, standing, recovery, proactive, mutes, businessOs, businessProviders, gate, prompts, lists, people, changes, sendLater, followUps, lookFor, bills, records, meetings: meetingStore, dueTodos: () => { for (const s of [lists, people]) sayDueTodos(s, schedule, now()); sayHabitNudges(records, schedule, now()); }, webPush, imessageLink, approvals, askMichael, settings, autonomy, voice, calls, browser, connections, connectionSetup, accounts, observer,
    mailAccounts, processes, hands, contactNamed: (name) => contacts.resolve(name), contactPhoneConfirmed: (id, number) => contacts.confirmPhone(id, number),
    ...(pcControl ? { pcControl } : {}), goOn,
    pcScopes: { set: (sessionId, scopes) => void (scopes ? sessionScopes.set(sessionId, scopes) : sessionScopes.delete(sessionId)) },
    get gmail() {
      const account = connectionSetup.account();
      return account ? (account.gmail ? account.client : undefined) : legacyGmail;
    },
    get googleToken() {
      const account = connectionSetup.account();
      return account ? (account.calendar ? account.client.token : undefined) : legacyGmail ? (signal?: AbortSignal) => legacyGmail.token(signal) : undefined;
    },
    toldPrivate: (text) => privateWords.note(text),
    ...(customTools ? { customTools } : {}),
    ledger, claude, account,
    modelOf: (provider) =>
      provider === "groq" ? (groqChain[0]?.id ?? config.groq.model) : provider === "custom" ? (custom[0]?.id ?? "") : (freeChosen.get(provider)?.[0] ?? ""),
    async discoverModels() {
      if (!canDiscover) return [];
      const found: Array<{ provider: ProviderId; model: string }> = [];
      await Promise.all([
        discoverGroq(),
        ...freeOn.filter((p) => (!p.model || AGGREGATORS.has(p.id)) && registry.has(p.id)).map(async (p) => {
          const models = await discoverFree(p);
          if (models?.[0]) found.push({ provider: p.id, model: models[0] });
        }),
      ]);
      noteRotation();
      return found;
    },
    // One run at a time: two overlapping runs would each start from the old file, spend the same test budget twice
    // and the later write would drop what the other learned (E-43 audit, refresh races). A second caller gets the
    // run already under way.
    runModelScout(opts = {}) {
      scoutRun ??= scoutOnce(opts).finally(() => (scoutRun = undefined));
      return scoutRun;
    },
    stressTest: (opts) => stressDesk.run(opts),
    models() {
      const used = new Map(ledger.snapshot().map((u) => [u.key, u]));
      return router.models().map((m) => {
        const u = used.get(`${m.provider}/${m.model}`);
        return {
          ...m, providerName: PROVIDER_NAMES[m.provider],
          limits: u?.limits ?? {}, minute: u?.minute ?? { requests: 0, tokens: 0 }, day: u?.day ?? { requests: 0, tokens: 0 },
          calls: u?.calls ?? 0, refusals: u?.refusals ?? 0,
          ...(u?.why ? { why: u.why } : {}),
        };
      });
    },
    privateRoutes: privateReport,
    modelProviders() {
      const rows: ProviderRow[] = [
        { id: "groq", name: "Groq", on: registry.has("groq"), keyless: false, takesKey: true, keyUrl: "console.groq.com/keys", free: "free: fast open models, about 8,000 tokens a minute and 1,000 requests a day for each model", models: registry.has("groq") ? groqChain.map((m) => m.id) : [] },
      ];
      for (const p of FREE_PROVIDERS) {
        const on = registry.has(p.id);
        rows.push({ id: p.id, name: p.name, on, keyless: Boolean(p.keyless), takesKey: Boolean(p.keyEnv), keyUrl: p.keyUrl, free: p.free, models: on ? (freeChosen.get(p.id) ?? []) : [] });
      }
      return rows;
    },
    openModels() {
      const rotation = modelCandidates().filter(({ provider }) => registry.has(provider));
      return OPEN_MODELS.map((card): OpenModelRow => {
        let status: OpenModelRow["status"] = "Setup needed";
        if ("model" in card) {
          if (rotation.some(({ id, provider }) => (card.route === provider || (card.route === "hosted" && provider !== "custom" && provider !== "ollama"))
            && (id === card.model || id.split("/").at(-1) === card.model))) status = "In rotation";
          else if (card.route === "embedding" && installedOllama.has(card.model)) status = "Configured";
          else if (card.route === "kokoro" && kokoroOn) status = "Configured";
        }
        return { ...card, status };
      });
    },
    addKey: (provider, key) => installProviderKey(provider, key, "legacy"),
    disconnectModelHost() {
      if (!registry.remove("modelhost")) return { ok: false, error: "Your own model server is not connected." };
      const at = freeOn.findIndex((p) => p.id === "modelhost");
      if (at >= 0) freeOn.splice(at, 1);
      freeChosen.delete("modelhost");
      hostModels = [];
      tools.remove(COMPUTER_TOOLS);
      void workspaceBrowsers.closeFar().catch(() => undefined);
      const { MODELHOST_API_KEY: kept, ...rest } = storedKeys(config.dataDir);
      if (kept) storeKeys(config.dataDir, rest);
      logger.info("provider_removed", { provider: "modelhost" });
      // A line in .env is his own file: IMPEX says so instead of changing it.
      const written = process.env.MODELHOST_API_KEY?.trim();
      return { ok: true, ...(written && written !== kept ? { note: "It is off until IMPEX restarts: its line is in the .env file (MODELHOST_API_KEY). Take it out there." } : {}) };
    },
    async addVaultKey(provider, key) {
      if (vault.state() !== "unlocked") return { ok: false, error: "Unlock the encrypted vault first with /vault unlock <passphrase>." };
      return installProviderKey(provider, key, "vault");
    },
    async activateVaultKeys() {
      if (vault.state() !== "unlocked") return 0;
      refreshGoogleTools();
      let activated = 0;
      for (const name of vault.list().filter((n) => n.startsWith("provider."))) {
        const provider = name.slice("provider.".length);
        if (registry.has(provider as ProviderId)) continue;
        const key = vault.get(name);
        if (!key) continue;
        const result = await installProviderKey(provider, key, "memory");
        if (result.ok) activated++;
        else logger.warn("vault_provider_key_not_activated", { provider, reason: result.error.slice(0, 120) });
      }
      return activated;
    },
    decideProposal(id, accept) {
      const p = proposals.take(id);
      if (!p) return undefined;
      const kind = p.kind === "lesson" ? "lesson" : "skill";
      if (accept && kind === "lesson") insights.add({ when: p.description, advice: p.steps, source: "self", ...(p.private ? { private: true as const } : {}) });
      else if (accept) skills.save(p.name, p.description, p.steps, "model", p.private === true);
      return { saved: accept, kind };
    },
    settled: async () => {
      while (reflecting.size) await Promise.all(reflecting);
    },
    recentTasks: (limit) => recentTasks(tasksFile, limit), activity,
    setLocalUrl: (url) => void (localUrl = url),
    localUrl: () => localUrl,
    windowSeen: () => void (windowSeenAt = now()),
    windowOpen: () => now() - windowSeenAt < 20_000,
    safeword, guardrails,
    get self() { return selfOn && journal ? { root: selfRoot, journal } : undefined; },
    onSelf(then) { if (selfOn && journal) then({ root: selfRoot, journal }); else selfWaits.push(then); },
    setRestarter: (fn) => void (restarter = fn),
    restart: (note) => restarter?.(note),
    busy: () => inFlight > 0,
    ...(sessionLog ? { sessionLog } : {}),
    toolsComing: (work) => { toolsWork = work; const over = () => { if (toolsWork === work) toolsWork = undefined; }; void work.then(over, over); },
    onClose: (fn) => { if (closed) fn(); else closers.push(fn); }, // what starts after the end is closed at once (E-1557)
    close: () => { closed = true; closers.splice(0).forEach((c) => c()); },
  };
  // What IMPEX can do and what it needs from Michael, from its real setup (ADR-0074).
  tools.add([capabilitiesTool(() => ({
    groups: app.tools.groups().map((g) => ({ name: g.name, description: g.description, tools: g.tools.length })),
    tools: app.tools.specs().length,
    connections: app.connections.list().map((c) => ({ name: c.name, status: c.status })),
    has: {
      gmail: Boolean(app.gmail), telegram: Boolean(config.secrets.telegramToken), sms: Boolean(config.secrets.twilio),
      groq: Boolean(config.secrets.groqApiKey), openai: Boolean(config.secrets.openaiApiKey), elevenlabs: Boolean(config.secrets.elevenLabsApiKey),
      calendarFeed: Boolean(config.calendarIcs), pcControl: pcOn || macOn, dive: pcOn || macOn || linuxDive, browser: true, selfEdit: selfOn,
      publicServer: Boolean(process.env.IMPEX_PUBLIC_URL?.trim()), publishing: Boolean(app.tools.get("site_publish")),
      whatsapp: false,
    },
  }), {
    // The closest tools for a job and what to do when none fits (ADR-0250); the registry is read at the time of the question.
    find: (need) => {
      const entries = [...capabilityEntries(app.tools.manifest(), strategy.reliability), ...(adapterStore?.entries() ?? [])];
      const have = app.connections.list();
      const connectable = [
        ...have.map((c) => ({ name: c.name, title: c.title, description: `${c.title} ${c.about}`, status: c.status as string, named: namesService(need, KNOWN_SERVICES.find((k) => k.id === c.name)?.names ?? [c.name, c.title.toLowerCase()]) })),
        ...KNOWN_SERVICES.filter((k) => !have.some((c) => c.name === k.id)).map((k) => ({ name: k.id, title: k.title, description: k.about, status: "known", named: namesService(need, k.names) })),
      ];
      return describeRoute(need, routeFor(need, entries, connectable, Boolean(adapterStore)));
    },
    strategy: (about) => strategy.report(about),
  })]);
  // Self-knowledge (ADR-0078): live state, known issues, latest updates.
  tools.add([selfStatusTool({
    root: path.resolve(import.meta.dirname, ".."),
    live: () => {
      const where = process.env.IMPEX_PUBLIC_URL?.trim() ? "the Oracle server" : "Michael's PC";
      let health: string | undefined;
      try { health = healthText(checkHealth({ dataDir: config.dataDir, root: path.resolve(import.meta.dirname, ".."), now: now(), tidy: false, where: where === "the Oracle server" ? "The server" : "Your PC" }), where === "the Oracle server" ? "The server" : "Your PC"); } catch { /* not readable here */ }
      const jobs = schedule.list();
      return { where, uptimeH: Math.round(process.uptime() / 3600), ...(health ? { health } : {}), connections: app.connections.list().map((c) => ({ name: c.name, status: c.status })), jobs: { total: jobs.length, triggers: jobs.filter((j) => j.trigger).length }, goals: goals.list().filter((g) => g.status === "active").length };
    },
  })]);
  tools.add(dashboardTools(app));
  tools.add(backupTools({ dataDir: config.dataDir, dir: config.backups.dir, now, group: DASHBOARD_GROUP, restart: (note) => app.restart(note) }));
  tools.describeGroup(COMPUTER_GROUP, COMPUTER_DESCRIPTION);
  computerCame = () => { if (ownComputer.on() && !tools.get("computer_run")) tools.add(computerTools({ computer: ownComputer, workspace: path.resolve("workspace"), canSee: () => router.canSee() })); };
  computerCame();
  tools.add(ownModelTools({
    on: () => registry.has("modelhost"),
    list: async () => { const p = freeOn.find((x) => x.id === "modelhost"); if (p) await discoverFree(p); return hostModels; },
    ask: async (model, question, ctx) => (await router.complete({ ownModel: model, system: "Answer the question. Be clear and brief.", messages: [{ role: "user", text: question }], maxTokens: 2_048, sessionId: ctx.sessionId ?? "own-model", signal: ctx.signal })).text,
  }));
  tools.add(modelTools({ models: () => app.models(), providers: () => app.modelProviders(), refresh: () => app.discoverModels(), addKey: (p, k) => app.addKey(p, k), maxWaitMs: config.maxWaitMs, claude: () => claude.line(), stress: (o) => app.stressTest(o) }));
  return app;
}

export interface McpStatus {
  connected: Array<{ name: string; tools: number }>;
  failed: Array<{ name: string; error: string }>;
}

/**
 * Start every server in impex.mcp.json and register its tools, then reconnect the hosted connections
 * Michael or IMPEX added earlier (data/connections.json). Failures are reported, not fatal.
 */
export async function connectMcp(app: App, configFile: string, opts: { timeoutMs?: number } = {}): Promise<McpStatus> {
  const servers = loadMcpConfig(configFile);
  const status: McpStatus = { connected: [], failed: [] };
  await Promise.all([
    ...Object.entries(servers).map(async ([name, raw]) => {
      try {
        // Playwright's browser server drives IMPEX's own Chrome (the one in the Browser panel), started first.
        // If that Chrome cannot start, the browser server starts its own as before.
        // An `npx <package>` server runs from its copy in ~/impex-tools when there is one (no registry download).
        const local = "command" in raw ? preferLocalInstall(raw) : raw;
        let cfg = local;
        const wanted = "command" in local && process.env.IMPEX_INTERNAL_BROWSER !== "off" && useInternalBrowser(local, app.browser.endpoint) !== local;
        if (wanted && "command" in local) {
          // The address is read after the start: it moves when another program sits on the usual port (E-2235).
          try { await app.browser.ensure(); cfg = useInternalBrowser(local, app.browser.endpoint); } catch (e) { app.logger.warn("browser_failed", { detail: e instanceof Error ? e.message : String(e) }); }
        }
        // Closed with IMPEX from the moment it runs: one that had not answered yet kept a start that had failed alive (E-1557).
        const client = await McpClient.connect(name, cfg, { timeoutMs: opts.timeoutMs ?? ("command" in cfg && cfg.command === "npx" ? 90_000 : 20_000), started: (c) => app.onClose(() => c.close()) });
        const listed = await mcpTools(name, client, cfg, (tool, why) => app.logger.warn("mcp_tool_skipped", { server: name, tool, reason: why }));
        // A local server is a program on this machine: "where work runs" governs its tools (ADR-0097).
        const tools = "command" in cfg ? listed.map((t) => ({ ...t, runsOnHost: true })) : listed;
        app.tools.add(tools);
        if (cfg.deferred && tools[0]?.group) app.tools.describeGroup(tools[0].group, cfg.deferred);
        status.connected.push({ name, tools: tools.length });
        app.logger.info("mcp_connected", { server: name, tools: tools.length });
      } catch (e) {
        const error = app.logger.redact(e instanceof Error ? e.message : String(e));
        status.failed.push({ name, error });
        app.logger.warn("mcp_failed", { server: name, detail: error });
      }
    }),
    app.discoverModels(),
    app.connections.connectAll().then(() => {
      for (const c of app.connections.list()) {
        if (c.status === "connected") status.connected.push({ name: c.name, tools: c.tools });
        else status.failed.push({ name: c.name, error: c.status === "sign_in" ? "waiting for a sign-in" : (c.error ?? "not connected") });
      }
      // Said once per start: without it these connectors looked forgotten after a restart.
      const waiting = app.connections.list().filter((c) => c.waitingForVault);
      if (waiting.length) {
        void app.notifier.notify(`${waiting.map((c) => c.title).join(", ")} ${waiting.length === 1 ? "is" : "are"} set up but waiting for the vault, which locks whenever IMPEX restarts. Unlock the vault and ${waiting.length === 1 ? "it reconnects" : "they reconnect"} by ${waiting.length === 1 ? "itself" : "themselves"}; nothing needs setting up again.`, { title: "IMPEX: connectors waiting for the vault", kind: "message" }).catch(() => {});
      }
    }),
  ]);
  // Said once per start: until a start with the fence, commands, browsers and connectors that are programs do nothing here.
  const off = programsOff();
  if (off) void app.notifier.notify(`On the server I start no programs right now, because the protection around them did not come on (${off}). Talking, mail and reminders work. Restarting me there tries it again.`, { title: "IMPEX: commands on the server are off", kind: "alert", category: "problem", key: "fence-off" }).catch(() => {});
  status.connected.sort((a, b) => a.name.localeCompare(b.name));
  return status;
}
