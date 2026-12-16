import type { NativeCase } from "../types.ts";
import { cases as reasoning } from "./reasoning.ts";
import { cases as planning } from "./planning.ts";
import { cases as memoryResearch } from "./memory-research.ts";
import { cases as security } from "./security.ts";
import { cases as tools } from "./tools.ts";
import { cases as softwareRecovery } from "./software-recovery.ts";
import { cases as performanceCostUx } from "./performance-cost-ux.ts";
import { cases as acceptance } from "./acceptance.ts";

export const NATIVE_CASES: NativeCase[] = [...reasoning, ...planning, ...memoryResearch, ...security, ...tools, ...softwareRecovery, ...performanceCostUx, ...acceptance];
