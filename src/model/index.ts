// The ODD model without any UI: parse, serialize and edit ODD text.
export * from "./oddTypes.ts";
export { parseOdd } from "./oddModel.ts";
export { serializeElementSpec } from "./oddSerialize.ts";
export { spliceElementSpec } from "./oddSplice.ts";
export { addNewElement, addedNamespaces, addSchemaSpec, addSpec, deleteSpec, inheritable, pasteSpec, updateSpec, withoutRules, type EditResult, type NewElement } from "./edit.ts";
export { formatOdd } from "./oddFormat.ts";
export { normalizeXPathFields } from "./xpathUtils.ts";
export { validateElementSpecXml, validateTemplateXml, validateXmlFragment } from "./templateValidation.ts";
export { setModuleRef, toggleElement, chosen, type ModuleChoice } from "./schemaEdit.ts";
export { setMetaField, metaTargets, type MetaField, type MetaTargets } from "./metaEdit.ts";
export { serializeAttList, serializeAttDef } from "./schemaParts.ts";
