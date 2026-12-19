'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const F=require('../src/core.js');
const H='lane,id,asset,amount,at';
const point='2026-12-19T12:00:00Z';
const end=F.timestamp(point);
const raw=(a)=>H+'\n'+a.join('\n');
const r=(id,amount='1',time='11:00:00',lane='eth-arb',asset='USDC')=>[lane,id,asset,amount,'2026-12-19T'+time+'Z'].join(',');
const make=(a,b,t=30,ms=end)=>F.compare(F.parse(raw(a)),F.parse(raw(b)),ms,t);
const record=(id,at,amount='1',lane='eth-arb',asset='USDC')=>({id,at,amount,lane,asset,line:2});
test('BOM, reordered/case-insensitive headers, CRLF, escaped quotes, and decimal normalization',()=>{
  const [row]=F.parse('\uFEFFAT,Amount,Asset,ID,Lane\r\n\r\n'+point+',00014.5000,USDC,"A ""one""","eth, arb"\r\n');
  assert.deepEqual(row,{at:end,amount:'14.5',asset:'USDC',id:'A "one"',lane:'eth, arb',line:3});
});
test('header-only valid; five exact headers required',()=>{
  assert.deepEqual(F.parse(H),[]);
  for(const input of ['', 'lane,id,asset,amount,amount',H+',extra','lane,id,asset,amount'])
    assert.throws(()=>F.parse(input),/header/i);
});
test('malformed CSV invalid; physical line reference follows quoted breaks',()=>{
  assert.throws(()=>F.parse(raw(['"eth-arb",A,USDC,,"11\n24"'])),/line 2/i);
  assert.throws(()=>F.parse(raw(['eth-arb,A,USDC,1,"open\n'])),/unclosed.*line 2/i);
  assert.throws(()=>F.parse(raw(['eth-arb,A,USDC,1,"close"x'])),/unexpected.*line 2/i);
  assert.throws(()=>F.parse(raw(['eth-arb,A,1'])),/line 2.*five/i);
});
test('UTC cutoff supports ISO minutes, seconds, and millisecond precision only',()=>{
  assert.equal(F.timestamp('2026-12-19T12:00Z'),end);
  assert.equal(F.timestamp('2026-12-19T12:00:00.1Z'),end+100);
  assert.equal(F.timestamp('2024-02-29T23:59:59.999Z'),Date.UTC(2024,1,29,23,59,59,999));
  for(const t of ['2026-12-19T12:00','2026-12-19T12:00:00+00:00','2026-02-29T12:00Z','2026-12-30T24:00Z','2026-12-19T12:00:60Z','2026-12-19T12:00:00.0009Z'])
    assert.throws(()=>F.timestamp(t));
});
test('unsigned exact decimal and precise receipt minus send',()=>{
  assert.equal(F.canonical('0000.000'),'0');
  assert.equal(F.canonical('123456789012345678901234567890.000000000000000000000000000000000001'),'123456789012345678901234567890.000000000000000000000000000000000001');
  assert.equal(F.delta('12345678901234567890.00000000000000000002','12345678901234567890.00000000000000000001'),'+0.00000000000000000001');
  assert.equal(F.delta('9007199254740990.002','9007199254740992.501'),'-2.499');
  assert.equal(F.delta('1.5000','1.5'),'0');
  for (const a of ['1e8','-1','NaN','Infinity','1,2','.3','4.','1'.repeat(61),'0.'+'1'.repeat(37)])assert.throws(()=>F.canonical(a));
});
test('exact lane + ID, no implicit case folding or asset aliasing',()=>{
  const a=['id','ID','id'].map((id,i)=>r(id,'1','11:00:00',i===2?'base-eth':'eth-arb'));
  const b=[r('id','1.0','11:01:00','eth-arb'),r('ID','1','11:10:00','eth-arb','WETH')];
  const c=make(a,b);
  assert.equal(c.groups.length,3);assert.equal(c.counts.matched,1);assert.equal(c.counts.mismatch,1);assert.equal(c.counts.overdue,1);
});
test('receive exactly at window counts on time, one millisecond later is late',()=>{
  const a=[record('one',end-1800000),record('two',end-1800001)];
  const b=[record('one',end),record('two',end)];
  assert.deepEqual(F.compare(a,b,end,30).groups.map(g=>g.state),['late','matched']);
});
test('send exactly at grace boundary is waiting; older is overdue',()=>{
  const a=[record('one',end-1800000),record('two',end-1800001)];
  assert.deepEqual(F.compare(a,[],end,30).groups.map(g=>g.state),['overdue','waiting']);
});
test('future rows excluded before duplicate resolution; endpoint included',()=>{
  const a=[record('one',end),record('one',end+1),record('two',end+1)];
  const b=[record('one',end),record('two',end+1)];
  const c=F.compare(a,b,end,30);
  assert.deepEqual(c.omitted,{sent:2,received:1});assert.deepEqual(c.accepted,{sent:1,received:1});assert.equal(c.counts.matched,1);
});
test('negative elapsed flagged independently of amount delta',()=>{
  const a=[record('one',end,'120.5')],b=[record('one',end-1,'118.25')];
  const c=F.compare(a,b,end,30).groups[0];
  assert.deepEqual(c.reasons,['Amount differs','Receipt timestamp precedes send']);assert.equal(c.exactDelta,'-2.25');assert.equal(c.elapsed,-1);
});
test('mismatched assets are never subtracted',()=>{
  const a=[record('one',end,'120.5')],b=[record('one',end,'118.25','eth-arb','DAI')];
  const c=F.compare(a,b,end,30).groups[0];
  assert.deepEqual(c.reasons,['Asset differs']);assert.equal(c.exactDelta,null);
});
test('duplicates take precedence on either side; never choose a row',()=>{
  const a=[record('x',end), record('x',end)],b=[record('y',end),record('y',end),record('z',end)];
  const c=F.compare(a,b,end,30);
  assert.equal(c.counts.duplicate,2);assert.equal(c.counts.receiptOnly,1);
  assert(c.groups.slice(0,2).every(g=>g.elapsed===null&&g.exactDelta===null));
  assert.equal(JSON.parse(F.output(c,c.groups,{}).json).groups[0].sent.length,2);
});
test('filtered reports include exactly supplied groups, preserve JSON values, neutralize CSV formula fields',()=>{
  const a=[record('=HYPERLINK("example")',end-2000,'1.5','+Lane','@Asset'),record('extra',end)];
  const c=F.compare(a,[],end,30);
  const selected=c.groups.filter(g=>g.id.startsWith('='));
  const out=F.output(c,selected,{status:'waiting',search:'asset'});
  assert.match(out.csv,/'\+Lane,"'=HYPERLINK\(""example""\)",waiting,1,0,'@Asset,1.5/);
  assert(!out.csv.includes('extra'));
  const j=JSON.parse(out.json);
  assert.equal(j.groups.length,1);assert.equal(j.groups[0].id,'=HYPERLINK("example")');
  assert.equal(j.groups[0].sent[0].at,'2026-12-19T11:59:58Z');
  assert.equal(j.groups[0].sent[0].amount,'1.5');
  assert.deepEqual(j.scope,{status:'waiting',search:'asset'});
});
test('input limits, identifiers and review-window validation',()=>{
  assert.throws(()=>F.parse('x'.repeat(F.MAX_TEXT+1)),/exceeds/);
  assert.throws(()=>F.parse(raw(Array(F.MAX_ROWS+1).fill(r('x')))),/exceeds/);
  assert.throws(()=>F.parse(raw([r('x'.repeat(161))])),/id must/);
  assert.throws(()=>F.parse(raw([r('bad\tid')])),/id must/);
  for(const n of [0,-1,NaN,0.9,43201])assert.throws(()=>make([],[],n),/window/);
  assert.equal(make([],[],43200).groups.length,0);
});
test('deterministic timestamp/decimal parity on 1,300 independent groups',()=>{
  let seed=11617, next=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
  const source=[],target=[],expected=new Map();
  for(let i=0;i<1300;i++){
    const id='case-'+i;
    const t=end-next(3600000), cents=100+next(999000), offset=next(2600000)-20000, diff=next(5)===0?2:0;
    const s=BigInt(cents), d=s+BigInt(diff);
    const amount=v=>String(v/100n)+'.'+String(v%100n).padStart(2,'0');
    if(i%19===0){target.push(record(id,t,F.canonical(amount(d))));expected.set(id,'receiptOnly');continue;}
    source.push(record(id,t,F.canonical(amount(s))));
    if(i%17===0){source.push(record(id,t,F.canonical(amount(s))));expected.set(id,'duplicate');continue;}
    if(i%3===0 || t+offset>end){expected.set(id,end-t>1800000?'overdue':'waiting');continue;}
    target.push(record(id,t+offset,F.canonical(amount(d))));
    expected.set(id,s!==d||offset<0?'mismatch':offset>1800000?'late':'matched');
  }
  const actual=F.compare(source,target,end,30);
  assert.equal(actual.groups.length,expected.size);
  for(const g of actual.groups)assert.equal(g.state,expected.get(g.id),g.id);
});
test('40,000 rows reconcile without truncation',()=>{
  const n=F.MAX_ROWS,a=Array.from({length:n},(_,i)=>r('id-'+i,'0.125','11:10:00'));
  const b=Array.from({length:n},(_,i)=>r('id-'+i,'0.1250','11:40:00'));
  const c=make(a,b);
  assert.equal(c.counts.matched,n);assert.equal(c.groups.length,n);
  assert.equal(JSON.parse(F.output(c,[c.groups.at(-1)],{}).json).reportGroups,1);
});
