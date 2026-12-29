import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addSpec, deleteSpec, inheritable, pasteSpec, updateSpec, withoutRules } from '../src/model/edit.ts';
import { parseOdd } from '../src/model/oddModel.ts';

const ODD = `<?xml version="1.0" encoding="UTF-8"?>
<TEI xmlns="http://www.tei-c.org/ns/1.0">
  <text>
    <body>
      <schemaSpec ident="custom" start="TEI" source="teipublisher.odd">
        <!-- keep this comment -->
        <elementSpec ident="head" mode="change">
          <model   predicate="parent::div" behaviour="heading">
            <param name="level" value="1"/>
          </model>
          <model behaviour="block"/>
        </elementSpec>
        <elementSpec ident="p" mode="change">
          <model behaviour="paragraph"/>
        </elementSpec>
      </schemaSpec>
    </body>
  </text>
</TEI>
`;

const PARENT = `<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body>
    <schemaSpec ident="teipublisher">
        <elementSpec ident="hi" mode="add">
            <model behaviour="inline"/>
        </elementSpec>
        <elementSpec ident="p" mode="add">
            <model behaviour="paragraph"/>
        </elementSpec>
    </schemaSpec>
</body></text></TEI>`;

test('an unchanged spec is written back byte for byte', () => {
  const spec = parseOdd(ODD).elementSpecs[0];
  assert.equal(updateSpec(ODD, 0, spec), ODD);
});

test('changing one model rewrites only that model', () => {
  const spec = parseOdd(ODD).elementSpecs[0];
  spec.models[1].behaviour = 'inline';
  const out = updateSpec(ODD, 0, spec);
  assert.match(out, /<model behaviour="inline"\/>/);
  // the untouched first model keeps its odd spacing, and the comment survives
  assert.match(out, /<model {3}predicate="parent::div"/);
  assert.match(out, /<!-- keep this comment -->/);
  assert.equal(out.split('\n').length, ODD.split('\n').length);
});

test('deleteSpec removes the spec and its line', () => {
  const out = deleteSpec(ODD, 1);
  assert.deepEqual(parseOdd(out).elementSpecs.map(s => s.ident), ['head']);
  assert.doesNotMatch(out, /^\s*\n\s*<\/schemaSpec>/m);
});

test('addSpec copies an inherited spec with mode="change"', () => {
  const res = addSpec(ODD, 'hi', PARENT);
  assert.ok('text' in res);
  const spec = parseOdd(res.text).elementSpecs.find(s => s.ident === 'hi');
  assert.equal(spec?.mode, 'change');
  assert.equal(spec?.models[0].behaviour, 'inline');
  // only the spec's own indent is adjusted; inner lines keep the parent's steps
  assert.match(res.text, /\n {8}<elementSpec ident="hi" mode="change">\n {12}<model behaviour="inline"\/>\n {8}<\/elementSpec>\n {6}<\/schemaSpec>/);
});

test('addSpec scaffolds unknown idents with mode="change" and refuses duplicates', () => {
  const res = addSpec(ODD, 'foo');
  assert.ok('text' in res);
  const spec = parseOdd(res.text).elementSpecs.at(-1);
  assert.equal(spec?.ident, 'foo');
  assert.equal(spec?.mode, 'change');
  assert.deepEqual(addSpec(ODD, 'head'), { error: 'An elementSpec with ident "head" already exists.' });
});

test('pasteSpec renames a copy whose ident is taken', () => {
  const res = pasteSpec(ODD, parseOdd(ODD).elementSpecs[1]);
  assert.ok('text' in res);
  assert.equal(res.ident, 'p_copy');
});

test('inheritable lists parent idents not yet overridden', () => {
  assert.deepEqual(inheritable(ODD, PARENT), ['hi']);
});

const SCHEMA_ONLY = ODD.replace('</schemaSpec>', `<elementSpec ident="hi" mode="change"><desc>Marked text</desc></elementSpec>
        <elementSpec ident="ab" mode="delete"/>
      </schemaSpec>`);

test('withoutRules lists elements of the parent and the schema that have no rules here', () => {
  assert.deepEqual(withoutRules(ODD, PARENT, ['sponsor', 'p']), ['hi', 'sponsor']);
  assert.deepEqual(withoutRules(SCHEMA_ONLY, undefined, ['ab', 'sponsor']), ['hi', 'sponsor']);
});

