'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../src/core.js');

const asOf = F.timestamp('2026-12-19T12:00:00Z');
const rows = text => F.parse('lane,id,asset,amount,at\n' + text);
const line = (lane, id, amount, time) => [lane, id, 'USDC', amount, '2026-12-19T'+time+'Z'].join(',');
function fixture() {
  const a = rows([line('one','A','2','11:00'),'',line('one','B','1.500','11:00'),
    line('one','D','3','11:02'),line('one','D','4','11:03'),
    line('two','A','5','11:58'),line('one','F','1','12:01')].join('\n'));
  const b = rows([line('one','A','2.00','11:03'),line('one','B','1.25','11:07')].join('\n'));
  const result = F.compare(a,b,asOf,30);
  const selected = result.groups.filter(g => g.lane==='one' && g.state!=='matched');
  return {result, selected, doc:JSON.parse(F.output(result,selected,{status:'bank:review',search:''}).json)};
}
const read = doc => F.openReport(JSON.stringify(doc));

test('filtered v1 reports reopen using only included evidence, with original CSV lines and duplicates', () => {
  const {doc} = fixture();
  const r = read(doc);
  assert.equal(r.evidenceOnly,true); assert.equal(r.asOf,asOf); assert.equal(r.windowMinutes,30);
  assert.equal(r.groups.length,2); assert.deepEqual(r.accepted,{sent:3,received:1});
  assert.equal(r.counts.matched,0); assert.equal(r.counts.waiting,0);
  assert.deepEqual(r.groups[0].sent.map(x=>x.line),[5,6]);
  const g = r.groups[1]; assert.equal(g.id,'B');assert.equal(g.exactDelta,'-0.25');
  assert.equal(g.sent[0].line,4); assert.equal(g.received[0].line,3);
  assert.equal(g.sent[0].amount,'1.5');
});

test('re-exporting an evidence view never presents included rows as full snapshot totals', () => {
  const r = read(fixture().doc), g = r.groups.find(x => x.id==='B');
  const doc = JSON.parse(F.output(r,[g],{status:'mismatch',search:'B'}).json);
  assert.equal(doc.schema,'ferryfold/evidence-v1'); assert.equal(doc.reportGroups,1);
  for(const key of ['allSnapshotCounts','acceptedInputRows','excludedAfterCutoff'])assert(!Object.hasOwn(doc,key));
  const rr = read(doc);assert.equal(rr.groups.length,1);assert.equal(rr.groups[0].sent[0].line,4);
  assert.equal(rr.groups[0].exactDelta,'-0.25');
});

test('global totals and free-text reasons are never trusted when reopening; IDs remain case-sensitive', () => {
  const {doc,result} = fixture(); doc.allSnapshotCounts={matched:999999}; doc.acceptedInputRows=null;
  doc.groups[1].reasons=['Something the sender typed'];
  assert.deepEqual(read(doc).groups[1].reasons,['Amount differs']);
  const all=read(JSON.parse(F.output(result,result.groups,{}).json));
  assert.deepEqual(all.groups.filter(g=>g.id==='A').map(g=>g.lane).sort(),['one','two']);
});

test('invalid reports fail closed on format, group count, settings, or unsupported schema', () => {
  assert.throws(()=>F.openReport('not JSON'),/JSON/i);
  for(const edit of [d=>{d.schema='other'},d=>{d.reportGroups++},d=>{d.groups=null},
    d=>{d.cutoffUtc=0},d=>{d.reviewWindowMinutes='30'},d=>{d.reviewWindowMinutes=0},
    d=>{d.groups[0]=null},d=>{d.groups[0].sent=[]},d=>{d.groups.push(d.groups[0]);d.reportGroups++}]) {
    const {doc}=fixture();edit(doc);assert.throws(()=>read(doc));
  }
});

test('reject invalid evidence: wrong group/side, duplicate source line, invalid identifiers, time or amount', () => {
  for(const edit of [d=>{d.groups[0].sent=null},d=>{d.groups[0].sent[1].id='different'},
    d=>{d.groups[0].sent[1].lane='another'},d=>{d.groups[0].sent[1].line=d.groups[0].sent[0].line},
    d=>{d.groups[1].sent[0].line=d.groups[0].sent[0].line},d=>{d.groups[0].sent[0].line=1},
    d=>{d.groups[0].sent[0].line=2.5},d=>{d.groups[0].sent[0].amount=1},
    d=>{d.groups[0].sent[0].amount='1e-3'},d=>{d.groups[0].sent[0].asset='X\tY'},
    d=>{d.groups[0].sent[0].asset=' x '},d=>{d.groups[0].sent[0].at='2026-12-19T12:00:00.001Z'},
    d=>{d.groups[0].sent[0].at='2025-02-29T12:00Z'},d=>{d.groups[0].sent[0]=[]},
    d=>{d.groups[0].id=''},d=>{d.groups[0].lane='L'.repeat(101)}]) {
    const {doc}=fixture();edit(doc);assert.throws(()=>read(doc),/Saved ID/i);
  }
});

test('stored labels, deltas and elapsed times must agree with independently recomputed results', () => {
  for(const edit of [g=>{g.state='matched'},g=>{g.elapsed=1},g=>{g.exactDelta='0'},
    g=>{g.received[0].amount='1.5'}]) {
    const {doc}=fixture();edit(doc.groups[1]);assert.throws(()=>read(doc),/disagree/i);
  }
});

test('bounded input: valid maximum number of rows on one side, and reject an extra row', () => {
  const rows=Array.from({length:F.MAX_ROWS},(_,i)=>({lane:'l',id:'group',asset:'S',amount:'1',at:asOf,line:i+2}));
  const r=F.compare(rows,[],asOf,1);const doc=JSON.parse(F.output(r,r.groups,{}).json);
  const opened=read(doc);assert.equal(opened.groups[0].sent.length,F.MAX_ROWS);
  doc.groups[0].sent.push({...doc.groups[0].sent[0],line:rows.length+2});
  assert.throws(()=>read(doc),/row limit/i);
  assert.throws(()=>F.openReport(' '.repeat(F.MAX_REPORT+1)),/limit/i);
});

test('empty original report is a valid zero-row view, not a fallback to the example', () => {
  const r=F.compare([],[],asOf,3);
  const result=F.openReport('\uFEFF'+F.output(r,[],{}).json);
  assert.equal(result.evidenceOnly,true);assert.equal(result.groups.length,0);
});
