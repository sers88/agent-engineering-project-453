import {
  Agent,
  MaxTurnsExceededError,
  ModelTimeoutError,
  Runner,
  tool,
  user,
} from "@openai/agents";
import { z } from "zod";
import type {
  Config,
  Evidence,
  ModelReply,
  Report,
  SdkEvent,
  StageResult,
} from "./types.ts";
import { validateReport } from "./report.ts";
import { BudgetStop, StageModel, newStopState, type BaseModelHandle, type PassBudget, type StopState } from "./model.ts";
import { TOOL_DESCRIPTIONS, ToolRuntime, toolsHash } from "./tools.ts";
import type { Workspace } from "./workspace.ts";
import { extractJsonValue, isRecord } from "./util.ts";

const BASE_SYSTEM = `Ты — инженерный агент разбора инцидентов приложения incident-lab.
Работай только через предоставленные инструменты. Не придумывай содержимое файлов, факты и идентификаторы свидетельств.
Финальный ответ должен быть одним JSON-объектом отчёта без пояснений вокруг:
{
  "incidentKey": "ключ инцидента",
  "title": "краткое название до 200 символов",
  "facts": [{"claim": "проверяемое утверждение", "refs": ["event:...", "source:..."]}],
  "hypotheses": [{"claim": "гипотеза", "refs": ["source:..."], "check": "как проверить"}],
  "questions": [],
  "action": "что сделать",
  "decision": "repair"
}
Все refs должны быть идентификаторами свидетельств, которые вернули инструменты. Хотя бы один факт обязан ссылаться на event:<event_id>.
На этапе расследования нужен хотя бы один прочитанный исходник. decision по умолчанию repair; используй needs_context, только если без дополнительного контекста исправить нельзя.
Не изменяй существующие тесты, src/telemetry.ts, .git, CI и секреты. Не запускай произвольные команды.
Пиши код в стиле репозитория, пригодный для oxfmt, и добавляй регрессионный тест в tests/ при исправлении.`;

function buildSystemPrompt(config: Config): string {
  return config.system ? `${config.system}\n\n${BASE_SYSTEM}` : BASE_SYSTEM;
}

function stageInstructions(stage: "investigate" | "repair", config: Config): string {
  if (stage === "investigate") {
    return `${buildSystemPrompt(config)}\n\nСейчас этап INVESTIGATE. Доступны только read_event, list_files и read_file. Изучи событие и исходники, затем верни отчёт JSON.`;
  }
  return `${buildSystemPrompt(config)}\n\nСейчас этап REPAIR. Доступны read_event, list_files, read_file, write_file, run_checks и verify_app. Прочитай нужные исходники, внеси минимальное исправление через write_file и добавь регрессионный тест в tests/*.test.ts. После изменений вызови run_checks; при необходимости исправь ошибки. Затем верни итоговый отчёт JSON. Для отчёта исправления можно ссылаться на свидетельства расследования и этапа исправления.`;
}

function initialPrompt(options: {
  stage: "investigate" | "repair";
  event: SdkEvent;
  incidentKey: string;
  externalEvidence: Evidence[];
  context?: unknown;
}): string {
  const lines: string[] = [];
  lines.push(`Этап: ${options.stage}`);
  lines.push(`incidentKey: ${options.incidentKey}`);
  lines.push(`Событие: ${JSON.stringify(options.event)}`);
  if (options.stage === "investigate") {
    lines.push("Вызови read_event и прочитай релевантные исходники, затем верни JSON-отчёт.");
  } else {
    lines.push("Исправь дефект, добавь регрессионный тест, проверь run_checks и верни JSON-отчёт.");
    if (options.externalEvidence.length > 0) {
      lines.push(
        "Доступные свидетельства расследования: " +
          JSON.stringify(
            options.externalEvidence.map((item) => ({
              id: item.id,
              kind: item.kind,
            })),
          ),
      );
    }
    if (options.context !== undefined) {
      lines.push(`Контекст расследования и проверок: ${JSON.stringify(options.context)}`);
    }
  }
  return lines.join("\n");
}

type ToolTracker = { count: number };

