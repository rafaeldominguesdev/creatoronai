// O esbuild embute o arquivo .wasm no dist/main.js como bytes.
declare module "*.wasm" {
  const bytes: Uint8Array;
  export default bytes;
}

// O three.js traz o meshoptimizer sem os tipos.
declare module "three/examples/jsm/libs/meshopt_simplifier.module.js" {
  export const MeshoptSimplifier: {
    ready: Promise<void>;
    simplifyWithAttributes(
      indices: Uint32Array,
      positions: Float32Array,
      positionStride: number,
      attributes: Float32Array,
      attributeStride: number,
      weights: number[],
      lock: Uint8Array | null,
      targetIndexCount: number,
      targetError: number,
      flags?: ("LockBorder" | "Sparse" | "ErrorAbsolute" | "Prune" | "Regularize" | "Permissive")[],
    ): [Uint32Array, number];
  };
}
