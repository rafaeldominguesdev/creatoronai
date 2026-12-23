import { z } from "zod";

// A lista de ferramentas entra inteira na conversa da IA. O zod escreve muita coisa que não ajuda a decidir nada
// (limites de número inteiro do JavaScript, cada número de um [x,y,z], "ou nulo"): aqui sai só o que ela usa.
// A conferência dos argumentos continua sendo a do zod, com todas as regras.

type Json = Record<string, any>;

export function shortSchema(schema: z.ZodType): Json {
  return clean(z.toJSONSchema(schema, { io: "input" })) as Json;
}

function clean(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(clean);
  if (!node || typeof node !== "object") return node;
  let { $schema: _s, additionalProperties, propertyNames: _p, ...o } = node as Json;
  if (additionalProperties && typeof additionalProperties === "object" && Object.keys(additionalProperties).length) o.additionalProperties = clean(additionalProperties);
  if (o.minimum === Number.MIN_SAFE_INTEGER) delete o.minimum;
  if (o.maximum === Number.MAX_SAFE_INTEGER) delete o.maximum;
  if (o.const !== undefined) delete o.type;
  if (Array.isArray(o.anyOf)) {
    const real = o.anyOf.filter((s: Json) => s.type !== "null");
    if (real.length === 1) {
      const { anyOf: _a, ...rest } = o;
      o = { ...real[0], ...rest };
    }
  }
  // [x,y,z]: "3 números" em vez de descrever cada um.
  if (Array.isArray(o.prefixItems) && new Set(o.prefixItems.map((i: unknown) => JSON.stringify(i))).size === 1) {
    const { prefixItems, items: _i, ...rest } = o;
    o = { ...rest, items: prefixItems[0], minItems: prefixItems.length, maxItems: prefixItems.length };
  }
  for (const k of ["items", "prefixItems", "anyOf", "oneOf"]) if (o[k] !== undefined) o[k] = clean(o[k]);
  if (o.properties) o.properties = Object.fromEntries(Object.entries(o.properties).map(([k, v]) => [k, clean(v)]));
  return o;
}