test('addSpec gives a spec without rules those of the parent', () => {
  const parent = PARENT.replace('<model behaviour="inline"/>', '<model predicate="@rend" behaviour="block"/><model behaviour="inline"/>');
  const res = addSpec(SCHEMA_ONLY, 'hi', parent);
  assert.ok('text' in res);
  const specs = parseOdd(res.text).elementSpecs.filter(s => s.ident === 'hi');
  assert.equal(specs.length, 1);
  assert.equal(specs[0].desc, 'Marked text');
  assert.deepEqual(specs[0].models.map(m => [m.predicate, m.behaviour]), [['@rend', 'block'], [undefined, 'inline']]);
});

// Specs that share lines with other markup, as in ODDs written without line breaks
const PACKED = `<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><schemaSpec ident="x" source="teipublisher.odd"><elementSpec ident="head" mode="change">
    <model behaviour="heading"/>
</elementSpec><elementSpec ident="emph" mode="add">
    <model behaviour="inline"/>
</elementSpec></schemaSpec></body></text></TEI>`;

test('addSpec puts the spec after the last one, not inside it, when </schemaSpec> shares a line', () => {
  const res = addSpec(PACKED, 'hi', PARENT);
  assert.ok('text' in res);
  const specs = parseOdd(res.text).elementSpecs;
  assert.deepEqual(specs.map(s => s.ident), ['head', 'emph', 'hi']);
  assert.match(res.text, /<\/elementSpec>\n<elementSpec ident="hi" mode="change">[\s\S]*<\/elementSpec>\n<\/schemaSpec>/);
});

test('deleteSpec keeps markup that shares the spec\'s line', () => {
  const out = deleteSpec(PACKED, 1);
  assert.deepEqual(parseOdd(out).elementSpecs.map(s => s.ident), ['head']);
  assert.match(out, /<model behaviour="heading"\/>\n<\/elementSpec><\/schemaSpec>/);
});

test('updateSpec on a spec that starts mid-line leaves the preceding markup alone', () => {
  const spec = parseOdd(PACKED).elementSpecs[1];
  assert.equal(updateSpec(PACKED, 1, spec), PACKED);
  spec.models.push({ type: 'model', behaviour: 'block', params: [], renditions: [], models: [] });
  const out = updateSpec(PACKED, 1, spec);
  assert.deepEqual(parseOdd(out).elementSpecs[1].models.map(m => m.behaviour), ['inline', 'block']);
  assert.doesNotMatch(out.slice(out.indexOf('ident="emph"')), /<\/elementSpec>\s*<model/);
});

const WRAPPED = `<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body>
  <schemaSpec ident="custom">
    <elementSpec ident="p" mode="change">
      <desc>A paragraph,
        spread over <gi>two</gi> lines.</desc>
      <model behaviour="paragraph">
        <desc>Rule
          description</desc>
      </model>
    </elementSpec>
  </schemaSpec>
</body></text></TEI>`;

test('a desc spread over lines keeps its line breaks without indentation and is kept as is until edited', () => {
  const spec = parseOdd(WRAPPED).elementSpecs[0];
  assert.equal(spec.desc, 'A paragraph,\nspread over <gi>two</gi> lines.');
  assert.equal(spec.models[0].desc, 'Rule\ndescription');
  assert.equal(parseOdd(WRAPPED.replace('<desc>Rule', '<desc>\n  Rule')).elementSpecs[0].models[0].desc, 'Rule\ndescription');
  assert.equal(updateSpec(WRAPPED, 0, spec), WRAPPED);
  spec.desc = 'Changed';
  assert.match(updateSpec(WRAPPED, 0, spec), /<desc>Changed<\/desc>\n {6}<model/);
  spec.desc = 'Two\nlines';
  const two = updateSpec(WRAPPED, 0, spec);
  assert.match(two, /\n {6}<desc>Two\n {8}lines<\/desc>\n/);
  assert.equal(parseOdd(two).elementSpecs[0].desc, 'Two\nlines');
});

