'use strict';
(() => {
  const $=id=>document.getElementById(id);
  const make=(name,txt,cls)=>{
    const el=document.createElement(name);
    if(txt!==undefined)el.textContent=txt;
    if(cls)el.className=cls;
    return el;
  };
  const WINDOW=30, LIMIT=25, DEMO_ASOF='2026-12-19T12:00:00Z';
  let result,name,filtered=[],page=0,loadTicket=0;
  const number=n=>n.toLocaleString('en-US');
  const source=[
    ['eth-arb','X-101','USDC','850','10:21'],['eth-arb','X-102','USDC','1190.2500','10:30'],
    ['eth-arb','X-103','USDC','71','11:48'],['eth-arb','X-104','USDC','120.50','11:04'],
    ['eth-arb','X-105','USDC','90','10:16'],['eth-arb','X-106','USDC','44','11:02'],
    ['eth-arb','X-107','USDC','60','11:15'],['eth-arb','X-107','USDC','64','11:16'],
    ['arb-op','R-204','ETH','0.054','11:38'],['arb-op','R-205','ETH','0.068','11:05'],
    ['arb-op','R-206','ETH','0.8','11:20'],['arb-op','R-207','ETH','0.334','10:58'],
    ['base-eth','B-308','USDC','240','10:22'],['base-eth','B-309','USDC','250','11:43'],
    ['base-eth','B-310','USDC','290','11:10'],['base-eth','B-311','USDC','500','12:10']
  ];
  const target=[
    ['eth-arb','X-101','USDC','850','10:25'],['eth-arb','X-102','USDC','1190.25','10:47'],
    ['eth-arb','X-104','USDC','118.25','11:13'],['eth-arb','X-105','USDC','90','10:57'],
    ['eth-arb','X-107','USDC','60','11:25'],['eth-arb','X-109','USDC','49','11:07'],
    ['arb-op','R-204','ETH','0.054','11:45'],['arb-op','R-205','WETH','0.068','11:21'],
    ['arb-op','R-206','ETH','0.8','11:19'],['arb-op','R-207','ETH','0.334','11:23'],
    ['base-eth','B-308','USDC','240','10:33'],['base-eth','B-310','USDC','290','11:22'],
    ['base-eth','B-311','USDC','500','12:17']
  ];
  function demoCsv(a){return 'lane,id,asset,amount,at\n'+a.map(r=>[...r.slice(0,4),'2026-12-19T'+r[4]+':00Z'].join(',')).join('\n')+'\n';}
  function setText(id,text){$(id).textContent=text;}
  function setError(s){setText('error',s);$('error').hidden=!s;}
  function init(){
    for(const key of Ferry.kinds){
      const el=make('option',Ferry.states[key].name);el.value=key;$('exact-states').append(el);
    }
    $('open-input').addEventListener('click',()=>openInputs());
    $('close-input').addEventListener('click',()=>{$('inputs').hidden=true;$('open-input').focus();});
    $('now').addEventListener('click',()=>{$('asof').value=Ferry.iso(Date.now());});
    $('demo').addEventListener('click',()=>loadDemo());
    $('open-report').addEventListener('click',()=>$('report-file').click());
    $('report-file').addEventListener('change',()=>openSavedFile());
    $('reconcile').addEventListener('click',()=>apply('Your exports',true));
    $('search').addEventListener('input',()=>render(true));
    $('filter').addEventListener('change',()=>render(true));
    $('clear').addEventListener('click',()=>{resetFilters();render(true);$('search').focus();});
    $('all-banks').addEventListener('click',()=>{chooseBank('');});
    for(const el of document.querySelectorAll('[data-bank]'))el.addEventListener('click',()=>{const f='bank:'+el.dataset.bank;chooseBank($('filter').value===f?'':f);});
    $('prev').addEventListener('click',()=>{page--;render(false,true);});
    $('next').addEventListener('click',()=>{page++;render(false,true);});
    $('csv').addEventListener('click',()=>save('csv'));
    $('json').addEventListener('click',()=>save('json'));
    $('close-detail').addEventListener('click',()=> $('detail').close());
    $('send-file').addEventListener('change',()=>readFile('send-file','sent','send-msg'));
    $('receipt-file').addEventListener('change',()=>readFile('receipt-file','received','receipt-msg'));
    loadDemo();
  }
  function cancelPendingFile(){
    loadTicket++;
    setText('report-progress','');setText('report-error','');$('report-error').hidden=true;
  }
  function openInputs(){
    cancelPendingFile();
    $('inputs').hidden=false;
    $('inputs-title').focus();
  }
  function resetFilters(){
    $('search').value='';$('filter').value='';
  }
  function loadDemo(){
    $('send-file').value='';$('receipt-file').value='';
    setText('send-msg','');setText('receipt-msg','');
    $('sent').value=demoCsv(source); $('received').value=demoCsv(target);
    $('asof').value=DEMO_ASOF; $('minutes').value=WINDOW;
    apply('Synthetic sample',false);
  }
  function replaceView(next,dataset,focus){
    if($('detail').open)$('detail').close();
    result=next;name=dataset;resetFilters();render(true);
    if(focus){
      $('inputs').hidden=true;
      $('chart-title').setAttribute('tabindex','-1');$('chart-title').focus();
    }
  }
  async function openSavedFile(){
    const picker=$('report-file'), file=picker.files[0];
    if(!file)return;
    picker.value=''; // Allow choosing the same file again after a failed read.
    cancelPendingFile();
    const ticket=loadTicket;
    setText('report-progress','Reading saved report…');
    try{
      if(file.size>Ferry.MAX_REPORT)throw Error('Report exceeds the 64 MiB limit.');
      const text=await file.text();
      if(ticket!==loadTicket)return;
      const next=Ferry.openReport(text);
      replaceView(next,'Saved report',true);
      setText('report-progress','Opened '+file.name+'. Your CSV inputs were not changed.');
    }catch(error){
      if(ticket!==loadTicket)return;
      setText('report-progress','');setText('report-error',error.message+' Current view unchanged.');
      $('report-error').hidden=false;
    }
  }
  function apply(dataset,focus){
    cancelPendingFile();setError('');
    try{
      let a,b;
      try{a=Ferry.parse($('sent').value);}catch(e){throw Error('Send ledger: '+e.message);}
      try{b=Ferry.parse($('received').value);}catch(e){throw Error('Receipt ledger: '+e.message);}
      const asOf=Ferry.timestamp($('asof').value.trim());
      const minutes=Number($('minutes').value);
      replaceView(Ferry.compare(a,b,asOf,minutes),dataset,focus);
    }catch(e){setError(e.message);}
  }
  async function readFile(input,area,msg){
    const file=$(input).files[0];
    if(!file)return;
    const f=$(input);
    const button=$('reconcile');
    f.dataset.reading='true';button.disabled=true;setText(msg,'Reading…');
    try{
      if(file.size>Ferry.MAX_TEXT)throw Error('File exceeds 4 MB. Previous text retained.');
      const text=await file.text();
      if(f.files[0]!==file)return;
      $(area).value=text;
      setText(msg,file.name+' loaded. Reconcile to refresh the report.');
    }catch(e){if(f.files[0]===file)setText(msg,e.message);}
    finally{
      if(f.files[0]===file||!f.files[0])delete f.dataset.reading;
      button.disabled=!!document.querySelector('[data-reading="true"]');
    }
  }
  function chooseBank(value){
    $('filter').value=value;
    render(true);
  }
  function tally(){
    setText('dataset',name);$('shared-scope').hidden=!result.evidenceOnly;
    if(result.evidenceOnly)$('chart-title').setAttribute('aria-describedby','dataset shared-scope');
    else $('chart-title').removeAttribute('aria-describedby');
    setText('snapshot',Ferry.iso(result.asOf).replace('T',' ').replace('Z',' UTC')+' · '+number(result.windowMinutes)+' min');
    const x=result.counts;
    const filt=$('filter').value;
    setText('bank-count-all',number(result.groups.length));
    $('all-banks').setAttribute('aria-pressed',String(!filt));
    for(const btn of document.querySelectorAll('[data-bank]')){
      const keys=Ferry.kinds.filter(k=>Ferry.states[k].bank===btn.dataset.bank);
      const count=keys.reduce((acc,k)=>acc+x[k],0);
      setText('bank-count-'+btn.dataset.bank,number(count));
      btn.setAttribute('aria-pressed',String(filt==='bank:'+btn.dataset.bank||keys.includes(filt)));
    }
    setText('received-split',number(x.matched)+' on time · '+number(x.late)+' late');
    setText('awaiting-split',number(x.waiting)+' in window · '+number(x.overdue)+' window passed');
    setText('review-split',number(x.mismatch)+' differ · '+number(x.duplicate)+' duplicate · '+number(x.receiptOnly)+' receipt only');
    const skipped=result.omitted.sent+result.omitted.received;
    setText('scope-line',number(result.accepted.sent)+' send rows · '+number(result.accepted.received)+' receipt rows'+(skipped?' · '+number(skipped)+' after cutoff':''));
  }
  function elapsed(ms){
    if(ms===null)return '–';
    const negative=ms<0?'−':'';
    const v=Math.abs(ms), d=Math.floor(v/86400000),h=Math.floor(v/3600000)%24,m=Math.floor(v/60000)%60,s=(v%60000)/1000;
    if(d)return negative+d+'d '+h+'h';
    if(h)return negative+h+'h '+m+'m';
    if(m)return negative+m+'m'+(s?' '+s+'s':'');
    return negative+s+'s';
  }
  function sideLabel(rows){
    if(!rows.length)return '–';
    if(rows.length>1)return number(rows.length)+' rows';
    return rows[0].amount+' '+rows[0].asset;
  }
  function buildRow(g){
    const tr=make('tr');
    const td=make('td');
    const key=make('button',g.id,'row-key');key.type='button';key.setAttribute('aria-label','Evidence for '+g.id+' in '+g.lane);
    key.addEventListener('click',()=>detail(g));
    const lane=make('span',g.lane,'lane-name');td.append(key,lane);tr.append(td);
    for(const [label,value] of [['Send',sideLabel(g.sent)],['Receipt',sideLabel(g.received)],['Elapsed',elapsed(g.elapsed)]]){
      const td=make('td');td.dataset.label=label;
      const s=make('span',value,'shorten');s.title=value;td.append(s);tr.append(td);
    }
    const state=Ferry.states[g.state];const cell=make('td');
    const pill=make('span',state.name,'pill');pill.dataset.tone=state.bank;cell.append(pill);tr.append(cell);
    return tr;
  }
  function render(reset,paging=false){
    if(reset)page=0;
    tally();
    const q=$('search').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const f=$('filter').value;
    filtered=result.groups.filter(g=>{
      if(f&&f!==g.state&&f!=='bank:'+Ferry.states[g.state].bank)return false;
      const s=[g.lane,g.id,...g.sent.map(r=>r.asset),...g.received.map(r=>r.asset)].join(' ').toLowerCase();
      return q.every(t=>s.includes(t));
    });
    const max=Math.max(1,Math.ceil(filtered.length/LIMIT));page=Math.min(Math.max(0,page),max-1);
    const body=$('rows');body.replaceChildren();
    if(filtered.length){
      for(const g of filtered.slice(page*LIMIT,(page+1)*LIMIT))body.append(buildRow(g));
    }else{
      const row=make('tr'),cell=make('td','No IDs match this view.','empty');cell.colSpan=5;
      row.append(cell);body.append(row);
    }
    const first=filtered.length?page*LIMIT+1:0, last=Math.min((page+1)*LIMIT,filtered.length);
    setText('result-count',(filtered.length?number(first)+'–'+number(last)+' of ':'')+number(filtered.length)+' '+(filtered.length===1?'ID':'IDs')+(filtered.length!==result.groups.length?' / '+number(result.groups.length)+(result.evidenceOnly?' in saved file':' in snapshot'):'')+' · exports include all filtered pages');
    setText('page',number(page+1)+' / '+number(max));
    $('prev').disabled=page<=0;$('next').disabled=page>=max-1;
    $('csv').disabled=!filtered.length;$('json').disabled=!filtered.length;
    if(paging && document.activeElement===document.body){const c=$('result-count');c.tabIndex=-1;c.focus();}
  }
  function detail(g){
    setText('detail-title',g.id);
    setText('detail-lane',g.lane);
    setText('detail-summary',Ferry.states[g.state].name+': '+g.reasons.join('; ')+'.');
    const d=$('detail-delta');d.hidden=g.exactDelta===null;
    d.textContent=d.hidden?'':'Receipt minus send: '+g.exactDelta+' '+g.sent[0].asset+' (exact decimal).';
    const target=$('detail-rows');target.replaceChildren();
    for(const [label,list] of [['Send CSV',g.sent],['Receipt CSV',g.received]]){
      const root=make('section');root.append(make('h3',label+(list.length?' · '+number(list.length):'')));
      if(!list.length)root.append(make('p','No row in this snapshot.','helper'));
      // The JSON export keeps all evidence; very large duplicate groups are bounded in the dialog.
      for(const r of list.slice(0,100)){
        const box=make('div',undefined,'evidence');
        box.append(make('p','CSV line '+r.line),make('p',r.amount+' '+r.asset),make('p',Ferry.iso(r.at)));
        root.append(box);
      }
      if(list.length>100)root.append(make('p','First 100 rows shown. Download JSON for all '+number(list.length)+'.','helper'));
      target.append(root);
    }
    $('detail').showModal();
  }
  function save(kind){
    const reports=Ferry.output(result,filtered,{status:$('filter').value||'all',search:$('search').value.trim()});
    const url=URL.createObjectURL(new Blob([reports[kind]],{type:kind==='csv'?'text/csv;charset=utf-8':'application/json;charset=utf-8'}));
    const a=make('a');a.href=url;a.download='ferryfold-reconciliation.'+kind;
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  init();
})();
