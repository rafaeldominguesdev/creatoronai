declare module "gltf-validator" {
  export function validateBytes(data: Uint8Array, options?: object): Promise<any>;
}
