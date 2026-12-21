'use strict';

const Ferry = (() => {
  const columns = ['lane','id','asset','amount','at'];
  const states = Object.freeze({
    matched:     {name:'Matched',       bank:'received', hint:'Received within the window'},
    late:        {name:'Received late', bank:'received', hint:'Received after the window'},
    waiting:     {name:'In window',     bank:'awaiting', hint:'No receipt in this export yet'},
    overdue:     {name:'Window passed', bank:'awaiting', hint:'No receipt in this export after the window'},
    mismatch:    {name:'Fields differ', bank:'review',   hint:'Asset, amount or timestamp conflicts'},
    receiptOnly: {name:'Receipt only',  bank:'review',   hint:'A receipt has no matching send row here'},
    duplicate:   {name:'Duplicate ID',  bank:'review',   hint:'Multiple rows on one side; nothing auto-matched'},
  });
  const kinds = Object.keys(states);
  const MAX_ROWS = 20000;
  const MAX_TEXT = 4000000;
  // Pretty-printed evidence repeats keys/labels and is larger than either source CSV.
  const MAX_REPORT = 64 * 1024 * 1024;
  const separator = '\u001f';
  const limits = {lane:100,id:160,asset:48};
  const isoPattern = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?Z$/;
  function timestamp(text) {
    const m = isoPattern.exec(text);
    if (!m) throw Error('Use an ISO UTC timestamp, e.g. 2026-12-19T11:00:00Z.');
    const iso = m[1]+':'+(m[2] || '00')+'.'+(m[3] || '').padEnd(3,'0')+'Z';
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms) || new Date(ms).toISOString() !== iso) throw Error('The UTC timestamp is not a real date or time.');
    return ms;
  }
  function canonical(text) {
    if (!/^[0-9]{1,60}(?:\.[0-9]{1,36})?$/.test(text)) throw Error('Amount must be an unsigned decimal (≤60 whole and ≤36 fractional digits).');
    const [w,f=''] = text.split('.');
    const whole = w.replace(/^0+(?=[0-9])/,'');
    const frac = f.replace(/0+$/,'');
    return whole+(frac?'.'+frac:'');
  }
  function delta(target,source) {
    const [aw,af=''] = target.split('.');
    const [bw,bf=''] = source.split('.');
    const scale = Math.max(af.length,bf.length);
    const d = BigInt(aw+af.padEnd(scale,'0'))-BigInt(bw+bf.padEnd(scale,'0'));
    const sign = d<0n?'-':d>0n?'+':'';
    const s = (d<0n?-d:d).toString().padStart(scale+1,'0');
    const at = s.length-scale;
    const frac = s.slice(at).replace(/0+$/,'');
    return sign+s.slice(0,at)+(frac?'.'+frac:'');
  }
  function csv(text) {
    if (typeof text!=='string' || text.length>MAX_TEXT) throw Error('CSV exceeds the 4 MB text limit.');
    const s=text.replace(/^\uFEFF/,'');
    const out=[];
    let record=[], f='', state=0, row=1, start=1, touched=false;
    function field(){record.push(f);f='';state=0;}
    function end(){
      field();
      if(touched || record.length>1 || record[0].trim()){
        out.push({values:record,line:start});
        if(out.length>MAX_ROWS+1) throw Error('CSV exceeds '+MAX_ROWS.toLocaleString('en-US')+' rows.');
      }
      record=[];touched=false;
    }
    for(let i=0;i<s.length;i++){
      const c=s[i];
      if(state===2){
        if(c==='"'){
          if(s[i+1]==='"'){f+='"';i++;} else state=3;
        }else if(c==='\r'||c==='\n'){
          if(c==='\r'&&s[i+1]==='\n')i++;
          f+='\n';row++;
        }else f+=c;
      }else if(c===','){field();touched=true;}
      else if(c==='\r'||c==='\n'){
        if(c==='\r'&&s[i+1]==='\n')i++;
        end();row++;start=row;
      }else if(c==='"'&&state===0){state=2;touched=true;}
      else {
        if(c==='"'||state===3)throw Error('Unexpected character at CSV line '+row+'.');
        f+=c;state=1;touched=true;
      }
    }
    if(state===2)throw Error('Unclosed quoted field starting at CSV record line '+start+'.');
    if(touched || record.length || f.length)end();
    return out;
  }
  function identifier(key, value) {
    if(typeof value!=='string'||!value||value!==value.trim()||value.length>limits[key]||/[\u0000-\u001f\u007f]/.test(value))
      throw Error(key+' must contain 1–'+limits[key]+' characters and no control characters or outer whitespace.');
    return value;
  }
  function parse(text) {
    const records=csv(text);
    if(!records.length) throw Error('Add a CSV with the header lane,id,asset,amount,at.');
    const headers=records[0].values.map(s=>s.trim().toLowerCase());
    if(headers.length!==columns.length||new Set(headers).size!==columns.length||columns.some(h=>!headers.includes(h)))
      throw Error('CSV must contain exactly these five headers: lane, id, asset, amount, at (any order).');
    const inds=columns.map(c=>headers.indexOf(c));
    return records.slice(1).map(({values,line})=>{
      try{
        if(values.length!==columns.length)throw Error('Expected five fields, found '+values.length+'.');
        const [lane,id,asset,rawAmount,at]=inds.map(i=>values[i].trim());
        for(const [key,value] of Object.entries({lane,id,asset}))identifier(key,value);
        return {lane,id,asset,amount:canonical(rawAmount),at:timestamp(at),line};
      }catch(e){throw Error('CSV line '+line+': '+e.message);}
    });
  }
  function compare(source,target,asOf,windowMinutes){
    if(!Number.isSafeInteger(asOf)||!Number.isInteger(windowMinutes)||windowMinutes<1||windowMinutes>43200)
      throw Error('Choose a valid UTC cutoff and a window from 1 to 43,200 minutes.');
    const window = windowMinutes*60000;
    const groups=new Map();
    const omitted={sent:0,received:0};
    const accepted={sent:0,received:0};
    for(const [rows,side] of [[source,'sent'],[target,'received']]){
      for(const r of rows){
        if(r.at>asOf){omitted[side]++;continue;}
        accepted[side]++;
        const key=r.lane+separator+r.id;
        if(!groups.has(key)) groups.set(key,{key,lane:r.lane,id:r.id,sent:[],received:[]});
        groups.get(key)[side].push(r);
      }
    }
    const results=Array.from(groups.values(),g=>{
      const a=g.sent[0], b=g.received[0];
      let state, reasons=[], elapsed=null, exactDelta=null;
      if(g.sent.length>1||g.received.length>1){
        state='duplicate';
        if(g.sent.length>1)reasons.push(g.sent.length+' send rows share this key');
        if(g.received.length>1)reasons.push(g.received.length+' receipt rows share this key');
      }else if(!a){
        state='receiptOnly'; reasons=['No send row in the supplied snapshot'];
      }else if(!b){
        elapsed=asOf-a.at;
        state=elapsed>window?'overdue':'waiting';
        reasons=[state==='overdue'?'Window passed without a supplied receipt':'Still within review window'];
      }else {
        elapsed=b.at-a.at;
        if(a.asset!==b.asset)reasons.push('Asset differs');
        else if(a.amount!==b.amount){exactDelta=delta(b.amount,a.amount);reasons.push('Amount differs');}
        if(elapsed<0)reasons.push('Receipt timestamp precedes send');
        if(reasons.length)state='mismatch';
        else if(elapsed>window){state='late';reasons=['Matching receipt arrived after the review window'];}
        else {state='matched';reasons=['Same asset and exact amount, within the review window'];}
      }
      return {...g,state,reasons,elapsed,exactDelta};
    });
    const counts=Object.fromEntries(kinds.map(k=>[k,0]));
    for(const g of results)counts[g.state]++;
    const rank=['duplicate','mismatch','receiptOnly','overdue','late','waiting','matched'];
    const order=Object.fromEntries(rank.map((r,i)=>[r,i]));
    results.sort((a,b)=>order[a.state]-order[b.state]||a.lane.localeCompare(b.lane,'en')||a.id.localeCompare(b.id,'en'));
    return {asOf,windowMinutes,omitted,accepted,counts,groups:results};
  }
  const iso=ms=>new Date(ms).toISOString().replace(/\.000Z$/,'Z');
  // Reconcile the *included* evidence again, never the sender's claimed totals.
  // The same physical line may occur once on each side (two independent CSVs).
  function openReport(text) {
    if(typeof text!=='string'||text.length>MAX_REPORT)throw Error('Report exceeds the 64 MiB limit.');
    let doc;
    try { doc=JSON.parse(text.replace(/^\uFEFF/,'')); }
    catch { throw Error('Not a JSON report. Choose a Ferryfold JSON export.'); }
    if(!doc||!['ferryfold/reconciliation-v1','ferryfold/evidence-v1'].includes(doc.schema))
      throw Error('Unrecognized report format. Choose a Ferryfold JSON export.');
    if(typeof doc.cutoffUtc!=='string')throw Error('Missing report cutoff.');
    const asOf=timestamp(doc.cutoffUtc), minutes=doc.reviewWindowMinutes;
    if(!Number.isInteger(minutes)||minutes<1||minutes>43200)throw Error('Invalid report review window.');
    if(!Array.isArray(doc.groups)||doc.groups.length>MAX_ROWS*2||doc.reportGroups!==doc.groups.length)
      throw Error('The saved ID count does not match the report, or exceeds the limit.');
    const included={sent:[],received:[]}, lines={sent:new Set(),received:new Set()}, summaries=new Map();
    for(const [i,g] of doc.groups.entries()){
      try{
        if(!g||typeof g!=='object')throw Error('Missing evidence group.');
        const lane=identifier('lane',g.lane), id=identifier('id',g.id), key=lane+separator+id;
        if(summaries.has(key))throw Error('Repeated lane and message ID.');
        summaries.set(key,g);
        for(const side of ['sent','received']){
          if(!Array.isArray(g[side]))throw Error('Missing '+side+' evidence list.');
          if(included[side].length+g[side].length>MAX_ROWS)throw Error('Source row limit exceeded.');
          for(const r of g[side]){
            if(!r||r.lane!==lane||r.id!==id)throw Error('Source row has a different lane or ID.');
            if(!Number.isSafeInteger(r.line)||r.line<2||r.line>MAX_TEXT+1||lines[side].has(r.line))
              throw Error('Invalid or repeated source line on the '+side+' side.');
            lines[side].add(r.line);
            const asset=identifier('asset',r.asset);
            if(typeof r.at!=='string'||typeof r.amount!=='string')throw Error('Expected timestamp and amount as text.');
            const at=timestamp(r.at);
            if(at>asOf)throw Error('Source row is later than the saved cutoff.');
            included[side].push({lane,id,asset,at,amount:canonical(r.amount),line:r.line});
          }
        }
        if(g.sent.length+g.received.length===0)throw Error('The group contains no evidence rows.');
      }catch(error){throw Error('Saved ID '+(i+1)+': '+error.message);}
    }
    const result=compare(included.sent,included.received,asOf,minutes);
    for(const g of result.groups){
      const prior=summaries.get(g.key);
      if(g.state!==prior.state||g.elapsed!==prior.elapsed||g.exactDelta!==prior.exactDelta)
        throw Error('Saved status, timing or amount disagrees with the included rows for '+g.id+'.');
    }
    return {...result,evidenceOnly:true};
  }
  function csvCell(value,untrusted=true){
    let s=String(value??'');
    if(untrusted&&/^\s*[=+\-@\t\r\n]/.test(s))s="'"+s;
    return /[",\r\n]/.test(s)?'"'+s.replaceAll('"','""')+'"':s;
  }
  function output(result, groups, pattern){
    const heading=['cutoff_utc','review_window_minutes','lane','message_id','status','send_rows','receipt_rows','sent_asset','sent_amount','sent_at_utc','receipt_asset','receipt_amount','receipt_at_utc','elapsed_seconds','amount_delta','reasons'];
    const data=groups.map(g=>{
      const a=g.sent.length===1?g.sent[0]:null,b=g.received.length===1?g.received[0]:null;
      return [iso(result.asOf),result.windowMinutes,g.lane,g.id,g.state,g.sent.length,g.received.length,a?.asset,a?.amount,a?iso(a.at):'',b?.asset,b?.amount,b?iso(b.at):'',g.elapsed===null?'':g.elapsed/1000,g.exactDelta,g.reasons.join('; ')]
        .map((v,i)=>csvCell(v,[2,3,7,10].includes(i))).join(',');
    });
    const scopeInfo=result.evidenceOnly ? {} :
      {acceptedInputRows:result.accepted,excludedAfterCutoff:result.omitted,allSnapshotCounts:result.counts};
    return {
      csv:[heading.join(','),...data].join('\r\n')+'\r\n',
      json: JSON.stringify({schema:result.evidenceOnly?'ferryfold/evidence-v1':'ferryfold/reconciliation-v1',cutoffUtc:iso(result.asOf),reviewWindowMinutes:result.windowMinutes,scope:pattern,reportGroups:groups.length,...scopeInfo,
        groups:groups.map(({key,sent,received,...g})=>({...g,sent:sent.map(r=>({...r,at:iso(r.at)})),received:received.map(r=>({...r,at:iso(r.at)}))}))},null,2)+'\n'
    };
  }
  return {columns,states,kinds,MAX_ROWS,MAX_TEXT,MAX_REPORT,timestamp,canonical,delta,parse,compare,iso,openReport,output};
})();
if(typeof module==='object'&&module.exports)module.exports=Ferry;