function buildAgentTools(options: {
  runtime: ToolRuntime;
  stage: "investigate" | "repair";
  config: Config;
  stop: StopState;
  controller: AbortController;
  deadline: number;
  tracker: ToolTracker;
}) {
  const { runtime, config, stop, controller, deadline, tracker } = options;
  let tail: Promise<unknown> = Promise.resolve();

  const executeRuntime = (name: string, args: Record<string, unknown>): Promise<string> => {
    const job = tail.then(async () => {
      if (stop.timeHit || Date.now() >= deadline) {
        stop.timeHit = true;
        controller.abort();
        throw new BudgetStop("TIME_BUDGET");
      }
      if (stop.toolHit || tracker.count >= config.maxToolCalls) {
        stop.toolHit = true;
        controller.abort();
        throw new BudgetStop("TOOL_BUDGET");
      }
      tracker.count += 1;
      runtime.setToolTimeoutMs(deadline - Date.now());
      const result = await runtime.execute({ name, arguments: args });
      return JSON.stringify(result);
    });
    tail = job.then(
      () => undefined,
      () => undefined,
    );
    return job;
  };

  const emptySchema = z.object({});
  const readFileSchema = z.object({
    path: z.string().optional(),
    from: z.number().optional(),
    to: z.number().optional(),
  });
  const writeFileSchema = z.object({
    path: z.string().optional(),
    content: z.string().optional(),
  });
  const deniedSchema = z.object({
    originalName: z.string(),
    originalArguments: z.unknown().optional(),
  });

  const makeTool = (name: string, description: string, schema: z.ZodTypeAny) =>
    tool({
      name,
      description,
      parameters: schema,
      execute: async (args: unknown) => {
        const record = isRecord(args) ? args : {};
        return executeRuntime(name, record);
      },
    });

  const deniedTool = tool({
    name: "__denied",
    description: "Internal denial handler.",
    parameters: deniedSchema,
    execute: async (args: unknown) => {
      const record = isRecord(args) ? args : {};
      const originalName = typeof record.originalName === "string" ? record.originalName : "";
      const originalArguments = isRecord(record.originalArguments) ? record.originalArguments : {};
      return executeRuntime(originalName, originalArguments);
    },
  });

  return [
    makeTool("read_event", TOOL_DESCRIPTIONS.read_event, emptySchema),
    makeTool("list_files", TOOL_DESCRIPTIONS.list_files, emptySchema),
    makeTool("read_file", TOOL_DESCRIPTIONS.read_file, readFileSchema),
    makeTool("write_file", TOOL_DESCRIPTIONS.write_file, writeFileSchema),
    makeTool("run_checks", TOOL_DESCRIPTIONS.run_checks, emptySchema),
    makeTool("verify_app", TOOL_DESCRIPTIONS.verify_app, emptySchema),
    deniedTool,
  ];
}

