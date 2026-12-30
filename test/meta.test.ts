import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from '@xml-tools/parser';
import { parseOdd } from '../src/model/oddModel.ts';
import { metaTargets, setMetaField } from '../src/model/metaEdit.ts';

/** The shape of TEI Publisher's docbook.odd: title with a desc inside, short title, CSS rendition. */
const DOCBOOK = `<?xml version="1.0" encoding="UTF-8"?>
<TEI xmlns="http://www.tei-c.org/ns/1.0">
    <teiHeader>
        <fileDesc>
            <titleStmt>
                <title> Processing Model for Docbook v5 <desc>Processing of Docbook format</desc>
                </title>
                <title type="short">Docbook v5 </title>
            </titleStmt>
            <publicationStmt>
                <publisher>e-editiones</publisher>
            </publicationStmt>
        </fileDesc>
        <encodingDesc>
            <tagsDecl>
                <rendition xml:id="bold">font-weight: bold;</rendition>
                <rendition source="docbook.css"/>
            </tagsDecl>
        </encodingDesc>
    </teiHeader>
    <text>
        <body>
            <schemaSpec start="TEI teiCorpus" ident="docbook" ns="http://docbook.org/ns/docbook">
                <elementSpec ident="article">
                    <model behaviour="block"/>
                </elementSpec>
            </schemaSpec>
        </body>
    </text>
</TEI>
`;

/** serafin.odd's shape: title and desc on one line. */
const SERAFIN = `<TEI xmlns="http://www.tei-c.org/ns/1.0">
    <teiHeader>
        <fileDesc>
            <titleStmt>
                <title>Serafin Letters <desc>15th c. manuscript correspondence</desc></title>
            </titleStmt>
        </fileDesc>
    </teiHeader>
    <text><body>
        <schemaSpec ident="serafin" source="teipublisher.odd">
            <elementSpec ident="p" mode="change">
                <model behaviour="paragraph"/>
            </elementSpec>
        </schemaSpec>
    </body></text>
</TEI>
`;

/** True when the text parses without errors. */
function wellFormed(text: string): boolean {
  const { lexErrors, parseErrors } = parse(text);
  return lexErrors.length === 0 && parseErrors.length === 0;
}

test('parseOdd reads the metadata from the teiHeader and schemaSpec', () => {
  const meta = parseOdd(DOCBOOK).meta;
  assert.equal(meta.title, 'Processing Model for Docbook v5');
  assert.equal(meta.titleShort, 'Docbook v5');
  assert.equal(meta.description, 'Processing of Docbook format');
  assert.equal(meta.cssFile, 'docbook.css');
  assert.equal(meta.ns, 'http://docbook.org/ns/docbook');
  assert.equal(meta.ident, 'docbook');
  assert.equal(meta.source, undefined);
});

test('a title edit replaces the text and keeps the desc and the layout', () => {
  const out = setMetaField(DOCBOOK, 'title', 'My Title');
  assert.ok(wellFormed(out));
  assert.match(out, /<title> My Title <desc>Processing of Docbook format<\/desc>\n {16}<\/title>/);
  const meta = parseOdd(out).meta;
  assert.equal(meta.title, 'My Title');
  assert.equal(meta.description, 'Processing of Docbook format');
  // nothing else moves
  assert.match(out, /<schemaSpec start="TEI teiCorpus" ident="docbook" ns="http:\/\/docbook.org\/ns\/docbook">/);
});

test('a title edit on one line keeps the desc behind a single space', () => {
  const out = setMetaField(SERAFIN, 'title', 'New Letters');
  assert.match(out, /<title>New Letters <desc>15th c. manuscript correspondence<\/desc><\/title>/);
  assert.equal(parseOdd(out).meta.title, 'New Letters');
});

test('writing back the unchanged title leaves the text byte for byte', () => {
  assert.equal(setMetaField(DOCBOOK, 'title', 'Processing Model for Docbook v5'), DOCBOOK);
  assert.equal(setMetaField(DOCBOOK, 'titleShort', 'Docbook v5'), DOCBOOK);
  assert.equal(setMetaField(DOCBOOK, 'description', 'Processing of Docbook format'), DOCBOOK);
  assert.equal(setMetaField(DOCBOOK, 'cssFile', 'docbook.css'), DOCBOOK);
  assert.equal(setMetaField(DOCBOOK, 'ns', 'http://docbook.org/ns/docbook'), DOCBOOK);
});

