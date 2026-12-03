import test, { describe } from "node:test"
import assert from "node:assert"
import fs from "fs"
import { SCHEMA_FILE, PATCH_DEFS, nullable, partial, withPatchDefs } from "./config-schema.js"

const schema = JSON.parse(fs.readFileSync(SCHEMA_FILE, "utf-8"))

describe("quartz-plugins.schema.json", () => {
  test("the extends definitions are up to date (node quartz/cli/config-schema.js)", () => {
    assert.deepStrictEqual(withPatchDefs(schema), schema)
  })

  test("a config with extends is read as changes, a config without as a whole config", () => {
    assert.deepStrictEqual(schema.if, { required: ["extends"] })
    for (const key of ["configuration", "layout"]) {
      assert.strictEqual(schema.properties[key].$ref, `#/$defs/${key}Patch`)
      assert.strictEqual(schema.else.properties[key].$ref, `#/$defs/${key}`)
    }
    assert.strictEqual(schema.properties.plugins.items.$ref, "#/$defs/pluginPatch")
    assert.strictEqual(schema.else.properties.plugins.items.$ref, "#/$defs/plugin")
    assert.deepStrictEqual(Object.values(PATCH_DEFS).sort(), ["configuration", "layout", "plugin"])
  })

  test("with extends, null removes a setting, but not one Quartz has no default for", () => {
    const configuration = schema.$defs.configurationPatch.properties
    assert.deepStrictEqual(configuration.baseUrl.type, ["string", "null"])
    assert.strictEqual(configuration.pageTitle.type, "string")
    assert.strictEqual(configuration.theme.type, "object")
    assert.deepStrictEqual(configuration.theme.properties.colors.type, "object")
    const plugin = schema.$defs.pluginPatch
    assert.deepStrictEqual(plugin.required, ["source"])
    assert.deepStrictEqual(plugin.properties.options.type, ["object", "null"])
    assert.deepStrictEqual(plugin.properties.layout.type, ["object", "null"])
    assert.strictEqual(plugin.properties.enabled.type, "boolean")
  })
})

describe("nullable / partial", () => {
  test("adds null to types, enums, alternatives and references once", () => {
    assert.deepStrictEqual(nullable({ type: "string", enum: ["a"] }), {
      type: ["string", "null"],
      enum: ["a", null],
    })
    assert.deepStrictEqual(nullable({ oneOf: [{ type: "string" }, { type: "boolean" }] }), {
      oneOf: [{ type: "string" }, { type: "boolean" }, { type: "null" }],
    })
    const alreadyNullable = { oneOf: [{ type: "null" }, { type: "object", required: ["a"] }] }
    assert.deepStrictEqual(nullable(alreadyNullable), alreadyNullable)
    assert.deepStrictEqual(nullable({ $ref: "#/$defs/font", description: "d" }), {
      description: "d",
      anyOf: [{ $ref: "#/$defs/font" }, { type: "null" }],
    })
  })

  test("makes objects partial all the way down, but leaves array items whole", () => {
    const node = {
      type: "object",
      required: ["a", "b"],
      properties: {
        a: { type: "object", required: ["x"], properties: { x: { type: "string" } } },
        b: { type: "number" },
        list: { type: "array", items: { type: "object", required: ["y"] } },
      },
      additionalProperties: { type: "object", properties: { z: { type: "number" } } },
    }
    assert.deepStrictEqual(partial(node), {
      type: "object",
      properties: {
        a: { type: "object", properties: { x: { type: "string" } } },
        b: { type: "number" },
        list: { type: ["array", "null"], items: { type: "object", required: ["y"] } },
      },
      additionalProperties: {
        type: ["object", "null"],
        properties: { z: { type: ["number", "null"] } },
      },
    })
  })

  test("keeps the keys it is told to keep", () => {
    const node = {
      type: "object",
      required: ["source", "enabled"],
      properties: {
        source: { type: "string" },
        enabled: { type: "boolean" },
        order: { type: "number" },
      },
    }
    assert.deepStrictEqual(partial(node, { keys: ["source", "enabled"], required: ["source"] }), {
      type: "object",
      required: ["source"],
      properties: {
        source: { type: "string" },
        enabled: { type: "boolean" },
        order: { type: ["number", "null"] },
      },
    })
  })
})
