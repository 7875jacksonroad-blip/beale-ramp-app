import { useState, useMemo, useCallback } from 'react';

// --- COLORS -------------------------------------------------------
const C = {
  brand: '#1F3C4B', accent: '#29B86D', accentLight: '#E8FAF0',
  light: '#F4F7F9', mid: '#E2E8F0', text: '#1A1A2E', muted: '#64748B',
  amber: '#D97706', amberBg: '#FFFBEB',
  blue: '#1D4ED8', blueBg: '#EFF6FF',
  red: '#DC2626', redBg: '#FEF2F2',
  purple: '#7C3AED', purpleBg: '#F5F3FF',
  white: '#FFFFFF', yellow: '#bcf100',
};

// --- DEFAULTS -----------------------------------------------------
const DEFAULTS = {
  projectName: 'BOBCAT', county: 'Pima County, Arizona',
  tenantBasis: 'MBOD', status: 'DRAFT',
  updatedBy: 'Shawn McCoy', notes: 'Q4 2028 First SC',
  fitTestBy: 'Kimley-Horn', fitTestDate: '2026-03-09',
  firstSCDate: '2028-05-26', firstPowerDate: '2027-05-01',
  mwcPerBlock: 30, mwgMultiplier: 1.4, blockIntervalMonths: 1, interBuildingMonths: 2,
  gcLeadDays: 30, eaLeadDays: 45, utilityLeadDays: 60,
  siteBuildings: [
    { id:'B1', name:'Building #1', phase:'Phase 1', mwcTotal:60,  sqft:385984,  future:false, notes:'' },
    { id:'B2', name:'Building #2', phase:'Phase 1', mwcTotal:180, sqft:1025344, future:false, notes:'' },
    { id:'B3', name:'Building #3', phase:'Phase 2', mwcTotal:60,  sqft:385984,  future:true,  notes:'Future' },
    { id:'B4', name:'Building #4', phase:'Phase 2', mwcTotal:180, sqft:1025344, future:true,  notes:'Future' },
  ],
  esas: [
    { name:'Current ESA', mwg:286, triggerBlock:6, phase:'Phase 1' },
    { name:'ESA 1.5',     mwg:350, triggerBlock:8, phase:'Phase 1+' },
    { name:'Future ESA',  mwg:null, triggerBlock:9, phase:'Phase 2' },
  ],
  assumptions: [
    'Modified - BBOD design, no material tenant driven scope changes.',
    'Beale has sole discretion on supply chain selection.',
    'Beale has sole discretion on AE/GC/EPC contractor selection.',
    'Power ramp to be refined with TEP to align with customer ramp.',
    'Emissions permitting will align with construction requirements.',
    'Fiber contracting and connectivity is Tenant responsibility.',
  ],
};

const STEPS = [
  { id:1, label:'Project Setup',      icon:'1', desc:'Name, location, status' },
  { id:2, label:'Site Configuration', icon:'2', desc:'Buildings from fit test' },
  { id:3, label:'Schedule Inputs',    icon:'3', desc:'SC date, block timing' },
  { id:4, label:'Derived Dates',      icon:'4', desc:'Lead times for GC/EA/Utility' },
  { id:5, label:'ESA / Power Tiers',  icon:'5', desc:'ESA thresholds and phases' },
  { id:6, label:'Output',             icon:'6', desc:'Ramp table & summary' },
];

// --- HELPERS ------------------------------------------------------
function addDays(str, n) {
  if (!str) return null;
  const d = new Date(str + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return d;
}
function fmt(d) {
  if (!d) return '-';
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
}
function fmtShort(d) {
  if (!d) return '-';
  return ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getMonth()]+' '+d.getDate()+', '+d.getFullYear();
}
function fmtQ(d) {
  if (!d) return '-';
  return 'Q'+Math.ceil((d.getMonth()+1)/3)+' '+d.getFullYear();
}
function fmtSF(n) { return n ? '+/-'+Number(n).toLocaleString()+' SF' : '-'; }

function deriveBuildings(siteBuildings, mwcPerBlock) {
  let block = 1;
  return siteBuildings.map(sb => {
    const n = Math.max(1, Math.round(sb.mwcTotal / mwcPerBlock));
    const blocks = Array.from({length:n}, (_,i) => block+i);
    block += n;
    return { ...sb, blocks, numBlocks:n };
  });
}

// Build a map of block number -> cumulative days offset from firstSCDate
// All intervals use months * 30.44 (365/12) to match Excel convention
const DAYS_PER_MONTH = 30.44;
function buildBlockOffsets(derived, blockIntervalMonths, interBuildingMonths) {
  const withinDays = blockIntervalMonths * DAYS_PER_MONTH;
  const betweenDays = interBuildingMonths * DAYS_PER_MONTH;
  const offsets = {};
  let dayOffset = 0;
  for (let bi = 0; bi < derived.length; bi++) {
    const b = derived[bi];
    for (let i = 0; i < b.blocks.length; i++) {
      offsets[b.blocks[i]] = Math.round(dayOffset);
      if (i < b.blocks.length - 1) dayOffset += withinDays;
    }
    if (bi < derived.length - 1) {
      dayOffset += betweenDays;
    }
  }
  return offsets;
}

function buildRamp(s) {
  const derived = deriveBuildings(s.siteBuildings, s.mwcPerBlock);
  const totalBlocks = derived.reduce((t,b) => t+b.numBlocks, 0);
  const rows = [];
  let cumMWc = 0, cumMWg = 0;

  const blockOffsets = buildBlockOffsets(derived, s.blockIntervalMonths, s.interBuildingMonths);

  for (let i = 1; i <= totalBlocks; i++) {
    const sc = addDays(s.firstSCDate, blockOffsets[i] || 0);
    const gc = sc ? addDays(fmt(sc), -s.gcLeadDays) : null;
    const ea = sc ? addDays(fmt(sc), -s.eaLeadDays) : null;
    const ut = sc ? addDays(fmt(sc), -s.utilityLeadDays) : null;
    const mwcI = s.mwcPerBlock;
    const mwgI = Math.round(s.mwcPerBlock * s.mwgMultiplier);
    cumMWc += mwcI; cumMWg += mwgI;
    const bld = derived.find(b => b.blocks.includes(i)) || {};
    let esaLabel = null;
    for (const e of s.esas) { if (e.triggerBlock===i) { esaLabel=e.name+(e.mwg?' ('+e.mwg+' MWg)':''); break; } }
    rows.push({ block:i, bld, esaLabel, mwcI, mwcC:cumMWc, mwgI, mwgC:cumMWg, qtr:fmtQ(sc), sc, gc, ea, ut, note:bld.notes||'' });
  }
  return { rows, derived, totalBlocks };
}

// --- SHARED FORM COMPONENTS ---------------------------------------
const Label = ({children}) => <div style={{fontSize:11,fontWeight:600,color:C.brand,marginBottom:4}}>{children}</div>;
const Helper = ({children}) => <div style={{fontSize:10,color:C.muted,marginBottom:10,lineHeight:1.4}}>{children}</div>;
const Divider = () => <div style={{borderTop:'1px solid '+C.mid,margin:'16px 0'}}/>;

function Field({label, helper, children}) {
  return (
    <div style={{marginBottom:14}}>
      {label && <Label>{label}</Label>}
      {helper && <Helper>{helper}</Helper>}
      {children}
    </div>
  );
}

function TInput({value, onChange, placeholder, width}) {
  return <input type="text" value={value||''} placeholder={placeholder||''} onChange={e=>onChange(e.target.value)}
    style={{width:width||'100%',fontSize:12,border:'1px solid '+C.mid,borderRadius:6,padding:'7px 10px',color:C.text,boxSizing:'border-box'}}/>;
}
function DInput({value, onChange}) {
  return <input type="date" value={value||''} onChange={e=>onChange(e.target.value)}
    style={{fontSize:12,border:'1px solid '+C.mid,borderRadius:6,padding:'7px 10px',color:C.text}}/>;
}
function NInput({value, onChange, min, max, step, unit, width}) {
  return (
    <div style={{display:'flex',alignItems:'center',gap:6}}>
      <input type="number" value={value} min={min} max={max} step={step||1} onChange={e=>onChange(Number(e.target.value))}
        style={{width:width||72,fontSize:12,border:'1px solid '+C.mid,borderRadius:6,padding:'7px 10px',color:C.text}}/>
      {unit && <span style={{fontSize:11,color:C.muted}}>{unit}</span>}
    </div>
  );
}
function Select({value, onChange, options}) {
  return <select value={value} onChange={e=>onChange(e.target.value)}
    style={{fontSize:12,border:'1px solid '+C.mid,borderRadius:6,padding:'7px 10px',color:C.text,background:'#fff',width:'100%'}}>
    {options.map(o => <option key={o.value||o} value={o.value||o}>{o.label||o}</option>)}
  </select>;
}

