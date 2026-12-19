// The ODD model without any UI: parse, serialize and edit ODD text.
export * from "./oddTypes.ts";
export { parseOdd } from "./oddModel.ts";
export { serializeElementSpec } from "./oddSerialize.ts";
export { spliceElementSpec } from "./oddSplice.ts";
export { addSpec, deleteSpec, inheritable, pasteSpec, updateSpec, type EditResult } from "./edit.ts";
export { formatOdd } from "./oddFormat.ts";
export { normalizeXPathFields } from "./xpathUtils.ts";
export { validateElementSpecXml, validateTemplateXml, validateXmlFragment } from "./templateValidation.ts";