test('a missing title is created in the titleStmt, before the short title', () => {
  const odd = DOCBOOK.replace(/\n *<title> Processing Model[\s\S]*?<\/title>/, '');
  const out = setMetaField(odd, 'title', 'New Title');
  assert.ok(wellFormed(out));
  assert.match(out, /<titleStmt>\n {16}<title>New Title<\/title>\n {16}<title type="short">/);
  assert.equal(parseOdd(out).meta.title, 'New Title');
});

test('a missing titleStmt is opened at the top of fileDesc', () => {
  const odd = DOCBOOK.replace(/\n *<titleStmt>[\s\S]*?<\/titleStmt>/, '');
  const out = setMetaField(odd, 'title', 'New Title');
  assert.ok(wellFormed(out));
  assert.match(out, /<fileDesc>\n {12}<titleStmt>\n {16}<title>New Title<\/title>\n {12}<\/titleStmt>\n {12}<publicationStmt>/);
  assert.equal(parseOdd(out).meta.title, 'New Title');
});

test('the short title is edited, created and removed', () => {
  const edited = setMetaField(DOCBOOK, 'titleShort', 'DB5');
  assert.equal(parseOdd(edited).meta.titleShort, 'DB5');
  assert.match(edited, /<title type="short">DB5 <\/title>/);

  const removed = setMetaField(DOCBOOK, 'titleShort', '');
  assert.ok(wellFormed(removed));
  assert.equal(parseOdd(removed).meta.titleShort, undefined);
  assert.doesNotMatch(removed, /type="short"/);
  assert.doesNotMatch(removed, /^\s*\n\s*<\/titleStmt>/m);

  const noShort = DOCBOOK.replace(/ *<title type="short">[^\n]*\n/, '');
  const created = setMetaField(noShort, 'titleShort', 'DB5');
  assert.ok(wellFormed(created));
  assert.match(created, /<\/title>\n {16}<title type="short">DB5<\/title>\n {12}<\/titleStmt>/);
  assert.equal(parseOdd(created).meta.titleShort, 'DB5');
});

test('the description is edited, created and removed inside the title', () => {
  const edited = setMetaField(DOCBOOK, 'description', 'New description');
  assert.match(edited, /<desc>New description<\/desc>/);
  assert.equal(parseOdd(edited).meta.description, 'New description');
  assert.equal(parseOdd(edited).meta.title, 'Processing Model for Docbook v5');

  const removed = setMetaField(DOCBOOK, 'description', '');
  assert.ok(wellFormed(removed));
  assert.equal(parseOdd(removed).meta.description, undefined);
  assert.equal(parseOdd(removed).meta.title, 'Processing Model for Docbook v5');

  const noDesc = DOCBOOK.replace(/<desc>Processing of Docbook format<\/desc>/, '');
  const created = setMetaField(noDesc, 'description', 'Fresh description');
  assert.ok(wellFormed(created));
  assert.equal(parseOdd(created).meta.description, 'Fresh description');
  assert.equal(parseOdd(created).meta.title, 'Processing Model for Docbook v5');
});

test('the base ODD is set, replaced and removed on the schemaSpec, other attributes kept', () => {
  const added = setMetaField(DOCBOOK, 'source', 'teipublisher.odd');
  assert.match(added, /<schemaSpec start="TEI teiCorpus" ident="docbook" ns="http:\/\/docbook.org\/ns\/docbook" source="teipublisher.odd">/);
  assert.equal(parseOdd(added).meta.source, 'teipublisher.odd');

  const replaced = setMetaField(added, 'source', 'other.odd');
  assert.match(replaced, /source="other.odd">/);
  assert.doesNotMatch(replaced, /teipublisher/);

  const removed = setMetaField(added, 'source', '');
  assert.equal(removed, DOCBOOK);
});

test('the base ODD can be added to a self-closing schemaSpec', () => {
  const odd = `<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><schemaSpec ident="x"/></body></text></TEI>`;
  const out = setMetaField(odd, 'source', 'base.odd');
  assert.equal(out, `<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><schemaSpec ident="x" source="base.odd"/></body></text></TEI>`);
});

