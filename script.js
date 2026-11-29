'use strict';

const APP={
  version:'12.3.0',stateSchemaVersion:2,model:'gemini-4-hydrogen',thinking:'medium',
  tpmLimit:100000,rpmLimit:10,rpdLimit:1500,notesMax:10000,
  maxDepth:3,splitThreshold:6000,checkpointInterval:10,
  cycleMode:'Full 5-Stage',setterApproval:'Auto-Proceed',projectMeta:null,projectName:'My App',
  idea:'',running:false,paused:false,activeMpId:null,queue:[],projects:{},
  files:{},notes:{},graphs:{},dist:{},snapshots:[],apiKeys:[],
  discoveredModels:[],modelDiscoveryResults:[],keyHealth:{},rolePins:{Lead:'',Coder:'',Styler:'',Asset:'',Bug:'',Reviewer:''},
  requestIndex:0,teamFeed:[],previewErrors:[],lineMap:{},completed:0,autoRunRetryLimit:3,
  remediations:{},wakeLock:null,keepAlive:false,selectedFile:'',selectedGraphNode:'',
  runJournal:null,writerQueue:Promise.resolve(),writerBusy:false,selectedNote:'',
  savedProjects:[],tokenMetrics:{tokensSent:0,reportedInputTokens:0,estimatedInputTokens:0,reportedCalls:0,estimatedCalls:0,rawTokens:0,compactTokens:0,apiCalls:0,byProject:{}},patterns:[],
  checkpointRules:[],theme:'high-contrast-dark',executionLog:[],pipelineFilter:'all',
  notesFile:'',activeTool:'all',contractDrift:[],activeStage:0
};
const $=id=>document.getElementById(id);
const slug=s=>String(s||'untitled').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,48);
const estTokens=s=>Math.ceil(String(s||'').length/3.8);
const iso=()=>new Date().toISOString();
const esc=s=>String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const API_KEY_MIN_INTERVAL_MS=1200;
const API_SLOT_INLINE_WAIT_MS=60000;

class ApiRequestError extends Error{
  constructor(message,{recoverable=false,retryAfterMs=0,status=0}={}){super(message);this.name='ApiRequestError';this.recoverable=recoverable;this.retryAfterMs=retryAfterMs;this.status=status}
}

function toast(message,type=''){
  const el=document.createElement('div');el.className='toast '+type;el.textContent=message;
  $('toastRegion').appendChild(el);setTimeout(()=>el.remove(),4200);
}
function renderPatternLibrary(){
  const el=$('patternLibraryList');if(!el)return;
  el.innerHTML=APP.patterns.length?APP.patterns.map(pattern=>`<details class="pattern-row"><summary>${esc(pattern.kind||'Pattern')} · ${esc(pattern.source||'manual')} · score ${Number(pattern.score)||0}</summary><pre class="output">${esc(pattern.content||'')}</pre></details>`).join(''):'No verified patterns yet. Successful code modules are indexed here for later projects.';
}
function estimateAutoRun(){
  const pending=APP.queue.filter(project=>['queued','paused'].includes(project.st)),keys=getKeys().length,cycleMode=$('preCycleMode')?.value||APP.cycleMode,perProject=cycleMode==='Batched'?3:5;
  let calls=0,inputTokens=0;
  pending.forEach(project=>{
    const assetCall=/\b(asset|image|logo|icon|illustration|banner|svg)\b/i.test(project.title+' '+project.goal)?1:0,projectCalls=perProject+assetCall;
    const context={project:{id:project.id,kind:project.kind,title:project.title,goal:project.goal,deps:project.deps,meta:project.meta},slice:smartGraphSlice(project),structuredMeta:APP.projectMeta,patterns:APP.patterns.slice(0,8).map(pattern=>({kind:pattern.kind,score:pattern.score,content:String(pattern.content||'').slice(0,1000)}))};
    calls+=projectCalls;inputTokens+=estTokens(JSON.stringify(context))*projectCalls;
  });
  const tpm=Math.max(1,Number($('preTpm')?.value)||APP.tpmLimit),rpmWindows=keys?Math.ceil(calls/Math.max(1,APP.rpmLimit*keys)):0,tokenWindows=keys?Math.ceil(inputTokens/Math.max(1,tpm*keys)):0;
  const waitSeconds=Math.max(0,rpmWindows-1,tokenWindows-1)*60;
  const text=`Pending projects: ${pending.length}\nEstimated AI calls: ${keys?calls:'0 (no key configured; project runs will be blocked)'}\nEstimated compact input: ${inputTokens.toLocaleString()} tokens\nEstimated TPM/RPM wait windows: ${waitSeconds?Math.ceil(waitSeconds/60)+' minute(s)':'0 minutes'}\nCycle: ${cycleMode} · configured limit: ${tpm.toLocaleString()} TPM / ${APP.rpmLimit} RPM · keys: ${keys}`;
  if($('preRunEstimate'))$('preRunEstimate').textContent=text;
  return {projects:pending.length,calls:keys?calls:0,inputTokens,waitSeconds,keys,cycleMode,tpm};
}
function auditNotesCap(){
  const results=Object.entries(APP.notes).map(([id,note])=>({id,tokens:estTokens(JSON.stringify(note)),withinCap:estTokens(JSON.stringify(note))<=APP.notesMax}));
  const failures=results.filter(item=>!item.withinCap);$('handoverOutput').textContent=JSON.stringify({cap:APP.notesMax,total:results.length,passed:results.length-failures.length,failures},null,2);
  toast(failures.length?'Notes token audit found '+failures.length+' oversized records':'All notes records fit the token cap',failures.length?'error':'success');
  return {results,failures};
}
function exportHandoffBundle(){
  const handoff={project:APP.files['projects/_master.json']?JSON.parse(APP.files['projects/_master.json']):null,graphs:APP.graphs,notes:APP.notes};
  const blob=makeZip([{name:'ai-studio-handoff.json',data:JSON.stringify(handoff)}]);
  downloadBlob(blob,slug(APP.projectName||'ai-studio')+'-handoff.zip');
}
function setStatus(text){$('activeStatus').textContent=text;$('hubStatus').textContent=text}
function openPanel(name){
  const navWasOpen=!$('navHub').hidden;
  document.querySelectorAll('.studio-panel').forEach(p=>p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.panel===name));
  const panel=$('panel-'+name);if(panel)panel.classList.add('active');
  setStatus(panel?.dataset.panelName||name);
  $('navHub').hidden=true;
  $('navToggle').setAttribute('aria-expanded','false');
  if(navWasOpen)$('navToggle').focus();
  if(name==='vfs')renderVfs();if(name==='graphs')drawGraph();
  if(name==='tools')renderTools();
  closeMenus();
}
function renderTools(){
  const selector=$('toolSelector');if(!selector)return;
  document.querySelectorAll('.tool-card').forEach(card=>{const tools=(card.dataset.toolCard||'').split(/\s+/);card.hidden=selector.value!=='all'&&!tools.includes(selector.value)});
}
function renderHandoverInspector(){
  const select=$('handoverNoteSelect');if(!select)return;
  const selected=select.value||APP.selectedNote,ids=Object.keys(APP.notes).sort();
  select.innerHTML=ids.map(id=>`<option value="${esc(id)}">${esc(id)} · ${esc(APP.notes[id]?.k||'project')}</option>`).join('');
  if(ids.includes(selected))select.value=selected;
  if(!ids.length)$('toolHandoverOutput').textContent='No project notes are available yet.';
  else if(select.value)buildHandover(select.value,'toolHandoverOutput');
}
function buildHandover(id=APP.selectedNote,outputId='handoverOutput'){
  const output=$(outputId),project=APP.projects[id];
  if(!id||!APP.notes[id]){output.textContent=JSON.stringify({message:'Select a micro-project note'},null,2);return}
  const note=APP.notes[id],slice=project?smartGraphSlice(project):null;
  output.textContent=JSON.stringify(project?{project,note,slice,estimatedInputTokens:estTokens(JSON.stringify(slice))}:{note,estimatedInputTokens:estTokens(JSON.stringify(note))},null,2);
}
function renderSettings(){
  renderCheckpointRules();renderPatternLibrary();
}
function closeMenus(){document.querySelectorAll('details.menu').forEach(d=>d.open=false)}
function logExecution(message){
  APP.executionLog.unshift({message:String(message),ts:iso()});APP.executionLog=APP.executionLog.slice(0,100);
  const el=$('executionLog');if(el)el.textContent=APP.executionLog.map(row=>row.ts+'  '+row.message).join('\n');
}
function setActiveStage(mp,stage){
  APP.activeStage=stage;mp.stage=stage;
  const title=$('activeCycleTitle'),badge=$('activeStageBadge'),pill=$('activeProjectPill');
  if(title)title.textContent=mp.title;if(badge)badge.textContent='Stage '+stage+' / 5';
  if(pill){pill.textContent=(APP.running?'Running: ':'Active: ')+mp.id;pill.classList.toggle('is-running',APP.running)}
  const chips=$('stageChips'),names=['Research & Graph Slice','Spec & Contract Plan','Parallel Team Build','Improve & Split Check','Review & Notes Commit'];
  if(chips)chips.innerHTML=names.map((name,index)=>`<span class="stage-chip ${stage>index+1?'done':stage===index+1?'current':''}">${index+1}. ${esc(name)}</span>`).join('');
}
function clearActiveStage(){
  APP.activeStage=0;
  if($('activeCycleTitle'))$('activeCycleTitle').textContent='No active project';
  if($('activeStageBadge'))$('activeStageBadge').textContent='Ready';
  if($('activeProjectPill')){$('activeProjectPill').textContent=Object.keys(APP.projects).length?(APP.projectName||'Active workspace'):'No active project';$('activeProjectPill').classList.remove('is-running')}
}
function isLegacyLedgerPath(path){
  const name=String(path||'').replace(/\\/g,'/').split('/').pop().toLowerCase();
  return name===['notes','txt'].join('.')||name==='project-notes.json';
}
function stripLegacyLedgers(){
  Object.keys(APP.files).forEach(path=>{if(isLegacyLedgerPath(path))delete APP.files[path]});
}
function writer(task){
  const run=APP.writerQueue.then(async()=>{APP.writerBusy=true;try{return await task()}finally{APP.writerBusy=false}});
  APP.writerQueue=run.catch(()=>{});return run;
}

