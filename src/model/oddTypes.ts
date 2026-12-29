/**
 * Shared data model for the visual ODD editor. No imports, so it can be used
 * from anywhere: the parsing and text edits in src/model, the form in src/ui.
 *
 * The shape mirrors the subset of the TEI processing model that the TEI
 * Publisher ODD editor supported: a `schemaSpec` of `elementSpec`s, each
 * holding a tree of `model` / `modelGrp` / `modelSequence` rules.
 */

export type ModelType = "model" | "modelGrp" | "modelSequence";

export interface Param {
  name: string;
  value: string;
  /** true → `<pb:set-param>`, false → `<param>`. */
  set: boolean;
}

export interface Rendition {
  scope?: string;
  css: string;
}

export interface ModelNode {
  type: ModelType;
  output?: string;
  predicate?: string;
  /** Only meaningful on `type === "model"`. */
  behaviour?: string;
  /** ODD attribute `cssClass`. */
  css?: string;
  /** ODD attribute `useSourceRendition`. */
  sourcerend?: boolean;
  /** ODD attribute `pb:mode`. */
  mode?: string;
  /** Inner XML of the rule's `<desc>`, verbatim. */
  desc?: string;
  /** Inner content of `<pb:template>`, verbatim. */
  template?: string;
  params: Param[];
  renditions: Rendition[];
  /** Nested rules, for `modelGrp` / `modelSequence`. */
  models: ModelNode[];
  /** True when this rule contains markup the form does not model. */
  hasUnmodeled?: boolean;
}

export interface ElementSpec {
  ident: string;
  mode?: string;
  /** Namespace of an element the ODD adds; none means TEI's. */
  ns?: string;
  /** Inner XML of the element-level `<desc>`, verbatim. */
  desc?: string;
  models: ModelNode[];
  /** Source offset range of the whole `<elementSpec>` (host-side only). */
  range?: { start: number; end: number };
  /** True when a rule inside holds markup the form does not model — and drops. */
  hasUnmodeled?: boolean;
  /**
   * Names of the spec's children neither form edits (`content`, `classes`, …).
   * They are spliced through unchanged on save.
   */
  otherChildren?: string[];
  /** The source of those children, for showing them. */
  kept?: RawChild[];
  /**
   * The `<attDef>`s of the spec's `<attList>`, for the schema view; undefined when
   * it has none. Anything else in the `<attList>` (`attRef`, a nested `attList`)
   * stays as written.
   */
  attributes?: AttDef[];
  /**
   * A new `<classes>` from the schema view, to replace the one written (null
   * removes it). Not parsed: the parsed one is among `kept`.
   */
  classesEdit?: ClassesEdit | null;
  /** The inside of a new `<content>` from the schema view; null removes it. */
  contentEdit?: string | null;
}

/** A `<classes>`: mode="change" adds to TEI's classes, a member with delete leaves one. */
export interface ClassesEdit {
  mode?: "change";
  members: { key: string; delete?: boolean }[];
}

/** A child element the form doesn't edit, kept as written. */
export interface RawChild {
  name: string;
  /** Its source, lines after the first without the indentation of its own line. */
  xml: string;
  /** Where it is in the ODD text, for an elementSpec's own children. */
  range?: { start: number; end: number };
}

/** An `<attDef>`: adds, changes, replaces or deletes an attribute. */
export interface AttDef {
  ident: string;
  /** add, change, replace or delete; none in an elementSpec that adds the element. */
  mode?: string;
  /** req, rec, opt, … */
  usage?: string;
  /** Inner XML of its `<desc>`. */
  desc?: string;
  valList?: ValList;
  /** Its other attributes (`ns`, `xml:id`, …): [name as written, value]. */
  attrs?: [string, string][];
  /** `<datatype>`, `<defaultVal>`, `<remarks>` and the like, kept as written. */
  children?: RawChild[];
  /** Source offset range of the `<attDef>`, when it was read from the ODD. */
  range?: { start: number; end: number };
}