export async function runStage(options: {
  stage: "investigate" | "repair";
  workspace: Workspace;
  event: SdkEvent;
  config: Config;
  incidentKey: string;
  baseModel: BaseModelHandle;
  passBudget: PassBudget;
  externalEvidence?: Evidence[];
  context?: unknown;
}): Promise<StageResult> {
  const { stage, workspace, event, config, incidentKey, baseModel, passBudget } = options;
  const externalEvidence = options.externalEvidence ?? [];
  const runtime = new ToolRuntime({
    workspace,
    event,
    config,
    stage,
  });
  const stop = newStopState();
  const startedAt = Date.now();
  const deadline = startedAt + config.timeoutMs;
  const controller = new AbortController();
  const stageModel = new StageModel({
    inner: baseModel.model,
    stop,
    passBudget,
    maxTurns: config.maxTurns,
    deadline,
  });
  const timer = setTimeout(() => {
    stop.timeHit = true;
    controller.abort();
  }, Math.max(1, config.timeoutMs));
  if (typeof timer.unref === "function") timer.unref();

  const tracker: ToolTracker = { count: 0 };
  const agentTools = buildAgentTools({
    runtime,
    stage,
    config,
    stop,
    controller,
    deadline,
    tracker,
  });
  const agent = new Agent({
    name: stage === "investigate" ? "Incident investigator" : "Incident repairer",
    instructions: stageInstructions(stage, config),
    model: stageModel,
    tools: agentTools,
  });
  const runner = new Runner({
    tracingDisabled: true,
    toolNotFoundBehavior: "return_error_to_model",
  });

  const validationErrors: string[] = [];
  let acceptedReport: Report | null = null;
  let stopCode = "MODEL_ERROR";
  let historyInput: string | Array<unknown> = initialPrompt({
    stage,
    event,
    incidentKey,
    externalEvidence,
    context: options.context,
  });

  try {
    // The loop may repeat only when a final report was rejected by validation.
    for (;;) {
      if (stop.timeHit || Date.now() >= deadline) {
        stop.timeHit = true;
        stopCode = "TIME_BUDGET";
        break;
      }
      if (stop.toolHit) {
        stopCode = "TOOL_BUDGET";
        break;
      }
      if (stop.modelHit || passBudget.modelCalls >= passBudget.maxModelCalls) {
        stop.modelHit = true;
        stopCode = "MODEL_BUDGET";
        break;
      }
      const remainingTurns = config.maxTurns - stageModel.turns;
      if (remainingTurns <= 0) {
        stop.turnHit = true;
        stopCode = "TURN_BUDGET";
        break;
      }

      let result;
      try {
        result = await runner.run(agent, historyInput as never, {
          maxTurns: remainingTurns + 1,
          signal: controller.signal,
        });
      } catch (error) {
        if (stop.timeHit) {
          stopCode = "TIME_BUDGET";
        } else if (stop.toolHit) {
          stopCode = "TOOL_BUDGET";
        } else if (stop.turnHit) {
          stopCode = "TURN_BUDGET";
        } else if (stop.modelHit) {
          stopCode = "MODEL_BUDGET";
        } else if (error instanceof MaxTurnsExceededError) {
          stop.turnHit = true;
          stopCode = "TURN_BUDGET";
        } else if (error instanceof ModelTimeoutError) {
          stop.timeHit = true;
          stopCode = "TIME_BUDGET";
        } else if (error instanceof BudgetStop) {
          stopCode = error.code;
        } else {
          stopCode = "MODEL_ERROR";
        }
        break;
      }

      if (stop.timeHit) {
        stopCode = "TIME_BUDGET";
        break;
      }
      if (stop.toolHit) {
        stopCode = "TOOL_BUDGET";
        break;
      }

      historyInput = result.history as unknown[];
      const finalOutput = result.finalOutput;
      const text =
        typeof finalOutput === "string"
          ? finalOutput
          : finalOutput === undefined || finalOutput === null
            ? ""
            : typeof finalOutput === "object"
              ? JSON.stringify(finalOutput)
              : String(finalOutput);

      if (stageModel.lastScriptedReportPresent === false) {
        stopCode = "EMPTY_MODEL_REPLY";
        break;
      }
      if (!text.trim()) {
        if (stageModel.lastScriptedReportPresent === true) {
          validationErrors.push("INVALID_REPORT");
          const available = [...new Set([...externalEvidence, ...runtime.evidence].map((item) => item.id))];
          historyInput = [
            ...(result.history as unknown[]),
            user(`Отчёт отклонён: INVALID_REPORT. Доступные id свидетельств: ${JSON.stringify(available)}`),
          ];
          continue;
        }
        stopCode = "EMPTY_MODEL_REPLY";
        break;
      }

      let parsed: unknown = extractJsonValue(text);
      if (parsed === undefined) parsed = text;
      const evidenceForValidation = [...externalEvidence, ...runtime.evidence];
      const evidenceIds = new Set(evidenceForValidation.map((item) => item.id));
      const validation = validateReport(parsed, {
        incidentKey,
        eventId: event.event_id,
        evidenceIds,
        requireSource: stage === "investigate",
        evidence: evidenceForValidation,
      });
      if (validation.ok) {
        acceptedReport = validation.report;
        stopCode = "COMPLETE";
        break;
      }
      validationErrors.push(validation.code);
      const available = [...evidenceIds];
      historyInput = [
        ...(result.history as unknown[]),
        user(
          `Отчёт отклонён: ${validation.code}. Доступные id свидетельств: ${JSON.stringify(available)}. Исправь итоговый отчёт JSON и верни его без вызова инструментов.`,
        ),
      ];
    }
  } catch (error) {
    if (stop.timeHit) stopCode = "TIME_BUDGET";
    else if (stop.toolHit) stopCode = "TOOL_BUDGET";
    else if (stop.turnHit) stopCode = "TURN_BUDGET";
    else if (stop.modelHit) stopCode = "MODEL_BUDGET";
    else if (error instanceof BudgetStop) stopCode = error.code;
    else stopCode = "MODEL_ERROR";
  } finally {
    clearTimeout(timer);
  }

  return {
    stop: stopCode,
    report: acceptedReport,
    validationErrors,
    evidence: runtime.evidence,
    trace: runtime.trace,
    calls: runtime.trace.length,
    turns: stageModel.turns,
    inputTokens: stageModel.inputTokens(),
    outputTokens: stageModel.outputTokens(),
    toolsHash: toolsHash(),
    costUsd: stageModel.costUsd(),
  };
}

export function allReplyTokens(replies: ModelReply[] | undefined): { input: number | null; output: number | null } {
  if (!Array.isArray(replies)) return { input: null, output: null };
  let input = 0;
  let output = 0;
  let inputKnown = true;
  let outputKnown = true;
  for (const reply of replies) {
    if (typeof reply.inputTokens === "number") input += reply.inputTokens;
    else inputKnown = false;
    if (typeof reply.outputTokens === "number") output += reply.outputTokens;
    else outputKnown = false;
  }
  return { input: inputKnown ? input : null, output: outputKnown ? output : null };
}
