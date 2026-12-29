import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { addNewElement, addSchemaSpec, addedNamespaces, updateSpec } from '../src/model/edit.ts';
import { parseOdd } from '../src/model/oddModel.ts';
import { setModuleRef, toggleElement } from '../src/model/schemaEdit.ts';

const fixture = (name: string) => readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');
const SERAFIN = fixture('serafin.odd');
const PSALMY = fixture('tei_psalmy.odd');
const TP = fixture('teipublisher.odd');

/** Parsed attDefs without their source ranges, for comparing. */
const noRanges = (defs?: { range?: unknown }[]) => defs?.map(({ range, ...d }) => (void range, d));

const changedLines = (a: string, b: string) => {
  const x = a.split('\n'), y = b.split('\n');
  let i = 0;
  while (i < x.length && x[i] === y[i]) i++;
  let j = 0;
  while (j < x.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j++;
  return { before: x.slice(i, x.length - j), after: y.slice(i, y.length - j) };
};

test('moduleRefs and attDefs are read', () => {
  const odd = parseOdd(SERAFIN);
  assert.equal(odd.modules.length, 8);
  assert.deepEqual(odd.modules[0], { key: 'tei', range: odd.modules[0].range });
  assert.ok(odd.modules[1].include?.includes('gap'));
  assert.equal(odd.modules.find(m => m.key === 'linking')?.include?.join(' '), 'anchor listAnnotation seg standOff');
  const gap = odd.elementSpecs.find(s => s.ident === 'gap')!;
  assert.equal(gap.attributes?.length, 1);
  const unit = gap.attributes![0];
  assert.equal(unit.ident, 'unit');
  assert.equal(unit.mode, 'change');
  assert.match(unit.desc!, /^The unit @quantity counts\./);
  assert.equal(unit.valList?.type, 'semi');
  assert.equal(unit.valList?.mode, 'replace');
  assert.deepEqual(unit.valList?.items.map(i => [i.ident, i.desc]), [['chars', 'Extent in characters.'], ['words', 'Extent in words.']]);
  assert.ok(!gap.otherChildren?.includes('attList'));
});

test('unchanged ODDs stay byte for byte the same', () => {
  for (const text of [SERAFIN, PSALMY, TP]) {
    const odd = parseOdd(text);
    odd.elementSpecs.forEach((spec, i) => assert.equal(updateSpec(text, i, spec), text, `${spec.ident}`));
    for (const m of odd.modules) {
      if (m.key) assert.equal(setModuleRef(text, m.key, { include: m.include, except: m.except }), text, m.key);
    }
  }
});

test('changing a value list item rewrites only that item', () => {
  const odd = parseOdd(SERAFIN);
  const i = odd.elementSpecs.findIndex(s => s.ident === 'gap');
  const spec = odd.elementSpecs[i];
  spec.attributes![0].valList!.items[1].desc = 'Extent in whole words.';
  const out = updateSpec(SERAFIN, i, spec);
  assert.deepEqual(changedLines(SERAFIN, out), {
    before: ['                                    <desc>Extent in words.</desc>'],
    after: ['                                    <desc>Extent in whole words.</desc>'],
  });
});

test('deleting and adding attributes touches only the attList', () => {
  const odd = parseOdd(SERAFIN);
  const i = odd.elementSpecs.findIndex(s => s.ident === 'gap');
  const spec = odd.elementSpecs[i];
  spec.attributes!.push({ ident: 'agent', mode: 'delete' });
  let out = updateSpec(SERAFIN, i, spec);
  const diff = changedLines(SERAFIN, out);
  assert.deepEqual(diff.before, []);
  assert.deepEqual(diff.after, ['                        <attDef ident="agent" mode="delete"/>']);
  // and removing every attDef removes the attList with them
  const again = parseOdd(out).elementSpecs[i];
  again.attributes = [];
  out = updateSpec(out, i, again);
  assert.doesNotMatch(out.slice(again.range!.start, again.range!.start + 3000), /<attList>/);
  assert.ok(parseOdd(out).elementSpecs[i].models.length > 0);
});

test('a new attList goes after desc, before the rules', () => {
  const text = `<TEI><text><body>
    <schemaSpec ident="x">
        <elementSpec ident="p" mode="change">
            <desc>Paragraphs.</desc>
            <model behaviour="paragraph"/>
        </elementSpec>
    </schemaSpec>
</body></text></TEI>`;
  const spec = parseOdd(text).elementSpecs[0];
  spec.attributes = [{ ident: 'rend', mode: 'change', usage: 'req', valList: { type: 'closed', mode: 'replace', items: [{ ident: 'indent' }, { ident: 'center', desc: 'centred' }] } }];
  const out = updateSpec(text, 0, spec);
  assert.equal(out, `<TEI><text><body>
    <schemaSpec ident="x">
        <elementSpec ident="p" mode="change">
            <desc>Paragraphs.</desc>
            <attList>
                <attDef ident="rend" mode="change" usage="req">
                    <valList type="closed" mode="replace">
                        <valItem ident="indent"/>
                        <valItem ident="center">
                            <desc>centred</desc>
                        </valItem>
                    </valList>
                </attDef>
            </attList>
            <model behaviour="paragraph"/>
        </elementSpec>
    </schemaSpec>
</body></text></TEI>`);
  assert.deepEqual(noRanges(parseOdd(out).elementSpecs[0].attributes), spec.attributes);
});

test('children the form does not edit survive a change', () => {
  const odd = parseOdd(PSALMY);
  const i = odd.elementSpecs.findIndex(s => s.attributes?.some(a => a.children?.length));
  assert.ok(i >= 0);
  const spec = odd.elementSpecs[i];
  const def = spec.attributes!.find(a => a.children?.length)!;
  const kept = def.children!.map(c => c.name);
  def.usage = def.usage === 'req' ? 'opt' : 'req';
  const out = updateSpec(PSALMY, i, spec);
  const after = parseOdd(out).elementSpecs[i].attributes!.find(a => a.ident === def.ident)!;
  assert.deepEqual(after.children!.map(c => c.name), kept);
  assert.equal(after.usage, def.usage);
});

test('narrowing a module rewrites only its moduleRef', () => {
  const ref = parseOdd(SERAFIN).modules.find(m => m.key === 'linking')!;
  const choice = toggleElement(ref, ['ab', 'anchor', 'join', 'link', 'listAnnotation', 'seg', 'standOff'], 'seg', false);
  assert.deepEqual(choice, { include: ['anchor', 'listAnnotation', 'standOff'] });
  const out = setModuleRef(SERAFIN, 'linking', choice);
  assert.deepEqual(changedLines(SERAFIN, out), {
    before: ['                <moduleRef key="linking" include="anchor listAnnotation seg standOff"/>'],
    after: ['                <moduleRef key="linking" include="anchor listAnnotation standOff"/>'],
  });
});

test('long include lists wrap, and a module can be added and removed', () => {
  const ref = parseOdd(SERAFIN).modules.find(m => m.key === 'core')!;
  const out = setModuleRef(SERAFIN, 'core', { include: [...ref.include!, 'quote'] });
  const { after } = changedLines(SERAFIN, out);
  assert.ok(after.every(l => l.length <= 100));
  assert.match(after[0], /^ {20}include="add bibl/);
  assert.ok(parseOdd(out).modules.find(m => m.key === 'core')!.include!.includes('quote'));

  const added = setModuleRef(SERAFIN, 'figures', { include: ['figure'] });
  assert.match(added, /<moduleRef key="transcr" include="ex subst supplied surplus"\/>\n {16}<moduleRef key="figures" include="figure"\/>\n/);
  assert.equal(setModuleRef(added, 'figures', null), SERAFIN);
});

test('toggleElement prefers the shorter list', () => {
  const all = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(toggleElement(undefined, all, 'c', true), { include: ['c'] });
  assert.deepEqual(toggleElement({ key: 'm' }, all, 'c', false), { except: ['c'] });
  assert.deepEqual(toggleElement({ key: 'm', except: ['c'] }, all, 'c', true), {});
  assert.deepEqual(toggleElement({ key: 'm', include: ['c'] }, all, 'c', false), null);
});

test('addSchemaSpec adds a spec without rules', () => {
  const res = addSchemaSpec(SERAFIN, 'quote', 'change', [{ ident: 'type', mode: 'delete' }]);
  assert.ok('text' in res);
  const spec = parseOdd(res.text).elementSpecs.find(s => s.ident === 'quote')!;
  assert.deepEqual(spec.models, []);
  assert.deepEqual(noRanges(spec.attributes), [{ ident: 'type', mode: 'delete' }]);
});

test('addNewElement writes namespace, classes and content', () => {
  const odd = fixture('serafin.odd');
  const r = addNewElement(odd, {
    ident: 'foobar', ns: 'http://example.org/ns', desc: 'a <new> one',
    classes: ['model.phrase', 'att.global'], content: '<macroRef key="macro.phraseSeq"/>',
  });
  assert.ok('text' in r);
  const spec = parseOdd(r.text).elementSpecs.find((s) => s.ident === 'foobar')!;
  assert.equal(spec.mode, 'add');
  assert.equal(spec.desc, 'a &lt;new&gt; one');
  assert.deepEqual(spec.kept?.map((k) => k.name), ['classes', 'content']);
  assert.match(r.text, /<elementSpec ident="foobar" mode="add" ns="http:\/\/example.org\/ns">/);
  assert.match(spec.kept![0].xml, /<memberOf key="model.phrase"\/>/);
  assert.deepEqual(addedNamespaces(r.text), ['http://example.org/ns']);
  assert.ok('error' in addNewElement(r.text, { ident: 'foobar', classes: [] }));
});

test('classes and content are written, replaced and removed', () => {
  const odd = fixture('tei_psalmy.odd');
  const i = parseOdd(odd).elementSpecs.findIndex((s) => s.ident === 'div');
  const spec = () => parseOdd(odd).elementSpecs[i];
  // a <classes> goes before the existing <content>
  const s1 = spec();
  s1.classesEdit = { mode: 'change', members: [{ key: 'model.pLike' }, { key: 'att.typed', delete: true }] };
  const t1 = updateSpec(odd, i, s1);
  const after1 = parseOdd(t1).elementSpecs[i];
  assert.deepEqual(after1.kept?.map((k) => k.name), ['classes', 'content']);
  assert.match(after1.kept![0].xml, /<classes mode="change">\s*<memberOf key="model.pLike"\/>\s*<memberOf key="att.typed" mode="delete"\/>\s*<\/classes>/);
  // replacing the content keeps everything else as it was
  const s2 = parseOdd(t1).elementSpecs[i];
  s2.contentEdit = '<macroRef key="macro.specialPara"/>';
  const t2 = updateSpec(t1, i, s2);
  const a = t1.split('\n'), b = t2.split('\n');
  let head = 0, tail = 0;
  while (a[head] === b[head]) head++;
  while (a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  assert.deepEqual(b.slice(head, b.length - tail).map((l) => l.trim()), ['<macroRef key="macro.specialPara"/>']);
  assert.match(t2, /<content>\n\s+<macroRef key="macro.specialPara"\/>\n\s+<\/content>/);
  // removing both leaves the spec as it was without them
  const s3 = parseOdd(t2).elementSpecs[i];
  s3.classesEdit = null;
  s3.contentEdit = null;
  const after3 = parseOdd(updateSpec(t2, i, s3)).elementSpecs[i];
  assert.deepEqual(after3.kept ?? [], []);
  assert.equal(after3.attributes?.length, spec().attributes?.length);
});

test('attributes of a class whose module is not used are marked', async () => {
  const { attributesOf } = await import('../src/schema/teiIndex.ts');
  const index = JSON.parse(readFileSync(new URL('../dist/tei-index.json', import.meta.url), 'utf8'));
  const all = attributesOf(index, 'p');
  const some = attributesOf(index, 'p', undefined, new Set(['tei', 'core', 'header', 'textstructure']));
  assert.equal(all.length, some.length);
  assert.equal(all.find((a) => a.ident === 'corresp')?.missingModule, undefined);
  assert.equal(some.find((a) => a.ident === 'corresp')?.missingModule, 'linking');
  assert.equal(some.find((a) => a.ident === 'ana')?.missingModule, 'analysis');
  assert.equal(some.find((a) => a.ident === 'rend')?.missingModule, undefined);
});

test('attributes the ODD deletes from a class are marked', async () => {
  const { attributesOf, classDeletions } = await import('../src/schema/teiIndex.ts');
  const index = JSON.parse(readFileSync(new URL('../dist/tei-index.json', import.meta.url), 'utf8'));
  const odd = (specs: string) => parseOdd(`<TEI><text><body><schemaSpec ident="x">${specs}</schemaSpec></body></text></TEI>`).classSpecs;
  const change = (cls: string, atts: string) => `<classSpec ident="${cls}" type="atts" mode="change"><attList>${atts}</attList></classSpec>`;
  const own = odd(change('att.typed', '<attDef ident="type" mode="delete"/><attDef ident="subtype" mode="delete"/>')
    + '<classSpec ident="att.global.analytic" type="atts" mode="delete"/>');
  const at = (chain: typeof own[], element: string, ident: string) =>
    attributesOf(index, element, undefined, undefined, classDeletions(chain)).find((a) => a.ident === ident);

  assert.equal(at([own], 'abbr', 'subtype')?.deletedIn, 'att.typed');
  assert.equal(at([own], 'abbr', 'ana')?.deletedIn, 'att.global.analytic');
  assert.equal(at([own], 'abbr', 'rend')?.deletedIn, undefined);
  // TEI gives abbr a @type of its own, so deleting the class's leaves it
  assert.equal(at([own], 'abbr', 'type')?.deletedIn, undefined);
  assert.equal(at([own], 'div', 'type')?.deletedIn, 'att.typed');
  // inherited from a parent ODD, unless the ODD declares the attribute again
  assert.equal(at([[], own], 'abbr', 'subtype')?.deletedIn, 'att.typed');
  const back = odd(change('att.typed', '<attDef ident="subtype" mode="add"/>'));
  assert.equal(at([back, own], 'abbr', 'subtype')?.deletedIn, undefined);
});

test('the namespace of an added element is edited in place', () => {
  const text = `<TEI><text><body>
    <schemaSpec ident="x">
        <elementSpec ident="foo" mode="add" ns='http://example.org/a'>
            <content><empty/></content>
        </elementSpec>
    </schemaSpec>
</body></text></TEI>`;
  const spec = parseOdd(text).elementSpecs[0];
  assert.equal(spec.ns, 'http://example.org/a');
  // unchanged: written as it was
  assert.equal(updateSpec(text, 0, spec), text);
  spec.ns = 'http://example.org/b';
  assert.match(updateSpec(text, 0, spec), /<elementSpec ident="foo" mode="add" ns="http:\/\/example.org\/b">/);
  spec.ns = undefined;
  assert.match(updateSpec(text, 0, spec), /<elementSpec ident="foo" mode="add">/);
});

const SELF_CLOSING = `<TEI xmlns="http://www.tei-c.org/ns/1.0">
    <text>
        <body>
            <schemaSpec ident="x" source="teipublisher.odd"/>
        </body>
    </text>
</TEI>`;

test('setModuleRef opens up a self-closing schemaSpec to insert the moduleRef', () => {
  const out = setModuleRef(SELF_CLOSING, 'tei', { include: ['p', 'head'] });
  assert.match(out, /<schemaSpec ident="x" source="teipublisher\.odd">\n {16}<moduleRef key="tei" include="p head"\/>\n {12}<\/schemaSpec>/);
  assert.deepEqual(parseOdd(out).modules.map(m => m.key), ['tei']);
});

test('setModuleRef with null leaves a self-closing schemaSpec untouched', () => {
  assert.equal(setModuleRef(SELF_CLOSING, 'tei', null), SELF_CLOSING);
});
