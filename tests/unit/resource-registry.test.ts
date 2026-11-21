import { expect, test } from "vitest";
import { ResourceRegistry } from "@infra/webgl2/resource-registry";

test("keeps stable handles and rebuilds dependencies in registration order", () => {
  const registry = new ResourceRegistry();
  let generation = 0;
  const buffer = registry.register({
    create: () => ({ generation: ++generation }),
    destroy: () => {},
  });
  const vertexArray = registry.register({
    create: () => ({ buffer: buffer.current }),
    destroy: () => {},
  });

  expect(vertexArray.current?.buffer).toBe(buffer.current);
  registry.invalidate();
  expect(buffer.current).toBeNull();
  expect(vertexArray.current).toBeNull();

  registry.restore();
  expect(buffer.current?.generation).toBe(2);
  expect(vertexArray.current?.buffer).toBe(buffer.current);
});

test("disposes partially restored resources and can retry", () => {
  const registry = new ResourceRegistry();
  let fail = false;
  const released: string[] = [];
  const first = registry.register({
    create: () => ({ name: "first" }),
    destroy: (resource) => { released.push(resource.name); },
  });
  const second = registry.register({
    create: () => ({ name: "second" }),
    destroy: (resource) => { released.push(resource.name); },
  });
  const last = registry.register({
    create: () => {
      if (fail) throw new Error("creation failed");
      return { name: "last" };
    },
    destroy: (resource) => { released.push(resource.name); },
  });

  registry.invalidate();
  fail = true;
  expect(() => registry.restore()).toThrow("creation failed");
  expect(released).toEqual(["second", "first"]);
  expect([first.current, second.current, last.current]).toEqual([null, null, null]);

  fail = false;
  registry.restore();
  expect([first.current?.name, second.current?.name, last.current?.name]).toEqual(["first", "second", "last"]);
});

test("a released resource is destroyed once and excluded from restoration", () => {
  const registry = new ResourceRegistry();
  const released: number[] = [];
  const original = registry.register({
    create: () => ({ value: 1 }),
    destroy: ({ value }) => { released.push(value); },
  });
  original.release();
  original.release();
  const replacement = registry.register({
    create: () => ({ value: 2 }),
    destroy: ({ value }) => { released.push(value); },
  });
  registry.invalidate();
  registry.restore();

  expect(original.current).toBeNull();
  expect(replacement.current?.value).toBe(2);
  expect(released).toEqual([1]);
});
