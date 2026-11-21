import { validateScriptBatch, type ScriptCommand } from "@domain/engine/scripting/script-command";
import type { ScriptEvent, ScriptRuntime } from "../ports/script-runtime";

export class ApplyScriptCommands {
  private readonly pending: ScriptCommand[] = [];
  private lightCount = 0;
  private generation = 0;

  constructor(
    private readonly runtime: ScriptRuntime,
    private width: number,
    private height: number,
    private readonly pixelsPerUnit: number,
    private apply: (command: ScriptCommand) => void,
    private readonly materials?: ReadonlyMap<string, number>,
  ) {}

  run(source: string, emit: (event: ScriptEvent) => void): void {
    const generation = this.generation;
    this.runtime.run(source, (event) => {
      if (generation !== this.generation) return;
      if (event.type === "complete") {
        try {
          const batch = validateScriptBatch(event.commands, this.width, this.height, this.pixelsPerUnit, this.lightCount, this.materials);
          for (const command of batch.commands) this.pending.push(command);
          this.lightCount = batch.lightCount;
          event.accept?.();
        } catch (error) {
          emit({ type: "error", text: error instanceof Error ? error.message : String(error) });
          return;
        }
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

  reset(): void {
    this.generation++;
    this.pending.length = 0;
    this.lightCount = 0;
    this.runtime.interrupt();
  }

  readonly beginStep = (): void => {
    for (let i = 0; i < this.pending.length; i++) this.apply(this.pending[i]);
    this.pending.length = 0;
  };
}