function Chip({label, color, bg}) {
  return <span style={{fontSize:9,fontWeight:700,color:color||C.brand,background:bg||C.light,borderRadius:10,padding:'2px 8px'}}>{label}</span>;
}

function NavBtn({dir, onClick, disabled, label}) {
  return (
    <button onClick={onClick} disabled={disabled}
      style={{padding:'9px 20px',fontSize:12,fontWeight:700,border:'none',borderRadius:8,cursor:disabled?'not-allowed':'pointer',
        background:dir==='next'?C.accent:C.light,color:dir==='next'?C.white:C.muted,opacity:disabled?0.4:1}}>
      {dir==='prev'?'< Back':label||'Next >'}
    </button>
  );
}

// --- LIVE MINI PREVIEW --------------------------------------------
function RampChart({rows, esas, derived, width, height}) {
  if (!rows || rows.length === 0) return null;
  const W = width || 340; const H = height || 160;
  const padL = 36; const padR = 12; const padT = 16; const padB = 28;
  const cW = W - padL - padR; const cH = H - padT - padB;

  const maxMWg = rows[rows.length-1].mwgC;
  const minDate = rows[0].sc ? rows[0].sc.getTime() : 0;
  const maxDate = rows[rows.length-1].sc ? rows[rows.length-1].sc.getTime() : 1;
  const dateRange = maxDate - minDate || 1;

  const xFor = (d) => d ? padL + ((d.getTime()-minDate)/dateRange)*cW : padL;
  const yFor = (mwg) => padT + cH - (mwg/maxMWg)*cH;

  // Build step path: for each block, draw horizontal then vertical
  let pathD = '';
  let prevX = padL; let prevY = padT + cH;
  for (const r of rows) {
    if (!r.sc) continue;
    const x = xFor(r.sc);
    const y = yFor(r.mwgC);
    pathD += (pathD==='' ? 'M' : 'L') + prevX.toFixed(1) + ' ' + prevY.toFixed(1);
    pathD += ' L' + x.toFixed(1) + ' ' + prevY.toFixed(1);
    pathD += ' L' + x.toFixed(1) + ' ' + y.toFixed(1);
    prevX = x; prevY = y;
  }
  // Close to axis
  pathD += ' L' + prevX.toFixed(1) + ' ' + (padT+cH).toFixed(1);

  // Building boundary lines
  const bldBoundaries = [];
  for (let i = 0; i < derived.length - 1; i++) {
    const lastBlock = derived[i].blocks[derived[i].blocks.length-1];
    const row = rows.find(r=>r.block===lastBlock);
    if (row && row.sc) bldBoundaries.push({ x: xFor(row.sc), label: derived[i].id });
  }

  // ESA threshold lines
  const esaLines = esas.filter(e=>e.mwg).map(e=>({ y: yFor(e.mwg), mwg: e.mwg, name: e.name }));

  // Y axis ticks
  const yTicks = [0, Math.round(maxMWg*0.25), Math.round(maxMWg*0.5), Math.round(maxMWg*0.75), maxMWg];

  // X axis: first and last date labels
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const fmtAxisDate = (d) => d ? months[d.getMonth()]+' '+String(d.getFullYear()).slice(2) : '';

  return (
    <svg width={W} height={H} style={{display:'block',overflow:'visible'}}>
      {/* Grid lines */}
      {yTicks.map((t,i) => (
        <g key={i}>
          <line x1={padL} y1={yFor(t)} x2={padL+cW} y2={yFor(t)} stroke="#e2e8f0" strokeWidth="1"/>
          <text x={padL-4} y={yFor(t)+3} textAnchor="end" fontSize="7" fill="#94a3b8">{t}</text>
        </g>
      ))}
      {/* ESA threshold lines */}
      {esaLines.map((e,i) => (
        <g key={i}>
          <line x1={padL} y1={e.y} x2={padL+cW} y2={e.y} stroke="#7C3AED" strokeWidth="1" strokeDasharray="3,2" opacity="0.6"/>
          <text x={padL+cW+2} y={e.y+3} fontSize="7" fill="#7C3AED" opacity="0.8">{e.mwg}</text>
        </g>
      ))}
      {/* Building boundaries */}
      {bldBoundaries.map((b,i) => (
        <g key={i}>
          <line x1={b.x} y1={padT} x2={b.x} y2={padT+cH} stroke="#29B86D" strokeWidth="1" strokeDasharray="2,2" opacity="0.5"/>
          <text x={b.x+2} y={padT+8} fontSize="7" fill="#29B86D" opacity="0.8">{b.label}</text>
        </g>
      ))}
      {/* Fill area */}
      <path d={pathD + ' Z'} fill="#1F3C4B" opacity="0.08"/>
      {/* Step line */}
      <path d={pathD} fill="none" stroke="#1F3C4B" strokeWidth="1.5" strokeLinejoin="round"/>
      {/* SC dots */}
      {rows.filter(r=>r.sc).map(r => (
        <circle key={r.block} cx={xFor(r.sc)} cy={yFor(r.mwgC)} r={r.esaLabel?3:2}
          fill={r.esaLabel?'#7C3AED':'#1F3C4B'} opacity={r.esaLabel?1:0.5}/>
      ))}
      {/* Axes */}
      <line x1={padL} y1={padT} x2={padL} y2={padT+cH} stroke="#cbd5e1" strokeWidth="1"/>
      <line x1={padL} y1={padT+cH} x2={padL+cW} y2={padT+cH} stroke="#cbd5e1" strokeWidth="1"/>
      {/* X axis labels */}
      {rows.length > 0 && rows[0].sc && (
        <text x={padL} y={padT+cH+10} fontSize="7" fill="#94a3b8" textAnchor="start">{fmtAxisDate(rows[0].sc)}</text>
      )}
      {rows.length > 0 && rows[rows.length-1].sc && (
        <text x={padL+cW} y={padT+cH+10} fontSize="7" fill="#94a3b8" textAnchor="end">{fmtAxisDate(rows[rows.length-1].sc)}</text>
      )}
      {/* Y axis label */}
      <text x={8} y={padT+cH/2} fontSize="7" fill="#94a3b8" textAnchor="middle" transform={'rotate(-90,8,'+(padT+cH/2)+')'}>MWg</text>
    </svg>
  );
}

