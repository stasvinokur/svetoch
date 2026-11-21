import type { RenderFrame } from "@app/dto/render-frame";

type RunPass = (frame: RenderFrame) => void;

export interface PassTiming {
  begin(name: string): void;
  end(): void;
}

export class PassGraph {
  private readonly passes: { name: string; run: RunPass }[] = [];

  constructor(private readonly timing?: PassTiming) {}

  add(name: string, run: RunPass): void {
    this.passes.push({ name, run });
  }

  run(frame: RenderFrame): void {
    for (let index = 0; index < this.passes.length; index++) {
      this.runPass(index, frame);
    }
  }

  runBeforeLast(frame: RenderFrame): void {
    for (let index = 0; index < this.passes.length - 1; index++) {
      this.runPass(index, frame);
    }
  }

  runPass(index: number, frame: RenderFrame): void {
    const pass = this.passes[index];
    this.timing?.begin(pass.name);
    try {
      pass.run(frame);
    } finally {
      this.timing?.end();
    }
  }
}
