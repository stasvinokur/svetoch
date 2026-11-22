function compileShader(gl: WebGL2RenderingContext, type: number, name: string, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error(`${name}: не удалось создать шейдер`);

  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
}

function checkShader(gl: WebGL2RenderingContext, shader: WebGLShader, name: string, source: string): void {
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return;
  const lines = source.split("\n").map((line, index) => `${index + 1} | ${line}`).join("\n");
  throw new Error(`${name}: ошибка компиляции\n${gl.getShaderInfoLog(shader) ?? ""}\n${lines}`);
}

/** Submit compilation and link before querying any potentially blocking status. */
export function linkProgram(gl: WebGL2RenderingContext, name: string, vertex: string, fragment: string) {
  const program = gl.createProgram();
  if (!program) throw new Error(`${name}: не удалось создать программу`);

  let vertexShader: WebGLShader | undefined;
  let fragmentShader: WebGLShader | undefined;
  try {
    vertexShader = compileShader(gl, gl.VERTEX_SHADER, `${name} (vertex)`, vertex);
    fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, `${name} (fragment)`, fragment);
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);
  } catch (error) {
    gl.deleteProgram(program);
    if (vertexShader) gl.deleteShader(vertexShader);
    if (fragmentShader) gl.deleteShader(fragmentShader);
    throw error;
  }

  const vertexHandle = vertexShader;
  const fragmentHandle = fragmentShader;
  let pending = true;
  return {
    program,
    finish(): void {
      if (!pending) return;
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        checkShader(gl, vertexHandle, `${name} (vertex)`, vertex);
        checkShader(gl, fragmentHandle, `${name} (fragment)`, fragment);
        throw new Error(`${name}: ошибка линковки\n${gl.getProgramInfoLog(program) ?? ""}`);
      }
      gl.detachShader(program, vertexHandle);
      gl.detachShader(program, fragmentHandle);
      gl.deleteShader(vertexHandle);
      gl.deleteShader(fragmentHandle);
      pending = false;
    },
    destroy(): void {
      gl.deleteProgram(program);
      if (pending) {
        gl.deleteShader(vertexHandle);
        gl.deleteShader(fragmentHandle);
        pending = false;
      }
    },
  };
}

export function createProgram(gl: WebGL2RenderingContext, name: string, vertex: string, fragment: string): WebGLProgram {
  const link = linkProgram(gl, name, vertex, fragment);
  try {
    link.finish();
    return link.program;
  } catch (error) {
    link.destroy();
    throw error;
  }
}