function MiniPreview({s, rows, derived, totalBlocks}) {
  const totalMWc = rows.length ? rows[rows.length-1].mwcC : 0;
  const totalMWg = rows.length ? rows[rows.length-1].mwgC : 0;
  const siteMWc = s.siteBuildings.reduce((t,b)=>t+b.mwcTotal,0);
  const siteMWg = Math.round(siteMWc * s.mwgMultiplier);

  return (
    <div style={{display:'flex',flexDirection:'column',gap:10}}>
      {/* Key metrics */}
      <div style={{background:C.brand,borderRadius:10,padding:14,color:'#fff'}}>
        <div style={{fontSize:11,fontWeight:700,color:C.yellow,marginBottom:3,letterSpacing:1}}>{s.projectName||'PROJECT'} - RAMP</div>
        <div style={{fontSize:9,color:'rgba(255,255,255,0.5)',marginBottom:8}}>{s.bodType} {s.bodVersion}{s.bodDate?' ('+s.bodDate+')':''}</div>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8}}>
          {[
            ['1st SC',s.firstSCDate?fmtShort(addDays(s.firstSCDate,0)):'Not set'],
            ['1st Power',s.firstPowerDate?fmtShort(addDays(s.firstPowerDate,0)):'Not set'],
            ['Site Yield',siteMWc?siteMWc+' MWc / '+siteMWg+' MWg':'Not set'],
            ['Blocks',totalBlocks?totalBlocks+' blocks':'Not set'],
          ].map(([l,v]) => (
            <div key={l}>
              <div style={{fontSize:9,color:'rgba(255,255,255,0.5)',marginBottom:1}}>{l}</div>
              <div style={{fontSize:11,fontWeight:700,color:C.yellow}}>{v}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Buildings */}
      {derived.length > 0 && (
        <div style={{background:C.white,border:'1px solid '+C.mid,borderRadius:10,padding:12}}>
          <div style={{fontSize:10,fontWeight:700,color:C.brand,marginBottom:8}}>BUILDINGS</div>
          {derived.map((b,i) => (
            <div key={i} style={{display:'flex',alignItems:'center',gap:8,marginBottom:6}}>
              <div style={{width:6,height:6,borderRadius:'50%',background:b.future?C.amber:C.accent,flexShrink:0}}/>
              <div style={{flex:1,minWidth:0}}>
                <div style={{fontSize:10,fontWeight:600,color:C.text}}>{b.name}</div>
                <div style={{fontSize:9,color:C.muted}}>{b.mwcTotal} MWc / {Math.round(b.mwcTotal*s.mwgMultiplier)} MWg - {b.numBlocks} blocks</div>
              </div>
              <Chip label={b.future?'Future':'Phase 1'} color={b.future?C.amber:C.accent} bg={b.future?C.amberBg:C.accentLight}/>
            </div>
          ))}
        </div>
      )}

      {/* ESAs */}
      {s.esas.length > 0 && (
        <div style={{background:C.white,border:'1px solid '+C.mid,borderRadius:10,padding:12}}>
          <div style={{fontSize:10,fontWeight:700,color:C.brand,marginBottom:8}}>ESA TIERS</div>
          {s.esas.map((e,i) => {
            const row = rows.find(r=>r.block===e.triggerBlock);
            return (
              <div key={i} style={{display:'flex',alignItems:'center',gap:8,marginBottom:6}}>
                <div style={{width:6,height:6,borderRadius:'50%',background:C.purple,flexShrink:0}}/>
                <div style={{flex:1}}>
                  <div style={{fontSize:10,fontWeight:600,color:C.text}}>{e.name}{e.mwg?' - '+e.mwg+' MWg':''}</div>
                  <div style={{fontSize:9,color:C.muted}}>Block {e.triggerBlock} - {row?fmt(row.sc):'date TBD'}</div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Ramp chart */}
      {rows.length > 1 && (
        <div style={{background:C.white,border:'1px solid '+C.mid,borderRadius:10,padding:10}}>
          <div style={{fontSize:10,fontWeight:700,color:C.brand,marginBottom:6}}>SC RAMP - CUMULATIVE MWg</div>
          <RampChart rows={rows} esas={s.esas} derived={derived} width={248} height={120}/>
          <div style={{display:'flex',gap:12,marginTop:6,flexWrap:'wrap'}}>
            <div style={{display:'flex',alignItems:'center',gap:4}}><div style={{width:16,height:2,background:'#1F3C4B'}}/><span style={{fontSize:8,color:C.muted}}>SC ramp</span></div>
            <div style={{display:'flex',alignItems:'center',gap:4}}><div style={{width:16,height:1,background:'#7C3AED',borderTop:'1px dashed #7C3AED'}}/><span style={{fontSize:8,color:C.muted}}>ESA tiers</span></div>
            <div style={{display:'flex',alignItems:'center',gap:4}}><div style={{width:16,height:1,background:'#29B86D',borderTop:'1px dashed #29B86D'}}/><span style={{fontSize:8,color:C.muted}}>Buildings</span></div>
          </div>
        </div>
      )}

      {/* Mini ramp preview (first 6 rows) */}
      {rows.length > 0 && (
        <div style={{background:C.white,border:'1px solid '+C.mid,borderRadius:10,overflow:'hidden'}}>
          <div style={{background:C.brand,padding:'8px 12px',fontSize:10,fontWeight:700,color:C.yellow}}>RAMP PREVIEW (first {Math.min(rows.length,6)} of {rows.length} blocks)</div>
          <table style={{width:'100%',borderCollapse:'collapse',fontSize:9}}>
            <thead>
              <tr style={{background:C.light}}>
                {['Blk','Bldg','MWc','MWg','SC Date'].map(h=>(
                  <th key={h} style={{padding:'4px 6px',textAlign:'left',color:C.muted,fontWeight:700,borderBottom:'1px solid '+C.mid}}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0,6).map(r=>(
                <tr key={r.block} style={{borderBottom:'1px solid '+C.mid,background:r.esaLabel?C.blueBg:'#fff'}}>
                  <td style={{padding:'4px 6px',fontWeight:700,color:C.brand}}>{r.block}</td>
                  <td style={{padding:'4px 6px',color:C.muted}}>{r.bld.id||'-'}</td>
                  <td style={{padding:'4px 6px'}}>{r.mwcC}</td>
                  <td style={{padding:'4px 6px'}}>{r.mwgC}</td>
                  <td style={{padding:'4px 6px',fontWeight:600,color:C.brand,whiteSpace:'nowrap'}}>{fmt(r.sc)}</td>
                </tr>
              ))}
              {rows.length>6&&<tr><td colSpan={5} style={{padding:'4px 8px',color:C.muted,fontSize:9,fontStyle:'italic'}}>...+{rows.length-6} more blocks</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// --- STEP PANELS --------------------------------------------------
function Step1({s, set}) {
  return (
    <div>
      <div style={{fontSize:18,fontWeight:700,color:C.brand,marginBottom:4}}>Project Setup</div>
      <div style={{fontSize:12,color:C.muted,marginBottom:24}}>Tell us about this project. This information appears on all outputs and reports.</div>

      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:16}}>
        <Field label="Project Name" helper="The name of the data center project (e.g. BOBCAT).">
          <TInput value={s.projectName} onChange={v=>set('projectName',v)} placeholder="e.g. BOBCAT"/>
        </Field>
        <Field label="County / Location" helper="County and state where the project is located.">
          <TInput value={s.county} onChange={v=>set('county',v)} placeholder="e.g. Pima County, Arizona"/>
        </Field>
        <Field label="Tenant Basis" helper="The capacity basis for the tenant agreement (e.g. MBOD, BBOD).">
          <TInput value={s.tenantBasis} onChange={v=>set('tenantBasis',v)} placeholder="e.g. MBOD"/>
        </Field>
        <Field label="Status" helper="Current status of this ramp schedule.">
          <Select value={s.status} onChange={v=>set('status',v)} options={['DRAFT','CURRENT','ARCHIVED','FOR REVIEW']}/>
        </Field>
        <Field label="Updated By" helper="Name of the person responsible for this version.">
          <TInput value={s.updatedBy} onChange={v=>set('updatedBy',v)} placeholder="Your name"/>
        </Field>
        <Field label="Notes / Version Title" helper="Short description for this version (e.g. Q4 2028 First SC).">
          <TInput value={s.notes} onChange={v=>set('notes',v)} placeholder="e.g. Q4 2028 First SC"/>
        </Field>
      </div>

      <Divider/>
      <div style={{fontSize:12,fontWeight:600,color:C.brand,marginBottom:4}}>Basis of Design</div>
      <Helper>The BOD defines what you are designing and building to. This could be the tenant's BOD, Beale's BBOD, or a modified version (M-BBOD). Version and date it so every output is traceable to the specific design basis used.</Helper>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:16}}>
        <Field label="BOD Type" helper="Select the basis of design.">
          <Select value={s.bodType} onChange={v=>set('bodType',v)} options={['BBOD','M-BBOD','Tenant BOD','T-BBOD','Custom']}/>
        </Field>
        <Field label="BOD Version / Rev" helper="Version or revision (e.g. Rev 1, v2.1).">
          <TInput value={s.bodVersion} onChange={v=>set('bodVersion',v)} placeholder="e.g. Rev 1"/>
        </Field>
        <Field label="BOD Date" helper="Date the BOD was issued.">
          <DInput value={s.bodDate} onChange={v=>set('bodDate',v)}/>
        </Field>
      </div>

      <Divider/>
      <div style={{fontSize:12,fontWeight:600,color:C.brand,marginBottom:4}}>Fit Test Reference</div>
      <Helper>The site fit test determines the physical layout of buildings, total MWc/MWg capacity, and square footage. The fit test should align with the BOD above.</Helper>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:16}}>
        <Field label="Fit Test By" helper="Engineering firm that produced the fit test.">
          <TInput value={s.fitTestBy} onChange={v=>set('fitTestBy',v)} placeholder="e.g. Kimley-Horn"/>
        </Field>
        <Field label="Fit Test Date" helper="Date the fit test was issued.">
          <DInput value={s.fitTestDate} onChange={v=>set('fitTestDate',v)}/>
        </Field>
      </div>

      <Divider/>
      <div style={{background:C.light,borderRadius:8,padding:12}}>
        <div style={{fontSize:10,fontWeight:700,color:C.brand,marginBottom:8,letterSpacing:0.5}}>VERSION STAMP</div>
        <div style={{fontSize:11,color:C.text,lineHeight:2.2}}>
          <span style={{color:C.muted}}>Project: </span><b>{s.projectName||'-'}</b>
          {'   |   '}<span style={{color:C.muted}}>BOD: </span><b>{s.bodType} {s.bodVersion}</b>{s.bodDate?<span style={{color:C.muted}}>{' ('+s.bodDate+')'}</span>:null}
          {'   |   '}<span style={{color:C.muted}}>Fit Test: </span><b>{s.fitTestBy}</b>{s.fitTestDate?<span style={{color:C.muted}}>{' ('+s.fitTestDate+')'}</span>:null}
          {'   |   '}<span style={{color:C.muted}}>By: </span><b>{s.updatedBy||'-'}</b>
        </div>
      </div>
    </div>
  );
}

function Step2({s, set, derived}) {
  const updateBuilding = (idx, field, val) => {
    const next = s.siteBuildings.map((b,i) => i!==idx ? b : {...b, [field]: ['mwcTotal','sqft'].includes(field)?Number(val)||0:field==='future'?val:val});
    set('siteBuildings', next);
  };

  return (
    <div>
      <div style={{fontSize:18,fontWeight:700,color:C.brand,marginBottom:4}}>Site Configuration</div>
      <div style={{fontSize:12,color:C.muted,marginBottom:8}}>Enter the buildings from the site fit test. Block counts are calculated automatically based on MWc per block (set in Step 3).</div>

      <div style={{background:C.blueBg,border:'1px solid #bfdbfe',borderRadius:8,padding:12,marginBottom:20,fontSize:11,color:C.blue}}>
        <b>How this works:</b> Each building's block count = MWc Total / MWc Per Block. The ramp table assigns blocks sequentially across buildings in the order listed below. Change the order by removing and re-adding buildings.
      </div>

      <div style={{overflowX:'auto'}}>
        <table style={{borderCollapse:'collapse',width:'100%',fontSize:11}}>
          <thead>
            <tr style={{background:C.brand,color:'#fff'}}>
              {['ID','Building Name','Phase','MWc Total','MWg (auto)','Sq Ft','Blocks (auto)','Future?','Block Notes',''].map((h,i)=>(
                <th key={i} style={{padding:'8px 10px',textAlign:'left',fontWeight:700,fontSize:10,whiteSpace:'nowrap'}}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {s.siteBuildings.map((b,i) => {
              const db = derived[i];
              const mwgCalc = Math.round(b.mwcTotal * s.mwgMultiplier);
              return (
                <tr key={i} style={{borderBottom:'1px solid '+C.mid,background:b.future?C.amberBg:i%2===0?'#fff':C.light}}>
                  <td style={{padding:'8px 6px'}}>
                    <input type="text" value={b.id} onChange={e=>updateBuilding(i,'id',e.target.value)}
                      style={{width:36,fontSize:11,border:'1px solid '+C.mid,borderRadius:4,padding:'4px 6px',fontWeight:700,color:C.brand}}/>
                  </td>
                  <td style={{padding:'8px 6px'}}>
                    <input type="text" value={b.name} onChange={e=>updateBuilding(i,'name',e.target.value)}
                      style={{width:120,fontSize:11,border:'1px solid '+C.mid,borderRadius:4,padding:'4px 6px'}}/>
                  </td>
                  <td style={{padding:'8px 6px'}}>
                    <input type="text" value={b.phase} onChange={e=>updateBuilding(i,'phase',e.target.value)}
                      style={{width:80,fontSize:11,border:'1px solid '+C.mid,borderRadius:4,padding:'4px 6px'}}/>
                  </td>
                  <td style={{padding:'8px 6px'}}>
                    <div style={{display:'flex',alignItems:'center',gap:4}}>
                      <input type="number" value={b.mwcTotal} onChange={e=>updateBuilding(i,'mwcTotal',e.target.value)}
                        style={{width:60,fontSize:11,border:'1px solid '+C.mid,borderRadius:4,padding:'4px 6px',fontWeight:700,color:C.brand}}/>
                      <span style={{fontSize:9,color:C.muted}}>MWc</span>
                    </div>
                  </td>
                  <td style={{padding:'8px 10px',fontWeight:600,color:C.accent}}>{mwgCalc} MWg</td>
                  <td style={{padding:'8px 6px'}}>
                    <div style={{display:'flex',alignItems:'center',gap:4}}>
                      <input type="number" value={b.sqft} onChange={e=>updateBuilding(i,'sqft',e.target.value)}
                        style={{width:90,fontSize:11,border:'1px solid '+C.mid,borderRadius:4,padding:'4px 6px'}}/>
                      <span style={{fontSize:9,color:C.muted}}>SF</span>
                    </div>
                  </td>
                  <td style={{padding:'8px 10px'}}>
                    {db && (
                      <div>
                        <span style={{background:C.brand,color:C.yellow,borderRadius:4,padding:'2px 7px',fontSize:9,fontWeight:700,marginRight:4}}>{db.numBlocks} blks</span>
                        <span style={{fontSize:9,color:C.muted}}>#{db.blocks.join(', ')}</span>
                      </div>
                    )}
                  </td>
                  <td style={{padding:'8px 10px',textAlign:'center'}}>
                    <input type="checkbox" checked={!!b.future} onChange={e=>updateBuilding(i,'future',e.target.checked)}
                      style={{accentColor:C.amber,width:14,height:14}}/>
                  </td>
                  <td style={{padding:'8px 6px'}}>
                    <input type="text" value={b.notes||''} onChange={e=>updateBuilding(i,'notes',e.target.value)}
                      style={{width:100,fontSize:10,border:'1px solid '+C.mid,borderRadius:4,padding:'4px 6px',color:C.muted}}/>
                  </td>
                  <td style={{padding:'8px 6px'}}>
                    <button onClick={()=>set('siteBuildings',s.siteBuildings.filter((_,j)=>j!==i))}
                      style={{fontSize:10,color:C.red,background:'none',border:'1px solid #fecaca',borderRadius:4,padding:'3px 8px',cursor:'pointer'}}>
                      Remove
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <button onClick={()=>set('siteBuildings',[...s.siteBuildings,{id:'B'+(s.siteBuildings.length+1),name:'Building #'+(s.siteBuildings.length+1),phase:'Phase ?',mwcTotal:60,sqft:0,future:true,notes:''}])}
        style={{marginTop:12,fontSize:11,color:C.blue,background:C.blueBg,border:'1px solid #bfdbfe',borderRadius:6,padding:'7px 14px',cursor:'pointer',fontWeight:600}}>
        + Add Building
      </button>

      <Divider/>
      <div style={{fontSize:13,fontWeight:700,color:C.brand,marginBottom:4}}>SC Cadence</div>
      <div style={{fontSize:12,color:C.muted,marginBottom:12}}>How many days between successive SC dates? This is project and tenant specific — it depends on construction sequence, procurement lead times, and utility ramp requirements.</div>

      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:16,maxWidth:560}}>
        <Field label="Within-Building SC Interval" helper="How many months between consecutive SC dates within the same building. Default is 1 month. The app converts to days using 30.44 (= 365/12) to match the Excel formula convention.">
          <NInput value={s.blockIntervalMonths} onChange={v=>set('blockIntervalMonths',v)} min={0.5} max={12} step={0.5} unit="months between blocks"/>
          <div style={{marginTop:4,fontSize:9,color:C.muted}}>{'= '+(s.blockIntervalMonths*30.44).toFixed(2)+' days ('+s.blockIntervalMonths+' x 30.44)'}</div>
        </Field>
        <Field label="Between-Building Cadence" helper="How many months between the last SC of one building and the first SC of the next. Default is 2 months on Bobcat. This is the TOTAL interval — not added on top of the within-building interval.">
          <NInput value={s.interBuildingMonths} onChange={v=>set('interBuildingMonths',v)} min={0.5} max={24} step={0.5} unit="months between buildings"/>
          <div style={{marginTop:4,fontSize:9,color:C.muted}}>{'= '+(s.interBuildingMonths*30.44).toFixed(2)+' days ('+s.interBuildingMonths+' x 30.44)'}</div>
        </Field>
      </div>

      {/* Live cadence example */}
      {derived.length >= 2 && derived[0].blocks.length >= 2 && (
        <div style={{background:'#fff',border:'1px solid '+C.mid,borderRadius:8,padding:12,maxWidth:560,marginTop:4}}>
          <div style={{fontSize:10,fontWeight:700,color:C.brand,marginBottom:8}}>CADENCE PREVIEW</div>
          <div style={{display:'flex',flexDirection:'column',gap:6}}>
            <div style={{display:'flex',alignItems:'center',gap:8,fontSize:11}}>
              <span style={{background:C.accentLight,color:C.accent,borderRadius:4,padding:'2px 8px',fontWeight:700,fontSize:10}}>{derived[0].id}</span>
              <span style={{color:C.muted}}>Block {derived[0].blocks[0]}</span>
              <span style={{flex:1,height:1,background:C.mid,position:'relative'}}>
                <span style={{position:'absolute',top:-8,left:'50%',transform:'translateX(-50%)',fontSize:9,color:C.brand,fontWeight:700,whiteSpace:'nowrap',background:'#fff',padding:'0 4px'}}>{s.blockIntervalMonths}mo</span>
              </span>
              <span style={{color:C.muted}}>Block {derived[0].blocks[1]}</span>
              <span style={{background:C.accentLight,color:C.accent,borderRadius:4,padding:'2px 8px',fontWeight:700,fontSize:10}}>{derived[0].id}</span>
            </div>
            <div style={{display:'flex',alignItems:'center',gap:8,fontSize:11}}>
              <span style={{background:C.amberBg,color:C.amber,borderRadius:4,padding:'2px 8px',fontWeight:700,fontSize:10}}>{derived[0].id} last</span>
              <span style={{flex:1,height:1,background:C.amber,position:'relative'}}>
                <span style={{position:'absolute',top:-8,left:'50%',transform:'translateX(-50%)',fontSize:9,color:C.amber,fontWeight:700,whiteSpace:'nowrap',background:'#fff',padding:'0 4px'}}>{s.interBuildingMonths}mo total</span>
              </span>
              <span style={{background:C.amberBg,color:C.amber,borderRadius:4,padding:'2px 8px',fontWeight:700,fontSize:10}}>{derived[1].id} first</span>
            </div>
            <div style={{fontSize:9,color:C.muted,marginTop:2}}>
              {'Within building: '+s.blockIntervalMonths+' month(s) = '+(s.blockIntervalMonths*30.44).toFixed(1)+'d  |  Between buildings: '+s.interBuildingMonths+' month(s) = '+(s.interBuildingMonths*30.44).toFixed(1)+'d'}
            </div>
          </div>
        </div>
      )}

      <Divider/>
      <div style={{background:C.light,borderRadius:8,padding:12,display:'flex',gap:24,flexWrap:'wrap'}}>
        {[
          ['Total Site MWc', s.siteBuildings.reduce((t,b)=>t+b.mwcTotal,0)+' MWc'],
          ['Total Site MWg', Math.round(s.siteBuildings.reduce((t,b)=>t+b.mwcTotal,0)*s.mwgMultiplier)+' MWg'],
          ['Phase 1 Buildings', s.siteBuildings.filter(b=>!b.future).length],
          ['Future Buildings', s.siteBuildings.filter(b=>b.future).length],
        ].map(([l,v])=>(
          <div key={l}>
            <div style={{fontSize:9,color:C.muted,marginBottom:2}}>{l}</div>
            <div style={{fontSize:14,fontWeight:700,color:C.brand}}>{v}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Step3({s, set, totalBlocks, rows}) {
  return (
    <div>
      <div style={{fontSize:18,fontWeight:700,color:C.brand,marginBottom:4}}>Schedule Inputs</div>
      <div style={{fontSize:12,color:C.muted,marginBottom:24}}>These dates and parameters come from the L1 schedule (Planning Canvas). The 1st SC date is the single most important input - it drives the entire ramp.</div>

      <div style={{background:'#FEF9C3',border:'1px solid #FDE047',borderRadius:8,padding:14,marginBottom:24}}>
        <div style={{fontSize:12,fontWeight:700,color:'#854D0E',marginBottom:4}}>Key Input - 1st SC Date</div>
        <div style={{fontSize:11,color:'#713F12',marginBottom:12}}>This is the SC1 milestone date from your L1 schedule. Every other SC date in the ramp cascades from this single date.</div>
        <div style={{display:'flex',alignItems:'center',gap:12}}>
          <DInput value={s.firstSCDate} onChange={v=>set('firstSCDate',v)}/>
          {s.firstSCDate && <span style={{fontSize:12,fontWeight:700,color:'#854D0E'}}>{fmtShort(addDays(s.firstSCDate,0))}</span>}
        </div>
      </div>

      <Field label="1st Power Date" helper="The First Power milestone date from your L1 schedule. This is when utility power is first available on site. Informational - does not drive the ramp cascade.">
        <div style={{display:'flex',alignItems:'center',gap:12}}>
          <DInput value={s.firstPowerDate} onChange={v=>set('firstPowerDate',v)}/>
          {s.firstPowerDate && <span style={{fontSize:11,color:C.muted}}>{fmtShort(addDays(s.firstPowerDate,0))}</span>}
        </div>
      </Field>

      <Divider/>
      <div style={{fontSize:13,fontWeight:700,color:C.brand,marginBottom:4}}>Block Parameters</div>
      <Helper>These control the size and timing of each ramp block. Block count per building is auto-calculated from MWc Total / MWc Per Block.</Helper>

      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:16}}>
        <Field label="MWc Per Block" helper="How many MWc of capacity each block represents. Default is 30 MWc. Changing this will recalculate block counts for all buildings.">
          <NInput value={s.mwcPerBlock} onChange={v=>set('mwcPerBlock',v)} min={1} max={500} unit="MWc per block"/>
          <div style={{marginTop:6,fontSize:10,color:C.muted}}>
            {totalBlocks} total blocks across {s.siteBuildings.length} buildings
          </div>
        </Field>
        <Field label="MWg Multiplier" helper="Ratio used to calculate MWg from MWc. 1.4 means 42 MWg per 30 MWc block. Reflects AC-to-DC ratio and equipment efficiency.">
          <NInput value={s.mwgMultiplier} onChange={v=>set('mwgMultiplier',v)} min={0.1} max={5} step={0.01} unit={'x MWc = '+(Math.round(s.mwcPerBlock*s.mwgMultiplier))+' MWg/block'}/>
        </Field>
        <Field label="SC Cadence" helper="SC cadence is set in Step 2 (Site Configuration). Change it there to update the ramp.">
          <div style={{background:C.light,borderRadius:6,padding:10,fontSize:11}}>
            <div style={{display:'flex',gap:20}}>
              <div><span style={{color:C.muted}}>Within building: </span><b style={{color:C.brand}}>{s.blockIntervalMonths} month(s)</b><span style={{color:C.muted,fontSize:9}}>{' ('+(s.blockIntervalMonths*30.44).toFixed(1)+'d)'}</span></div>
              <div><span style={{color:C.muted}}>Between buildings: </span><b style={{color:C.brand}}>{s.interBuildingMonths} month(s)</b><span style={{color:C.muted,fontSize:9}}>{' ('+(s.interBuildingMonths*30.44).toFixed(1)+'d)'}</span></div>
            </div>
            <div style={{fontSize:9,color:C.muted,marginTop:4}}>Go back to Step 2 to change cadence values</div>
          </div>
        </Field>
      </div>

      <Divider/>
      <div style={{background:C.light,borderRadius:8,padding:12,display:'flex',gap:24,flexWrap:'wrap'}}>
        {[
          ['Total Blocks', totalBlocks],
          ['Last SC Date', rows.length ? fmt(rows[rows.length-1].sc) : '-'],
          ['Ramp Duration', rows.length>1 ? (((rows[rows.length-1].sc?.getTime()||0)-(rows[0].sc?.getTime()||0))/(30.44*24*60*60*1000)).toFixed(1)+' months' : '-'],
          ['MWg per Block', Math.round(s.mwcPerBlock*s.mwgMultiplier)+' MWg'],
        ].map(([l,v])=>(
          <div key={l}>
            <div style={{fontSize:9,color:C.muted,marginBottom:2}}>{l}</div>
            <div style={{fontSize:13,fontWeight:700,color:C.brand}}>{v}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Step4({s, set, rows}) {
  const example = rows[0];
  return (
    <div>
      <div style={{fontSize:18,fontWeight:700,color:C.brand,marginBottom:4}}>Derived Dates</div>
      <div style={{fontSize:12,color:C.muted,marginBottom:24}}>These are the lead times used to calculate GC, EA, and Utility dates for each block. They are subtracted from each block's SC date.</div>

      <div style={{display:'grid',gridTemplateColumns:'1fr',gap:20,maxWidth:520}}>
        <div style={{background:'#fff',border:'1px solid '+C.mid,borderRadius:10,padding:16}}>
          <div style={{fontSize:12,fontWeight:700,color:C.brand,marginBottom:4}}>GC Target Date</div>
          <Helper>How many days before the SC date the GC (General Contractor) needs to complete their work. This is typically the construction completion milestone. Default: 30 days (1 month contingency).</Helper>
          <div style={{display:'flex',alignItems:'center',gap:12}}>
            <NInput value={s.gcLeadDays} onChange={v=>set('gcLeadDays',v)} min={0} max={365} unit="days before SC"/>
            {example && <span style={{fontSize:11,color:C.muted}}>Block 1: <b style={{color:C.brand}}>{fmt(example.gc)}</b></span>}
          </div>
        </div>

        <div style={{background:'#fff',border:'1px solid '+C.mid,borderRadius:10,padding:16}}>
          <div style={{fontSize:12,fontWeight:700,color:C.brand,marginBottom:4}}>EA Date (Energization Authorization)</div>
          <Helper>How many days before SC the EA needs to be in place. The EA is required before the utility can energize the site. Default: 45 days.</Helper>
          <div style={{display:'flex',alignItems:'center',gap:12}}>
            <NInput value={s.eaLeadDays} onChange={v=>set('eaLeadDays',v)} min={0} max={365} unit="days before SC"/>
            {example && <span style={{fontSize:11,color:C.muted}}>Block 1: <b style={{color:C.brand}}>{fmt(example.ea)}</b></span>}
          </div>
        </div>

        <div style={{background:'#fff',border:'1px solid '+C.mid,borderRadius:10,padding:16}}>
          <div style={{fontSize:12,fontWeight:700,color:C.brand,marginBottom:4}}>Utility Ramp Date</div>
          <Helper>How many days before SC the utility (e.g. TEP) needs to have power available at nameplate capacity. This feeds directly into the utility's infrastructure planning schedule. Default: 60 days.</Helper>
          <div style={{display:'flex',alignItems:'center',gap:12}}>
            <NInput value={s.utilityLeadDays} onChange={v=>set('utilityLeadDays',v)} min={0} max={365} unit="days before SC"/>
            {example && <span style={{fontSize:11,color:C.muted}}>Block 1: <b style={{color:C.brand}}>{fmt(example.ut)}</b></span>}
          </div>
        </div>
      </div>

      {example && (
        <div style={{marginTop:20,background:C.light,borderRadius:10,padding:16,maxWidth:520}}>
          <div style={{fontSize:11,fontWeight:700,color:C.brand,marginBottom:10}}>Block 1 Date Preview</div>
          {[
            ['Target SC Date',fmt(example.sc),C.brand],
            ['GC Target (-'+s.gcLeadDays+'d)',fmt(example.gc),C.text],
            ['EA Date (-'+s.eaLeadDays+'d)',fmt(example.ea),C.text],
            ['Utility Ramp (-'+s.utilityLeadDays+'d)',fmt(example.ut),C.text],
          ].map(([l,v,col])=>(
            <div key={l} style={{display:'flex',justifyContent:'space-between',marginBottom:6,paddingBottom:6,borderBottom:'1px solid '+C.mid}}>
              <span style={{fontSize:11,color:C.muted}}>{l}</span>
              <span style={{fontSize:11,fontWeight:700,color:col}}>{v}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Step5({s, set, rows, totalBlocks}) {
  const handleESA = (idx, field, val) => {
    set('esas', s.esas.map((e,i) => i!==idx?e:{...e,[field]:['mwg','triggerBlock'].includes(field)?(val===''?null:Number(val)):val}));
  };

  return (
    <div>
      <div style={{fontSize:18,fontWeight:700,color:C.brand,marginBottom:4}}>ESA / Power Tiers</div>
      <div style={{fontSize:12,color:C.muted,marginBottom:24}}>ESAs (Energy Service Agreements) define the commercial power tiers for the project. Each ESA has a MWg capacity cap and is triggered at a specific block. They layer the business structure onto the physical ramp.</div>

      <div style={{background:C.purpleBg,border:'1px solid #ddd6fe',borderRadius:8,padding:12,marginBottom:20,fontSize:11,color:C.purple}}>
        <b>What this means:</b> The utility uses these tiers to understand how much power needs to be available at each ESA milestone. "Current ESA" is the initial contracted capacity - once that block is reached, the next ESA tier activates.
      </div>

      <div style={{display:'flex',flexDirection:'column',gap:12,maxWidth:600}}>
        {s.esas.map((esa, i) => {
          const row = rows.find(r=>r.block===esa.triggerBlock);
          return (
            <div key={i} style={{background:'#fff',border:'2px solid '+(i===0?C.accent:i===1?C.blue:C.purple),borderRadius:10,padding:16}}>
              <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:12}}>
                <div style={{width:8,height:8,borderRadius:'50%',background:i===0?C.accent:i===1?C.blue:C.purple}}/>
                <div style={{fontSize:13,fontWeight:700,color:C.brand}}>ESA {i+1}</div>
                {row && <Chip label={'Block '+esa.triggerBlock+' - '+fmt(row.sc)} color={i===0?C.accent:i===1?C.blue:C.purple} bg={i===0?C.accentLight:i===1?C.blueBg:C.purpleBg}/>}
                <button onClick={()=>set('esas',s.esas.filter((_,j)=>j!==i))}
                  style={{marginLeft:'auto',fontSize:10,color:C.red,background:'none',border:'1px solid #fecaca',borderRadius:4,padding:'2px 8px',cursor:'pointer'}}>Remove</button>
              </div>
              <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12}}>
                <div>
                  <Label>Name</Label>
                  <input type="text" value={esa.name} onChange={e=>handleESA(i,'name',e.target.value)}
                    style={{width:'100%',fontSize:11,border:'1px solid '+C.mid,borderRadius:5,padding:'6px 8px',boxSizing:'border-box'}}/>
                </div>
                <div>
                  <Label>Phase Label</Label>
                  <input type="text" value={esa.phase} onChange={e=>handleESA(i,'phase',e.target.value)}
                    style={{width:'100%',fontSize:11,border:'1px solid '+C.mid,borderRadius:5,padding:'6px 8px',boxSizing:'border-box'}}/>
                </div>
                <div>
                  <Label>MWg Capacity Cap</Label>
                  <Helper>Leave blank for no cap (e.g. Future ESA).</Helper>
                  <div style={{display:'flex',alignItems:'center',gap:6}}>
                    <input type="number" value={esa.mwg||''} onChange={e=>handleESA(i,'mwg',e.target.value)} placeholder="No cap"
                      style={{width:80,fontSize:11,border:'1px solid '+C.mid,borderRadius:5,padding:'6px 8px'}}/>
                    <span style={{fontSize:11,color:C.muted}}>MWg</span>
                  </div>
                </div>
                <div>
                  <Label>Trigger Block</Label>
                  <Helper>Block number where this ESA activates.</Helper>
                  <div style={{display:'flex',alignItems:'center',gap:6}}>
                    <input type="number" value={esa.triggerBlock} onChange={e=>handleESA(i,'triggerBlock',e.target.value)}
                      min={1} max={totalBlocks}
                      style={{width:60,fontSize:11,border:'1px solid '+C.mid,borderRadius:5,padding:'6px 8px'}}/>
                    <span style={{fontSize:11,color:C.muted}}>of {totalBlocks} blocks</span>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <button onClick={()=>set('esas',[...s.esas,{name:'New ESA',mwg:null,triggerBlock:totalBlocks,phase:'Phase ?'}])}
        style={{marginTop:12,fontSize:11,color:C.blue,background:C.blueBg,border:'1px solid #bfdbfe',borderRadius:6,padding:'7px 14px',cursor:'pointer',fontWeight:600}}>
        + Add ESA
      </button>

      <Divider/>
      <div style={{fontSize:13,fontWeight:700,color:C.brand,marginBottom:8}}>Assumptions</div>
      <Helper>These appear at the bottom of the ramp table output.</Helper>
      {s.assumptions.map((a,i)=>(
        <div key={i} style={{display:'flex',gap:8,marginBottom:8,alignItems:'flex-start'}}>
          <span style={{fontSize:11,color:C.muted,paddingTop:8,flexShrink:0,width:16}}>{i+1}.</span>
          <textarea value={a} rows={2} onChange={e=>set('assumptions',s.assumptions.map((x,j)=>j===i?e.target.value:x))}
            style={{flex:1,fontSize:11,border:'1px solid '+C.mid,borderRadius:5,padding:'6px 8px',resize:'vertical',maxWidth:500}}/>
          <button onClick={()=>set('assumptions',s.assumptions.filter((_,j)=>j!==i))}
            style={{paddingTop:8,fontSize:11,color:C.red,background:'none',border:'none',cursor:'pointer'}}>x</button>
        </div>
      ))}
      <button onClick={()=>set('assumptions',[...s.assumptions,''])}
        style={{fontSize:11,color:C.blue,background:C.blueBg,border:'1px solid #bfdbfe',borderRadius:6,padding:'6px 12px',cursor:'pointer',fontWeight:600}}>
        + Add Assumption
      </button>
    </div>
  );
}

function Step6({s, rows, derived, totalBlocks}) {
  const [copied, setCopied] = useState(false);
  const [view, setView] = useState('ramp');
  const totalMWc = rows.length?rows[rows.length-1].mwcC:0;
  const totalMWg = rows.length?rows[rows.length-1].mwgC:0;

  const copyTable = () => {
    const T='\t',N='\n';
    const hdr=['ESA/Phase','Bldg','Block','MWc Incr','MWc Cumu','MWg Incr','MWg Cumu','Delivery Qtr','Target SC Date','GC Target (-'+s.gcLeadDays+'d)','EA Date (-'+s.eaLeadDays+'d)','Utility Ramp (-'+s.utilityLeadDays+'d)','Notes'].join(T);
    const rowStrs=rows.map(r=>[r.esaLabel||'',r.bld.id||'-',r.block,r.mwcI,r.mwcC,r.mwgI,r.mwgC,r.qtr,fmt(r.sc),fmt(r.gc),fmt(r.ea),fmt(r.ut),r.blast?'Assumes blast wall is allowed':''].join(T));
    const total=['TOTAL','','',s.mwcPerBlock,totalMWc,Math.round(s.mwcPerBlock*s.mwgMultiplier),totalMWg,'','','','','',''].join(T);
    const text=[s.projectName+' - Ramp Schedule | '+s.tenantBasis+' | '+s.notes,'BOD: '+s.bodType+' '+s.bodVersion+(s.bodDate?' ('+s.bodDate+')':'')+' | Fit Test: '+s.fitTestBy+(s.fitTestDate?' ('+s.fitTestDate+')':''),'Generated: '+new Date().toISOString().slice(0,10)+' | '+s.updatedBy,'1st SC: '+s.firstSCDate+' | 1st Power: '+s.firstPowerDate,'',hdr,...rowStrs,total].join(N);
    navigator.clipboard.writeText(text).then(()=>{setCopied(true);setTimeout(()=>setCopied(false),2000);}).catch(()=>{});
  };

  const rowBg = (block) => {
    let idx=0;
    for(const e of s.esas){if(block>=e.triggerBlock)idx++;}
    return [[C.white,C.light],[C.blueBg,'#dbeafe'],[C.purpleBg,'#ede9fe'],[C.amberBg,'#fde68a']][Math.min(idx,3)];
  };

  return (
    <div>
      <div style={{display:'flex',alignItems:'center',gap:12,marginBottom:16}}>
        <div>
          <div style={{fontSize:18,fontWeight:700,color:C.brand}}>Output</div>
          <div style={{fontSize:12,color:C.muted}}>Your ramp schedule is ready. Copy to Excel or review below.</div>
        </div>
        <button onClick={copyTable} style={{marginLeft:'auto',background:copied?C.accent:C.brand,color:copied?'#fff':C.yellow,
          border:'none',borderRadius:8,padding:'10px 20px',fontSize:12,fontWeight:700,cursor:'pointer'}}>
          {copied?'Copied!':'Copy Table'}
        </button>
      </div>

      {/* Summary cards */}
      <div style={{display:'flex',gap:10,marginBottom:16,flexWrap:'wrap'}}>
        {[
          {l:'1st SC Date',v:fmtShort(addDays(s.firstSCDate,0)),c:C.brand},
          {l:'1st Power Date',v:fmtShort(addDays(s.firstPowerDate,0)),c:C.accent},
          {l:'Total Blocks',v:totalBlocks+' blocks',c:C.brand},
          {l:'Site Yield',v:totalMWc+' MWc / '+totalMWg+' MWg',c:C.brand},
          {l:'Ramp Duration',v:rows.length>1?Math.round(((rows[rows.length-1].sc?.getTime()||0)-(rows[0].sc?.getTime()||0))/(30*24*60*60*1000))+' months':'-',c:C.muted},
        ].map(item=>(
          <div key={item.l} style={{background:'#fff',border:'1px solid '+C.mid,borderRadius:8,padding:'10px 14px',minWidth:140}}>
            <div style={{fontSize:9,color:C.muted,marginBottom:2}}>{item.l}</div>
            <div style={{fontSize:13,fontWeight:700,color:item.c}}>{item.v}</div>
          </div>
        ))}
      </div>

      {/* View toggle */}
      <div style={{display:'flex',gap:0,border:'1px solid '+C.mid,borderRadius:6,overflow:'hidden',marginBottom:14,width:'fit-content'}}>
        {[['ramp','Ramp Table'],['summary','Phase Summary']].map(([k,l])=>(
          <button key={k} onClick={()=>setView(k)}
            style={{padding:'6px 16px',fontSize:11,fontWeight:700,border:'none',cursor:'pointer',
              background:view===k?C.brand:'#fff',color:view===k?C.yellow:C.muted}}>
            {l}
          </button>
        ))}
      </div>

      {view === 'ramp' && (
        <div>
        <div style={{background:'#fff',border:'1px solid '+C.mid,borderRadius:10,padding:16,marginBottom:16,maxWidth:700}}>
          <div style={{fontSize:11,fontWeight:700,color:C.brand,marginBottom:8}}>SC RAMP - CUMULATIVE MWg OVER TIME</div>
          <RampChart rows={rows} esas={s.esas} derived={derived} width={660} height={180}/>
          <div style={{display:'flex',gap:16,marginTop:8,flexWrap:'wrap'}}>
            <div style={{display:'flex',alignItems:'center',gap:6}}><div style={{width:20,height:2,background:'#1F3C4B'}}/><span style={{fontSize:10,color:C.muted}}>SC ramp (cumulative MWg)</span></div>
            <div style={{display:'flex',alignItems:'center',gap:6}}><svg width="20" height="8"><line x1="0" y1="4" x2="20" y2="4" stroke="#7C3AED" strokeWidth="1.5" strokeDasharray="3,2"/></svg><span style={{fontSize:10,color:C.muted}}>ESA thresholds</span></div>
            <div style={{display:'flex',alignItems:'center',gap:6}}><svg width="20" height="8"><line x1="0" y1="4" x2="20" y2="4" stroke="#29B86D" strokeWidth="1.5" strokeDasharray="2,2"/></svg><span style={{fontSize:10,color:C.muted}}>Building transitions</span></div>
            <div style={{display:'flex',alignItems:'center',gap:6}}><circle cx="4" cy="4" r="3" fill="#7C3AED"/><span style={{fontSize:10,color:C.muted}}>ESA milestone blocks</span></div>
          </div>
        </div>
        <div style={{overflowX:'auto'}}>
          <table style={{borderCollapse:'collapse',fontSize:11,minWidth:900}}>
            <thead>
              <tr style={{background:C.brand,color:'#fff'}}>
                {['ESA / Phase','Bldg','#','MWc\nIncr','MWc\nCumu','MWg\nIncr','MWg\nCumu','Delivery\nQtr','Target SC Date','GC Target\n(-'+s.gcLeadDays+'d)','EA Date\n(-'+s.eaLeadDays+'d)','Utility Ramp\n(-'+s.utilityLeadDays+'d)','Notes'].map((h,i)=>(
                  <th key={i} style={{padding:'7px 8px',textAlign:i<2?'left':'center',whiteSpace:'pre',fontSize:10,color:i===8?C.yellow:'#fff'}}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r,ri)=>{
                const [bg] = rowBg(r.block);
                return (
                  <tr key={r.block} style={{background:bg,borderBottom:'1px solid '+C.mid}}>
                    <td style={{padding:'5px 8px',fontWeight:r.esaLabel?700:400,color:r.esaLabel?C.brand:C.muted,fontSize:r.esaLabel?11:10,whiteSpace:'nowrap'}}>{r.esaLabel||''}</td>
                    <td style={{padding:'5px 8px',color:C.muted,fontSize:10}}>{r.bld.id||'-'}</td>
                    <td style={{padding:'5px 8px',textAlign:'center',fontWeight:700,color:C.brand}}>{r.block}</td>
                    <td style={{padding:'5px 8px',textAlign:'center'}}>{r.mwcI}</td>
                    <td style={{padding:'5px 8px',textAlign:'center',fontWeight:600}}>{r.mwcC}</td>
                    <td style={{padding:'5px 8px',textAlign:'center'}}>{r.mwgI}</td>
                    <td style={{padding:'5px 8px',textAlign:'center',fontWeight:600}}>{r.mwgC}</td>
                    <td style={{padding:'5px 8px',textAlign:'center',color:C.muted,fontSize:10}}>{r.qtr}</td>
                    <td style={{padding:'5px 8px',textAlign:'center',fontWeight:700,color:C.brand,whiteSpace:'nowrap'}}>{fmt(r.sc)}</td>
                    <td style={{padding:'5px 8px',textAlign:'center',fontSize:10,whiteSpace:'nowrap'}}>{fmt(r.gc)}</td>
                    <td style={{padding:'5px 8px',textAlign:'center',fontSize:10,whiteSpace:'nowrap'}}>{fmt(r.ea)}</td>
                    <td style={{padding:'5px 8px',textAlign:'center',fontSize:10,whiteSpace:'nowrap'}}>{fmt(r.ut)}</td>
                    <td style={{padding:'5px 8px',fontSize:9,color:C.amber,fontStyle:'italic'}}>{r.note||''}</td>
                  </tr>
                );
              })}
              <tr style={{background:C.brand,color:'#fff',fontWeight:700}}>
                <td style={{padding:'6px 8px'}}>TOTAL</td>
                <td/><td style={{padding:'6px 8px',textAlign:'center'}}>{totalBlocks}</td>
                <td style={{padding:'6px 8px',textAlign:'center'}}>{s.mwcPerBlock}</td>
                <td style={{padding:'6px 8px',textAlign:'center'}}>{totalMWc}</td>
                <td style={{padding:'6px 8px',textAlign:'center'}}>{Math.round(s.mwcPerBlock*s.mwgMultiplier)}</td>
                <td style={{padding:'6px 8px',textAlign:'center'}}>{totalMWg}</td>
                <td colSpan={6}/>
              </tr>
            </tbody>
          </table>
          <div style={{marginTop:14,background:'#fff',border:'1px solid '+C.mid,borderRadius:8,padding:14,maxWidth:700}}>
            <div style={{fontWeight:700,fontSize:11,color:C.brand,marginBottom:8}}>Assumptions</div>
            {s.assumptions.map((a,i)=><div key={i} style={{fontSize:10,color:C.text,marginBottom:3}}>{i+1}. {a}</div>)}
          </div>
        </div>
        </div>
      )}

      {view === 'summary' && (
        <div style={{maxWidth:700}}>
          <div style={{fontWeight:700,fontSize:12,color:C.brand,marginBottom:8}}>ESA Power Tiers</div>
          <table style={{borderCollapse:'collapse',width:'100%',fontSize:11,marginBottom:20}}>
            <thead><tr style={{background:C.brand,color:'#fff'}}>
              {['ESA','Phase','MWg Cap','Trigger Block','Cumu. MWc','Cumu. MWg','Target SC Date'].map((h,i)=>(
                <th key={i} style={{padding:'7px 12px',textAlign:i<2?'left':'center',fontSize:10}}>{h}</th>
              ))}
            </tr></thead>
            <tbody>{s.esas.map((e,i)=>{
              const row=rows.find(r=>r.block===e.triggerBlock);
              return <tr key={i} style={{background:i%2===0?'#fff':C.light,borderBottom:'1px solid '+C.mid}}>
                <td style={{padding:'6px 12px',fontWeight:700,color:C.brand}}>{e.name}</td>
                <td style={{padding:'6px 12px',color:C.muted}}>{e.phase}</td>
                <td style={{padding:'6px 12px',textAlign:'center',fontWeight:700}}>{e.mwg?e.mwg+' MWg':'TBD'}</td>
                <td style={{padding:'6px 12px',textAlign:'center'}}>Block {e.triggerBlock}</td>
                <td style={{padding:'6px 12px',textAlign:'center'}}>{row?row.mwcC:'-'} MWc</td>
                <td style={{padding:'6px 12px',textAlign:'center'}}>{row?row.mwgC:'-'} MWg</td>
                <td style={{padding:'6px 12px',textAlign:'center',fontWeight:700,color:C.brand}}>{row?fmt(row.sc):'-'}</td>
              </tr>;
            })}</tbody>
          </table>

          <div style={{fontWeight:700,fontSize:12,color:C.brand,marginBottom:8}}>Building Breakdown</div>
          <table style={{borderCollapse:'collapse',width:'100%',fontSize:11}}>
            <thead><tr style={{background:C.light,borderBottom:'2px solid '+C.mid}}>
              {['Building','Phase','MWc','MWg','Sq Ft','Blocks','First SC','Last SC'].map((h,i)=>(
                <th key={i} style={{padding:'6px 10px',textAlign:i>1&&i<5?'center':'left',color:C.brand,fontSize:10}}>{h}</th>
              ))}
            </tr></thead>
            <tbody>{derived.map((b,i)=>{
              const bRows=rows.filter(r=>b.blocks.includes(r.block));
              const mwc=bRows.reduce((t,r)=>t+r.mwcI,0);
              const mwg=bRows.reduce((t,r)=>t+r.mwgI,0);
              return <tr key={i} style={{borderBottom:'1px solid '+C.mid,background:b.future?C.amberBg:i%2===0?'#fff':C.light}}>
                <td style={{padding:'6px 10px',fontWeight:700,color:C.brand}}>{b.name}</td>
                <td style={{padding:'6px 10px',color:C.muted,fontSize:10}}>{b.phase}</td>
                <td style={{padding:'6px 10px',textAlign:'center',fontWeight:600}}>{mwc} MWc</td>
                <td style={{padding:'6px 10px',textAlign:'center',fontWeight:600}}>{mwg} MWg</td>
                <td style={{padding:'6px 10px',textAlign:'center',fontSize:10,color:C.muted}}>{fmtSF(b.sqft)}</td>
                <td style={{padding:'6px 10px',textAlign:'center',fontSize:10,color:C.muted}}>{b.blocks.join(', ')}</td>
                <td style={{padding:'6px 10px',fontSize:10,whiteSpace:'nowrap'}}>{bRows[0]?fmt(bRows[0].sc):'-'}</td>
                <td style={{padding:'6px 10px',fontSize:10,whiteSpace:'nowrap'}}>{bRows[bRows.length-1]?fmt(bRows[bRows.length-1].sc):'-'}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// --- MAIN APP -----------------------------------------------------
export default function RampApp() {
  const [step, setStep] = useState(1);
  const [settings, setSettings] = useState(DEFAULTS);
  const set = useCallback((k,v) => setSettings(p=>({...p,[k]:v})), []);

  const { rows, derived, totalBlocks } = useMemo(() => {
    try { return buildRamp(settings); }
    catch(e) { return {rows:[],derived:[],totalBlocks:0}; }
  }, [settings]);

  const isComplete = (n) => {
    if (n===1) return !!(settings.projectName && settings.updatedBy);
    if (n===2) return settings.siteBuildings.length>0;
    if (n===3) return !!(settings.firstSCDate);
    if (n===4) return true;
    if (n===5) return true;
    return false;
  };

  return (
    <div style={{fontFamily:'Arial,sans-serif',display:'flex',flexDirection:'column',height:'100vh',background:'#f1f5f9',color:C.text}}>

      {/* TOP HEADER */}
      <div style={{background:C.brand,padding:'10px 20px',display:'flex',alignItems:'center',gap:12,flexShrink:0}}>
        <div style={{fontSize:15,fontWeight:700,color:C.yellow,letterSpacing:0.5}}>
          {settings.projectName||'PROJECT'} - Ramp Schedule Builder
        </div>
        <div style={{fontSize:10,color:'rgba(255,255,255,0.5)',marginLeft:8}}>
          {settings.county} | {settings.tenantBasis} | {settings.bodType} {settings.bodVersion} | {settings.status}
        </div>
        <div style={{marginLeft:'auto',fontSize:10,color:'rgba(255,255,255,0.5)'}}>
          {settings.updatedBy}
        </div>
      </div>

      {/* STEPPER BAR */}
      <div style={{background:'#fff',borderBottom:'1px solid '+C.mid,padding:'0 16px',display:'flex',gap:0,flexShrink:0,overflowX:'auto'}}>
        {STEPS.map((st,i)=>{
          const done = isComplete(st.id) && st.id < step;
          const active = st.id === step;
          return (
            <button key={st.id} onClick={()=>setStep(st.id)}
              style={{display:'flex',alignItems:'center',gap:8,padding:'12px 16px',border:'none',cursor:'pointer',
                borderBottom:'3px solid '+(active?C.accent:done?C.accentLight:'transparent'),
                background:'transparent',whiteSpace:'nowrap',flexShrink:0}}>
              <div style={{width:22,height:22,borderRadius:'50%',display:'flex',alignItems:'center',justifyContent:'center',
                background:active?C.accent:done?C.accentLight:C.light,
                color:active?'#fff':done?C.accent:C.muted,fontSize:10,fontWeight:700,flexShrink:0}}>
                {done ? 'v' : st.id}
              </div>
              <div style={{textAlign:'left'}}>
                <div style={{fontSize:11,fontWeight:700,color:active?C.brand:done?C.muted:C.muted}}>{st.label}</div>
                <div style={{fontSize:9,color:C.muted}}>{st.desc}</div>
              </div>
              {i < STEPS.length-1 && <div style={{width:20,height:1,background:C.mid,marginLeft:8,flexShrink:0}}/>}
            </button>
          );
        })}
      </div>

      {/* MAIN CONTENT */}
      <div style={{flex:1,overflow:'hidden',display:'flex',gap:0}}>

        {/* FORM PANEL */}
        <div style={{flex:1,overflow:'auto',padding:24,maxWidth: step===6?'100%':680}}>
          {step===1 && <Step1 s={settings} set={set}/>}
          {step===2 && <Step2 s={settings} set={set} derived={derived}/>}
          {step===3 && <Step3 s={settings} set={set} totalBlocks={totalBlocks} rows={rows}/>}
          {step===4 && <Step4 s={settings} set={set} rows={rows}/>}
          {step===5 && <Step5 s={settings} set={set} rows={rows} totalBlocks={totalBlocks}/>}
          {step===6 && <Step6 s={settings} rows={rows} derived={derived} totalBlocks={totalBlocks}/>}

          {/* NAV BUTTONS */}
          <div style={{display:'flex',justifyContent:'space-between',marginTop:32,paddingTop:20,borderTop:'1px solid '+C.mid}}>
            <NavBtn dir="prev" onClick={()=>setStep(s=>Math.max(1,s-1))} disabled={step===1}/>
            <div style={{display:'flex',alignItems:'center',gap:8}}>
              <span style={{fontSize:10,color:C.muted}}>Step {step} of {STEPS.length}</span>
              {step < STEPS.length && (
                <NavBtn dir="next" onClick={()=>setStep(s=>Math.min(STEPS.length,s+1))}
                  label={step===STEPS.length-1?'View Output >':'Next >'}/>
              )}
            </div>
          </div>
        </div>

        {/* LIVE PREVIEW PANEL (hidden on step 6) */}
        {step < 6 && (
          <div style={{width:280,background:'#f8fafc',borderLeft:'1px solid '+C.mid,overflow:'auto',padding:16,flexShrink:0}}>
            <div style={{fontSize:10,fontWeight:700,color:C.muted,letterSpacing:1,marginBottom:12}}>LIVE PREVIEW</div>
            <MiniPreview s={settings} rows={rows} derived={derived} totalBlocks={totalBlocks}/>
          </div>
        )}
      </div>
    </div>
  );
}