test('rendition CSS keeps its line breaks without indentation', () => {
  const odd = WRAPPED.replace('<desc>Rule\n          description</desc>', `<outputRendition xml:space="preserve">
          margin: 0;
          padding: 1rem;
        </outputRendition>`);
  const spec = parseOdd(odd).elementSpecs[0];
  assert.equal(spec.models[0].renditions[0].css, 'margin: 0;\npadding: 1rem;');
  assert.equal(updateSpec(odd, 0, spec), odd);
  spec.models[0].renditions[0].css = 'margin: 0;\ncolor: red;';
  const changed = updateSpec(odd, 0, spec);
  assert.match(changed, /\n( +)<outputRendition xml:space="preserve">\n\1  margin: 0;\n\1  color: red;\n\1<\/outputRendition>/);
  assert.equal(parseOdd(changed).elementSpecs[0].models[0].renditions[0].css, 'margin: 0;\ncolor: red;');
});

test('a parameter value keeps its line breaks without indentation', () => {
  const odd = WRAPPED.replace('<desc>Rule\n          description</desc>', `<param name="content" value="if (@a)
          then @a
          else ()"/>`);
  const spec = parseOdd(odd).elementSpecs[0];
  assert.equal(spec.models[0].params[0].value, 'if (@a)\nthen @a\nelse ()');
  assert.equal(updateSpec(odd, 0, spec), odd);
  spec.models[0].params[0].value = 'if (@b)\nthen @b\nelse ()';
  const changed = updateSpec(odd, 0, spec);
  // line breaks in an attribute as character references: eXist turns literal ones into spaces
  assert.match(changed, /<param name="content" value="if \(@b\)&#10;then @b&#10;else \(\)"\/>/);
  assert.equal(parseOdd(changed).elementSpecs[0].models[0].params[0].value, 'if (@b)\nthen @b\nelse ()');
});

test('indentation the author adds within a parameter value stays', () => {
  const odd = WRAPPED.replace('<desc>Rule\n          description</desc>', `<param name="content" value="for $i in 1 to 10
          return
              ."/>`);
  const spec = parseOdd(odd).elementSpecs[0];
  assert.equal(spec.models[0].params[0].value, 'for $i in 1 to 10\nreturn\n    .');
  // also when every line after the first is indented further, once written by the editor
  spec.models[0].params[0].value = 'a\n  b\n\tc';
  const changed = updateSpec(odd, 0, spec);
  assert.match(changed, /value="a&#10;  b&#10;&#9;c"/);
  assert.equal(parseOdd(changed).elementSpecs[0].models[0].params[0].value, 'a\n  b\n\tc');
  spec.models[0].renditions = [{ css: '@media print {\n  p { margin: 0; }\n}' }];
  const css = updateSpec(odd, 0, spec);
  assert.equal(parseOdd(css).elementSpecs[0].models[0].renditions[0].css, '@media print {\n  p { margin: 0; }\n}');
});

test('an XML template loses the file\'s indentation, keeps the author\'s, and a text template stays as is', () => {
  const odd = WRAPPED.replace('<desc>Rule\n          description</desc>', `<pb:template xmlns="" xml:space="preserve"><div>
          <p>[[content]]</p>
        </div></pb:template>`);
  const spec = parseOdd(odd).elementSpecs[0];
  assert.equal(spec.models[0].template, '<div>\n  <p>[[content]]</p>\n</div>');
  assert.equal(updateSpec(odd, 0, spec), odd);
  spec.models[0].template = '<div>\n    <p>[[content]]</p>\n</div>';
  const changed = updateSpec(odd, 0, spec);
  assert.match(changed, /\n( +)<pb:template xml:space="preserve" xmlns=""><div>\n\1 {6}<p>\[\[content\]\]<\/p>\n\1 {2}<\/div><\/pb:template>/);
  assert.equal(parseOdd(changed).elementSpecs[0].models[0].template, '<div>\n    <p>[[content]]</p>\n</div>');

  const text = WRAPPED.replace('<model behaviour="paragraph">', '<model behaviour="paragraph" output="markdown">').replace('<desc>Rule\n          description</desc>', `<pb:template xmlns="" xml:space="preserve"><![CDATA[
    indented code
]]></pb:template>`);
  const md = parseOdd(text).elementSpecs[0];
  assert.equal(md.models[0].template, '\n    indented code\n');
});

test('character references for markup characters in an attribute read as the characters', () => {
  const odd = WRAPPED.replace('<desc>Rule\n          description</desc>', '<param name="next" value="head((ref, &lt;ref type=&#34;previous&#34; n=&#x22;&#x2197;&#x22;/&gt;, &amp;#34;))"/>');
  const value = parseOdd(odd).elementSpecs[0].models[0].params[0].value;
  assert.equal(value, 'head((ref, <ref type="previous" n="&#x2197;"/>, &#34;))');
});