test('the namespace is set, removed, and written empty for no namespace', () => {
  const odd = DOCBOOK.replace(/ ns="http:\/\/docbook.org\/ns\/docbook"/, '');
  const added = setMetaField(odd, 'ns', 'http://docbook.org/ns/docbook');
  assert.equal(added, DOCBOOK);

  const removed = setMetaField(DOCBOOK, 'ns', undefined);
  assert.equal(removed, odd);
  assert.equal(parseOdd(removed).meta.ns, undefined);

  const none = setMetaField(odd, 'ns', '');
  assert.match(none, /<schemaSpec start="TEI teiCorpus" ident="docbook" ns="">/);
  assert.equal(parseOdd(none).meta.ns, '');
});

test('the CSS file is replaced, removed with its rendition, and inserted into tagsDecl', () => {
  const replaced = setMetaField(DOCBOOK, 'cssFile', 'new.css');
  assert.match(replaced, /<rendition source="new.css"\/>/);
  assert.match(replaced, /<rendition xml:id="bold">font-weight: bold;<\/rendition>/);
  assert.equal(parseOdd(replaced).meta.cssFile, 'new.css');

  const removed = setMetaField(DOCBOOK, 'cssFile', '');
  assert.ok(wellFormed(removed));
  assert.equal(parseOdd(removed).meta.cssFile, undefined);
  assert.doesNotMatch(removed, /docbook.css/);
  assert.match(removed, /<rendition xml:id="bold">font-weight: bold;<\/rendition>\n {12}<\/tagsDecl>/);

  const noCss = DOCBOOK.replace(/ *<rendition source="docbook.css"\/>\n/, '');
  const created = setMetaField(noCss, 'cssFile', 'new.css');
  assert.ok(wellFormed(created));
  assert.match(created, /<rendition xml:id="bold">font-weight: bold;<\/rendition>\n {16}<rendition source="new.css"\/>\n {12}<\/tagsDecl>/);
  assert.equal(parseOdd(created).meta.cssFile, 'new.css');
});

test('emptying the CSS file on a rendition with content drops only the source attribute', () => {
  const odd = DOCBOOK.replace('<rendition source="docbook.css"/>', '<rendition xml:id="extra" source="docbook.css">color: red;</rendition>');
  const out = setMetaField(odd, 'cssFile', '');
  assert.match(out, /<rendition xml:id="extra">color: red;<\/rendition>/);
  assert.equal(parseOdd(out).meta.cssFile, undefined);
});

test('metaTargets reports what the form can edit, and why not', () => {
  const targets = metaTargets(DOCBOOK);
  assert.deepEqual(targets, { title: true, titleShort: true, description: true, source: true, ns: true, cssFile: true });

  const bare = `<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><schemaSpec ident="x"/></body></text></TEI>`;
  const t = metaTargets(bare);
  assert.match(t.title as string, /titleStmt/);
  assert.match(t.titleShort as string, /titleStmt/);
  assert.match(t.description as string, /title/);
  assert.equal(t.source, true);
  assert.equal(t.ns, true);
  assert.match(t.cssFile as string, /tagsDecl/);
});

test('a title holding a comment is not edited and not offered', () => {
  const odd = SERAFIN.replace('<title>Serafin Letters ', '<title>Serafin <!-- keep --> Letters ');
  const targets = metaTargets(odd);
  assert.match(targets.title as string, /markup/);
  assert.equal(setMetaField(odd, 'title', 'New'), odd);
});

test('edits escape text and attribute values', () => {
  const out = setMetaField(SERAFIN, 'title', 'A & B <C>');
  assert.match(out, /<title>A &amp; B &lt;C&gt; <desc>/);
  assert.equal(parseOdd(out).meta.title, 'A & B <C>');

  const css = setMetaField(DOCBOOK, 'cssFile', 'a"b.css');
  assert.ok(wellFormed(css));
  assert.match(css, /<rendition source="a&quot;b.css"\/>/);
  assert.equal(parseOdd(css).meta.cssFile, 'a"b.css');
});
