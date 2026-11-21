function compileShader(gl: WebGL2RenderingContext, type: number, name: string, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error(`${name}: не удалось создать шейдер`);

  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;

  const log = gl.getShaderInfoLog(shader);
  gl.deleteShader(shader);
  const lines = source.split("\n").map((line, index) => `${index + 1} | ${line}`).join("\n");
  throw new Error(`${name}: ошибка компиляции\n${log ?? ""}\n${lines}`);
}

export function createProgram(gl: WebGL2RenderingContext, name: string, vertex: string, fragment: string): WebGLProgram {
  const vertexShader = compileShader(gl, gl.VERTEX_SHADER, `${name} (vertex)`, vertex);
  let fragmentShader: WebGLShader | undefined;
  let program: WebGLProgram | null = null;
  try {
    fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, `${name} (fragment)`, fragment);
    program = gl.createProgram();
    if (!program) throw new Error(`${name}: не удалось создать программу`);

    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`${name}: ошибка линковки\n${gl.getProgramInfoLog(program) ?? ""}`);
    }

    gl.detachShader(program, vertexShader);
    gl.detachShader(program, fragmentShader);
    return program;
  } catch (error) {
    if (program) gl.deleteProgram(program);
    throw error;
  } finally {
    gl.deleteShader(vertexShader);
    if (fragmentShader) gl.deleteShader(fragmentShader);
  }
}