/** A `<valList>`: the values an attribute takes. */
export interface ValList {
  /** closed, semi or open. */
  type?: string;
  /** add, change, replace or delete. */
  mode?: string;
  items: ValItem[];
}

export interface ValItem {
  ident: string;
  mode?: string;
  /** Inner XML of its `<desc>`. */
  desc?: string;
  /** `<gloss>`, `<paramList>` and the like, kept as written. */
  children?: RawChild[];
}

/** A `<moduleRef>`: a TEI module, all of its elements or a choice of them. */
export interface ModuleRef {
  /** The module's name; undefined for a moduleRef pointing to a URL. */
  key?: string;
  include?: string[];
  except?: string[];
  /** Source offset range of the element. */
  range?: { start: number; end: number };
}

export interface OddMeta {
  ident?: string;
  source?: string;
  ns?: string;
  start?: string;
  title?: string;
  titleShort?: string;
  description?: string;
  cssFile?: string;
}

/** What an ODD does to a class. The editor shows its effect but doesn't edit it. */
export interface ClassSpec {
  ident: string;
  mode?: string;
  attributes?: AttDef[];
  /** Source offset range of the whole `<classSpec>`. */
  range?: { start: number; end: number };
}

export interface OddModel {
  meta: OddMeta;
  elementSpecs: ElementSpec[];
  /** The `<classSpec>`s directly in `<schemaSpec>`, in document order. */
  classSpecs: ClassSpec[];
  /** The `<moduleRef>`s directly in `<schemaSpec>`, in document order. */
  modules: ModuleRef[];
  /** Range of the `<schemaSpec>` start tag (for editing meta attributes). */
  metaRange?: { start: number; end: number };
  /**
   * Offset of `</schemaSpec>` (insertion point for new elementSpecs); for a
   * self-closing `<schemaSpec … />` the offset of the `/` in `/>`, see
   * {@link schemaSpecSelfClosing}.
   */
  schemaSpecBodyEnd?: number;
  /** True when `<schemaSpec>` is written as a self-closing tag with no body. */
  schemaSpecSelfClosing?: boolean;
  /** Leading indent of an `<elementSpec>` line, e.g. "                ". */
  elementSpecIndent: string;
  /** One indentation step, e.g. "    " or "\t". */
  indentUnit: string;
  /** True when the document has no `<schemaSpec>` to edit. */
  empty?: boolean;
  /** Set when the document is not well-formed XML. */
  xmlError?: string;
}

/** Behaviours offered in the dropdown; anything else lands in "custom". */
export const BEHAVIOURS = [
  "anchor",
  "alternate",
  "block",
  "body",
  "break",
  "cell",
  "document",
  "figure",
  "graphic",
  "heading",
  "index",
  "inline",
  "link",
  "list",
  "listItem",
  "metadata",
  "note",
  "omit",
  "paragraph",
  "pass-through",
  "row",
  "section",
  "table",
  "text",
  "title",
  "webcomponent",
];

/**
 * Parameters each behaviour takes besides `content`, with their descriptions, from
 * "Available Behaviours" in the TEI Publisher documentation. Offered as suggestions:
 * a model may pass any parameter it likes.
 */