test('addSpec gives an elementSpec without processing rules its first model', () => {
  const odd = ODD.replace('<!-- keep this comment -->', '<elementSpec ident="note" mode="change"><desc>schema only</desc></elementSpec>');
  const result = addSpec(odd, 'note');
  assert.ok('text' in result);
  assert.equal(result.ident, 'note');
  const specs = parseOdd(result.text).elementSpecs.filter(s => s.ident === 'note');
  assert.equal(specs.length, 1);
  assert.equal(specs[0].models.length, 1);
  assert.match(result.text, /schema only/);
});

test('addSpec still refuses an elementSpec that has processing rules', () => {
  assert.ok('error' in addSpec(ODD, 'p'));
});

test('rules added to a spec the schema view made keep its mode', () => {
  // mode="add" marks an element the schema view introduced; the processing
  // view must not reset it to "change" when it gives the spec rules
  const odd = ODD.replace('</schemaSpec>', `<elementSpec ident="foo" mode="add">
          <classes><memberOf key="att.global"/></classes>
        </elementSpec>
      </schemaSpec>`);
  // via the Add element input
  const added = addSpec(odd, 'foo');
  assert.ok('text' in added);
  assert.equal(parseOdd(added.text).elementSpecs.find(s => s.ident === 'foo')?.mode, 'add');
  // via editing the spec directly
  const model = parseOdd(odd);
  const index = model.elementSpecs.findIndex(s => s.ident === 'foo');
  const spec = model.elementSpecs[index];
  spec.models.push({ type: 'model', behaviour: 'inline', params: [], renditions: [], models: [] });
  const edited = updateSpec(odd, index, spec);
  const out = parseOdd(edited).elementSpecs[index];
  assert.equal(out.mode, 'add');
  assert.equal(out.models.length, 1);
  // and the schema side survives untouched
  assert.match(edited, /<memberOf key="att.global"\/>/);
});

const SELF_CLOSING = `<TEI xmlns="http://www.tei-c.org/ns/1.0">
    <teiHeader>
        <fileDesc><titleStmt><title>barth</title></titleStmt></fileDesc>
    </teiHeader>
    <text>
        <body>
            <schemaSpec start="TEI teiCorpus" source="teipublisher.odd"/>
        </body>
    </text>
</TEI>`;

test('a self-closing schemaSpec is flagged, with the body end at the / of />', () => {
  const model = parseOdd(SELF_CLOSING);
  assert.equal(model.schemaSpecSelfClosing, true);
  assert.equal(SELF_CLOSING[model.schemaSpecBodyEnd!], '/');
  assert.equal(parseOdd(ODD).schemaSpecSelfClosing, undefined);
});

test('addSpec opens up a self-closing schemaSpec instead of inserting into the teiHeader', () => {
  const res = addSpec(SELF_CLOSING, 'epigraph');
  assert.ok('text' in res);
  // the spec lands inside the schemaSpec, opened up with its closing tag
  // aligned to the start tag; the teiHeader stays untouched
  assert.match(res.text, /<schemaSpec start="TEI teiCorpus" source="teipublisher\.odd">\n {16}<elementSpec ident="epigraph" mode="change">\n {20}<model behaviour="inline"\/>\n {16}<\/elementSpec>\n {12}<\/schemaSpec>/);
  assert.match(res.text, /<\/fileDesc>\n {4}<\/teiHeader>/);
  assert.deepEqual(parseOdd(res.text).elementSpecs.map(s => s.ident), ['epigraph']);
});

test('addSpec copies the parent spec into a self-closing schemaSpec', () => {
  const res = addSpec(SELF_CLOSING, 'p', PARENT);
  assert.ok('text' in res);
  const spec = parseOdd(res.text).elementSpecs[0];
  assert.equal(spec.ident, 'p');
  assert.equal(spec.mode, 'change');
  assert.equal(spec.models[0].behaviour, 'paragraph');
});

test('addSpec on a self-closing schemaSpec with a space before /> trims it', () => {
  const spaced = SELF_CLOSING.replace('source="teipublisher.odd"/>', 'source="teipublisher.odd" />');
  const res = addSpec(spaced, 'epigraph');
  assert.ok('text' in res);
  assert.match(res.text, /source="teipublisher\.odd">\n/);
  assert.doesNotMatch(res.text, /odd" >/);
});
