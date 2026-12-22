// O esbuild embute o arquivo .wasm no dist/main.js como bytes.
declare module "*.wasm" {
  const bytes: Uint8Array;
  export default bytes;
}