export const BEHAVIOUR_PARAMS: Record<string, [name: string, description: string][]> = {
  alternate: [["default", "the content to display by default"], ["alternate", "alternate content"], ["persistent", "(optional, web) show a persistent popup on click instead of a tooltip on hover if parameter evaluates to an effective boolean value of true"]],
  anchor: [["id", "the id"]],
  break: [["type", "e.g. \"page\", \"column\", \"line\""], ["label", "e.g. \"p. 13v\""]],
  cit: [["source", "the citation source"]],
  figure: [["title", "a caption"]],
  graphic: [["url", "the url to load the graphic from"], ["width", "the width of the graphic, e.g. \"300px\", \"50%\" ..."], ["height", "the height of the graphic, e.g. \"300px\", \"50%\" ..."], ["scale", "a scaling factor to apply. If specified, width and height will be output as percentage based on the scaling factor, which should be a number between 0 and 1."], ["title", "a title for the graphics element. Usually not shown directly."]],
  heading: [["level", "the structural level of this heading. In HTML mode, this translates to <h1>, <h2> etc."]],
  link: [["uri", "the link url"], ["target", "identifier of the tab to open the link in (only web output)"]],
  list: [["type", "The type of list: use \"ordered\" for an enumerated list, or \"custom\" to specify item labels in combination with the n parameter on each listItem. The default is \"unordered\" for a list of bullet points."]],
  listItem: [["n", "a label to use for the item"]],
  "pass-through": [],
  note: [["place", "defines the placement of the note, e.g. \"margin\", \"footnote\" ..."], ["label", "the label to use for the footnote reference, usually a number."]],
  webcomponent: [["name", "the tag name to use for the custom element. Must be a string value."]],
};

/** Every behaviour takes the content to process. */
export const CONTENT_PARAM: [string, string] = ["content", "the content to process (default: the node's content)"];

/** Base output channels. */
const BASE_OUTPUTS = ["docx", "epub", "fo", "latex", "markdown", "plain", "print", "typst", "web"];

/** Output channels whose templates are XML fragments (not CDATA text). */
export const XML_TEMPLATE_OUTPUTS = ["web", "print", "epub"] as const;

/** True when a model's template should be well-formed XML, not CDATA text. */
export function isXmlTemplateOutput(output?: string): boolean {
  if (!output) {
    return true;
  }
  const base = output.startsWith("opm-") ? output.slice(4) : output;
  return (XML_TEMPLATE_OUTPUTS as readonly string[]).includes(base);
}

/** Output channels offered in the dropdown — each base channel plus its `opm-` variant. */
export const OUTPUTS = [...BASE_OUTPUTS, ...BASE_OUTPUTS.map((o) => `opm-${o}`)];

/** outputRendition scopes. */
export const SCOPES = ["before", "after"];

/** elementSpec modes. */
export const MODES = ["change", "add", "replace", "delete"];

/** attDef modes. */
export const ATT_MODES = ["add", "change", "replace", "delete"];

/** attDef usage values. */
export const USAGES: [string, string][] = [["req", "required"], ["rec", "recommended"], ["opt", "optional"], ["mwa", "mandatory when applicable"], ["rwa", "recommended when applicable"]];

/** valList types. */
export const VALLIST_TYPES = ["closed", "semi", "open"];

/**
 * What the ODD content model permits on each kind of rule, after
 * `teipublisher_odds.xsd`. `output`, `useSourceRendition` and the `att.global`
 * attributes are allowed on all three and so are not listed.
 */
export interface RuleSchema {
  behaviour: boolean;
  predicate: boolean;
  cssClass: boolean;
  /** `pb:mode` */
  pbMode: boolean;
  /** `pb:template` */
  template: boolean;
  /** `param` / `pb:set-param` */
  params: boolean;
  /** How many `<outputRendition>` children are allowed. */
  renditions: number;
  /** Which rule types may be nested inside. */
  nested: ModelType[];
}

export const RULE_SCHEMA: Record<ModelType, RuleSchema> = {
  model: {
    behaviour: true,
    predicate: true,
    cssClass: true,
    pbMode: true,
    template: true,
    params: true,
    renditions: Infinity,
    nested: [],
  },
  modelGrp: {
    behaviour: false,
    predicate: false,
    cssClass: false,
    pbMode: false,
    template: false,
    params: false,
    renditions: 1,
    nested: ["model", "modelSequence"],
  },
  modelSequence: {
    behaviour: false,
    predicate: true,
    cssClass: false,
    pbMode: false,
    template: false,
    params: false,
    renditions: 0,
    nested: ["model"],
  },
};

/** In-memory clipboard payload shared across graphical editor webviews. */
export type OddClipboard =
  | { kind: "model"; data: ModelNode }
  | { kind: "elementSpec"; data: ElementSpec };

export type OddClipboardState = OddClipboard | null;