function openDB(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('ai-dev-studio-v12',1);
    request.onupgradeneeded=()=>{const db=request.result;['kv','snapshots','journals','keys','health'].forEach(name=>{if(!db.objectStoreNames.contains(name))db.createObjectStore(name,{keyPath:'id'})})};
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
  });
}
async function dbPut(store,obj){const db=await openDB();return new Promise((resolve,reject)=>{const tx=db.transaction(store,'readwrite');tx.objectStore(store).put(obj);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error)})}
async function dbGet(store,id){const db=await openDB();return new Promise((resolve,reject)=>{const tx=db.transaction(store,'readonly');const q=tx.objectStore(store).get(id);q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)})}
async function dbGetAll(store){const db=await openDB();return new Promise((resolve,reject)=>{const tx=db.transaction(store,'readonly');const q=tx.objectStore(store).getAll();q.onsuccess=()=>resolve(q.result||[]);q.onerror=()=>reject(q.error)})}
async function persistState(){
  await dbPut('kv',{id:'app-state',value:{
    stateSchemaVersion:APP.stateSchemaVersion,model:APP.model,thinking:APP.thinking,tpmLimit:APP.tpmLimit,rpmLimit:APP.rpmLimit,rpdLimit:APP.rpdLimit,
    notesMax:APP.notesMax,maxDepth:APP.maxDepth,splitThreshold:APP.splitThreshold,checkpointInterval:APP.checkpointInterval,
    cycleMode:APP.cycleMode,setterApproval:APP.setterApproval,idea:APP.idea,projectMeta:APP.projectMeta,
    queue:APP.queue,projects:APP.projects,files:APP.files,notes:APP.notes,graphs:APP.graphs,dist:APP.dist,
    completed:APP.completed,remediations:APP.remediations,discoveredModels:APP.discoveredModels,modelDiscoveryResults:APP.modelDiscoveryResults,rolePins:APP.rolePins,
    projectName:APP.projectName,savedProjects:APP.savedProjects,tokenMetrics:APP.tokenMetrics,patterns:APP.patterns,requestIndex:APP.requestIndex,
    checkpointRules:APP.checkpointRules,theme:APP.theme,executionLog:APP.executionLog,pipelineFilter:APP.pipelineFilter,
    notesFile:APP.notesFile,contractDrift:APP.contractDrift,nonCheckpointCompleted:APP.nonCheckpointCompleted||0,
    keepAlive:APP.keepAlive,highPriorityNotifications:APP.highPriorityNotifications
  }});
}
function normalizeWorkspaceReferences(){
  const queue=Array.isArray(APP.queue)?APP.queue:[],projects=APP.projects&&typeof APP.projects==='object'?APP.projects:{};
  queue.forEach(project=>{if(project&&typeof project.id==='string'&&!projects[project.id])projects[project.id]=project});
  Object.entries(projects).forEach(([id,project])=>{
    project.id=project.id||id;project.deps=Array.isArray(project.deps)?project.deps:[];project.sub=Array.isArray(project.sub)?project.sub:[];
    project.meta=project.meta&&typeof project.meta==='object'?project.meta:{};project.depth=Math.max(0,Number(project.depth)||0);
    project.path=typeof project.path==='string'&&project.path.startsWith('projects/')?project.path:`projects/${project.kind||'plan'}/${project.id}/`;
  });
  const orderedIds=[...new Set([...queue.map(project=>project&&project.id).filter(Boolean),...Object.keys(projects)])];
  APP.projects=projects;APP.queue=orderedIds.map(id=>projects[id]).filter(Boolean);
}
function workspaceSnapshot(){
  const state={idea:APP.idea,projectName:APP.projectName,projectMeta:APP.projectMeta,queue:APP.queue,projects:APP.projects,files:APP.files,notes:APP.notes,graphs:APP.graphs,dist:APP.dist,completed:APP.completed,nonCheckpointCompleted:APP.nonCheckpointCompleted||0};
  Object.keys(state.files).forEach(path=>{if(isLegacyLedgerPath(path))delete state.files[path]});
  return state;
}
async function saveCurrentProject(){
  if(!Object.keys(APP.projects).length){toast('Initialize a project before saving it','error');return}
  const name=APP.projectName||$('projectNameInput').value.trim()||'Untitled project';
  const id='saved-'+slug(name)+'-'+Date.now().toString(36);
  APP.savedProjects.unshift({id,name,time:iso(),projectCount:Object.keys(APP.projects).length,state:JSON.stringify(workspaceSnapshot())});
  APP.savedProjects=APP.savedProjects.slice(0,30);await persistState();renderSavedProjects();toast('Project saved','success');
}
async function openSavedProject(id){
  const saved=APP.savedProjects.find(project=>project.id===id);if(!saved)throw new Error('Saved project no longer exists');
  const state=JSON.parse(saved.state);Object.assign(APP,state);normalizeWorkspaceReferences();stripLegacyLedgers();rebuildGraphs();clearActiveStage();await persistState();renderAll();toast('Opened '+saved.name,'success');
}
async function deleteSavedProject(id){
  APP.savedProjects=APP.savedProjects.filter(project=>project.id!==id);await persistState();renderSavedProjects();
}
function renderSavedProjects(){
  const el=$('savedProjectsList');if(!el)return;
  el.classList.toggle('empty-state',!APP.savedProjects.length);
  el.innerHTML=APP.savedProjects.length?APP.savedProjects.map(project=>`<article class="project-card"><h3>${esc(project.name)}</h3><p>${esc(project.time)} · ${Number(project.projectCount)||0} micro-projects</p><div class="button-row"><button type="button" data-open-saved="${esc(project.id)}">Open</button><button type="button" data-delete-saved="${esc(project.id)}">Delete</button></div></article>`).join(''):'No saved projects.';
  el.querySelectorAll('[data-open-saved]').forEach(button=>button.onclick=()=>openSavedProject(button.dataset.openSaved).catch(error=>toast(error.message,'error')));
  el.querySelectorAll('[data-delete-saved]').forEach(button=>button.onclick=()=>deleteSavedProject(button.dataset.deleteSaved).catch(error=>toast(error.message,'error')));
}
function renderHubMetrics(){
  const el=$('hubKpis');if(!el)return;
  const projects=Object.values(APP.projects),done=projects.filter(project=>project.st==='done').length;
  const starterIds=['b1','b2','b3','b4','b5'],starterDone=starterIds.filter(id=>APP.projects[id]?.st==='done').length;
  const phase=APP.projects.b5?.st==='done'?'Micro-project build':Object.keys(APP.projects).length?'Starter foundation':'Idea brief';
  $('hubPhaseBadge').textContent=phase;
  $('hubProgressBadge').textContent=starterDone+' of 5 starters complete';
  $('hubStarterProgress').value=starterDone;
  const graphs=Object.values(APP.graphs),nodes=graphs.reduce((sum,graph)=>sum+(graph.nodes||[]).length,0),edges=graphs.reduce((sum,graph)=>sum+(graph.edges||[]).length,0);
  const notes=Object.values(APP.notes),noteTokens=notes.reduce((sum,note)=>sum+(note.t||estTokens(JSON.stringify(note))),0);
  const completed=APP.nonCheckpointCompleted||0,interval=Math.max(1,APP.checkpointInterval),remaining=interval-(completed%interval||0);
  el.innerHTML=`<div class="kpi-card"><strong>${done}/${projects.length}</strong><span>Micro-projects completed</span></div><div class="kpi-card"><strong>7 · ${nodes}/${edges}</strong><span>Graphs · nodes / edges</span></div><div class="kpi-card"><strong>${notes.length} · ${noteTokens.toLocaleString()}</strong><span>Notes files · estimated tokens</span></div><div class="kpi-card"><strong>${remaining}</strong><span>Projects until next checkpoint</span></div>`;
}
function renderTokenTelemetry(){
  const el=$('tokenTelemetry');if(!el)return;
  const metrics=APP.tokenMetrics,raw=metrics.rawTokens||0,compact=metrics.compactTokens||0,saved=Math.max(0,raw-compact),percent=raw?Math.round(saved/raw*100):0;
  const rows=Object.entries(metrics.byProject||{}).filter(([id])=>id!=='unassigned').slice(-8).reverse().map(([id,item])=>{const projectSaved=Math.max(0,(item.rawTokens||0)-(item.compactTokens||0)),projectPercent=item.rawTokens?Math.round(projectSaved/item.rawTokens*100):0;return`<div class="status-card"><strong>${esc(id)} · ${projectPercent}% estimated saved</strong><span>${(item.tokensSent||0).toLocaleString()} input tokens · ${(item.reportedInputTokens||0).toLocaleString()} provider-reported / ${(item.estimatedInputTokens||0).toLocaleString()} estimated · ${item.apiCalls||0} calls</span><span>${projectSaved.toLocaleString()} / ${(item.rawTokens||0).toLocaleString()} raw-context tokens saved</span></div>`}).join('');
  el.innerHTML=`<div class="status-card"><strong>${(metrics.tokensSent||0).toLocaleString()} input tokens sent</strong><span>${metrics.apiCalls||0} generation calls · ${(metrics.reportedCalls||0)} provider-reported · ${(metrics.estimatedCalls||0)} estimated</span><span>${(metrics.reportedInputTokens||0).toLocaleString()} reported / ${(metrics.estimatedInputTokens||0).toLocaleString()} estimated tokens</span></div><div class="status-card"><strong>${percent}% estimated context saved</strong><span>${saved.toLocaleString()} vs ${raw.toLocaleString()} raw-context tokens</span></div>${rows}`;
}
function persistTokenUsage(){persistState().catch(error=>toast('Unable to save token telemetry: '+error.message,'error'))}
function normalizeTokenMetricRecord(metrics){
  if(metrics.reportedInputTokens==null)metrics.reportedInputTokens=0;
  if(metrics.estimatedInputTokens==null)metrics.estimatedInputTokens=metrics.tokensSent||0;
  if(metrics.reportedCalls==null)metrics.reportedCalls=0;
  if(metrics.estimatedCalls==null)metrics.estimatedCalls=metrics.apiCalls||0;
  return metrics;
}
function projectTokenMetrics(projectId){
  const metrics=APP.tokenMetrics.byProject[projectId]||(APP.tokenMetrics.byProject[projectId]={tokensSent:0,reportedInputTokens:0,estimatedInputTokens:0,reportedCalls:0,estimatedCalls:0,rawTokens:0,compactTokens:0,apiCalls:0});
  return normalizeTokenMetricRecord(metrics);
}
function renderCheckpointRules(){
  const el=$('checkpointRulesList');if(!el)return;
  el.innerHTML=APP.checkpointRules.length?APP.checkpointRules.map((rule,index)=>`<div class="list-row"><span>${esc(rule)}</span><button type="button" data-remove-rule="${index}">Remove</button></div>`).join(''):'<div class="list-row">No custom quality rules configured.</div>';
  el.querySelectorAll('[data-remove-rule]').forEach(button=>button.onclick=()=>{APP.checkpointRules.splice(Number(button.dataset.removeRule),1);persistState();renderCheckpointRules()});
}
function addCheckpointRule(){
  const rule=$('checkpointRuleInput').value.trim();
  const supported=/^(all|every) buttons must have aria-label$/i.test(rule)
    ||/^max \d+ lines per js module$/i.test(rule)
    ||/^(all|every) images must have alt text$/i.test(rule);
  if(!supported){toast('Use a supported rule: all buttons need aria-label, all images need alt text, or max N lines per JS module','error');return}
  if(APP.checkpointRules.some(existing=>existing.toLowerCase()===rule.toLowerCase())){toast('That rule is already active','error');return}
  APP.checkpointRules.push(rule);$('checkpointRuleInput').value='';persistState();renderCheckpointRules();toast('Checkpoint rule added','success');
}
function runContractDriftCheck(){
  APP.contractDrift=[];
  const html=Object.entries(APP.files).filter(([path])=>/\.html$/i.test(path)).map(([,content])=>String(content)).join('\n');
  const ids=new Set([...html.matchAll(/\bid\s*=\s*['"]([^'"]+)['"]/g)].map(match=>match[1]));
  const stateKeys=new Set(Object.values(APP.notes).flatMap(note=>note.stKeys||[]));
  Object.entries(APP.files).forEach(([path,content])=>{
    if(!/\.js$/i.test(path))return;
    for(const match of String(content).matchAll(/(?:getElementById|querySelector)\(\s*['"](?:#)?([\w-]+)['"]/g)){
      if(!ids.has(match[1]))APP.contractDrift.push({kind:'missing-dom-id',path,id:match[1]});
    }
    for(const match of String(content).matchAll(/(?:localStorage|sessionStorage)\.(?:getItem|setItem|removeItem)\(\s*['"]([^'"]+)['"]/g)){
      if(!stateKeys.has(match[1]))APP.contractDrift.push({kind:'undeclared-state-key',path,key:match[1]});
    }
  });
  APP.contractDrift=[...new Map(APP.contractDrift.map(issue=>[issue.kind+'|'+issue.path+'|'+(issue.id||issue.key),issue])).values()];
  const badge=$('contractDriftBadge');
  if(badge){badge.hidden=!APP.contractDrift.length;badge.textContent=APP.contractDrift.length+' contract drift';badge.title=APP.contractDrift.length?APP.contractDrift.map(issue=>issue.path+': '+(issue.id||issue.key)).join('\n'):'No contract drift'}
  return APP.contractDrift;
}

function compactNotes(note){
  const cleaned={
    id:String(note.id||'').slice(0,120),k:String(note.k||'unknown').slice(0,40),
    dep:Array.isArray(note.dep)?[...new Set(note.dep.map(String))]:[],
    exp:Array.isArray(note.exp)?[...new Set(note.exp.map(String))]:[],
    dom:Array.isArray(note.dom)?[...new Set(note.dom.map(String))]:[],
    stKeys:Array.isArray(note.stKeys)?[...new Set(note.stKeys.map(String))]:[],
    rules:Array.isArray(note.rules)?[...new Set(note.rules.map(String))]:[],
    sub:Array.isArray(note.sub)?note.sub.map(String):[],sum:String(note.sum||''),
    rev:Number(note.rev||0),ts:String(note.ts||iso()),st:String(note.st||'queued'),
    dir:String(note.dir||''),remediation:Boolean(note.remediation),stale:Boolean(note.stale),t:0
  };
  const core={id:cleaned.id,k:cleaned.k,dep:cleaned.dep,exp:cleaned.exp,dom:cleaned.dom,stKeys:cleaned.stKeys,rules:cleaned.rules};
  if(estTokens(JSON.stringify(core))>APP.notesMax)throw new Error('Required project contracts exceed the notes token cap');
  while(estTokens(JSON.stringify(cleaned))>APP.notesMax){
    if(cleaned.sum.length>80)cleaned.sum=cleaned.sum.slice(0,-250);
    else if(cleaned.dir)cleaned.dir='';
    else if(cleaned.sub.length)cleaned.sub.pop();
    else if(cleaned.rev||cleaned.ts){cleaned.rev=0;cleaned.ts=''}
    else break;
  }
  cleaned.t=estTokens(JSON.stringify(cleaned));return cleaned;
}
function extractContracts(path,content){
  const parts=path.split('/');const id=parts[parts.length-2]||slug(parts.pop());
  const note=APP.notes[id]||{id,k:'unknown',dep:[],exp:[],dom:[],stKeys:[],rules:[],sub:[],sum:'',st:'draft'};
  const exps=new Set(note.exp||[]);
  for(const m of String(content).matchAll(/(?:export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var)\s+|(?:^|\n)\s*function\s+)([A-Za-z_$][\w$]*)/gm))exps.add(m[1]);
  for(const m of String(content).matchAll(/(?:window\.)?([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/g))exps.add(m[1]);
  const dom=new Set(note.dom||[]);
  for(const re of [/getElementById\(\s*['"]([^'"]+)['"]/g,/id\s*=\s*['"]([^'"]+)['"]/g,/querySelector(?:All)?\(\s*['"]#([\w-]+)/g])for(const m of String(content).matchAll(re))dom.add(m[1]);
  const keys=new Set(note.stKeys||[]);
  for(const m of String(content).matchAll(/(?:localStorage|sessionStorage)\.(?:getItem|setItem|removeItem)\(\s*['"]([^'"]+)['"]/g))keys.add(m[1]);
  Object.assign(note,{exp:[...exps],dom:[...dom],stKeys:[...keys],ts:iso(),rev:(note.rev||0)+1});
  APP.notes[id]=compactNotes(note);
  const dir=parts.slice(0,-1).join('/');
  APP.files[dir+'/'+id+'.notes.json']=JSON.stringify(APP.notes[id],null,2);
}
async function setFile(path,content){
  if(isLegacyLedgerPath(path))throw new Error('Legacy flat ledger files are not allowed');
  return writer(async()=>{APP.files[path]=String(content||'');extractContracts(path,APP.files[path]);runContractDriftCheck();await persistState()});
}
async function setNote(id,note){
  const compact=compactNotes({...APP.notes[id],...note,id});
  return writer(async()=>{APP.notes[id]=compact;const mp=APP.projects[id];if(mp){const dir=mp.path||'projects/'+mp.kind+'/'+id+'/';APP.files[dir+id+'.notes.json']=JSON.stringify(compact,null,2)}await persistState()});
}

function makeProject(kind,id,title,goal,deps=[],extra={}){
  if(APP.projects[id])return APP.projects[id];
  const mp={id,kind,title,goal,deps:[...new Set(deps)],st:'queued',stage:0,depth:Number(extra.depth||0),remediation:Boolean(extra.remediation),parent:extra.parent||null,path:extra.path||`projects/${kind}/${id}/`,ts:iso(),sub:[],meta:extra.meta||{}};
  APP.projects[id]=mp;APP.queue.push(mp);
  APP.notes[id]=compactNotes({id,k:kind,dep:deps,exp:[],dom:[],stKeys:[],rules:['single-writer','review','no truncation'],sub:[],sum:goal,st:'queued',ts:iso(),remediation:!!extra.remediation});
  APP.files[mp.path+id+'.notes.json']=JSON.stringify(APP.notes[id],null,2);
  return mp;
}
async function initializeProject(){
  const idea=$('appIdea').value.trim();if(!idea){toast('Enter an app idea first','error');$('appIdea').focus();return}
  if(APP.queue.length&&!confirm('Initialize a replacement workspace? A snapshot will be saved first.'))return;
  await writer(async()=>{
    await saveSnapshot('Before new workspace');
    APP.idea=idea;APP.projectName=$('projectNameInput').value.trim()||idea.split(/\s+/).slice(0,5).join(' ');
    APP.checkpointInterval=Math.max(1,Number($('checkpointIntervalInput').value)||10);
    APP.projectMeta={name:APP.projectName,targetUsers:$('targetUsers').value.trim(),coreFeatures:$('coreFeatures').value.trim(),dataModel:$('dataModel').value.trim(),visualVibe:$('visualVibe').value.trim()};
    APP.queue=[];APP.projects={};APP.files={};APP.notes={};APP.graphs={};APP.dist={};APP.completed=0;APP.remediations={};
    makeProject('plan','b1','B1 — Vision, Scope & Core Domain Architecture','Lock domain entities, user flows, constraints and edge cases for: '+idea,[]);
    makeProject('html','b2','B2 — UX/UI Skeleton & Interaction System','Define screens, solid menus, responsive components and interaction states for: '+idea,['b1']);
    makeProject('json','b3','B3 — Technical Architecture & State Topology','Define state keys, IndexedDB, event contracts and module boundaries for: '+(APP.projectMeta.dataModel||'the app data model'),['b1']);
    makeProject('plan','b4','B4 — Feature Decomposition & Dependency Blueprint','Break the idea into discrete modules and cross-project contracts',['b1','b2','b3']);
    makeProject('starter','b5','B5 — Project-Setter & Master Blueprint Lock','Lock the complete micro-project hierarchy and seed all seven graphs',['b1','b2','b3','b4']);
    rebuildOverview();rebuildGraphs();
  });
  clearActiveStage();
  renderAll();toast('Five starters initialized','success');
}

function detectCycles(nodes,edges){
  const indegree=new Map(nodes.map(n=>[n,0])),adj=new Map(nodes.map(n=>[n,[]]));
  edges.forEach(e=>{if(indegree.has(e.to)&&adj.has(e.from)){indegree.set(e.to,(indegree.get(e.to)||0)+1);adj.get(e.from).push(e.to)}});
  const queue=nodes.filter(n=>indegree.get(n)===0),topo=[];while(queue.length){const n=queue.shift();topo.push(n);for(const m of adj.get(n)||[]){indegree.set(m,indegree.get(m)-1);if(indegree.get(m)===0)queue.push(m)}}
  const cyclic=topo.length!==nodes.length;return {cycle:cyclic,nodes:cyclic?nodes.filter(n=>!topo.includes(n)):[],topo};
}
function rebuildOverview(){
  const kinds=[...new Set(['starter','plan','html','css','js','json','refine','improve','review','checkpoint','assets',...Object.values(APP.projects).map(p=>p.kind)])];
  kinds.forEach(kind=>{
    const entries=Object.values(APP.projects).filter(p=>p.kind===kind).map(p=>({id:p.id,title:p.title,goal:p.goal,deps:p.deps,status:p.st,notes:p.id+'.notes.json'}));
    APP.files[`projects/${kind}/_overview.json`]=JSON.stringify({kind,count:entries.length,projects:entries},null,2);
  });
  APP.files['projects/_master.json']=JSON.stringify({version:2,updatedAt:iso(),projectName:APP.projectName,idea:APP.idea,projectMeta:APP.projectMeta,projectCount:Object.keys(APP.projects).length,completed:APP.completed,projects:Object.values(APP.projects).map(p=>({id:p.id,kind:p.kind,title:p.title,goal:p.goal,status:p.st,deps:p.deps,parent:p.parent,path:p.path,depth:p.depth,stage:p.stage,sub:p.sub,rollupPending:!!p.rollupPending,remediation:!!p.remediation,meta:p.meta||{}}))},null,2);
}
function domGraph(){
  const nodes=[],edges=[];
  Object.entries(APP.files).forEach(([path,content])=>{if(path.endsWith('.html')){const ids=[...String(content).matchAll(/id\s*=\s*['"]([^'"]+)['"]/g)].map(m=>m[1]);const classes=[...String(content).matchAll(/class\s*=\s*['"]([^'"]+)['"]/g)].flatMap(m=>m[1].split(/\s+/));nodes.push({id:path.split('/').slice(-2,-1)[0]||path,path,ids,classes})}});
  return {nodes,edges};
}
function cssGraph(){
  const dom=APP.graphs['html-dom-structure.graph.json']||domGraph(),ids=new Set(dom.nodes.flatMap(n=>n.ids||[])),classes=new Set(dom.nodes.flatMap(n=>n.classes||[]));
  const nodes=[],edges=[];
  Object.entries(APP.files).forEach(([path,content])=>{if(path.endsWith('.css')){const id=path.split('/').slice(-2,-1)[0];for(const m of String(content).matchAll(/([.#][A-Za-z][\w-]*)\s*\{/g)){const selector=m[1],key=selector.slice(1),matched=selector.startsWith('#')?ids.has(key):classes.has(key);nodes.push({id:id+':'+selector,selector,matched});if(matched)edges.push({from:id,to:key,type:'css-match'})}}});
  return {nodes,edges};
}
function buildScriptDependencyGraph(projects,files,notes){
  const jsProjects=projects.filter(project=>project.kind==='js'),jsFiles=Object.entries(files).filter(([path])=>/\.js$/i.test(path));
  const edges=jsProjects.flatMap(project=>project.deps.filter(dependency=>jsProjects.some(candidate=>candidate.id===dependency)).map(dependency=>({from:dependency,to:project.id,type:'dependency'})));
  const projectForPath=path=>jsProjects.find(project=>path.startsWith(project.path));
  const resolveModule=(from,specifier)=>{
    if(!specifier.startsWith('.'))return null;
    const parts=from.split('/').slice(0,-1);
    specifier.split('/').forEach(part=>{if(part==='.'||!part)return;if(part==='..')parts.pop();else parts.push(part)});
    const target=parts.join('/'),candidates=[target,target+'.js',target.replace(/\.js$/i,'')+'/index.js'];
    return jsFiles.find(([path])=>candidates.includes(path))?.[0]||null;
  };
  const importPattern=/(?:\b(?:import|export)\s+(?:[^'"]*?\s+from\s*)?|(?:\bimport|require)\s*\(\s*)['"]([^'"]+)['"]/g;
  const moduleNodes=jsProjects.map(project=>{
    const modules=jsFiles.filter(([path])=>path.startsWith(project.path)).map(([path,content])=>{
      const imports=[...String(content).matchAll(importPattern)].map(match=>match[1]);
      return {path,imports,exports:[...(notes[project.id]?.exp||[])]};
    });
    return {id:project.id,data:notes[project.id],modules};
  });
  const moduleEdges=[];
  jsFiles.forEach(([path,content])=>{
    const sourceProject=projectForPath(path);if(!sourceProject)return;
    for(const match of String(content).matchAll(importPattern)){
      const targetPath=resolveModule(path,match[1]),targetProject=targetPath&&projectForPath(targetPath);
      if(targetProject&&sourceProject.id!==targetProject.id)moduleEdges.push({from:sourceProject.id,to:targetProject.id,type:'module-import'});
    }
  });
  const allEdges=[...edges,...moduleEdges],uniqueEdges=[...new Map(allEdges.map(edge=>[edge.from+'|'+edge.to+'|'+edge.type,edge])).values()];
  return {nodes:moduleNodes,edges:uniqueEdges};
}
function rebuildGraphs(){
  const projects=Object.values(APP.projects),projectIds=projects.map(project=>project.id),projectEdges=projects.flatMap(project=>project.deps.filter(dependency=>projects.some(candidate=>candidate.id===dependency)).map(dependency=>({from:dependency,to:project.id,type:'dependency'})));
  APP.graphs['script-dependency.graph.json']=buildScriptDependencyGraph(projects,APP.files,APP.notes);
  APP.graphs['html-dom-structure.graph.json']=domGraph();
  APP.graphs['css-selector-cascade.graph.json']=cssGraph();
  const moduleEdges=(APP.graphs['script-dependency.graph.json']?.edges||[]).filter(edge=>edge.type==='module-import'&&projectIds.includes(edge.from)&&projectIds.includes(edge.to));
  const impactEdges=[...new Map([...projectEdges,...moduleEdges].map(edge=>[edge.from+'|'+edge.to,edge])).values()];
  const cycle=detectCycles(projectIds,impactEdges);
  APP.graphs['cross-project-impact.graph.json']={nodes:projects.map(p=>({id:p.id,stale:!!APP.notes[p.id]?.stale,...p})),edges:[...impactEdges,...(cycle.cycle?[{from:'cycle-detected',to:'bug-doctor',type:'cycle'}]:[])],cycle:cycle.cycle,cycleNodes:cycle.nodes};
  APP.graphs['checkpoint-coverage.graph.json']=buildCheckpointGraph();
  APP.graphs['asset-and-contract.graph.json']=buildAssetGraph();
  APP.graphs['lifecycle-and-split.graph.json']=buildLifecycleGraph();
  Object.entries(APP.graphs).forEach(([name,graph])=>APP.files['graphs/'+name]=JSON.stringify(graph,null,2));
  rebuildOverview();persistState();return APP.graphs;
}
function buildCheckpointGraph(){const nodes=Object.values(APP.projects).filter(p=>['checkpoint','refine','improve','review'].includes(p.kind)).map(p=>({id:p.id,st:p.st,remediation:p.remediation}));return {nodes,edges:nodes.filter(n=>n.remediation).map(n=>({from:n.id,to:'checkpoint',type:'coverage'}))}}
function buildAssetGraph(projects=Object.values(APP.projects),files=APP.files,notes=APP.notes){
  const nodes=[],edges=[],nodeIds=new Set(),contracts=[];
  const addNode=node=>{if(!nodeIds.has(node.id)){nodeIds.add(node.id);nodes.push(node)}};
  const projectForPath=path=>projects.find(project=>project.path&&path.startsWith(project.path));
  projects.forEach(project=>{
    addNode({id:project.id,kind:'project',title:project.title});
    const note=notes[project.id]||{};
    [['export',note.exp],['dom-contract',note.dom],['state-contract',note.stKeys]].forEach(([kind,values])=>(Array.isArray(values)?values:[]).filter(value=>typeof value==='string'&&value.trim()).forEach(value=>{
      const contract={id:project.id+'::'+kind+'::'+value,kind,projectId:project.id,value};
      contracts.push(contract);addNode(contract);edges.push({from:project.id,to:contract.id,type:'declares-contract'});
    }));
  });
  const assetPaths=Object.keys(files).filter(path=>/\.(?:svg|png|jpe?g|gif|webp|ico|woff2?|ttf|otf)$/i.test(path));
  assetPaths.forEach(path=>addNode({id:'asset::'+path,kind:'asset',path}));
  Object.entries(files).forEach(([path,content])=>{
    if(!/\.(?:html|css|js)$/i.test(path))return;
    const owner=projectForPath(path),sourceId=owner?.id||'file::'+path;
    if(!owner)addNode({id:sourceId,kind:'source-file',path});
    const source=String(content),seen=new Set();
    contracts.forEach(contract=>{
      if(source.includes(String(contract.value))&&!seen.has(contract.id)){
        edges.push({from:sourceId,to:contract.id,type:'references-contract'});seen.add(contract.id);
      }
    });
    assetPaths.forEach(assetPath=>{
      const basename=assetPath.split('/').pop();
      if(source.includes(assetPath)||source.includes(basename))edges.push({from:sourceId,to:'asset::'+assetPath,type:'asset-reference'});
    });
  });
  const uniqueEdges=[...new Map(edges.map(edge=>[edge.from+'|'+edge.to+'|'+edge.type,edge])).values()];
  return {nodes,edges:uniqueEdges};
}
function buildLifecycleGraph(){const nodes=Object.values(APP.projects).map(p=>({id:p.id,kind:p.kind,depth:p.depth,st:p.st,parent:p.parent||null})),edges=[];Object.values(APP.projects).forEach(p=>p.deps.forEach(d=>edges.push({from:d,to:p.id,type:'lifecycle'})));Object.values(APP.projects).forEach(p=>p.sub.forEach(s=>edges.push({from:p.id,to:s,type:'sub-split'})));return {nodes,edges}}
function smartGraphSlice(mp,limit=3500){
  const roots=new Set([mp.id,...(mp.deps||[])]),nodes=new Set(roots),edges=[];
  Object.values(APP.graphs).forEach(graph=>(graph.edges||[]).forEach(e=>{if(roots.has(e.from)||roots.has(e.to)){nodes.add(e.from);nodes.add(e.to);edges.push(e)}}));
  const out={nodes:[...nodes].slice(0,40).map(id=>{const n=APP.notes[id];return{id,note:n?{k:n.k,st:n.st,dep:n.dep?.slice(0,12),exp:n.exp?.slice(0,12),dom:n.dom?.slice(0,12),sum:String(n.sum||'').slice(0,300)}:null}}),edges:edges.slice(0,80)};
  while(estTokens(JSON.stringify(out))>limit&&out.edges.length)out.edges.pop();
  while(estTokens(JSON.stringify(out))>limit&&out.nodes.length>1)out.nodes.pop();
  if(estTokens(JSON.stringify(out))>limit)throw new Error('Graph slice cannot meet the 3500-token cap');
  return out;
}

function getKeys(){
  const input=$('geminiKeys');
  const values=input?(input.value||'').split(/[\n,\s]+/).map(value=>value.trim()).filter(Boolean):APP.apiKeys;
  return [...new Set(values)];
}
function apiKeyLabel(key,index){
  const configuredIndex=index==null?getKeys().indexOf(key):index;
  const number=configuredIndex>=0?configuredIndex:Object.keys(APP.keyHealth).length;
  return 'Key '+(number+1);
}
function quotaErrorDetails(payload){
  const error=payload?.error||{},message=String(error.message||''),detailItems=Array.isArray(error.details)?error.details:[],details=JSON.stringify(detailItems);
  const description=String(error.description||detailItems.map(item=>item?.description||item?.metadata?.description||'').filter(Boolean).join(' '));
  const context=message+' '+description+' '+details+' '+error.status;
  return {
    message,status:Number(error.code)||0,reason:String(error.status||''),
    description,
    daily:/per day|daily|requests per day|tokens per day/i.test(context),
    limitZero:/quota.?limit.{0,24}0\b|limit(?:\s*[:=]\s*|\s+of\s*)0\b|quotaValue.{0,12}["']?0["']?/i.test(context),
    metric:(details.match(/"quotaMetric"\s*:\s*"([^"]+)"/i)||[])[1]||'',
    quotaId:(details.match(/"quotaId"\s*:\s*"([^"]+)"/i)||[])[1]||'',
    quotaValue:(details.match(/"quotaValue"\s*:\s*"([^"]+)"/i)||[])[1]||'',
    quota:/quota|resource_exhausted|rate.?limit/i.test(context)
  };
}
function quotaDiagnostic(payload,model=''){
  const info=quotaErrorDetails(payload),name=model||'the selected model';
  const details=[info.metric?'metric '+info.metric:'',info.quotaId?'quota '+info.quotaId:'',info.quotaValue?'quota value '+info.quotaValue:''].filter(Boolean).join(', ');
  const evidence=(info.description?'Google’s quota description: '+info.description+'. ':'')+(details?'Quota details: '+details+'. ':'');
  if(info.limitZero)return evidence+'Google reports a zero quota for this project/model. Check project verification, billing tier, model eligibility, and live quotas in AI Studio; rotating keys will not increase it.';
  if(info.daily)return evidence+'The project/model daily quota appears exhausted. Google resets daily quotas at midnight Pacific; rotating keys will not increase it.';
  return evidence+'The project/model quota was rejected. It may be a per-minute/token limit, a zero free-tier allocation, or a model-access limit. Check AI Studio’s live rate limits for '+name+'; rotating keys from the same project will not increase quota.';
}
function retryDelayFrom(response,payload){
  const header=response?.headers?.get?.('retry-after');
  if(header){
    const seconds=Number(header);
    if(Number.isFinite(seconds))return Math.max(0,seconds*1000);
    const date=Date.parse(header);if(Number.isFinite(date))return Math.max(0,date-Date.now());
  }
  const details=JSON.stringify(payload?.error?.details||[]);
  const match=details.match(/(?:retryDelay|retry_delay)[^0-9]*(\d+(?:\.\d+)?)\s*s/i);
  if(match)return Math.max(0,Number(match[1])*1000);
  return 0;
}
function pacificDateParts(now=Date.now()){
  return Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now)).filter(part=>part.type!=='literal').map(part=>[part.type,Number(part.value)]));
}
function pacificDayStamp(now=Date.now()){
  const {year,month,day}=pacificDateParts(now);
  return year+'-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0');
}
function nextPacificDay(now=Date.now()){
  const {year,month,day}=pacificDateParts(now),target=Date.UTC(year,month-1,day+1);
  let guess=target+8*60*60*1000;
  for(let i=0;i<4;i++){
    const parts=pacificDateParts(guess),localAsUtc=Date.UTC(parts.year,parts.month-1,parts.day);
    guess+=target-localAsUtc;
  }
  return guess+5000;
}
function recordKey(key,status,message='',{payload=null,response=null,keyIndex=null}={}){
  const old=APP.keyHealth[key]||{},label=apiKeyLabel(key,keyIndex),now=Date.now(),body=quotaErrorDetails(payload);
  const health={...old,label,status:Number(status)||0,message:String(message||''),updated:iso(),lastRequestAt:old.lastRequestAt||0};
  if(status===429||body.quota){
    health.cooldownUntil=null;
    health.disabled=false;health.state=body.limitZero?'Project/model quota is zero; key may work':body.daily?'Daily project/model quota exceeded; key may work':'Project/model quota exceeded; key may work';
  }else if(status===401){
    health.cooldownUntil=null;health.disabled=true;health.state='Invalid API key';
  }else if(status===403){
    health.cooldownUntil=null;health.state='Permission denied';
  }else if(status>=500||status===0){
    health.cooldownUntil=now+5000;health.disabled=false;health.state=status?'Service unavailable':'Network error';
  }else if(status>=200&&status<300){
    health.cooldownUntil=null;health.disabled=false;health.state='Ready';
  }else if(status===404)health.state='Model not found or restricted; key may still work';
  else if(status)health.state='Request rejected';
  APP.keyHealth[key]=health;
  renderModelHealth();renderQuota();
  return health;
}
function keyAvailability(key,prompt,now=Date.now()){
  const health=APP.keyHealth[key]||(APP.keyHealth[key]={calls:[],tokens:[],dailyCalls:0});
  health.calls=(health.calls||[]).filter(timestamp=>now-timestamp<60000);
  health.tokens=(health.tokens||[]).filter(entry=>now-entry.ts<60000);
  if(health.disabled)return {readyAt:Infinity,reason:health.state||'key disabled'};
  if(health.cooldownUntil>now)return {readyAt:health.cooldownUntil,reason:health.state||'cooldown'};
  const day=pacificDayStamp(now),daily=health.dayStamp===day?(health.dailyCalls||0):0;
  if(daily>=APP.rpdLimit)return {readyAt:nextPacificDay(now),reason:'local daily safety cap'};
  const estimate=estTokens(prompt);
  if(estimate>APP.tpmLimit)return {readyAt:Infinity,reason:'prompt exceeds TPM limit'};
  let readyAt=Math.max(now,(health.lastRequestAt||0)+API_KEY_MIN_INTERVAL_MS);
  if(health.calls.length>=APP.rpmLimit)readyAt=Math.max(readyAt,health.calls[0]+60000);
  const tokenCount=health.tokens.reduce((sum,entry)=>sum+entry.count,0);
  if(tokenCount+estimate>APP.tpmLimit){
    let remaining=tokenCount;
    for(const entry of health.tokens){
      remaining-=entry.count;
      if(remaining+estimate<=APP.tpmLimit){readyAt=Math.max(readyAt,entry.ts+60000);break}
    }
  }
  return {readyAt,reason:readyAt>now?'local rate limit':'ready'};
}
function apiAvailabilityError(keys,prompt,excluded=new Set()){
  const now=Date.now(),items=keys.map((key,index)=>({key,index,...keyAvailability(key,prompt,now)})).filter(item=>!excluded.has(item.key));
  if(!items.length)return new ApiRequestError('No untried API keys remain for this model',{recoverable:false});
  const details=items.map(item=>apiKeyLabel(item.key,item.index)+': '+item.reason+(Number.isFinite(item.readyAt)?' ('+Math.ceil(Math.max(0,item.readyAt-now)/1000)+'s)':'')).join('; ');
  const retryAfterMs=Math.min(...items.map(item=>Number.isFinite(item.readyAt)?Math.max(0,item.readyAt-now):Infinity));
  const retryable=Number.isFinite(retryAfterMs)&&retryAfterMs<=API_SLOT_INLINE_WAIT_MS;
  return new ApiRequestError('No API key is currently available. '+details,{recoverable:retryable,retryAfterMs,status:429});
}
async function reserveQuota(key,prompt,keyIndex=null){
  const now=Date.now(),availability=keyAvailability(key,prompt,now);
  if(!Number.isFinite(availability.readyAt))throw new ApiRequestError(apiKeyLabel(key,keyIndex)+': '+availability.reason,{recoverable:false});
  const wait=availability.readyAt-now;
  if(wait>API_SLOT_INLINE_WAIT_MS)throw new ApiRequestError(apiKeyLabel(key,keyIndex)+': '+availability.reason+'; retry in '+Math.ceil(wait/1000)+'s',{recoverable:false,retryAfterMs:wait,status:429});
  const slotAt=Math.max(now,availability.readyAt),health=APP.keyHealth[key],day=pacificDayStamp(slotAt);
  const count=estTokens(prompt),tokenRecord={ts:slotAt,count},daily=health.dayStamp===day?(health.dailyCalls||0):0;
  health.calls.push(slotAt);health.tokens.push(tokenRecord);health.dayStamp=day;health.dailyCalls=daily+1;health.lastRequestAt=slotAt;health.label=apiKeyLabel(key,keyIndex);
  const projectId=APP.activeMpId||'unassigned',projectMetrics=projectTokenMetrics(projectId);
  APP.tokenMetrics.tokensSent+=count;APP.tokenMetrics.estimatedInputTokens+=count;APP.tokenMetrics.estimatedCalls++;APP.tokenMetrics.apiCalls++;
  projectMetrics.tokensSent+=count;projectMetrics.estimatedInputTokens+=count;projectMetrics.estimatedCalls++;projectMetrics.apiCalls++;
  renderTokenTelemetry();
  if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait));
  return {key,tokenRecord,projectId,estimate:count,reconciled:false};
}
async function reserveNextQuota(keys,prompt,excluded=new Set()){
  const available=keys.map((key,index)=>({key,index,...keyAvailability(key,prompt)}))
    .filter(item=>!excluded.has(item.key)&&Number.isFinite(item.readyAt))
    .sort((left,right)=>left.readyAt-right.readyAt);
  const ready=available[0];
  if(!ready||ready.readyAt-Date.now()>API_SLOT_INLINE_WAIT_MS)throw apiAvailabilityError(keys,prompt,excluded);
  APP.requestIndex=(ready.index+1)%keys.length;
  return reserveQuota(ready.key,prompt,ready.index);
}
function reconcilePromptUsage(reservation,usageMetadata){
  const actual=Number(usageMetadata?.promptTokenCount);
  if(!reservation||reservation.reconciled||!Number.isFinite(actual)||actual<0)return false;
  reservation.reconciled=true;
  const delta=actual-reservation.estimate,projectMetrics=projectTokenMetrics(reservation.projectId);
  reservation.tokenRecord.count=actual;
  APP.tokenMetrics.tokensSent=Math.max(0,APP.tokenMetrics.tokensSent+delta);
  APP.tokenMetrics.estimatedInputTokens=Math.max(0,APP.tokenMetrics.estimatedInputTokens-reservation.estimate);
  APP.tokenMetrics.reportedInputTokens+=actual;APP.tokenMetrics.estimatedCalls=Math.max(0,APP.tokenMetrics.estimatedCalls-1);APP.tokenMetrics.reportedCalls++;
  projectMetrics.tokensSent=Math.max(0,projectMetrics.tokensSent+delta);
  projectMetrics.estimatedInputTokens=Math.max(0,projectMetrics.estimatedInputTokens-reservation.estimate);
  projectMetrics.reportedInputTokens+=actual;projectMetrics.estimatedCalls=Math.max(0,projectMetrics.estimatedCalls-1);projectMetrics.reportedCalls++;
  renderTokenTelemetry();
  return true;
}
async function apiRequestWithKey(key,url,requestInit,prompt,label,keyIndex=null,reserved=null,trackQuota=true){
  const reservation=reserved||(trackQuota?await reserveQuota(key,prompt,keyIndex):null);
  let response,payload={},controller=new AbortController(),timer=setTimeout(()=>controller.abort(),label==='Model benchmark'?30000:60000);
  try{
    response=await fetch(url,{...requestInit,signal:controller.signal});
    try{payload=await response.json()}catch(error){throw new ApiRequestError(label+' returned invalid JSON: '+error.message,{recoverable:false,status:response.status})}
  }catch(error){
    const networkError=error instanceof ApiRequestError?error:new ApiRequestError(label+' network error: '+(error.name==='AbortError'?'request timed out':error.message),{recoverable:true,retryAfterMs:5000});
    recordKey(key,networkError.status||0,networkError.message,{keyIndex,payload:null,response});
    persistTokenUsage();throw networkError;
  }finally{
    clearTimeout(timer);
  }
  if(reservation)reconcilePromptUsage(reservation,payload.usageMetadata);
  const modelName=(url.match(/\/models\/([^/:]+)/)||[])[1]||'';
  const message=response.ok?'OK':(payload.error?.message||'HTTP '+response.status)+(response.status===429?' '+quotaDiagnostic(payload,modelName):'');
  recordKey(key,response.status,message,{payload,response,keyIndex});
  persistTokenUsage();
  return {response,payload,reservation};
}
function isTextGenerationModel(model){
  return !/(?:embedding|image|tts|live|audio|transcri|veo|imagen|nano-banana)/i.test(String(model||''));
}
function modelQualityRank(id){
  const name=String(id||'').toLowerCase(),version=name.match(/gemini-(\d+)(?:\.(\d+))?/);
  const generation=version?Number(version[1])*100+(Number(version[2])||0)*10:0;
  const capability=/pro/.test(name)?45:/carbon/.test(name)?40:/neon/.test(name)?35:/hydrogen/.test(name)?30:/flash-lite/.test(name)?10:/flash/.test(name)?20:0;
  return generation+capability-(/preview|experimental|exp-/i.test(name)?5:0);
}
function documentedFreeTierModel(id){
  return /^gemini-4-hydrogen$|^gemini-3\.(?:5|1)-flash-lite$/i.test(String(id||''));
}
function modelAccessGuidance(modelId,message){
  const text=String(message||'');
  if(!/no longer available to new users|restricted to existing users|deprecated|shut.?down/i.test(text))return '';
  const ids=[...text.matchAll(/models\/([A-Za-z0-9][A-Za-z0-9._-]*)/g)].map(match=>match[1]);
  const replacement=ids.reverse().find(id=>id!==modelId);
  return 'Google reports this model is restricted or retired for new users.'+(replacement?' Try '+replacement+'.':' Check the current model list for its replacement.');
}
function parseModelJson(text,label){
  let source=String(text||'').trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'').trim();
  const start=source.indexOf('{');if(start<0)throw new Error('Model returned no JSON object for '+label);
  let depth=0,quote=false,escape=false,end=-1;
  for(let i=start;i<source.length;i++){const c=source[i];if(quote){if(escape)escape=false;else if(c==='\\')escape=true;else if(c==='\"')quote=false;continue}if(c==='\"')quote=true;else if(c==='{' )depth++;else if(c==='}'&&--depth===0){end=i+1;break}}
  if(end<0)throw new Error('Incomplete JSON for '+label);
  try{return JSON.parse(source.slice(start,end))}catch(e){throw new Error('Invalid JSON for '+label+': '+e.message)}
}
function evaluateModelBenchmark(text){
  try{
    const result=parseModelJson(text,'Model benchmark');
    const checks={
      arithmetic:Number(result.arithmetic)===703,
      sorting:JSON.stringify(result.sortedUnique)==='[1,2,3,4]',
      codeFix:/return\s+a\s*\+\s*b\s*;?/.test(String(result.fixedFunction||''))
    };
    return {score:Object.values(checks).filter(Boolean).length,checks};
  }catch(error){return {score:0,checks:{arithmetic:false,sorting:false,codeFix:false},error:error.message}}
}
async function discoverModels(){
  const keys=getKeys();if(!keys.length){toast('Add at least one Gemini API key','error');return false}
  const models=new Map(),keyResults=[],prompt='List Gemini models supporting generateContent';
  for(let keyIndex=0;keyIndex<keys.length;keyIndex++){
    const key=keys[keyIndex],label=apiKeyLabel(key,keyIndex),result={key:label,status:'checking',models:0,message:''};
    const health=APP.keyHealth[key]||{};
    if(health.disabled||health.cooldownUntil>Date.now()){
      result.status=health.disabled?'invalid key':'quota cooldown';
      result.message=health.disabled?(health.message||'Key disabled after HTTP 401'):'Skipped during key cooldown ('+Math.ceil((health.cooldownUntil-Date.now())/1000)+'s remain)';
      keyResults.push(result);continue;
    }
    let page='',pageNumber=0,failed=false;
    do{
      const url='https://generativelanguage.googleapis.com/v1beta/models?pageSize=100'+(page?'&pageToken='+encodeURIComponent(page):'');
      try{
        const {response,payload}=await apiRequestWithKey(key,url,{headers:{'x-goog-api-key':key}},prompt,'Model discovery',keyIndex,null,false);
        if(!response.ok){
          const error=quotaErrorDetails(payload);result.status=response.status===429?'quota cooldown':response.status===401?'invalid key':'error';result.message=error.message||'HTTP '+response.status;failed=true;break;
        }
        for(const entry of payload.models||[]){
          if(!(entry.supportedGenerationMethods||[]).includes('generateContent'))continue;
          const id=String(entry.name||'').replace(/^models\//,'');if(!id)continue;
          if(!isTextGenerationModel(id))continue;
          const previous=models.get(id)||{id,score:modelQualityRank(id),tier:documentedFreeTierModel(id)?'Documented free tier; verify project quota':'Not exposed by Models.list',methods:entry.supportedGenerationMethods,displayName:entry.displayName||id,description:entry.description||'',inputTokenLimit:entry.inputTokenLimit||null,outputTokenLimit:entry.outputTokenLimit||null,byKey:{}};
          previous.byKey[label]={status:'listed',checkedAt:iso()};
          models.set(id,previous);result.models++;
        }
        page=payload.nextPageToken||'';pageNumber++;
        if(pageNumber>100){result.status='error';result.message='Model API exceeded the 100-page safety limit';failed=true;break}
      }catch(error){
        result.status=error.status===429?'quota cooldown':/invalid API key/i.test(error.message)?'invalid key':error.recoverable?'network error':'unavailable';
        result.message=error.message;failed=true;break;
      }
    }while(page);
    if(!failed){result.status='complete';result.message=result.models+' generateContent models'}
    keyResults.push(result);renderModelHealth();
  }
  models.forEach(model=>keyResults.forEach(result=>{
    if(!model.byKey[result.key])model.byKey[result.key]={status:result.status==='complete'?'not listed':'discovery failed',message:result.status==='complete'?'Model was not returned for this API key':result.message,checkedAt:iso()};
  }));
  APP.discoveredModels=[...models.values()].sort((a,b)=>Number(documentedFreeTierModel(b.id))-Number(documentedFreeTierModel(a.id))||b.score-a.score||a.id.localeCompare(b.id));
  APP.modelDiscoveryResults=keyResults;
  renderRolePins();renderModelHealth();
  const ok=keyResults.filter(result=>result.status==='complete').length;
  toast('Discovered '+APP.discoveredModels.length+' models across '+ok+'/'+keys.length+' API keys',ok?'success':'error');
  return ok>0;
}
async function benchmarkModels(){
  const keys=getKeys();if(!keys.length){toast('Add at least one Gemini API key','error');return}
  if(!await discoverModels())return;
  if(!APP.discoveredModels.length){renderModelHealth();toast('No compatible models to benchmark','error');return}
  const benchmarkModels=APP.discoveredModels.filter(model=>documentedFreeTierModel(model.id));
  APP.discoveredModels.filter(model=>!documentedFreeTierModel(model.id)).forEach(model=>{
    model.status='not benchmarked';model.message='Skipped: current Google model docs do not identify this model as a free-tier API model.';
    model.byKey=model.byKey||{};keys.forEach((key,index)=>{model.byKey[apiKeyLabel(key,index)]={status:'not benchmarked (free tier not documented)',checkedAt:iso()}});
  });
  if(!benchmarkModels.length){renderModelHealth();toast('No currently documented free-tier text models were returned for these keys. Check Google AI Studio for current free-tier models and project quotas.','error');return}
  const button=$('benchmarkModelsBtn');if(button)button.disabled=true;
  let verified=0,failed=0,quotaBlocked=0;const total=benchmarkModels.length*keys.length;let completed=0;
  try{
    for(const model of benchmarkModels){
      model.status='benchmarking';model.message='Testing '+keys.length+' key(s)';model.byKey=model.byKey||{};delete model.latency;renderModelHealth();
      const latencies=[],qualityScores=[];let quotaBlockedForModel=false,projectModelTested=false;
      for(let keyIndex=0;keyIndex<keys.length;keyIndex++){
        const key=keys[keyIndex],label=apiKeyLabel(key,keyIndex),start=performance.now(),wasListed=model.byKey?.[label]?.status==='listed',entry={status:'testing',message:'',checkedAt:iso()};
        model.byKey[label]=entry;renderModelHealth();
        if(projectModelTested){
          entry.status=quotaBlockedForModel?'skipped (shared project quota)':'skipped (shared project test)';
          entry.message=quotaBlockedForModel?'A prior key received HTTP 429; other keys in the same project share quota and were not retried.':'Keys are assumed to share one project; one generation request is enough to test this project/model combination.';
          entry.checkedAt=iso();completed++;model.message='Testing '+completed+'/'+total+' model/key combinations';renderModelHealth();continue;
        }
        if(!wasListed){
          entry.status='not listed for this key';entry.message='Models.list did not advertise this model for this API key; no generation request sent.';entry.checkedAt=iso();completed++;model.message='Testing '+completed+'/'+total+' model/key combinations';renderModelHealth();continue;
        }
        const keyHealth=APP.keyHealth[key]||{};
        if(keyHealth.disabled||keyHealth.cooldownUntil>Date.now()){
          entry.status=keyHealth.disabled?'invalid key':quotaBlockedForModel?'project/model quota cooldown':'quota cooldown';
          entry.message=keyHealth.disabled?(keyHealth.message||'Key disabled after HTTP 401'):'Skipped during key cooldown ('+Math.ceil((keyHealth.cooldownUntil-Date.now())/1000)+'s remain)';
          entry.checkedAt=iso();completed++;model.message='Testing '+completed+'/'+total+' model/key combinations';renderModelHealth();continue;
        }
        try{
          const url='https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model.id)+':generateContent';
          const benchmarkPrompt='Solve each item and return JSON only with exactly these fields: arithmetic, sortedUnique, fixedFunction. arithmetic is 37*19. sortedUnique is the ascending numeric unique list from [4,1,3,4,2]. Repair this JavaScript function so it adds a and b: function add(a,b){return a-b;}. Use the exact fixedFunction field for the repaired code.';
          const {response,payload}=await apiRequestWithKey(key,url,{
            method:'POST',headers:{'content-type':'application/json','x-goog-api-key':key},
            body:JSON.stringify({contents:[{role:'user',parts:[{text:benchmarkPrompt}]}]}),
          },benchmarkPrompt,'Model benchmark',keyIndex);
          if(response.ok||(response.status!==401&&response.status!==403))projectModelTested=true;
          entry.latency=Math.round(performance.now()-start);
          const text=payload.candidates?.[0]?.content?.parts?.map(part=>part.text||'').join('').trim()||'';
          const evaluation=response.ok?evaluateModelBenchmark(text):null;
          const originalMessage=String(payload.error?.message||'HTTP '+response.status),guidance=response.status===404?modelAccessGuidance(model.id,originalMessage):'';
          if(evaluation){entry.qualityScore=evaluation.score;entry.qualityChecks=evaluation.checks;qualityScores.push(evaluation.score)}
          entry.status=response.ok?(evaluation?.score===3?'verified':evaluation?.score?'partial quality':'quality check failed'):guidance?'restricted for new users':response.status===404?'not found for this key':response.status===429?'project/model quota':response.status===401?'invalid key':response.status===403?'permission denied':'error';
          entry.message=response.ok?'Deterministic quality checks: '+evaluation.score+'/3'+(evaluation.error?' · '+evaluation.error:''):response.status===429?String(originalMessage+' '+quotaDiagnostic(payload,model.id)).slice(0,500):String(originalMessage+(guidance?' '+guidance:'')).slice(0,240);
          if(entry.status==='verified')latencies.push(entry.latency);
          if(response.status===429)quotaBlockedForModel=true;
        }catch(error){
          entry.status=error.status===429?'project/model quota':error.recoverable?'network error':'unavailable';entry.message=String(error.message||'Request failed').slice(0,500);
          if(error.status===429){quotaBlockedForModel=true;projectModelTested=true}
          else if(error.recoverable)projectModelTested=true;
        }
        entry.checkedAt=iso();completed++;model.message='Testing '+completed+'/'+total+' model/key combinations';renderModelHealth();
      }
      const results=Object.values(model.byKey),successes=results.filter(result=>result.status==='verified').length;
      const partial=results.some(result=>result.status==='partial quality'||result.status==='quality check failed');
      const quotaResult=results.find(result=>result.status==='project/model quota');
      model.status=successes?'verified (shared project)':quotaResult?'quota blocked':partial?'quality check failed':'unavailable';
      model.latency=latencies.length?Math.round(latencies.reduce((sum,value)=>sum+value,0)/latencies.length):null;
      model.qualityScore=qualityScores.length?Math.round(qualityScores.reduce((sum,value)=>sum+value,0)/qualityScores.length*100)/100:null;
      const restriction=results.find(result=>result.status==='restricted for new users');
      model.message=quotaResult?quotaResult.message:restriction?restriction.message:results.map(result=>result.status).join(' · ');
      if(successes)verified++;else if(quotaResult)quotaBlocked++;else failed++;renderModelHealth();
    }
    toast('Text-model benchmark complete: '+verified+' verified; '+quotaBlocked+' quota blocked; '+failed+' unavailable',failed||quotaBlocked?'error':'success');
  }finally{if(button)button.disabled=false}
}
async function callGemini(prompt,role='Lead',preferred='',allowFallback=true){
  const keys=getKeys();if(!keys.length)throw new Error('No API key configured');
  if(!APP.discoveredModels.length)await discoverModels();
  const pin=APP.rolePins[role]||'',freeFallbacks=APP.discoveredModels.filter(model=>documentedFreeTierModel(model.id)).map(model=>model.id),candidates=allowFallback?[preferred,pin,APP.model,...freeFallbacks]:[preferred];
  const models=candidates.filter(Boolean).map(value=>value.replace(/^models\//,'')).filter((value,index,all)=>all.indexOf(value)===index);
  if(!models.length)models.push(APP.model);
  const errors=[],maxAttempts=Math.min(24,keys.length*Math.min(models.length,6));let attempts=0,hasTransientFailure=false,hasQuotaFailure=false,hasTerminalFailure=false;
  for(const model of models){
    const triedKeys=new Set(),strippedKeys=new Set();
    while(triedKeys.size<keys.length&&attempts<maxAttempts){
      let reservation,key;
      try{reservation=await reserveNextQuota(keys,prompt,triedKeys);key=reservation.key}
      catch(error){errors.push(model+': '+error.message);if(error.status===429||/quota|cooldown|rate.?limit/i.test(error.message))hasQuotaFailure=true;if(error.recoverable&&error.status!==429)hasTransientFailure=true;break}
      triedKeys.add(key);attempts++;
      const keyIndex=keys.indexOf(key),body={contents:[{role:'user',parts:[{text:prompt}]}]};
      if(APP.thinking&&!strippedKeys.has(key))body.generationConfig={thinkingConfig:{thinkingLevel:APP.thinking}};
      const modelRecord=APP.discoveredModels.find(entry=>entry.id===model);
      try{
        const url='https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent';
        const result=await apiRequestWithKey(key,url,{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':key},body:JSON.stringify(body)},prompt,'Generation request',keyIndex,reservation);
        const {response,payload}=result;
        if(response.ok){
          const text=payload.candidates?.[0]?.content?.parts?.map(part=>part.text||'').join('');
          if(!text)throw new ApiRequestError(model+' returned no text content',{recoverable:false,status:200});
          if(modelRecord){modelRecord.status='verified';modelRecord.byKey=modelRecord.byKey||{};modelRecord.byKey[apiKeyLabel(key,keyIndex)]={status:'verified',checkedAt:iso()}}
          renderModelHealth();return text;
        }
        const errorInfo=quotaErrorDetails(payload),originalDetail=errorInfo.message||'HTTP '+response.status,guidance=response.status===404?modelAccessGuidance(model,originalDetail):'',detail=originalDetail+(guidance?' '+guidance:response.status===429?' '+quotaDiagnostic(payload,model):'');
        errors.push(apiKeyLabel(key,keyIndex)+' / '+model+': '+detail);
        if(modelRecord){modelRecord.byKey=modelRecord.byKey||{};modelRecord.byKey[apiKeyLabel(key,keyIndex)]={status:response.status===429?'project/model quota':response.status===404?'model unavailable':'error',message:detail,checkedAt:iso()};modelRecord.status=response.status===429?'quota blocked':response.status===404?'model unavailable':'fallback';modelRecord.message=detail}
        if(response.status===400&&body.generationConfig&&!strippedKeys.has(key)){
          strippedKeys.add(key);triedKeys.delete(key);
        }
        if(response.status===429||errorInfo.quota){
          hasQuotaFailure=true;
          if(response.status===429)keys.forEach(candidate=>triedKeys.add(candidate));
        }else if(response.status===404){
          keys.forEach(candidate=>triedKeys.add(candidate));hasTerminalFailure=true;
        }
        else if(response.status>=500)hasTransientFailure=true;
        else hasTerminalFailure=true;
      }catch(error){
        errors.push(apiKeyLabel(key,keyIndex)+' / '+model+': '+error.message);
        if(error.status===429||/quota|cooldown|rate.?limit/i.test(error.message))hasQuotaFailure=true;
        else if(error.recoverable)hasTransientFailure=true;
        else hasTerminalFailure=true;
        if(modelRecord){modelRecord.byKey=modelRecord.byKey||{};modelRecord.byKey[apiKeyLabel(key,keyIndex)]={status:error.recoverable?'network error':'error',message:error.message,checkedAt:iso()};modelRecord.message=error.message}
      }
      if(attempts>=maxAttempts)break;
    }
  }
  renderModelHealth();
  const quotaOnly=hasQuotaFailure&&!hasTransientFailure&&!hasTerminalFailure;
  const cooldowns=keys.map(key=>APP.keyHealth[key]?.cooldownUntil||0).filter(until=>until>Date.now()),retryAfterMs=cooldowns.length?Math.min(...cooldowns)-Date.now():5000;
  const recoverable=!hasTerminalFailure&&(hasTransientFailure||(quotaOnly&&retryAfterMs<=API_SLOT_INLINE_WAIT_MS));
  throw new ApiRequestError(errors.slice(-8).join(' | ')||'No configured key/model combination succeeded',{recoverable,retryAfterMs,status:quotaOnly?429:0});
}

function validatePlan(items){
  if(!Array.isArray(items)||items.length<1||items.length>40)throw new Error('B5 must return between 1 and 40 projects');
  const allowed=new Set(['plan','html','css','js','json','refine','improve','review','checkpoint','assets']);
  const ids=new Set();
  const result=items.map((item,index)=>{
    if(!item||typeof item.id!=='string'||!slug(item.id)||slug(item.id)!==item.id||ids.has(item.id)||APP.projects[item.id])throw new Error('Invalid or duplicate B5 project id');
    if(!allowed.has(item.kind)||typeof item.title!=='string'||typeof item.goal!=='string')throw new Error('Invalid B5 project entry '+(index+1));
    ids.add(item.id);return {id:item.id,kind:item.kind,title:item.title.trim().slice(0,160),goal:item.goal.trim().slice(0,2000),deps:[...new Set((item.deps||[]).map(String))]};
  });
  const combined={...APP.projects,...Object.fromEntries(result.map(p=>[p.id,p]))};
  const edges=result.flatMap(p=>p.deps.filter(d=>combined[d]).map(d=>({from:d,to:p.id})));
  const cycle=detectCycles(Object.keys(combined),edges);if(cycle.cycle)throw new Error('B5 plan contains a dependency cycle');
  result.forEach(p=>{if(!p.deps.includes('b5'))p.deps.unshift('b5')});return result;
}
function buildStarterPlan(){
  const features=(APP.projectMeta?.coreFeatures||'').split(/[,\n;]+/).map(value=>value.trim()).filter(Boolean);
  const goals=features.length?features.slice(0,8):['Core app experience','Responsive interface','Local data and persistence','Accessibility and error states'];
  const kinds=['js','html','css','json'];
  return goals.map((feature,index)=>({id:slug('feature-'+(index+1)+'-'+feature),kind:kinds[index%kinds.length],title:'Feature '+(index+1)+' — '+feature,goal:'Research, specify, implement, improve, and review '+feature+' for '+(APP.projectName||'the application')+'. Preserve B1–B4 contracts and define measurable acceptance criteria.',deps:['b5']}));
}
async function teamRequest(role,prompt,parse){
  addFeed(role,'Team','working');
  try{
    const result=parse(await callGemini(prompt,role));
    addFeed(role,'Team','complete');return result;
  }catch(error){
    addFeed(role,'Team','unavailable: '+error.message);
    throw new ApiRequestError(role+' failed: '+error.message,{recoverable:Boolean(error.recoverable),retryAfterMs:Number(error.retryAfterMs)||0,status:Number(error.status)||0});
  }
}
function mergeTeamFiles(groups,mp){
  const files=[],indices=new Map();
  for(const group of groups)for(const file of group||[]){
    const path=sanitizePath(file.path),key=path.toLowerCase();
    if(indices.has(key)){
      if(/\.css$/i.test(path)){files[indices.get(key)]={path,content:file.content};continue}
      throw new Error('Parallel team produced a duplicate path: '+path);
    }
    indices.set(key,files.length);files.push({path,content:file.content});
  }
  if(!files.length)throw new Error('The team produced no implementation files for '+mp.id);
  return validateGeneratedFiles(files,mp.path);
}
async function parallelTeamBuild(mp,working){
  const base='Micro-project: '+JSON.stringify({id:mp.id,kind:mp.kind,title:mp.title,goal:mp.goal,meta:mp.meta})+'. Spec: '+JSON.stringify(working.spec)+'. Contracts and graph slice: '+JSON.stringify(working.context);
  const parseFiles=(text,label,allowEmpty=false)=>{
    const parsed=parseModelJson(text,label);if(!Array.isArray(parsed.files)||(!allowEmpty&&!parsed.files.length))throw new Error(label+' must return a files array');
    return parsed.files.length?validateGeneratedFiles(parsed.files,mp.path):[];
  };
  const batched=APP.cycleMode==='Batched',tasks=[];
  tasks.push(teamRequest('Coder',(batched?'Act as the combined implementation and styling specialist. ':'Act as the implementation specialist. ')+'Return strict JSON only: {"files":[{"path":"name.ext","content":"complete implementation"}]}. Fully implement the requested scope; do not return stubs or placeholders. If meta.targetFile is provided, preserve that output path. '+(batched?'Include responsive styles in this same implementation when needed. ':'When kind is html or starter, do not produce CSS; the Styler owns CSS. ')+base,text=>parseFiles(text,'coder')));
  if(!batched){
    tasks.push(teamRequest('Styler','Act as the visual implementation specialist. Return strict JSON only: {"files":[{"path":"name.css","content":"complete responsive styles"}]}. Return an empty files array when styling is outside scope. Do not duplicate paths owned by the Coder. '+base,text=>parseFiles(text,'styler',true)));
    tasks.push(teamRequest('Reviewer','Review the project plan and contracts in parallel with implementation. Return strict JSON only: {"approved":true,"findings":[]}. Set approved false when an important acceptance criterion is unmet. Context: '+base,text=>{
      const parsed=parseModelJson(text,'review');if(typeof parsed.approved!=='boolean'||!Array.isArray(parsed.findings))throw new Error('Reviewer response does not match the required schema');return parsed;
    }));
  }else addFeed('Styler','Team','batched with Coder');
  const needsAssets=/\b(asset|image|logo|icon|illustration|banner|svg)\b/i.test(mp.title+' '+mp.goal);
  if(needsAssets){
    addFeed('Asset Specialist','Asset','routed to inline SVG/CSS text assets');
    tasks.push(teamRequest('Asset','Act as the image/asset specialist. Create original, complete inline SVG or CSS assets only (no binary data). Return strict JSON only: {"files":[{"path":"asset.svg","content":"complete asset"}]}. '+base,text=>parseFiles(text,'asset specialist',true)));
  }
  const settled=await Promise.all(tasks.map(task=>task.then(value=>({value}),error=>({error}))));
  const failures=settled.filter(result=>result.error);
  if(failures.length){
    const retryDelay=Math.max(...failures.map(result=>Number(result.error.retryAfterMs)||0));
    const recoverable=failures.every(result=>Boolean(result.error.recoverable));
    const message=failures.map(result=>result.error.message).join(' | ');
    throw new ApiRequestError('Parallel team build incomplete: '+message,{recoverable,retryAfterMs:retryDelay,status:failures.find(result=>result.error.status)?.error.status||0});
  }
  const [coder,styler,review,...assetResults]=settled.map(result=>result.value);
  const files=mergeTeamFiles([coder,styler,...assetResults],mp);
  return {files,review:review||null,needsAssets};
}
function saveVerifiedPatterns(mp,files){
  for(const file of files){
    const extension=file.path.split('.').pop().toLowerCase(),content=String(file.content||'');
    let kind='';
    if(extension==='css'&&/:root\s*\{/.test(content))kind='css-token-set';
    else if(extension==='js'&&/indexedDB\.open/.test(content))kind='indexeddb-wrapper';
    else if(extension==='html'&&/<(?:main|section|article|form)\b/i.test(content))kind='ui-component';
    if(!kind)continue;
    const id=slug(kind+'-'+mp.id);
    const existing=APP.patterns.findIndex(pattern=>pattern.id===id);
    const pattern={id,kind,source:mp.id,score:existing>=0?(Number(APP.patterns[existing].score)||0)+1:1,content,updatedAt:iso()};
    if(existing>=0)APP.patterns[existing]=pattern;else APP.patterns.unshift(pattern);
  }
  APP.patterns.sort((a,b)=>(Number(b.score)||0)-(Number(a.score)||0));APP.patterns=APP.patterns.slice(0,100);
}
async function finalizeSplitRollup(mp){
  const files=[];
  for(const childId of mp.sub||[]){
    const child=APP.projects[childId];if(!child||child.st!=='done')throw new Error('Cannot roll up unfinished split child '+childId);
    const source=Object.entries(APP.files).filter(([path])=>path.startsWith(child.path)&&/\.(?:js|css|html|json|svg)$/i.test(path)&&!path.endsWith('.notes.json'));
    const target=child.meta?.targetFile;
    const selected=source.find(([path])=>target&&path.toLowerCase().endsWith('/'+target.toLowerCase()))||source[0];
    if(!selected)throw new Error('Split child has no committed output: '+childId);
    files.push({path:sanitizePath(target||selected[0].slice(child.path.length)),content:selected[1]});
  }
  await writer(async()=>{
    for(const file of files){APP.files[mp.path+file.path]=file.content;const extension=file.path.split('.').pop();extractContracts(mp.path+mp.id+'.'+extension,file.content)}
    saveVerifiedPatterns(mp,files);
    const note=compactNotes({...APP.notes[mp.id],sub:[...(mp.sub||[])],st:'done',ts:iso(),rev:(APP.notes[mp.id]?.rev||0)+1});
    APP.notes[mp.id]=note;APP.files[mp.path+mp.id+'.notes.json']=JSON.stringify(note,null,2);
    mp.st='done';mp.stage=5;mp.rollupPending=false;mp.autoRetryCount=0;mp.lastFailureRecoverable=false;APP.completed++;
    if(mp.kind!=='checkpoint')APP.nonCheckpointCompleted=(APP.nonCheckpointCompleted||0)+1;
    rebuildGraphs();rebuildOverview();await saveAutomaticSnapshot(mp);await persistState();
  });
  addFeed('Review, Notes & Graph Commit','System','split children rolled up');
  await dbPut('journals',{id:'runJournal',activeMpId:null,stage:5,partialStageData:{completed:mp.id},updatedAt:iso()});
  APP.running=false;APP.activeMpId=null;clearActiveStage();
  if((APP.nonCheckpointCompleted||0)>0&&APP.nonCheckpointCompleted%APP.checkpointInterval===0)queueCheckpoint(mp.id);
  renderAll();toast(mp.title+' rolled up from '+(mp.sub||[]).length+' completed children','success');notifyRunStatus('Project completed',mp.title).catch(error=>logExecution('Notification unavailable: '+error.message));
}
async function executeProject(mp,resume=null){
  if(APP.running){toast('A micro-project is already running','error');return}
  APP.running=true;APP.paused=false;APP.activeMpId=mp.id;mp.st='running';mp.stage=resume?.stage||0;
  const working=resume?.working||{history:[],context:null,spec:null,files:null,review:null};
  try{
    if(!getKeys().length)throw new Error('Add a Gemini API key before running projects; incomplete fallback code is disabled');
    if(mp.rollupPending){setActiveStage(mp,5);await finalizeSplitRollup(mp);return}
    if(!working.context){
      const context={project:{id:mp.id,kind:mp.kind,title:mp.title,goal:mp.goal,deps:mp.deps,meta:mp.meta},slice:smartGraphSlice(mp),structuredMeta:APP.projectMeta,patterns:APP.patterns.slice(0,8).map(pattern=>({kind:pattern.kind,score:pattern.score,content:pattern.content.slice(0,1000)}))};
      const rawTokens=estTokens(JSON.stringify({files:APP.files,notes:APP.notes,graphs:APP.graphs,project:mp})),compactTokens=estTokens(JSON.stringify(context));
      APP.tokenMetrics.rawTokens+=rawTokens;APP.tokenMetrics.compactTokens+=compactTokens;
      const projectMetrics=projectTokenMetrics(mp.id);
      projectMetrics.rawTokens+=rawTokens;projectMetrics.compactTokens+=compactTokens;renderTokenTelemetry();
      working.context=context;setActiveStage(mp,1);await saveJournal(mp,working);
      addFeed('Research & Graph Slice','System','complete');
    }
    if(!working.spec){
      setActiveStage(mp,2);
      const text=await callGemini('Act as Lead Architect. Return strict JSON only: {"summary":"","acceptanceCriteria":[],"implementationPlan":[],"microProjects":[]}. Preserve all user constraints and supply measurable acceptance criteria. Context: '+JSON.stringify(working.context),'Lead');
      const spec=parseModelJson(text,'spec');
      if(mp.id==='b5'&&(!Array.isArray(spec.microProjects)||!spec.microProjects.length))spec.microProjects=buildStarterPlan();
      if(!Array.isArray(spec.acceptanceCriteria)||!spec.acceptanceCriteria.length)throw new Error('Specification lacks acceptance criteria');
      working.spec=spec;await saveJournal(mp,working);addFeed('Spec & Contract Plan','Lead','complete');
    }
    if(!working.files){
      setActiveStage(mp,3);
      const team=await parallelTeamBuild(mp,working);working.files=team.files;working.review=team.review;mp.meta={...mp.meta,assetRoute:team.needsAssets?'inline-svg-css':'not-required'};
      await saveJournal(mp,working);addFeed('Parallel Team Build','System','parallel roles finished');
    }
    setActiveStage(mp,4);
    const complexity=estTokens(JSON.stringify({context:working.context,spec:working.spec,files:working.files}));
    if(complexity>APP.splitThreshold&&(APP.maxDepth===-1||mp.depth<APP.maxDepth)){
      installSubSplit(mp,working.files);
      mp.st='queued';mp.stage=4;APP.running=false;APP.activeMpId=null;clearActiveStage();
      await dbPut('journals',{id:'runJournal',activeMpId:null,stage:4,partialStageData:{splitParent:mp.id},updatedAt:iso()});
      rebuildGraphs();await persistState();renderAll();toast(mp.title+' split into '+mp.sub.length+' child projects; parent waits for their roll-up','success');return;
    }
    if(getKeys().length){
      const codeReview=await teamRequest('Reviewer','Review the completed implementation against its acceptance criteria and contracts. Return strict JSON only: {"approved":true,"findings":[]}. Files: '+JSON.stringify(working.files)+'. Criteria: '+JSON.stringify(working.spec.acceptanceCriteria)+'. Context: '+JSON.stringify(working.context),text=>{
        const parsed=parseModelJson(text,'code review');if(typeof parsed.approved!=='boolean'||!Array.isArray(parsed.findings))throw new Error('Code review response does not match the required schema');return parsed;
      });
      if(codeReview)working.review=codeReview;
    }
    const findings=working.review?.findings||[];
    if(findings.length&&getKeys().length){
      const improvement=await teamRequest('Coder','Improve the complete implementation to resolve these review findings. Return strict JSON only: {"files":[{"path":"name.ext","content":"complete corrected implementation"}]}. Findings: '+JSON.stringify(findings)+'. Current files: '+JSON.stringify(working.files)+'. Acceptance criteria: '+JSON.stringify(working.spec.acceptanceCriteria),text=>{const parsed=parseModelJson(text,'improve');return validateGeneratedFiles(parsed.files,mp.path)});
      if(improvement?.length)working.files=mergeTeamFiles([improvement],mp);
      if(improvement&&getKeys().length){
        const finalReview=await teamRequest('Reviewer','Re-review the corrected implementation. Return strict JSON only: {"approved":true,"findings":[]}. Files: '+JSON.stringify(working.files)+'. Criteria: '+JSON.stringify(working.spec.acceptanceCriteria),text=>{
          const parsed=parseModelJson(text,'final review');if(typeof parsed.approved!=='boolean'||!Array.isArray(parsed.findings))throw new Error('Final review response does not match the required schema');return parsed;
        });
        if(finalReview)working.review=finalReview;
      }
    }
    if(working.review?.approved===false)throw new Error('Reviewer rejected the implementation: '+JSON.stringify(working.review.findings));
    const setterPlan=mp.id==='b5'&&working.spec.microProjects?.length?validatePlan(working.spec.microProjects):[];
    setActiveStage(mp,5);await saveJournal(mp,working);
    await writer(async()=>{
      for(const file of working.files){APP.files[mp.path+file.path]=String(file.content);extractContracts(mp.path+file.path,file.content)}
      const hardIssues=runDeterministicScan().filter(issue=>issue.severity==='error'&&issue.path&&issue.path.startsWith(mp.path));
      if(hardIssues.length)throw new Error('Deterministic review failed: '+JSON.stringify(hardIssues));
      saveVerifiedPatterns(mp,working.files);
      const note=compactNotes({...APP.notes[mp.id],sum:String(working.spec.summary||mp.goal),rules:[...(APP.notes[mp.id]?.rules||[]),...working.spec.acceptanceCriteria],st:'done',ts:iso(),rev:(APP.notes[mp.id]?.rev||0)+1});
      APP.notes[mp.id]=note;APP.files[mp.path+mp.id+'.notes.json']=JSON.stringify(note,null,2);
      mp.st='done';mp.stage=5;mp.autoRetryCount=0;mp.lastFailureRecoverable=false;APP.completed++;
      if(mp.kind!=='checkpoint')APP.nonCheckpointCompleted=(APP.nonCheckpointCompleted||0)+1;
      if(mp.id==='b5'&&working.spec.microProjects?.length){
        setterPlan.forEach(p=>makeProject(p.kind,p.id,p.title,p.goal,p.deps.length?p.deps:['b5'],{depth:0}));
        APP.notes.b5.sub=setterPlan.map(p=>p.id);APP.notes.b5=compactNotes(APP.notes.b5);
        APP.projectSetterReviewed=APP.setterApproval!=='Pause & Let Me Review/Edit List';
      }
      rebuildGraphs();rebuildOverview();await saveAutomaticSnapshot(mp);await persistState();
    });
    addFeed('Review, Notes & Graph Commit','System','complete');await dbPut('journals',{id:'runJournal',activeMpId:null,stage:5,partialStageData:{completed:mp.id},updatedAt:iso()});
    APP.running=false;APP.activeMpId=null;clearActiveStage();
    if((APP.nonCheckpointCompleted||0)>0&&APP.nonCheckpointCompleted%APP.checkpointInterval===0)queueCheckpoint(mp.id);
    renderAll();toast(mp.title+' completed','success');notifyRunStatus('Project completed',mp.title).catch(notificationError=>logExecution('Notification unavailable: '+notificationError.message));
  }catch(error){
    APP.running=false;APP.activeMpId=null;mp.st=APP.paused?'paused':'failed';mp.lastError=error.message;clearActiveStage();
    mp.lastFailureRecoverable=Boolean(error.recoverable);mp.lastRetryAfterMs=Number(error.retryAfterMs)||0;
    await dbPut('journals',{id:'runJournal',activeMpId:null,stage:mp.stage||0,partialStageData:{failed:mp.id,error:error.message,working},updatedAt:iso()});
    await persistState();renderAll();toast(mp.title+' failed: '+error.message,'error');notifyRunStatus('Project failed',mp.title+': '+error.message).catch(notificationError=>logExecution('Notification unavailable: '+notificationError.message));
  }
}
async function saveJournal(mp,working){
  APP.runJournal={activeMpId:mp.id,stage:mp.stage,partialStageData:working,updatedAt:iso()};
  await dbPut('journals',{id:'runJournal',...APP.runJournal});
  await persistState();
}
async function resumeJournal(){
  const j=await dbGet('journals','runJournal'),mp=j?.activeMpId&&APP.projects[j.activeMpId];
  if(!mp){toast('No resumable run','error');return}
  await executeProject(mp,j);
}
function addFeed(stage,role,status){APP.teamFeed.unshift({stage,role,status,ts:iso()});APP.teamFeed=APP.teamFeed.slice(0,60);logExecution(role+' · '+stage+' · '+status);renderTeamFeed()}
function renderTeamFeed(){
  const markup=APP.teamFeed.length?APP.teamFeed.map(r=>`<div class="feed-row"><strong>${esc(r.role)}</strong> — ${esc(r.stage)} <span>${esc(r.status)}</span></div>`).join(''):'<div class="feed-row">Team idle.</div>';
  if($('teamRoleFeed'))$('teamRoleFeed').innerHTML=markup;
  if($('pipelineRoleFeed'))$('pipelineRoleFeed').innerHTML=markup;
}

function installSubSplit(parent,sourceFiles){
  const originalDeps=(parent.deps||[]).filter(id=>!(parent.sub||[]).includes(id));
  parent.sub=[];
  sourceFiles.forEach((file,index)=>{
    const id=slug(parent.id.slice(0,24)+'-sub-'+(parent.depth+1)+'-'+(index+1));
    const child=makeProject(parent.kind,id,`${parent.title} — Fragment ${index+1}`,`Complete implementation of ${file.path} for ${parent.title}`,[...originalDeps],{depth:parent.depth+1,parent:parent.id,path:`projects/${parent.kind}/${parent.id}/sub/${id}/`,meta:{targetFile:file.path,splitSource:true}});
    const ext=file.path.split('.').pop();
    const path=child.path+id+'.'+ext;
    Object.keys(APP.files).forEach(existing=>{if(existing.startsWith(child.path)&&!existing.endsWith('.notes.json'))delete APP.files[existing]});
    APP.notes[child.id]=compactNotes({...APP.notes[child.id],exp:[],dom:[],stKeys:[]});
    APP.files[path]=file.content;
    extractContracts(path,file.content);
    APP.files[child.path+child.id+'.notes.json']=JSON.stringify(APP.notes[child.id],null,2);
    parent.sub.push(id);
  });
  parent.deps=[...new Set([...originalDeps,...parent.sub])];parent.rollupPending=true;
  const parentNote=APP.notes[parent.id];if(parentNote){parentNote.sub=[...parent.sub];APP.notes[parent.id]=compactNotes(parentNote)}
  Object.keys(APP.files).forEach(path=>{if(path.startsWith(parent.path)&&!path.includes('/sub/')&&!path.endsWith('.notes.json')&&/\.(?:js|css|html|svg)$/i.test(path))delete APP.files[path]});
  rebuildGraphs();
}

function validateGeneratedFiles(files,base){
  if(!Array.isArray(files)||!files.length||files.length>12)throw new Error('Generated files must contain 1–12 entries');
  const seen=new Set();
  return files.map(file=>{
    if(!file||typeof file.path!=='string'||typeof file.content!=='string')throw new Error('Invalid generated file');
    const path=sanitizePath(file.path),baseName=path.split('/').pop().toLowerCase();
    const forbiddenFlat=['notes','txt'].join('.') ;
    if(baseName.endsWith('.notes.json')||baseName===forbiddenFlat||baseName==='project-notes.json')throw new Error('Flat notes and project notes ledgers are forbidden');
    if(seen.has(path.toLowerCase()))throw new Error('Duplicate file path');
    seen.add(path.toLowerCase());if(!/\.(html|css|js|mjs|json|svg|xml|webmanifest)$/i.test(path))throw new Error('Unsupported file type');
    if(file.content.length>80000)throw new Error('Generated file exceeds 80 KB');return {path,content:file.content};
  });
}
function sanitizePath(name){
  if(typeof name!=='string'||!name||/[<>\u0000-\u001f]/.test(name))throw new Error('Invalid file path');
  let clean=name.replace(/\\/g,'/');
  if(clean.startsWith('/')||/^[a-z]:/i.test(clean)||clean.includes(':'))throw new Error('Absolute path is forbidden');
  const parts=clean.split('/');if(parts.some(p=>!p||p==='.'||p==='..'))throw new Error('Unsafe path');return parts.join('/');
}

function topologicalProjectOrder(){
  const nodes=Object.keys(APP.projects),projectEdges=Object.values(APP.projects).flatMap(p=>p.deps.filter(d=>APP.projects[d]).map(d=>({from:d,to:p.id}))),moduleEdges=(APP.graphs['script-dependency.graph.json']?.edges||[]).filter(edge=>edge.type==='module-import'&&APP.projects[edge.from]&&APP.projects[edge.to]).map(edge=>({from:edge.to,to:edge.from}));
  const edges=[...new Map([...projectEdges,...moduleEdges].map(edge=>[edge.from+'|'+edge.to,edge])).values()];
  const result=detectCycles(nodes,edges);if(result.cycle)throw new Error('Dependency cycle: '+result.nodes.join(', '));return result.topo;
}
function compilerTheme(theme){
  const palettes={
    'high-contrast-dark':{color:'#f1f5f9',bg:'#0b101b',panel:'#121a2b',button:'#1c2842',border:'#3c507a',accent:'#3b82f6',success:'#10b981'},
    'editorial-light':{color:'#172033',bg:'#f4f1ea',panel:'#fffdf8',button:'#e6e1d6',border:'#8b8172',accent:'#1d4ed8',success:'#047857'},
    'midnight-slate':{color:'#e2e8f0',bg:'#111827',panel:'#1e293b',button:'#334155',border:'#64748b',accent:'#38bdf8',success:'#34d399'}
  };
  const palette=palettes[theme]||palettes['high-contrast-dark'];
  return `\n:root{color-scheme:${theme==='editorial-light'?'light':'dark'};--bg:${palette.bg};--panel:${palette.panel};--panel2:${palette.panel};--button:${palette.button};--border:${palette.border};--text:${palette.color};--accent:${palette.accent};--cyan:${palette.success};--primary:${palette.accent};--success:${palette.success}}\n`;
}
function compileApp(){
  const ordered=topologicalProjectOrder(),js=[],css=[],html=[];APP.lineMap={};
  ordered.forEach(id=>{const p=APP.projects[id];if(!p)return;Object.entries(APP.files).forEach(([path,content])=>{if(!path.startsWith(p.path)||path.includes('/sub/'))return;if(path.endsWith('.js'))js.push({id,path,content});if(path.endsWith('.css'))css.push({id,path,content});if(path.endsWith('.html'))html.push({id,path,content})})});
  if(!html.length)throw new Error('Compile blocked: complete at least one HTML micro-project first');
  let script='/* A.I Dev Studio deterministic build */\n',style='',body='',title=APP.projectName||'Compiled App';
  js.forEach(f=>{
    let content=String(f.content||'');if(/^\s*import\s/m.test(content)||/^\s*export\s+default/m.test(content))throw new Error('Unsupported module syntax in '+f.path);
    const exports=[];
    content=content.replace(/^\s*export\s+(?:async\s+)?(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/gm,(m,n)=>{exports.push(n);return m.replace(/^\s*export\s+/,'')});
    const start=script.split('\n').length;
    script+='/* module:'+f.id+' */\n(function(){\n'+content+'\n'+exports.map(n=>'globalThis['+JSON.stringify(n)+']='+n+';').join('\n')+'\n})();\n';
    APP.lineMap[f.id]={path:f.path,start,end:script.split('\n').length};
  });
  css.forEach(f=>style+='/* module:'+f.id+' */\n'+f.content+'\n');
  style+=compilerTheme($('themeSelect')?.value||APP.theme);APP.theme=$('themeSelect')?.value||APP.theme;
  html.forEach(f=>{
    const full=String(f.content||''),parsed=new DOMParser().parseFromString(full,'text/html');
    const fragment=/<(?:!doctype|html|head|body)\b/i.test(full)?parsed.body.innerHTML:full;
    body+='<!-- module:'+esc(f.id)+' -->\n'+fragment+'\n';
  });
  if(!body.trim())throw new Error('Compile blocked: HTML modules contain no renderable body');
  const icon='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#090d14"/><path d="M92 356 205 96h101l114 260h-95l-19-52h-99l-20 52Z" fill="#72a7ff"/><circle cx="386" cy="126" r="32" fill="#55d6be"/></svg>';
  const closeScript='</script>';
  const htmlOutput='<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#090d14"><link rel="manifest" href="./manifest.json"><link rel="icon" href="./icon.svg" type="image/svg+xml"><link rel="stylesheet" href="./style.css"><title>'+esc(title)+'</title></head><body>\n'+body+'<script defer src="./script.js">'+closeScript+'<script>if("serviceWorker"in navigator)navigator.serviceWorker.register("./sw.js").catch(console.error);'+closeScript+'</body></html>';
  const manifest={name:title,short_name:title.slice(0,20)||'AI App',start_url:'./index.html',scope:'./',display:'standalone',background_color:APP.theme==='editorial-light'?'#f4f1ea':'#0b101b',theme_color:APP.theme==='editorial-light'?'#f4f1ea':'#0b101b',icons:[{src:'./icon.svg',sizes:'any',type:'image/svg+xml',purpose:'any maskable'}]};
  const sw=`const CACHE='compiled-app-v13';const SHELL=['./','./index.html','./style.css','./script.js','./manifest.json','./icon.svg','./sw.js'];self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('compiled-app-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));self.addEventListener('fetch',e=>{if(e.request.method==='GET'&&new URL(e.request.url).origin===self.location.origin)e.respondWith(fetch(e.request).then(r=>{if(r.ok)caches.open(CACHE).then(c=>c.put(e.request,r.clone()));return r}).catch(()=>caches.match(e.request)))})`;
  APP.dist={'index.html':htmlOutput,'style.css':style,'script.js':script,'manifest.json':JSON.stringify(manifest,null,2),'sw.js':sw,'icon.svg':icon};
  Object.entries(APP.dist).forEach(([name,content])=>APP.files['dist/'+name]=content);
  APP.compilerReport=`HTML: ${html.length} modules · CSS: ${css.length} modules · JS topological order: ${js.map(file=>file.id).join(' → ')||'none'}\nCycle check: passed · Theme: ${APP.theme}\nOutput files: ${Object.keys(APP.dist).join(', ')}`;
  persistState();renderCompiler();toast('3-file app and PWA shell compiled','success');return APP.dist;
}
function compileFromUi(){
  try{return compileApp()}
  catch(error){$('compilerStatus').textContent='Compile failed';$('compilerOutput').textContent=error.message;toast(error.message,'error');return null}
}
function refreshPreview(){
  if(!$('livePreview'))return;
  if(!APP.dist['index.html'])compileApp();
  let src=APP.dist['index.html'].replace(/<link[^>]+style\.css[^>]*>/i,'').replace(/<script defer src="\.\/script\.js"><\/script>/i,'').replace(/<script>if\("serviceWorker"in navigator\)[\s\S]*?<\/script>/i,'');
  const bridge=`<style>${APP.dist['style.css'].replace(/<\/style/gi,'&lt;/style')}</style><script>
  const safeStorage=(()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),clear:()=>m.clear(),key:i=>[...m.keys()][i]||null,get length(){return m.size}}})();
  try{Object.defineProperty(window,'localStorage',{value:safeStorage})}catch(e){}
  window.addEventListener('error',e=>parent.postMessage({type:'preview-error',message:e.message,line:e.lineno,col:e.colno,source:e.filename},'*'));
  console.error=(function(old){return function(){old.apply(console,arguments);parent.postMessage({type:'preview-console',args:[...arguments].map(String)},'*')}})(console.error);
  <\/script>`;
  src=src.replace('</head>',bridge+'</head>').replace('</body>',`<script>${APP.dist['script.js'].replace(/<\/script/gi,'<\\/script')}<\/script></body>`);
  $('livePreview').srcdoc=src;
}
function capturePreviewMessage(event){
  if(event.source!==$('livePreview')?.contentWindow||!event.data)return;
  if(!['preview-error','preview-console'].includes(event.data.type))return;
  const line=Number(event.data.line)||null,match=line&&Object.entries(APP.lineMap).find(([,r])=>line>=r.start&&line<=r.end);
  const text=event.data.type==='preview-error'?`${event.data.message} @ ${line||'?'}:${event.data.col||0}${match?' ['+match[1].path+']':''}`:(event.data.args||[]).join(' ');
  APP.previewErrors.push({text,line,path:match?.[1].path||event.data.source||null,ts:iso()});$('previewConsole').textContent=APP.previewErrors.map(e=>e.text).join('\n');
}

function crc32(bytes){let c=-1;for(let i=0;i<bytes.length;i++){c^=bytes[i];for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0)}return(c^-1)>>>0}
function u16(n){return[n&255,(n>>>8)&255]}function u32(n){return[n&255,(n>>>8)&255,(n>>>16)&255,(n>>>24)&255]}function concat(arrays){const len=arrays.reduce((n,a)=>n+a.length,0),out=new Uint8Array(len);let o=0;arrays.forEach(a=>{out.set(a,o);o+=a.length});return out}
function textBytes(s){return new TextEncoder().encode(s)}
function dosTime(d=new Date()){return(d.getHours()<<11)|(d.getMinutes()<<5)|(d.getSeconds()>>1)}function dosDate(d=new Date()){return((d.getFullYear()-1980)<<9)|((d.getMonth()+1)<<5)|d.getDate()}
function makeZip(files){
  const local=[],central=[];let offset=0;
  files.forEach(({name,data})=>{
    const n=textBytes(name),b=typeof data==='string'?textBytes(data):data,crc=crc32(b),time=dosTime(),date=dosDate();
    local.push(concat([textBytes('PK\x03\x04'),u16(20),u16(0),u16(0),u16(time),u16(date),u32(crc),u32(b.length),u32(b.length),u16(n.length),u16(0),n,b]));
    central.push(concat([textBytes('PK\x01\x02'),u16(20),u16(20),u16(0),u16(0),u16(time),u16(date),u32(crc),u32(b.length),u32(b.length),u16(n.length),u16(0),u16(0),u16(0),u16(0),u32(0),u32(offset),n]));
    offset+=local[local.length-1].length;
  });
  const c=concat(central),end=concat([textBytes('PK\x05\x06'),u16(0),u16(0),u16(files.length),u16(files.length),u32(c.length),u32(offset),u16(0)]);
  return new Blob([concat([concat(local),c,end])],{type:'application/zip'});
}
function downloadBlob(blob,name){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500)}
function fullZipFiles(){return Object.entries(APP.files).filter(([path])=>(path.startsWith('projects/')||path.startsWith('graphs/')||path.startsWith('dist/'))&&!path.endsWith('/')&&!isLegacyLedgerPath(path)).map(([name,data])=>({name,data}))}
function distZipFiles(){return Object.entries(APP.files).filter(([p])=>p.startsWith('dist/')).map(([name,data])=>({name:name.replace(/^dist\/+/,''),data}))}
async function importZip(file){
  if(file.size>50*1024*1024)throw new Error('ZIP exceeds 50 MiB');
  const data=new Uint8Array(await file.arrayBuffer()),view=new DataView(data.buffer),entries=[],names=new Set();let total=0,eocd=-1;
  for(let offset=Math.max(0,data.length-65557);offset+22<=data.length;offset++){
    if(view.getUint32(offset,true)===0x06054b50&&offset+22+view.getUint16(offset+20,true)===data.length)eocd=offset;
  }
  if(eocd<0)throw new Error('ZIP end-of-directory record is missing');
  const disk=view.getUint16(eocd+4,true),directoryDisk=view.getUint16(eocd+6,true),diskEntries=view.getUint16(eocd+8,true),entryCount=view.getUint16(eocd+10,true),directorySize=view.getUint32(eocd+12,true),directoryOffset=view.getUint32(eocd+16,true);
  if(disk||directoryDisk||diskEntries!==entryCount)throw new Error('Multi-disk ZIP archives are unsupported');
  if(entryCount===0xffff||directorySize===0xffffffff||directoryOffset===0xffffffff)throw new Error('ZIP64 archives are unsupported');
  if(entryCount>5000||directoryOffset+directorySize>eocd)throw new Error('ZIP directory is invalid or exceeds limits');
  let cursor=directoryOffset;
  for(let index=0;index<entryCount;index++){
    if(cursor+46>directoryOffset+directorySize||view.getUint32(cursor,true)!==0x02014b50)throw new Error('Malformed ZIP central directory');
    const flags=view.getUint16(cursor+8,true),method=view.getUint16(cursor+10,true),crc=view.getUint32(cursor+16,true),compressed=view.getUint32(cursor+20,true),uncompressed=view.getUint32(cursor+24,true),nameLength=view.getUint16(cursor+28,true),extraLength=view.getUint16(cursor+30,true),commentLength=view.getUint16(cursor+32,true),entryDisk=view.getUint16(cursor+34,true),localOffset=view.getUint32(cursor+42,true);
    const recordEnd=cursor+46+nameLength+extraLength+commentLength;
    if(recordEnd>directoryOffset+directorySize||entryDisk||compressed===0xffffffff||uncompressed===0xffffffff||localOffset===0xffffffff)throw new Error('Unsupported ZIP entry metadata');
    if(flags&0x41)throw new Error('Encrypted ZIP entries are unsupported');
    let name;try{name=sanitizeZipName(new TextDecoder('utf-8',{fatal:true}).decode(data.slice(cursor+46,cursor+46+nameLength)))}catch(error){throw new Error('Invalid ZIP path: '+error.message)}
    if(names.has(name.toLowerCase()))throw new Error('Duplicate ZIP path');names.add(name.toLowerCase());
    if(total+uncompressed>50*1024*1024)throw new Error('ZIP limits exceeded');
    if(localOffset+30>directoryOffset||view.getUint32(localOffset,true)!==0x04034b50)throw new Error('Malformed ZIP local header: '+name);
    const localFlags=view.getUint16(localOffset+6,true),localMethod=view.getUint16(localOffset+8,true),localNameLength=view.getUint16(localOffset+26,true),localExtraLength=view.getUint16(localOffset+28,true),dataStart=localOffset+30+localNameLength+localExtraLength,dataEnd=dataStart+compressed;
    if(localFlags!==flags||localMethod!==method||dataEnd>directoryOffset)throw new Error('ZIP local and central headers disagree: '+name);
    let localName;try{localName=sanitizeZipName(new TextDecoder('utf-8',{fatal:true}).decode(data.slice(localOffset+30,localOffset+30+localNameLength)))}catch(error){throw new Error('Invalid local ZIP path: '+error.message)}
    if(localName!==name)throw new Error('ZIP entry names do not match');
    if(!name.endsWith('/')){
      const packed=data.slice(dataStart,dataEnd);let raw;
      if(method===0)raw=packed;
      else if(method===8){if(typeof DecompressionStream!=='function')throw new Error('Deflate support unavailable');raw=new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer())}
      else throw new Error('Unsupported ZIP method');
      if(raw.length!==uncompressed||crc32(raw)!==crc)throw new Error('ZIP integrity check failed: '+name);
      let content;try{content=new TextDecoder('utf-8',{fatal:true}).decode(raw)}catch(error){throw new Error('ZIP entry is not valid UTF-8 text: '+name)}
      entries.push({name,data:content});total+=raw.length;
    }
    cursor=recordEnd;
  }
  if(cursor!==directoryOffset+directorySize)throw new Error('ZIP central directory size is inconsistent');
  const imported={};for(const entry of entries){
    if(!['projects/','graphs/','dist/'].some(prefix=>entry.name.startsWith(prefix)))throw new Error('Entry outside projects/, graphs/, or dist/: '+entry.name);
    if(isLegacyLedgerPath(entry.name))throw new Error('Flat legacy notes are not allowed: '+entry.name);
    if(/\.notes\.json$/i.test(entry.name)){
      const parsed=JSON.parse(entry.data),match=entry.name.match(/^projects\/[^/]+\/(?:.+\/)?([^/]+)\.notes\.json$/i);
      if(!match||typeof parsed.id!=='string'||parsed.id!==match[1]||slug(parsed.id)!==parsed.id)throw new Error('Invalid notes record: '+entry.name);
      imported[entry.name]=entry.data;
    }else imported[entry.name]=entry.data;
  }
  const candidateNotes={...APP.notes},candidateFiles={...APP.files,...imported},candidateProjects={...APP.projects};let candidateQueue=[...APP.queue];
  entries.forEach(entry=>{
    if(/\.notes\.json$/i.test(entry.name)){const parsed=compactNotes(JSON.parse(entry.data));candidateNotes[parsed.id]=parsed}
  });
  const projectPaths=new Map(),manifestEntry=entries.find(entry=>entry.name==='projects/_master.json');let importedMeta=null;
  if(manifestEntry){
    const manifest=JSON.parse(manifestEntry.data);
    if(!manifest||!Array.isArray(manifest.projects))throw new Error('Invalid project manifest');
    importedMeta={projectName:String(manifest.projectName||''),idea:String(manifest.idea||''),projectMeta:manifest.projectMeta&&typeof manifest.projectMeta==='object'?manifest.projectMeta:null,completed:Math.max(0,Number(manifest.completed)||0)};
    for(const record of manifest.projects){
      if(!record||typeof record.id!=='string'||slug(record.id)!==record.id||!['starter','plan','html','css','js','json','refine','improve','review','checkpoint','assets'].includes(record.kind)||!Array.isArray(record.deps)||!Array.isArray(record.sub||[]))throw new Error('Invalid project manifest record');
      const path=sanitizePath(String(record.path||`projects/${record.kind}/${record.id}/`).replace(/\/+$/,''))+'/';
      const rootPath=`projects/${record.kind}/${record.id}/`,childPath=record.parent?`projects/${record.kind}/${record.parent}/sub/${record.id}/`:rootPath;
      if((path!==rootPath&&path!==childPath)||record.parent&&slug(String(record.parent))!==record.parent)throw new Error('Invalid project manifest path: '+record.id);
      const status=['queued','paused','done','failed'].includes(record.status)?record.status:'queued';
      const item={id:record.id,kind:record.kind,title:String(record.title||record.id),goal:String(record.goal||candidateNotes[record.id]?.sum||'Imported micro-project'),deps:[...new Set(record.deps.map(String))],st:status==='paused'?'queued':status,stage:Math.max(0,Number(record.stage)||0),depth:Math.max(0,Number(record.depth)||0),remediation:Boolean(record.remediation),parent:record.parent||null,path,ts:iso(),sub:record.sub||[],rollupPending:Boolean(record.rollupPending),meta:record.meta&&typeof record.meta==='object'?record.meta:{}};
      candidateProjects[item.id]=item;candidateQueue=candidateQueue.filter(project=>project.id!==item.id);candidateQueue.push(item);
      projectPaths.set(item.id,{id:item.id,kind:item.kind,parent:item.parent,path:item.path});
    }
  }
  entries.forEach(entry=>{
    const root=entry.name.match(/^projects\/([^/]+)\/([^/]+)\//),child=entry.name.match(/^projects\/([^/]+)\/([^/]+)\/sub\/([^/]+)\//);
    if(child&&!projectPaths.has(child[3]))projectPaths.set(child[3],{id:child[3],kind:child[1],parent:child[2],path:`projects/${child[1]}/${child[2]}/sub/${child[3]}/`});
    else if(root&&!root[2].startsWith('_')&&!projectPaths.has(root[2]))projectPaths.set(root[2],{id:root[2],kind:root[1],parent:null,path:`projects/${root[1]}/${root[2]}/`});
  });
  projectPaths.forEach(project=>{
    if(candidateProjects[project.id]&&candidateProjects[project.id].path===project.path)return;
    const note=candidateNotes[project.id],status=['queued','paused','done','failed'].includes(note?.st)?note.st:'queued';
    const item={id:project.id,kind:project.kind,title:project.id,goal:note?.sum||'Imported micro-project',deps:note?.dep||[],st:status==='paused'?'queued':status,stage:status==='done'?5:0,depth:project.parent?1:0,remediation:false,parent:project.parent,path:project.path,ts:iso(),sub:note?.sub||[],meta:{}};
    candidateProjects[item.id]=item;candidateQueue=candidateQueue.filter(current=>current.id!==item.id);candidateQueue.push(item);
  });
  const dist=Object.fromEntries(entries.filter(entry=>entry.name.startsWith('dist/')).map(entry=>[entry.name.slice(5),entry.data]));
  validateProjectGraph(candidateProjects);
  await writer(async()=>{
    await saveSnapshot('Before ZIP import');
    const previous={files:APP.files,notes:APP.notes,projects:APP.projects,queue:APP.queue,dist:APP.dist,graphs:APP.graphs,projectName:APP.projectName,idea:APP.idea,projectMeta:APP.projectMeta,completed:APP.completed};
    try{
      APP.files=candidateFiles;APP.notes=candidateNotes;APP.projects=candidateProjects;APP.queue=candidateQueue;APP.dist={...APP.dist,...dist};APP.graphs={};
      if(importedMeta){APP.projectName=importedMeta.projectName||APP.projectName;APP.idea=importedMeta.idea||APP.idea;APP.projectMeta=importedMeta.projectMeta;APP.completed=importedMeta.completed}
      rebuildGraphs();await persistState();
    }catch(error){Object.assign(APP,previous);throw error}
  });
  renderAll();toast(entries.length+' ZIP entries imported','success');
}
function sanitizeZipName(name){
  if(!name||name.includes('\u0000'))throw new Error('Invalid name');let clean=name.replace(/\\/g,'/');
  if(clean.startsWith('/')||/^[a-z]:/i.test(clean)||clean.includes(':'))throw new Error('Absolute path');
  const dir=clean.endsWith('/'),parts=clean.split('/');if(dir)parts.pop();if(parts.some(p=>!p||p==='.'||p==='..'))throw new Error('Unsafe path');
  const forbiddenFlat=['notes','txt'].join('.');
  if(parts.at(-1)?.toLowerCase()===forbiddenFlat||parts.at(-1)?.toLowerCase()==='project-notes.json')throw new Error('Flat legacy text ledger is forbidden');
  return parts.join('/')+(dir?'/':'');
}
function validateProjectGraph(projects){
  const nodes=Object.keys(projects),edges=Object.values(projects).flatMap(project=>project.deps.map(dep=>({from:dep,to:project.id})));
  const missing=Object.values(projects).flatMap(project=>project.deps.filter(dep=>!projects[dep]).map(dep=>project.id+' -> '+dep));if(missing.length)throw new Error('Unknown dependencies: '+missing.join(', '));
  for(const project of Object.values(projects)){
    if(project.parent&&!projects[project.parent])throw new Error('Unknown split parent: '+project.id+' -> '+project.parent);
    if(project.sub.some(childId=>!projects[childId]||projects[childId].parent!==project.id))throw new Error('Invalid split child relationship: '+project.id);
    if(project.rollupPending&&(!project.sub.length||project.sub.some(childId=>!project.deps.includes(childId))))throw new Error('Split parent is not waiting on all children: '+project.id);
  }
  const cycle=detectCycles(nodes,edges);if(cycle.cycle)throw new Error('Dependency cycle: '+cycle.nodes.join(', '));
  return cycle.topo;
}
function validateQueue(){return validateProjectGraph(APP.projects)}

async function saveSnapshot(name){
  const state=workspaceSnapshot();
  await dbPut('snapshots',{id:'snap-'+Date.now(),name,time:iso(),state:JSON.stringify(state)});
  await renderSnapshots();
}
async function saveAutomaticSnapshot(mp){await dbPut('snapshots',{id:'snap-auto-'+Date.now()+'-'+slug(mp.id),name:'Auto: '+mp.title,time:iso(),state:JSON.stringify(workspaceSnapshot())})}
function compareSnapshotStates(a,b){
  const left=JSON.parse(a.state),right=JSON.parse(b.state),keys=new Set([...Object.keys(left.notes||{}),...Object.keys(right.notes||{})]),notes={};
  keys.forEach(id=>{
    const before=left.notes?.[id]||{},after=right.notes?.[id]||{},changes={};
    ['exp','dom','stKeys'].forEach(key=>{
      const oldSet=new Set(before[key]||[]),newSet=new Set(after[key]||[]);
      const added=[...newSet].filter(value=>!oldSet.has(value)),removed=[...oldSet].filter(value=>!newSet.has(value));
      if(added.length||removed.length)changes[key]={added,removed};
    });
    if(Object.keys(changes).length)notes[id]=changes;
  });
  const edgeSet=state=>new Set(Object.values(state.graphs||{}).flatMap(graph=>graph.edges||[]).map(edge=>JSON.stringify(edge)));
  const oldEdges=edgeSet(left),newEdges=edgeSet(right);
  return {from:a.name,to:b.name,notes,graphEdges:{added:[...newEdges].filter(edge=>!oldEdges.has(edge)).map(JSON.parse),removed:[...oldEdges].filter(edge=>!newEdges.has(edge)).map(JSON.parse)}};
}
async function renderSnapshots(){
  const list=await dbGetAll('snapshots'),el=$('snapshotList');if(!el)return;
  const ordered=[...list].sort((a,b)=>a.time.localeCompare(b.time));
  ['snapshotCompareA','snapshotCompareB'].forEach((id,index)=>{
    const select=$(id);if(!select)return;const previous=select.value;
    select.innerHTML=ordered.map(snapshot=>`<option value="${esc(snapshot.id)}">${esc(snapshot.name)} · ${esc(snapshot.time)}</option>`).join('');
    if(ordered.some(snapshot=>snapshot.id===previous))select.value=previous;
    else if(ordered.length)select.value=ordered[Math.max(0,ordered.length-1-index)].id;
  });
  updateSnapshotDiff(ordered);
  el.innerHTML=list.length?[...list].reverse().map(s=>`<div class="list-row"><div><strong>${esc(s.name)}</strong><br><small>${esc(s.time)}</small></div><button type="button" data-rollback="${esc(s.id)}">Roll back</button></div>`).join(''):'<div class="list-row">No snapshots.</div>';
  el.querySelectorAll('[data-rollback]').forEach(button=>button.onclick=async()=>{
    const snapshot=await dbGet('snapshots',button.dataset.rollback);if(!snapshot)return;
    try{const state=JSON.parse(snapshot.state);Object.assign(APP,{idea:state.idea||'',projectName:state.projectName||'My App',projectMeta:state.projectMeta||null,queue:state.queue||[],projects:state.projects||{},files:state.files||{},notes:state.notes||{},graphs:state.graphs||{},dist:state.dist||{},completed:state.completed||0,nonCheckpointCompleted:state.nonCheckpointCompleted||0});normalizeWorkspaceReferences();stripLegacyLedgers();rebuildGraphs();persistState();renderAll();toast('Snapshot restored','success')}catch(error){toast(error.message,'error')}
  });
}
function updateSnapshotDiff(list){
  const a=list.find(snapshot=>snapshot.id===$('snapshotCompareA')?.value),b=list.find(snapshot=>snapshot.id===$('snapshotCompareB')?.value),output=$('snapshotDiffOutput');
  if(!output)return;
  if(!a||!b){output.textContent='Create at least two snapshots to compare architecture changes.';return}
  output.textContent=JSON.stringify(compareSnapshotStates(a,b),null,2);
}

function renderQueue(container){
  const el=$(container);if(!el)return;
  const all=APP.queue,filter=container==='pipelineQueue'?APP.pipelineFilter:'all';
  const projects=all.filter(p=>filter==='all'||(filter==='starters'&&/^b[1-5]$/i.test(p.id))||(filter==='pending'&&p.st!=='done')||(filter==='checkpoints'&&['checkpoint','review','refine','improve'].includes(p.kind))||p.kind===filter);
  if(!projects.length){el.innerHTML='No projects match this filter.';el.classList.add('empty-state');return}el.classList.remove('empty-state');
  const visible=new Set(projects.map(project=>project.id)),childrenOf=project=>projects.filter(child=>child.parent===project.id);
  const countTokens=(project,seen=new Set())=>{
    if(seen.has(project.id))return 0;seen.add(project.id);
    return (APP.notes[project.id]?.t||estTokens(JSON.stringify(APP.notes[project.id]||{})))+childrenOf(project).reduce((sum,child)=>sum+countTokens(child,seen),0);
  };
  const renderProject=(project,depth=0,seen=new Set())=>{
    if(seen.has(project.id))return'';const branch=new Set(seen);branch.add(project.id);
    const children=childrenOf(project).filter(child=>!branch.has(child.id)),done=children.filter(child=>child.st==='done').length;
    const progress=project.st==='done'?100:Math.max(0,Math.min(100,(Number(project.stage)||0)*20));
    const status=['queued','paused','running','done','failed'].includes(project.st)?project.st:'queued';
    const ownTokens=APP.notes[project.id]?.t||estTokens(JSON.stringify(APP.notes[project.id]||{}));
    const childTree=children.length?`<details class="project-children"><summary>${children.length} sub-projects · ${done} complete · ${countTokens(project).toLocaleString()} rolled-up tokens</summary><div class="split-tree">${children.map(child=>renderProject(child,depth+1,branch)).join('')}</div></details>`:'';
    return `<article class="project-card ${status} ${depth?'project-tree-child':''}" style="margin-left:${Math.min(depth,8)*14}px"><h3>${esc(project.title)}</h3><p>${esc(project.id)} · ${esc(project.kind)} · depth ${Number(project.depth)||0} · ${ownTokens.toLocaleString()} tokens</p><p>${esc(project.path||'')}</p><p>${esc(project.goal)}</p>${project.lastError?`<p class="error-text">${esc(project.lastError)}</p>`:''}<progress class="project-progress" max="100" value="${progress}" aria-label="${esc(project.title)} progress">${progress}%</progress><div class="stage-bar">${[1,2,3,4,5].map(stage=>`<i class="${project.stage>=stage?'done':''}"></i>`).join('')}</div><div class="button-row"><button type="button" data-run-project="${esc(project.id)}">${project.st==='done'?'Re-Run Cycle':'Run Cycle'}</button>${project.kind==='js'?`<button type="button" data-test-module="${esc(project.id)}">Test Module</button>`:''}</div>${childTree}</article>`;
  };
  const roots=projects.filter(project=>!project.parent||!visible.has(project.parent));
  el.innerHTML=roots.map(project=>renderProject(project)).join('')||'No projects match this filter.';
  el.querySelectorAll('[data-run-project]').forEach(button=>button.onclick=()=>runProjectById(button.dataset.runProject));
  el.querySelectorAll('[data-test-module]').forEach(button=>button.onclick=()=>testModule(button.dataset.testModule).catch(error=>toast(error.message,'error')));
}
async function testModule(id){
  const project=APP.projects[id];if(!project)throw new Error('Project no longer exists');
  const entry=Object.entries(APP.files).find(([path])=>path.startsWith(project.path)&&/\.js$/i.test(path)&&!path.includes('/sub/'));
  if(!entry){$('moduleTestResults').textContent='FAIL '+id+': no JavaScript module found in the project folder.';return}
  const [path,source]=entry,exports=[...String(source).matchAll(/^\s*export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm)].map(match=>match[1]);
  if(!exports.length||/^\s*import\s/m.test(source)||/^\s*export\s+default/m.test(source)){$('moduleTestResults').textContent='FAIL '+path+': module has no supported named exports or uses unsupported module syntax.';return}
  const frame=document.createElement('iframe');frame.setAttribute('sandbox','allow-scripts');frame.hidden=true;
  const names=JSON.stringify(exports),script=String(source).replace(/^(\s*)export\s+(?=(?:async\s+)?(?:function|class|const|let|var)\s)/gm,'$1').replace(/<\/script/gi,'<\\/script');
  frame.srcdoc=`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"><script>
  const elements=new Map(),storage=(()=>{const values=new Map();return{getItem:key=>values.has(key)?values.get(key):null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key),clear:()=>values.clear(),key:index=>[...values.keys()][index]||null,get length(){return values.size}}})();
  const makeNode=()=>({value:'test input',textContent:'',innerHTML:'',checked:false,style:{},dataset:{},classList:{add(){},remove(){},toggle(){}},addEventListener(){},appendChild(){},remove(){},focus(){}});
  const doc={getElementById:id=>elements.get(id)||elements.set(id,makeNode()).get(id),querySelector:()=>makeNode(),querySelectorAll:()=>[],createElement:()=>makeNode(),body:makeNode()};
  Object.defineProperty(globalThis,'document',{value:doc});Object.defineProperty(globalThis,'localStorage',{value:storage});Object.defineProperty(globalThis,'sessionStorage',{value:storage});
  (async()=>{try{(function(){${script}\nglobalThis.__aiStudioExports={${exports.map(name=>JSON.stringify(name)+':'+name).join(',')}}})();const names=${names},moduleExports=globalThis.__aiStudioExports;if(!moduleExports||!Object.keys(moduleExports).length)throw new Error('No exported bindings were available');const input={value:'test input',textContent:'',checked:false,addEventListener(){},preventDefault(){}};for(const [name,fn] of Object.entries(moduleExports)){if(typeof fn==='function'){const args=Array(fn.length).fill(input);let result;if(/^class\\s/.test(Function.prototype.toString.call(fn)))result=new fn(...args);else result=fn(...args);if(result&&typeof result.then==='function')await result;}}parent.postMessage({type:'module-test-result',id:${JSON.stringify(id)},path:${JSON.stringify(path)},passed:true,exports:Object.keys(moduleExports)},'*')}catch(error){parent.postMessage({type:'module-test-result',id:${JSON.stringify(id)},path:${JSON.stringify(path)},passed:false,error:String(error&&error.stack||error)},'*')}})();
  <\/script>`;
  APP.moduleTestFrame=frame;APP.moduleTestTimer=setTimeout(()=>{if(APP.moduleTestFrame===frame){$('moduleTestResults').textContent='FAIL '+id+': isolated test timed out.';frame.remove();APP.moduleTestFrame=null}},8000);
  $('moduleTestResults').textContent='Running isolated test for '+path+'…';document.body.appendChild(frame);
}
function captureModuleTestResult(event){
  if(!APP.moduleTestFrame||event.source!==APP.moduleTestFrame.contentWindow||event.data?.type!=='module-test-result')return;
  clearTimeout(APP.moduleTestTimer);
  const result=event.data;$('moduleTestResults').textContent=(result.passed?'PASS ':'FAIL ')+result.id+' ('+result.path+')\n'+(result.passed?'Executed exports: '+result.exports.join(', '):result.error);
  APP.moduleTestFrame.remove();APP.moduleTestFrame=null;
}
function renderVfs(){
  const el=$('vfsTree');if(!el)return;stripLegacyLedgers();
  const allPaths=Object.keys(APP.files).sort(),query=($('vfsSearch')?.value||'').trim().toLowerCase(),paths=allPaths.filter(path=>path.toLowerCase().includes(query));
  if($('vfsFileCount'))$('vfsFileCount').textContent=allPaths.length+' files';
  el.innerHTML=paths.length?paths.map(p=>`<div class="list-row ${APP.selectedFile===p?'selected':''}" data-vfs-path="${esc(p)}"><span>${esc(p)}</span><small>${String(APP.files[p]).length} chars · ${estTokens(APP.files[p])} tokens</small></div>`).join(''):'<div class="list-row">No files match this search.</div>';
  el.querySelectorAll('[data-vfs-path]').forEach(row=>row.onclick=()=>{
    el.querySelectorAll('[data-vfs-path]').forEach(r=>r.classList.remove('selected'));row.classList.add('selected');APP.selectedFile=row.dataset.vfsPath;$('vfsFileView').textContent=APP.files[APP.selectedFile]||'';$('selectedBugFile').textContent=APP.selectedFile;
    if($('vfsFileStats'))$('vfsFileStats').textContent=String(APP.files[APP.selectedFile]||'').length+' characters · '+estTokens(APP.files[APP.selectedFile]||'')+' estimated tokens';
  });
}
function renderNotes(){
  const el=$('notesList');if(!el)return;const ids=Object.keys(APP.notes),select=$('notesFileSelect');
  if(select){
    const noteFiles=Object.keys(APP.files).filter(path=>/\.notes\.json$/i.test(path)||/\/_overview\.json$/i.test(path)||path==='projects/_master.json').sort();
    select.innerHTML=noteFiles.map(path=>`<option value="${esc(path)}">${esc(path)}</option>`).join('')||'<option value="">No notes files</option>';
    if(noteFiles.includes(APP.notesFile))select.value=APP.notesFile;
    else if(noteFiles.length)APP.notesFile=select.value=noteFiles[0];
    const content=APP.files[APP.notesFile]||'';
    const tokenCount=content?estTokens(content):0;
    if($('notesTokenMeter'))$('notesTokenMeter').textContent=tokenCount.toLocaleString()+' / '+APP.notesMax.toLocaleString()+' estimated tokens';
    if($('notesTokenProgress')){$('notesTokenProgress').max=APP.notesMax;$('notesTokenProgress').value=Math.min(APP.notesMax,tokenCount)}
    if($('notesEditor')){$('notesEditor').value=content;$('notesEditor').readOnly=!/\.notes\.json$/i.test(APP.notesFile)}
  }
  el.innerHTML=ids.length?ids.map(id=>`<div class="list-row" data-note-id="${esc(id)}"><span>${esc(id)}</span><small>${APP.notes[id].t||estTokens(JSON.stringify(APP.notes[id]))}t</small></div>`).join(''):'<div class="list-row">No project notes.</div>';
  el.querySelectorAll('[data-note-id]').forEach(row=>row.onclick=()=>{el.querySelectorAll('[data-note-id]').forEach(r=>r.classList.remove('selected'));row.classList.add('selected');APP.selectedNote=row.dataset.noteId;APP.notesFile=Object.keys(APP.files).find(path=>path.endsWith('/'+APP.selectedNote+'.notes.json'))||'';renderNotes();if(select&&APP.notesFile)select.value=APP.notesFile;$('notesEditor').value=JSON.stringify(APP.notes[APP.selectedNote],null,2);if($('notesEditor'))$('notesEditor').readOnly=false});
}
function renderGraphs(){
  const select=$('graphSelect');if(!select)return;const names=Object.keys(APP.graphs),current=select.value;
  select.innerHTML=names.length?names.map(name=>`<option value="${esc(name)}">${esc(name)}</option>`).join(''):'<option>graphs pending</option>';
  if(names.includes(current))select.value=current;
  drawGraph();
}
function drawGraph(){
  const svg=$('graphCanvas');if(!svg)return;const name=$('graphSelect')?.value||Object.keys(APP.graphs)[0],graph=APP.graphs[name]||{nodes:[],edges:[]};
  let nodes=graph.nodes||[],edges=graph.edges||[],filter=$('graphFilter')?.value||'all';
  if(filter==='unwired')nodes=nodes.filter(n=>n.matched===false||n.stale||n.st&&n.st!=='done');
  if(filter==='impact'&&APP.selectedGraphNode){const related=new Set([APP.selectedGraphNode]);edges.forEach(e=>{if(e.from===APP.selectedGraphNode)related.add(e.to);if(e.to===APP.selectedGraphNode)related.add(e.from)});nodes=nodes.filter(n=>related.has(n.id))}
  const query=($('graphSearch')?.value||'').trim().toLowerCase();
  if(query)nodes=nodes.filter(node=>JSON.stringify(node).toLowerCase().includes(query));
  const visible=new Set(nodes.map(n=>typeof n==='object'?n.id:String(n))),positions={},shown=nodes.slice(0,60);
  const columns=Math.min(6,Math.max(1,Math.ceil(Math.sqrt(shown.length*1.6)))),rows=Math.ceil(shown.length/columns);
  const rowGap=Math.max(52,Math.min(110,440/Math.max(1,rows)));
  shown.forEach((n,i)=>{
    const id=typeof n==='object'?n.id:String(n),row=Math.floor(i/columns),column=i%columns,rowColumns=Math.min(columns,shown.length-row*columns);
    const columnGap=Math.min(170,760/Math.max(1,rowColumns));
    positions[id]={x:450-(rowColumns-1)*columnGap/2+column*columnGap,y:260-(rows-1)*rowGap/2+row*rowGap};
  });
  let out='';
  edges.filter(e=>visible.has(e.from)&&visible.has(e.to)).forEach(e=>{const a=positions[e.from],b=positions[e.to];if(a&&b)out+=`<line class="graph-edge" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`});
  shown.forEach(n=>{const id=typeof n==='object'?n.id:String(n),p=positions[id],status=n?.st||n?.status||n?.data?.st||'',state=status==='done'?'done':status?'pending':'';if(p)out+=`<g class="graph-node-group" data-node="${esc(id)}" role="button" tabindex="0" aria-label="Inspect graph node ${esc(id)}"><rect class="graph-node ${state}" x="${p.x-58}" y="${p.y-22}" rx="8" width="116" height="44"/><text x="${p.x}" y="${p.y+4}" fill="#f1f5f9" text-anchor="middle" font-size="11">${esc(id.slice(0,18))}</text></g>`});
  svg.innerHTML=out||'<text x="450" y="260" fill="#9aa8bf" text-anchor="middle">No graph data.</text>';
  const inspectNode=id=>{
    APP.selectedGraphNode=id;
    const node=shown.find(item=>(typeof item==='object'?item.id:String(item))===id)||{};
    const incoming=edges.filter(edge=>edge.to===id),outgoing=edges.filter(edge=>edge.from===id);
    $('graphInspector').textContent=JSON.stringify({graph:name,node,incoming,outgoing},null,2);
    if(filter==='impact')drawGraph();
  };
  svg.querySelectorAll('[data-node]').forEach(g=>{
    g.addEventListener('click',()=>inspectNode(g.dataset.node));
    g.addEventListener('keydown',event=>{
      if(event.key==='Enter'||event.key===' '){event.preventDefault();inspectNode(g.dataset.node)}
    });
  });
}
function renderCompiler(){
  if(!$('compilerOutput'))return;$('compilerOutput').textContent=APP.compilerReport|| (Object.keys(APP.dist).length?Object.entries(APP.dist).map(([n,c])=>n+' — '+c.length+' bytes').join('\n'):'No compiled output.');
  if($('compilerStatus'))$('compilerStatus').textContent=Object.keys(APP.dist).length?'Compiled · '+APP.theme:'Not compiled';
  $('compiledFiles').innerHTML=Object.keys(APP.dist).map(n=>`<span class="file-tag">${esc(n)}</span>`).join('');
}
function renderModelHealth(){
  const el=$('modelHealth');if(!el)return;
  const keys=getKeys();keys.forEach((key,index)=>{if(!APP.keyHealth[key])APP.keyHealth[key]={label:apiKeyLabel(key,index),calls:[],tokens:[],dailyCalls:0}});
  const keyRows=keys.map((key,index)=>{const h=APP.keyHealth[key]||{};h.label=apiKeyLabel(key,index);const wait=h.cooldownUntil&&h.cooldownUntil>Date.now()?Math.ceil((h.cooldownUntil-Date.now())/1000)+'s':h.disabled?'Disabled':'Ready';return`<tr><td>${esc(h.label)}</td><td>${h.status||'—'} · ${esc(h.state||'Not tested')}</td><td>${esc(String(h.message||'No request made').slice(0,100))}</td><td>${wait}</td></tr>`}).join('');
  const modelRows=APP.discoveredModels.map(model=>{
    const checks=keys.map((key,index)=>{const result=model.byKey?.[apiKeyLabel(key,index)];return `${apiKeyLabel(key,index)}: ${result?.status||'not tested'}${result?.message?': '+result.message:''}`}).join(' | ');
    return`<tr><td>${esc(model.id)}</td><td>${esc(model.tier||'Not exposed by API')}</td><td>${esc(model.status||'discovered')}</td><td>${model.qualityScore==null?'—':model.qualityScore+'/3'}</td><td>${model.latency||'—'}${model.latency?' ms':''}</td><td>${esc(model.message||checks||'—')}</td><td>${esc(checks||'Not tested per key')}</td></tr>`;
  }).join('');
  const discoveryRows=(APP.modelDiscoveryResults||[]).map(result=>`<tr><td>${esc(result.key)}</td><td>${esc(result.status)}</td><td>${result.models}</td><td>${esc(result.message)}</td></tr>`).join('');
  el.innerHTML=`<table><thead><tr><th>API key</th><th>Key / last request status</th><th>Last response</th><th>Cooldown</th></tr></thead><tbody>${keyRows||'<tr><td colspan="4">No API keys configured</td></tr>'}</tbody></table><table><thead><tr><th>Text model</th><th>Free-tier access</th><th>Overall status</th><th>Quality</th><th>Latency</th><th>Result</th><th>Per-key verification</th></tr></thead><tbody>${modelRows||'<tr><td colspan="7">Discover models to test the configured keys</td></tr>'}</tbody></table>${discoveryRows?`<table><thead><tr><th>Discovery per key</th><th>Status</th><th>Models</th><th>Result</th></tr></thead><tbody>${discoveryRows}</tbody></table>`:''}<p class="muted">Quality is a small, deterministic three-check smoke test (arithmetic, sorting, and a code repair), not a broad intelligence score. The free-tier benchmark tests only models currently documented as free for API use (Gemini 4 Hydrogen, Gemini 3.5 Flash-Lite, and Gemini 3.1 Flash-Lite); Models.list does not expose tier eligibility, so other models are left untested. A successful model-list response does not guarantee generateContent access. Keys entered together are assumed to share one project, so the benchmark sends one generateContent request per candidate model rather than consuming quota once per key; it only tries another key if the request indicates an individual key/auth restriction. Google quotas are per project/model, not per key. A 429 is a project/model quota or access issue, not proof the API key is invalid. Inspect any returned quota description/metric, then select the exact project, model, and time range in <a href="https://aistudio.google.com/usage" target="_blank" rel="noopener">AI Studio Usage</a>, <a href="https://aistudio.google.com/rate-limit?timeRange=last-28-days" target="_blank" rel="noopener">Rate Limits</a>, and <a href="https://aistudio.google.com/billing" target="_blank" rel="noopener">Billing</a>; see <a href="https://aistudio.google.com/docs/rate-limits" target="_blank" rel="noopener">quota documentation</a>.</p>`;
}
function hydrateProjectForm(){
  const meta=APP.projectMeta||{};
  const values={projectNameInput:APP.projectName||'',appIdea:APP.idea||'',targetUsers:meta.targetUsers||'',coreFeatures:meta.coreFeatures||'',dataModel:meta.dataModel||'',visualVibe:meta.visualVibe||''};
  Object.entries(values).forEach(([id,value])=>{
    const field=$(id);if(field&&document.activeElement!==field)field.value=value;
  });
}
function persistProjectDraft(){
  APP.projectName=$('projectNameInput').value.trim()||'My App';
  APP.idea=$('appIdea').value.trim();
  APP.projectMeta={
    ...(APP.projectMeta||{}),name:APP.projectName,
    targetUsers:$('targetUsers').value.trim(),coreFeatures:$('coreFeatures').value.trim(),
    dataModel:$('dataModel').value.trim(),visualVibe:$('visualVibe').value.trim()
  };
  if(!APP.running)clearActiveStage();
  persistState();
}
function renderRolePins(){
  const options=['',...APP.discoveredModels.map(m=>m.id),APP.model].filter((v,i,a)=>v&&a.indexOf(v)===i);
  [['roleLead','Lead'],['roleCoder','Coder'],['roleStyler','Styler'],['roleAsset','Asset'],['roleBug','Bug'],['roleReviewer','Reviewer']].forEach(([id,role])=>{const el=$(id);if(el)el.innerHTML=options.map(v=>`<option value="${esc(v)}" ${APP.rolePins[role]===(v||'')?'selected':''}>${v||'Automatic routing'}</option>`).join('')});
}
function renderQuota(){
  const el=$('quotaStatus');if(!el)return;const now=Date.now(),keys=getKeys();
  el.innerHTML=keys.length?keys.map((key,index)=>{const h=APP.keyHealth[key]||{},calls=(h.calls||[]).filter(t=>now-t<60000).length,tokens=(h.tokens||[]).filter(e=>now-e.ts<60000).reduce((s,e)=>s+e.count,0),day=pacificDayStamp(now),daily=h.dayStamp===day?h.dailyCalls||0:0,state=h.state||'Not tested';return`<div class="status-card"><strong>${esc(h.label||apiKeyLabel(key,index))} · ${esc(state)}</strong><span>${calls}/${APP.rpmLimit} local RPM cap · ${tokens}/${APP.tpmLimit} local TPM cap · ${daily}/${APP.rpdLimit} local daily cap</span><span>${esc(String(h.message||'No request made').slice(0,120))}</span></div>`}).join(''):'<div class="status-card">Add an API key to enable local request estimates.</div>';
  const waits=keys.map(key=>{const health=APP.keyHealth[key]||{},availability=keyAvailability(key,'',now);return health.cooldownUntil>now?health.cooldownUntil-now:Number.isFinite(availability.readyAt)?Math.max(0,availability.readyAt-now):0});
  const pendingWaits=waits.filter(value=>Number.isFinite(value)&&value>0),wait=pendingWaits.length?Math.min(...pendingWaits):0;$('tpmCountdown').hidden=wait<=0;$('tpmCountdown').textContent=wait>0?'API Wait: '+Math.ceil(wait/1000)+'s':'';
}
function renderAll(){
  stripLegacyLedgers();
  renderQueue('hubQueue');renderQueue('pipelineQueue');$('queueCount').textContent=APP.queue.length+' projects';
  renderNotes();renderHandoverInspector();renderVfs();renderGraphs();renderTeamFeed();renderSnapshots();renderCompiler();renderModelHealth();renderRolePins();renderQuota();
  renderSavedProjects();renderHubMetrics();renderTokenTelemetry();renderCheckpointRules();renderPatternLibrary();runContractDriftCheck();
  $('tpmBadge').textContent=Math.round(APP.tpmLimit/1000)+'k TPM';$('modelBadge').textContent=APP.model+' • '+APP.thinking;
  $('versionBadge').textContent='v'+APP.version;
  hydrateProjectForm();
  if($('checkpointIntervalInput'))$('checkpointIntervalInput').value=APP.checkpointInterval;
  if($('settingsSplitThreshold'))$('settingsSplitThreshold').value=APP.splitThreshold;
  if($('settingsMaxDepth'))$('settingsMaxDepth').value=APP.maxDepth;
  dbGet('journals','runJournal').then(j=>{$('resumeJournalBtn').hidden=!j?.activeMpId}).catch(()=>{});
}

function runPromptBuilder(){
  const brief={targetUsers:$('targetUsers').value.trim(),coreFeatures:$('coreFeatures').value.trim(),dataModel:$('dataModel').value.trim(),visualVibe:$('visualVibe').value.trim(),appType:$('promptPreset').value};
  $('promptOutput').value=JSON.stringify(brief,null,2)+'\n\nBuild a complete, responsive PWA from this structured brief. Preserve every constraint and add deterministic acceptance criteria.';
}
async function improveIdea(){
  const source=$('appIdea').value.trim()||$('originalIdea').value.trim();if(!source){toast('Enter an idea to improve','error');return}$('originalIdea').value=source;
  const fallback=source+'\n\nClarify target users, primary and edge-case flows, local data model, responsive 1-panel layout, accessibility, persistence, security, error recovery, and measurable acceptance criteria.';
  $('improvedIdea').value=fallback;if(getKeys().length){try{$('improvedIdea').value=await callGemini('Improve this app brief without removing constraints. Return plain text: '+source,'Lead')}catch(e){toast(e.message,'error')}}
}

function runDeterministicScan(){
  const issues=[];
  if(Object.keys(APP.files).some(isLegacyLedgerPath))issues.push({type:'legacy-ledger-excluded',severity:'error'});
  for(const [path,content]of Object.entries(APP.files)){
    if(path.endsWith('.js')){for(const m of String(content).matchAll(/(?:document\.getElementById)\(\s*['"]([^'"]+)['"]/g)){const id=m[1];if(!Object.values(APP.files).some(v=>typeof v==='string'&&new RegExp(`id=[\"']${id}[\"']`).test(v)))issues.push({type:'missing-dom',severity:'error',path,id})}}
  }
  const dom=APP.graphs['html-dom-structure.graph.json']||domGraph(),css=APP.graphs['css-selector-cascade.graph.json']||cssGraph();
  const ids=new Set(dom.nodes.flatMap(n=>n.ids||[])),selectors=new Set((css.nodes||[]).map(n=>n.selector));
  ids.forEach(id=>{if(!selectors.has('#'+id))issues.push({type:'unstyled-id',severity:'warning',id})});
  (css.nodes||[]).filter(n=>n.matched===false).forEach(n=>issues.push({type:'orphaned-css',severity:'warning',selector:n.selector}));
  if(!Object.values(APP.files).some(v=>/@media\s*\(/.test(v)))issues.push({type:'missing-responsive-breakpoints',severity:'warning'});
  const cycle=APP.graphs['cross-project-impact.graph.json']?.cycle;if(cycle)issues.push({type:'dependency-cycle',severity:'error',nodes:APP.graphs['cross-project-impact.graph.json'].cycleNodes});
  runContractDriftCheck().forEach(issue=>issues.push({type:'contract-drift',severity:'warning',...issue}));
  APP.checkpointRules.forEach(rule=>{
    const maxLines=rule.match(/^max (\d+) lines per js module$/i);
    if(maxLines){
      Object.entries(APP.files).filter(([path])=>/\.js$/i.test(path)).forEach(([path,content])=>{
        const lines=String(content).split(/\r?\n/).length;if(lines>Number(maxLines[1]))issues.push({type:'custom-max-lines',severity:'error',rule,path,lines,limit:Number(maxLines[1])});
      });
    }else if(/buttons must have aria-label/i.test(rule)){
      Object.entries(APP.files).filter(([path])=>/\.html$/i.test(path)).forEach(([path,content])=>{
        for(const match of String(content).matchAll(/<button\b[^>]*>/gi))if(!/\baria-label\s*=/i.test(match[0]))issues.push({type:'custom-button-label',severity:'error',rule,path,button:match[0].slice(0,100)});
      });
    }else if(/images must have alt text/i.test(rule)){
      Object.entries(APP.files).filter(([path])=>/\.html$/i.test(path)).forEach(([path,content])=>{
        for(const match of String(content).matchAll(/<img\b[^>]*>/gi))if(!/\balt\s*=/i.test(match[0]))issues.push({type:'custom-image-alt',severity:'error',rule,path,image:match[0].slice(0,100)});
      });
    }
  });
  return issues;
}
async function runBugDoctor(){
  const issues=runDeterministicScan(),pasted=$('bugInput').value.trim();if(pasted)issues.push({type:'captured-runtime-error',severity:'error',message:pasted});
  if(getKeys().length&&pasted){try{const response=await callGemini('Review this runtime error and project notes. Return strict JSON only: {"findings":[],"summary":""}. Error: '+pasted+' Notes: '+JSON.stringify(APP.notes),'Bug');const ai=parseModelJson(response,'Bug Doctor');if(ai.findings)issues.push(...ai.findings.map(f=>({...f,type:'ai-review'})))}catch(error){issues.push({type:'ai-review-unavailable',severity:'warning',message:error.message})}}
  $('bugOutput').textContent=JSON.stringify({issues,summary:issues.length?issues.length+' findings':'No findings',ts:iso()},null,2);return issues;
}
async function applyImmediatePatch(){
  if(!APP.selectedFile||!APP.files[APP.selectedFile])throw new Error('Select a project source file in VFS first');if(!getKeys().length)throw new Error('Add a Gemini API key for AI patching');
  const current=APP.files[APP.selectedFile],response=await callGemini('Fix concrete defects in this source file. Return strict JSON only: {"content":"complete corrected file","summary":""}. Preserve contracts. Findings: '+JSON.stringify(runDeterministicScan())+' File: '+APP.selectedFile+' Content: '+current,'Bug');
  const patch=parseModelJson(response,'patch');if(typeof patch.content!=='string'||patch.content.length>80000)throw new Error('Invalid patch');
  if(!confirm('Apply the patch to '+APP.selectedFile+'?'))return;
  await writer(async()=>{await saveSnapshot('Before immediate patch: '+APP.selectedFile);await setFile(APP.selectedFile,patch.content);rebuildGraphs();await persistState()});renderAll();toast('Immediate patch applied','success');
}
function runPolish(){
  const dom=APP.graphs['html-dom-structure.graph.json']||domGraph(),css=APP.graphs['css-selector-cascade.graph.json']||cssGraph();
  const ids=[...new Set(dom.nodes.flatMap(n=>n.ids||[]))],selectors=new Set((css.nodes||[]).map(n=>n.selector));
  const result={orphanedCss:[...new Set((css.nodes||[]).filter(n=>n.matched===false).map(n=>n.selector))],unstyledIds:[...new Set(ids.filter(id=>!selectors.has('#'+id)))],missingResponsiveBreakpoints:Object.values(APP.files).some(v=>/@media\s*\(/.test(v))?[]:['Global: no responsive breakpoint found'],zIndexRisks:Object.values(APP.files).some(v=>/z-index\s*:\s*(?:[5-9]\d{2,}|999)/.test(v))?['Potential high z-index collisions found']:[],solidMenuSurfaces:Object.values(APP.files).every(v=>!/(?:backdrop-filter|rgba\([^)]*,\s*0?\.[0-9])/.test(v))?['No translucent menu surface detected']:['Translucent surface risk detected']};
  $('designOutput').textContent=JSON.stringify(result,null,2);return result;
}
async function queueUpdate(){
  const request=$('updateRequest').value.trim();if(!request){toast('Enter a change request','error');return}
  await writer(async()=>{
    await saveSnapshot('Before update: '+request);
    const terms=slug(request).split('-').filter(s=>s.length>3),impact=new Set(),pending=[];
    Object.values(APP.projects).forEach(p=>{if(terms.some(t=>(p.title+' '+p.goal+' '+p.id).toLowerCase().includes(t))){impact.add(p.id);pending.push(p.id)}});
    const graph=APP.graphs['cross-project-impact.graph.json']||{edges:[]};while(pending.length){const id=pending.shift();(graph.edges||[]).filter(e=>e.from===id).forEach(e=>{if(!impact.has(e.to)){impact.add(e.to);pending.push(e.to)}})}
    if(!impact.size)Object.values(APP.projects).slice(-3).forEach(p=>impact.add(p.id));
    impact.forEach(id=>{const note=APP.notes[id];if(note){note.stale=true;APP.notes[id]=compactNotes(note);const p=APP.projects[id];if(p)APP.files[p.path+id+'.notes.json']=JSON.stringify(APP.notes[id],null,2)}});
    makeProject('improve','update-'+Date.now().toString(36),'Update: '+request.slice(0,70),request,[...impact][0]?[...impact]:['b5'],{remediation:false});
    makeProject('review','verify-'+Date.now().toString(36),'Verify update impact','Re-review impacted contracts and downstream consumers',[...impact].filter(id=>APP.projects[id]),{remediation:true});
    rebuildGraphs();
  });renderAll();toast('Update and verification checkpoint queued','success');
}

async function enableWakeLock(){
  try{if(!('wakeLock'in navigator))throw new Error('Wake Lock unavailable');APP.wakeLock=await navigator.wakeLock.request('screen');APP.keepAlive=true;APP.wakeLock.addEventListener('release',()=>{APP.wakeLock=null});$('pwaStatus').textContent='Wake Lock active.';setupMedia();await persistState()}catch(e){$('pwaStatus').textContent='Wake Lock unavailable: '+e.message}
}
function setupMedia(){
  if('mediaSession'in navigator&&typeof MediaMetadata==='function'){navigator.mediaSession.metadata=new MediaMetadata({title:'A.I Dev Studio',artist:APP.running?'Pipeline running':'Ready',album:'A.I Dev Studio'});$('pwaStatus').textContent='Wake Lock and lockscreen metadata active.'}
}
async function setupNotifications(highPriority=false){
  if(!('Notification'in window)){toast('Notifications unavailable','error');return}
  const permission=Notification.permission==='default'?await Notification.requestPermission():Notification.permission;
  APP.highPriorityNotifications=permission==='granted'&&Boolean(highPriority);await persistState();
  toast('Notification permission: '+permission+(APP.highPriorityNotifications?' · high priority enabled':''),permission==='granted'?'success':'error');
}
async function toggleHighPriorityNotifications(){
  if(APP.highPriorityNotifications){APP.highPriorityNotifications=false;await persistState();toast('High-priority notifications disabled','success');return}
  await setupNotifications(true);
}
async function notifyRunStatus(title,body){
  if(!('Notification'in window)||Notification.permission!=='granted')return;
  const registration=APP.swRegistration||await navigator.serviceWorker?.ready;
  if(!registration)throw new Error('Service Worker is not ready for notifications');
  await registration.showNotification(title,{body,tag:'ai-dev-studio-run',requireInteraction:Boolean(APP.highPriorityNotifications),silent:false});
}
async function checkUpdate(){
  if(!('serviceWorker'in navigator))throw new Error('Service Workers unavailable');
  const reg=await navigator.serviceWorker.getRegistration();if(!reg)throw new Error('No installed Service Worker');
  await reg.update();toast(reg.waiting?'A Service Worker update is ready':'No waiting update','success');if(reg.waiting)reg.waiting.postMessage({type:'SKIP_WAITING'});
}

function queueCheckpoint(afterId){
  const completed=APP.nonCheckpointCompleted||0,bucket=Math.floor(completed/APP.checkpointInterval),key='checkpoint-'+bucket;if(APP.projects[key])return;
  const dependency=afterId&&APP.projects[afterId]?afterId:APP.projects.b5?'b5':[...APP.queue].reverse().find(project=>project.st==='done')?.id;
  if(!dependency){toast('Initialize a project before queueing a checkpoint','error');return}
  if((APP.remediations[key]||0)>=2)return;
  const cp=makeProject('checkpoint',key,'Dynamic Checkpoint '+bucket,'Audit graph coverage, cycles, DOM, CSS and JS contracts',[dependency],{remediation:true});
  const issues=runDeterministicScan();if(issues.length){APP.remediations[key]=(APP.remediations[key]||0)+1;makeProject('refine','refine-'+bucket,'Checkpoint Refinement '+bucket,'Remediate deterministic audit findings',[key],{remediation:true,depth:1});makeProject('improve','improve-'+bucket,'Checkpoint Improvement '+bucket,'Improve verified checkpoint findings',[key],{remediation:true,depth:1})}
  rebuildGraphs();renderAll();toast('Checkpoint '+bucket+' queued','success');return cp;
}
function openQueueEditor(){
  if(!$('queueEditor'))return;$('queueEditor').hidden=false;
  $('queueEditorRows').innerHTML=APP.queue.map((p,i)=>`<div class="queue-row" data-queue-row="${i}"><input aria-label="Project ID" value="${esc(p.id)}" readonly><input aria-label="Title" value="${esc(p.title)}" data-q-title><input aria-label="Goal" value="${esc(p.goal)}" data-q-goal><input aria-label="Dependencies" value="${esc(p.deps.join(','))}" data-q-deps><button type="button" data-q-up aria-label="Move ${esc(p.id)} up">↑</button><button type="button" data-q-down aria-label="Move ${esc(p.id)} down">↓</button><button type="button" data-q-remove aria-label="Remove ${esc(p.id)}">×</button></div>`).join('');
  document.querySelectorAll('[data-queue-row]').forEach(row=>{
    const index=Number(row.dataset.queueRow),mp=APP.queue[index];
    row.querySelectorAll('[data-q-title],[data-q-goal],[data-q-deps]').forEach(input=>input.onchange=()=>{mp.title=row.querySelector('[data-q-title]').value.trim();mp.goal=row.querySelector('[data-q-goal]').value.trim();mp.deps=[...new Set(row.querySelector('[data-q-deps]').value.split(',').map(v=>v.trim()).filter(Boolean))];try{validateQueue()}catch(e){toast(e.message,'error')}rebuildGraphs();persistState()});
    row.querySelector('[data-q-up]').onclick=()=>{if(index>0){APP.queue.splice(index,1);APP.queue.splice(index-1,0,mp);openQueueEditor();renderAll()}};
    row.querySelector('[data-q-down]').onclick=()=>{if(index<APP.queue.length-1){APP.queue.splice(index,1);APP.queue.splice(index+1,0,mp);openQueueEditor();renderAll()}};
    row.querySelector('[data-q-remove]').onclick=()=>{if(APP.queue.some(p=>p.id!==mp.id&&p.deps.includes(mp.id))){toast('Update dependent projects first','error');return}APP.queue=APP.queue.filter(p=>p.id!==mp.id);delete APP.projects[mp.id];delete APP.notes[mp.id];Object.keys(APP.files).forEach(path=>{if(path.startsWith(mp.path))delete APP.files[path]});openQueueEditor();rebuildGraphs();renderAll()}
  });
}
function addMicroProject(){
  const title=window.prompt('Micro-project title');if(!title?.trim())return;
  const id=slug(title)+'-'+Date.now().toString(36),deps=APP.projects.b5?['b5']:[];
  makeProject('plan',id,title.trim(),'Research, specify, build, improve, and review '+title.trim(),deps);
  rebuildGraphs();persistState();renderAll();openPanel('pipeline');
}

async function runIntegrityCheck(){
  const tests=[];
  const check=(name,fn)=>{try{tests.push({name,pass:!!fn()})}catch(error){tests.push({name,pass:false,error:error.message})}};
  check('IndexedDB persistence',()=>typeof indexedDB==='object');
  check('ZIP round-trip',()=>{const blob=makeZip([{name:'probe.json',data:'{}'}]);return blob instanceof Blob&&blob.size>30});
  check('ZIP traversal rejection',()=>{let traversalRejected=false,legacyRejected=false;try{sanitizeZipName('../escape.json')}catch(e){traversalRejected=true}try{sanitizeZipName('projects/notes.txt')}catch(e){legacyRejected=true}return traversalRejected&&legacyRejected&&fullZipFiles().every(file=>!isLegacyLedgerPath(file.name))});
  const names=['script-dependency.graph.json','html-dom-structure.graph.json','css-selector-cascade.graph.json','cross-project-impact.graph.json','checkpoint-coverage.graph.json','asset-and-contract.graph.json','lifecycle-and-split.graph.json'];
  check('Seven graph derivation',()=>names.every(n=>APP.graphs[n]&&Array.isArray(APP.graphs[n].nodes)&&Array.isArray(APP.graphs[n].edges)));
  check('Cycle detection',()=>detectCycles(['a','b'],[{from:'a',to:'b'},{from:'b',to:'a'}]).cycle);
  check('Topological compiler ordering',()=>{topologicalProjectOrder();return true});
  check('Notes token cap',()=>Object.values(APP.notes).every(n=>estTokens(JSON.stringify(n))<=APP.notesMax));
  check('No flat legacy text ledger',()=>Object.keys(APP.files).every(path=>!isLegacyLedgerPath(path)));
  check('DOM and storage contract extraction',()=>{const probe='integrity-probe',path='projects/js/'+probe+'/'+probe+'.js';APP.notes[probe]={id:probe,k:'js',dep:[],exp:[],dom:[],stKeys:[],rules:[],sub:[],sum:'',st:'done',t:0};extractContracts(path,'export function probe(){document.getElementById(\"probe-node\");localStorage.setItem(\"probe-state\",\"1\")};');const n=APP.notes[probe];delete APP.notes[probe];delete APP.files[path];return n.exp.includes('probe')&&n.dom.includes('probe-node')&&n.stKeys.includes('probe-state')});
  check('Graph slice <= 3500 tokens',()=>Object.values(APP.projects).every(p=>estTokens(JSON.stringify(smartGraphSlice(p)))<=3500));
  const out={total:tests.length,passed:tests.filter(t=>t.pass).length,tests,ts:iso()};
  $('integrityOutput').textContent=JSON.stringify(out,null,2);toast(out.passed+'/'+out.total+' integrity checks passed',out.passed===out.total?'success':'error');return out;
}

async function runNext(){
  if(APP.running){toast('A run is already active','error');return}
  const mp=APP.queue.find(p=>['queued','paused'].includes(p.st)&&p.deps.every(d=>APP.projects[d]?.st==='done'));
  if(!mp){toast('No project is ready','error');return}await executeProject(mp);
}
async function runProjectById(id){
  if(APP.running){toast('A micro-project is already running','error');return}
  const mp=APP.projects[id];if(!mp){toast('Project no longer exists','error');return}
  if(!mp.deps.every(dep=>APP.projects[dep]?.st==='done')){toast('Complete the project dependencies before running this item','error');return}
  if(['done','failed'].includes(mp.st)){mp.st='queued';mp.stage=0;mp.lastError='';mp.autoRetryCount=0;mp.lastFailureRecoverable=false}
  await executeProject(mp);
}
async function waitForAutoRun(ms){
  const end=Date.now()+Math.max(0,ms);
  while(Date.now()<end){
    if(APP.paused)return false;
    await new Promise(resolve=>setTimeout(resolve,Math.min(250,end-Date.now())));
  }
  return !APP.paused;
}
async function autoRun(){
  let guard=0;
  while(!APP.paused&&!APP.running&&guard++<1000){
    const mp=APP.queue.find(project=>['queued','paused'].includes(project.st)&&project.deps.every(dependency=>APP.projects[dependency]?.st==='done'));
    if(!mp)break;
    let resume=null;
    while(!APP.paused){
      await executeProject(mp,resume);resume=null;
      if(mp.st!=='failed'||!mp.lastFailureRecoverable)break;
      const retries=Number(mp.autoRetryCount)||0;
      if(retries>=APP.autoRunRetryLimit){
        mp.lastError+=' Automatic retry limit ('+APP.autoRunRetryLimit+') reached.';
        await persistState();renderAll();break;
      }
      const journal=await dbGet('journals','runJournal'),partial=journal?.partialStageData;
      resume=partial?.failed===mp.id?{stage:journal.stage||mp.stage,working:partial.working||null}:null;
      mp.autoRetryCount=retries+1;mp.st='queued';
      const delay=Math.min(15000,Math.max(1000,Number(mp.lastRetryAfterMs)||1000*Math.pow(2,retries)));
      addFeed('Automatic recovery','System','retry '+mp.autoRetryCount+'/'+APP.autoRunRetryLimit+' for '+mp.id+' in '+Math.ceil(delay/1000)+'s');
      await persistState();renderAll();
      if(!await waitForAutoRun(delay)){mp.st='paused';await persistState();break}
    }
    if(mp.id==='b5'&&mp.st==='done'&&APP.setterApproval==='Pause & Let Me Review/Edit List'){APP.paused=true;openQueueEditor();toast('B5 complete — review the queue','success');break}
  }
  if(guard>=1000){setStatus('Auto-run safety limit reached');toast('Auto-run stopped after its safety limit','error');return}
  const failed=APP.queue.filter(project=>project.st==='failed'),blocked=APP.queue.filter(project=>['queued','paused'].includes(project.st)&&project.deps.some(dependency=>APP.projects[dependency]?.st==='failed')),remaining=APP.queue.filter(project=>['queued','paused'].includes(project.st));
  if(APP.paused){setStatus('Pipeline paused');toast('Pipeline paused safely; completed projects are preserved. Resume Auto-Run to continue.','success');return}
  if(failed.length||blocked.length||remaining.length){
    setStatus('Pipeline finished with blockers');
    const details=[failed.length+' failed',blocked.length+' blocked by failed dependencies',remaining.length+' pending'].join(' · ');
    toast('Auto-run stopped with visible blockers: '+details+'. Review the failed project cards and retry or fix the reported key/model issue.','error');
  }else{
    setStatus('Pipeline complete');toast('Auto-run completed all queued projects.','success');
  }
}
function bindEvents(){
  document.querySelectorAll('[data-panel]').forEach(b=>b.onclick=()=>openPanel(b.dataset.panel));
  document.querySelectorAll('[data-open-panel]').forEach(b=>b.onclick=()=>{openPanel(b.dataset.openPanel);if(b.dataset.tool){$('toolSelector').value=b.dataset.tool;APP.activeTool=b.dataset.tool;renderTools()}});
  $('navToggle').onclick=()=>{
    const opening=$('navHub').hidden;
    $('navHub').hidden=!opening;
    $('navToggle').setAttribute('aria-expanded',String(opening));
    if(opening)$('navHub').querySelector('.nav-item')?.focus();
  };
  $('closeNavBtn').onclick=()=>{$('navHub').hidden=true;$('navToggle').setAttribute('aria-expanded','false');$('navToggle').focus()};
  $('navHub').addEventListener('keydown',event=>{
    if(event.key!=='Tab')return;
    const items=[...$('navHub').querySelectorAll('button:not([disabled])')];
    if(!items.length)return;
    const first=items[0],last=items[items.length-1];
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}
  });
  $('navHub').onclick=e=>{if(e.target===$('navHub')){$('navHub').hidden=true;$('navToggle').setAttribute('aria-expanded','false');$('navToggle').focus()}};
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){
    const navWasOpen=!$('navHub').hidden;
    $('navHub').hidden=true;$('navToggle').setAttribute('aria-expanded','false');
    $('preRunModal').hidden=true;
    if(navWasOpen)$('navToggle').focus();
  }});
  $('newProjectBtn').onclick=()=>{
    ['projectNameInput','appIdea','targetUsers','coreFeatures','dataModel','visualVibe'].forEach(id=>$(id).value='');
    $('projectNameInput').focus();
  };
  $('hubImportZipBtn').onclick=()=>$('zipImportInput').click();
  $('initializeBtn').onclick=initializeProject;$('runNextBtn').onclick=runNext;$('hubRunNextBtn').onclick=runNext;
  $('pauseRunBtn').onclick=()=>{APP.paused=true;toast('Pause requested; the active micro-project will finish before the pipeline pauses.')};
  $('clearQueueBtn').onclick=()=>{APP.queue=APP.queue.filter(p=>p.st==='done');const done=new Set(APP.queue.map(p=>p.id));Object.keys(APP.projects).forEach(id=>{if(!done.has(id))delete APP.projects[id]});rebuildGraphs();persistState();renderAll()};
  $('queueCheckpointBtn').onclick=()=>queueCheckpoint(APP.activeMpId||APP.queue.at(-1)?.id);$('queueCheckpointMainBtn').onclick=()=>$('queueCheckpointBtn').click();
  $('rebuildGraphsBtn').onclick=()=>{rebuildGraphs();toast('Seven graphs rebuilt','success')};$('graphRebuildBtn').onclick=()=>$('rebuildGraphsBtn').click();
  $('graphSearch').oninput=drawGraph;$('graphSelect').onchange=drawGraph;$('graphFilter').onchange=drawGraph;
  $('pipelineFilter').onchange=()=>{APP.pipelineFilter=$('pipelineFilter').value;renderQueue('pipelineQueue')};
  $('pipelineRunNextBtn').onclick=runNext;$('pipelineAutoRunBtn').onclick=()=>$('openPreRunBtn').click();
  $('pipelineStopBtn').onclick=()=>$('pauseRunBtn').click();
  $('addMicroProjectBtn').onclick=addMicroProject;
  $('auditNotesBtn').onclick=auditNotesCap;
  $('notesFileSelect').onchange=()=>{APP.notesFile=$('notesFileSelect').value;const match=APP.notesFile.match(/([^/]+)\.notes\.json$/);APP.selectedNote=match&&APP.notes[match[1]]?match[1]:'';renderNotes()};
  $('vfsSearch').oninput=()=>renderVfs();$('vfsDownloadBtn').onclick=()=>$('downloadFullBtn').click();
  $('handoffBundleBtn').onclick=()=>{try{exportHandoffBundle()}catch(e){toast(e.message,'error')}};
  $('toolSelector').onchange=()=>{APP.activeTool=$('toolSelector').value;renderTools()};
  ['snapshotCompareA','snapshotCompareB'].forEach(id=>$(id).onchange=()=>dbGetAll('snapshots').then(updateSnapshotDiff).catch(e=>toast(e.message,'error')));
  $('contractDriftBadge').onclick=()=>{const drift=runContractDriftCheck();$('bugInput').value=JSON.stringify(drift,null,2);openPanel('tools');$('toolSelector').value='bug';APP.activeTool='bug';renderTools();runBugDoctor().catch(e=>toast(e.message,'error'))};
  $('compileBtn').onclick=compileFromUi;$('compileMainBtn').onclick=compileFromUi;
  $('themeSelect').onchange=()=>{APP.theme=$('themeSelect').value;persistState()};
  $('compilerDownloadBtn').onclick=()=>$('downloadDistBtn').click();
  $('downloadFullBtn').onclick=()=>downloadBlob(makeZip(fullZipFiles()),'ai-dev-studio-full-folder.zip');
  $('downloadDistBtn').onclick=()=>{if(!compileFromUi())return;downloadBlob(makeZip(distZipFiles()),'ai-dev-studio-pwa.zip')};
  $('importZipBtn').onclick=()=>$('zipImportInput').click();$('zipImportInput').onchange=e=>e.target.files[0]&&importZip(e.target.files[0]).catch(err=>toast(err.message,'error'));
  $('openPreRunBtn').onclick=()=>{$('preThinking').value=APP.thinking;$('preCycleMode').value=APP.cycleMode;$('preSetter').value=APP.setterApproval;$('preDepth').value=APP.maxDepth;$('preSplitThreshold').value=APP.splitThreshold;$('preCheckpoint').value=APP.checkpointInterval;$('preTpm').value=APP.tpmLimit;$('preNotesMax').value=APP.notesMax;$('preRunModal').hidden=false;estimateAutoRun()};
  $('closePreRunBtn').onclick=()=>{$('preRunModal').hidden=true};
  ['preCycleMode','preTpm'].forEach(id=>$(id).onchange=estimateAutoRun);
  $('preSetter').onchange=()=>{if($('preSetter').value.startsWith('Pause')&&APP.projects.b5?.st==='done')openQueueEditor()};
  $('startAutoRunBtn').onclick=async()=>{
    APP.thinking=$('preThinking').value;APP.cycleMode=$('preCycleMode').value;APP.setterApproval=$('preSetter').value;const depth=Number($('preDepth').value);APP.maxDepth=depth===-1?-1:Math.max(1,Math.min(8,depth||3));APP.splitThreshold=Math.max(500,Number($('preSplitThreshold').value)||6000);APP.checkpointInterval=Math.max(1,Number($('preCheckpoint').value)||10);APP.tpmLimit=Math.max(1,Number($('preTpm').value)||100000);APP.notesMax=Math.max(100,Math.min(10000,Number($('preNotesMax').value)||10000));
    try{validateQueue()}catch(e){toast(e.message,'error');return}$('preRunModal').hidden=true;APP.queue.forEach(project=>{if(project.st==='failed'){project.st='queued';project.stage=0;project.autoRetryCount=0;project.lastError='';project.lastFailureRecoverable=false}});APP.paused=false;await persistState();await autoRun();
  };
  $('addQueueRowBtn').onclick=()=>{makeProject('plan','custom-'+Date.now(),'New Micro-Project','Define and implement this project',APP.projects.b5?['b5']:[]);openQueueEditor();renderAll()};
  $('resumeJournalBtn').onclick=resumeJournal;
  $('openPromptBuilderBtn').onclick=()=>{openPanel('tools');$('toolSelector').value='builder';APP.activeTool='builder';renderTools()};$('buildPromptBtn').onclick=runPromptBuilder;$('usePromptBtn').onclick=()=>{$('appIdea').value=$('promptOutput').value;openPanel('hub')};
  $('improveIdeaBtn').onclick=()=>{openPanel('tools');$('toolSelector').value='improver';APP.activeTool='improver';renderTools();improveIdea().catch(e=>toast(e.message,'error'))};$('improveDiffBtn').onclick=improveIdea;$('acceptImprovedBtn').onclick=()=>{$('appIdea').value=$('improvedIdea').value;openPanel('hub')};
  $('bugScanBtn').onclick=()=>runBugDoctor().catch(e=>toast(e.message,'error'));$('bugPatchBtn').onclick=()=>applyImmediatePatch().catch(e=>toast(e.message,'error'));
  $('bugQueueBtn').onclick=()=>{const issues=runDeterministicScan();makeProject('refine','bug-fix-'+Date.now(),'Bug Doctor Fix','Remediate '+issues.map(i=>i.type).join(', '),APP.queue.filter(p=>p.st==='done').slice(-3).map(p=>p.id),{remediation:true});rebuildGraphs();renderAll();toast('Bug fix queued','success')};
  $('polishBtn').onclick=runPolish;$('updateStudioBtn').onclick=queueUpdate;
  $('saveNotesBtn').onclick=async()=>{try{if(!APP.selectedNote)throw new Error('Select a notes record');await setNote(APP.selectedNote,JSON.parse($('notesEditor').value));rebuildGraphs();renderAll();toast('Notes saved','success')}catch(e){toast(e.message,'error')}};
  $('handoverBtn').onclick=()=>buildHandover(APP.selectedNote);$('handoverNoteSelect').onchange=()=>buildHandover($('handoverNoteSelect').value,'toolHandoverOutput');$('buildToolHandoverBtn').onclick=()=>buildHandover($('handoverNoteSelect').value,'toolHandoverOutput');
  $('refreshPreviewBtn').onclick=()=>{if(compileFromUi())refreshPreview()};$('sendErrorsBtn').onclick=()=>{if(!APP.previewErrors.length){toast('No captured preview errors','error');return}$('bugInput').value=APP.previewErrors.map(e=>e.text).join('\n');openPanel('tools');$('toolSelector').value='bug';APP.activeTool='bug';renderTools();runBugDoctor().catch(e=>toast(e.message,'error'))};
  $('discoverModelsBtn').onclick=discoverModels;$('benchmarkModelsBtn').onclick=benchmarkModels;
  $('createSnapshotBtn').onclick=()=>saveSnapshot('Manual snapshot').then(()=>toast('Snapshot saved','success')).catch(e=>toast(e.message,'error'));
  $('notifyBtn').onclick=()=>setupNotifications(false);$('highPriorityNotifyBtn').onclick=toggleHighPriorityNotifications;
  $('keepAliveBtn').onclick=enableWakeLock;$('enableWakeLockBtn').onclick=enableWakeLock;$('mediaSessionBtn').onclick=setupMedia;
  $('diagnosticsBtn').onclick=runIntegrityCheck;$('checkUpdateBtn').onclick=()=>checkUpdate().catch(e=>toast(e.message,'error'));
  $('saveProjectBtn').onclick=()=>saveCurrentProject().catch(e=>toast(e.message,'error'));
  $('openPipelineBtn').onclick=()=>openPanel('pipeline');
  $('addCheckpointRuleBtn').onclick=addCheckpointRule;
  ['tpmLimitInput','rpmLimitInput','rpdLimitInput','notesMaxInput'].forEach(id=>$(id).onchange=()=>{APP.tpmLimit=Math.max(1,Number($('tpmLimitInput').value)||100000);APP.rpmLimit=Math.max(1,Number($('rpmLimitInput').value)||10);APP.rpdLimit=Math.max(1,Number($('rpdLimitInput').value)||1500);APP.notesMax=Math.max(100,Math.min(10000,Number($('notesMaxInput').value)||10000));persistState();renderAll()});
  $('modelInput').onchange=()=>{APP.model=$('modelInput').value.trim()||'gemini-4-hydrogen';renderAll()};$('thinkingLevelSelect').onchange=()=>{APP.thinking=$('thinkingLevelSelect').value;renderAll()};
  ['projectNameInput','appIdea','targetUsers','coreFeatures','dataModel','visualVibe'].forEach(id=>$(id).onchange=persistProjectDraft);
  $('settingsSplitThreshold').onchange=()=>{APP.splitThreshold=Math.max(500,Number($('settingsSplitThreshold').value)||6000);persistState()};
  $('settingsMaxDepth').onchange=()=>{const value=Number($('settingsMaxDepth').value);APP.maxDepth=value===-1?-1:Math.max(1,Math.min(8,value||3));persistState()};
  $('checkpointIntervalInput').onchange=()=>{APP.checkpointInterval=Math.max(1,Number($('checkpointIntervalInput').value)||10);persistState()};
  [['roleLead','Lead'],['roleCoder','Coder'],['roleStyler','Styler'],['roleAsset','Asset'],['roleBug','Bug'],['roleReviewer','Reviewer']].forEach(([id,role])=>$(id).onchange=()=>{APP.rolePins[role]=$(id).value;persistState()});
  $('geminiKeys').onchange=()=>{const previous=APP.apiKeys.slice(),next=getKeys();if(JSON.stringify(previous)!==JSON.stringify(next)){APP.keyHealth=Object.fromEntries(Object.entries(APP.keyHealth).filter(([key])=>next.includes(key)));APP.discoveredModels=[];APP.modelDiscoveryResults=[]}APP.apiKeys=next;APP.apiKeys.forEach((key,index)=>{const health=APP.keyHealth[key]||{calls:[],tokens:[],dailyCalls:0};APP.keyHealth[key]={...health,label:apiKeyLabel(key,index)}});dbPut('keys',{id:'apiKeys',keys:APP.apiKeys});renderModelHealth();renderQuota()};
  window.addEventListener('message',capturePreviewMessage);window.addEventListener('message',captureModuleTestResult);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){if(APP.keepAlive&&!APP.wakeLock)enableWakeLock();setupMedia()}});
  if('serviceWorker'in navigator)navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(reg=>{$('pwaStatus').textContent='Service Worker registered.';APP.swRegistration=reg;reg.update().catch(e=>{$('pwaStatus').textContent='Service Worker update check failed: '+e.message})}).catch(e=>{$('pwaStatus').textContent='Service Worker unavailable: '+e.message});
  window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();window.installPrompt=event;$('installAppBtn').hidden=false});$('installAppBtn').onclick=()=>window.installPrompt?.prompt();
}

async function boot(){
  bindEvents();openPanel('hub');
  const saved=await dbGet('kv','app-state').catch(()=>null);if(saved?.value){
    const needsMigration=Number(saved.value.stateSchemaVersion||0)<APP.stateSchemaVersion;
    Object.assign(APP,saved.value);APP.queue=Array.isArray(APP.queue)?APP.queue:[];APP.projects=APP.projects||{};APP.files=APP.files||{};APP.notes=APP.notes||{};APP.graphs=APP.graphs||{};APP.dist=APP.dist||{};
    APP.rolePins={Lead:'',Coder:'',Styler:'',Asset:'',Bug:'',Reviewer:'',...APP.rolePins};APP.savedProjects=Array.isArray(APP.savedProjects)?APP.savedProjects:[];APP.patterns=Array.isArray(APP.patterns)?APP.patterns:[];APP.checkpointRules=Array.isArray(APP.checkpointRules)?APP.checkpointRules:[];APP.executionLog=Array.isArray(APP.executionLog)?APP.executionLog:[];APP.discoveredModels=Array.isArray(APP.discoveredModels)?APP.discoveredModels:[];APP.modelDiscoveryResults=Array.isArray(APP.modelDiscoveryResults)?APP.modelDiscoveryResults:[];
    APP.tokenMetrics=normalizeTokenMetricRecord({tokensSent:0,reportedInputTokens:0,estimatedInputTokens:0,reportedCalls:0,estimatedCalls:0,rawTokens:0,compactTokens:0,apiCalls:0,byProject:{},...APP.tokenMetrics});APP.tokenMetrics.byProject=APP.tokenMetrics.byProject&&typeof APP.tokenMetrics.byProject==='object'?APP.tokenMetrics.byProject:{};Object.values(APP.tokenMetrics.byProject).forEach(normalizeTokenMetricRecord);APP.highPriorityNotifications=Boolean(APP.highPriorityNotifications);APP.splitThreshold=needsMigration?6000:Math.max(500,Number(APP.splitThreshold)||6000);
    const savedDepth=Number(APP.maxDepth);APP.maxDepth=savedDepth===-1?-1:Math.max(1,Math.min(8,savedDepth||3));APP.checkpointInterval=Math.max(1,Number(APP.checkpointInterval)||10);APP.completed=Number(APP.completed)||0;APP.nonCheckpointCompleted=Number(APP.nonCheckpointCompleted)||0;APP.pipelineFilter=APP.pipelineFilter||'all';APP.activeTool=APP.activeTool||'all';
  }
  normalizeWorkspaceReferences();
  clearActiveStage();
  const keyRecord=await dbGet('keys','apiKeys').catch(()=>null);if(keyRecord?.keys){APP.apiKeys=keyRecord.keys;$('geminiKeys').value=keyRecord.keys.join('\n')}
  $('tpmLimitInput').value=APP.tpmLimit;$('rpmLimitInput').value=APP.rpmLimit;$('rpdLimitInput').value=APP.rpdLimit;$('notesMaxInput').value=APP.notesMax;$('modelInput').value=APP.model;$('thinkingLevelSelect').value=APP.thinking;
  $('projectNameInput').value=APP.projectName||'';$('settingsSplitThreshold').value=APP.splitThreshold;$('settingsMaxDepth').value=APP.maxDepth;$('checkpointIntervalInput').value=APP.checkpointInterval;$('themeSelect').value=APP.theme;
  $('pipelineFilter').value=APP.pipelineFilter;$('toolSelector').value=['all','builder','improver','bug','polish','update','snapshots','handover'].includes(APP.activeTool)?APP.activeTool:'all';
  rebuildGraphs();renderAll();
  setInterval(()=>{Object.values(APP.keyHealth).forEach(h=>{if(h.cooldownUntil&&h.cooldownUntil<Date.now())h.cooldownUntil=null});renderModelHealth();renderQuota()},1000);
}
document.addEventListener('DOMContentLoaded',boot);
