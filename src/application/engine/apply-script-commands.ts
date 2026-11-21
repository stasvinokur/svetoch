import { validateScriptBatch, type ScriptCommand } from "@domain/engine/scripting/script-command";
import { MAX_SCRIPT_COMMANDS } from "@domain/engine/scripting/script-limits";
import type { ScriptEvent, ScriptRuntime } from "../ports/script-runtime";

const MAX_PENDING_SCRIPT_BATCHES = 4;

interface StepScriptRuntime extends ScriptRuntime {
  onSimulationStep?(): void;
}

function isClear(command: unknown): boolean {
  return command !== null && typeof command === "object" && "type" in command && command.type === "clear";
}

export class ApplyScriptCommands {
  private readonly pending: ScriptCommand[][] = [];
  private pendingChanged?: () => void;
  private appliedLightCount = 0;
  private pendingLightCount = 0;
  private generation = 0;

  constructor(
    private readonly runtime: StepScriptRuntime,
    private width: number,
    private height: number,
    private readonly pixelsPerUnit: number,
    private apply: (command: ScriptCommand) => void,
    private readonly materials?: ReadonlyMap<string, number>,
  ) {}

  get hasPending(): boolean { return this.pending.length > 0; }

  watchPending(listener: () => void): void {
    this.pendingChanged = listener;
  }

  run(source: string, emit: (event: ScriptEvent) => void): void {
    const generation = this.generation;
    this.runtime.run(source, (event) => {
      if (generation !== this.generation) return;
      if (event.type === "complete") {
        const hadPending = this.hasPending;
        try {
          const clears = Array.isArray(event.commands) && event.commands.length <= MAX_SCRIPT_COMMANDS
            && event.commands.some(isClear);
          const batch = validateScriptBatch(event.commands, this.width, this.height, this.pixelsPerUnit,
            clears ? this.appliedLightCount : this.pendingLightCount, this.materials);
          if (batch.commands.length > 0) {
            if (!clears && this.pending.length === MAX_PENDING_SCRIPT_BATCHES) throw new Error("Очередь команд Python заполнена");
            if (clears) this.pending.length = 0;
            this.pending.push(batch.commands);
            this.pendingLightCount = batch.lightCount;
          }
          event.accept?.();
        } catch (error) {
          emit({ type: "error", text: error instanceof Error ? error.message : String(error) });
          return;
        }
        if (hadPending !== this.hasPending) this.pendingChanged?.();
      }
      emit(event);
    });
  }

  setTarget(width: number, height: number, apply: (command: ScriptCommand) => void): void {
    this.reset();
    this.width = width;
    this.height = height;
    this.apply = apply;
  }

  interrupt(): void {
    this.runtime.interrupt();
    this.generation++;
    this.discardPending();
  }

  reset(): void {
    this.generation++;
    this.discardPending();
    this.appliedLightCount = this.pendingLightCount = 0;
    this.runtime.interrupt();
  }

  private discardPending(): void {
    if (!this.hasPending) return;
    this.pending.length = 0;
    this.pendingLightCount = this.appliedLightCount;
    this.pendingChanged?.();
  }

  readonly beginStep = (): void => {
    for (let i = 0; i < this.pending.length; i++) {
      const batch = this.pending[i];
      for (let j = 0; j < batch.length; j++) this.apply(batch[j]);
    }
    this.appliedLightCount = this.pendingLightCount;
    this.discardPending();
    this.runtime.onSimulationStep?.();
  };
}
