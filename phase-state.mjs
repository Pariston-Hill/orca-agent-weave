// One replaceable graph per workspace. No chat, commands, results or host IDs.
// Called only for basic host status. It never accepts file names from the panel.
import {createHash,randomBytes} from 'node:crypto'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {lstatSync,mkdirSync,openSync,readFileSync,writeFileSync,closeSync,renameSync,unlinkSync} from 'node:fs'
import {agentKey,clean} from './delegate.mjs'

const hash=(...parts)=>createHash('sha256').update(JSON.stringify(parts)).digest('hex')
const key=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x)
const nowId=()=>randomBytes(12).toString('hex')
const known=s=>['done','cancelled','failed','working','waiting','unknown'].includes(s)
const ended=n=>['done','failed','cancelled'].includes(n?.state)
const active=n=>['working','waiting'].includes(n?.state)
const clock=n=>Number.isSafeInteger(n)&&n>0?n:undefined
function phase(text){
  const m=text.match(/(?:^|[\s·(【\[])(?:(?:phase|阶段)\s*[-#]?\s*(\d+)\b|第\s*(\d+)\s*阶段)/i)
  return m?Number(m[1]||m[2]):null
}
function labels(s){
  const named=label=>label&&label.toLowerCase()!==s.agent&&label.toLowerCase()!=='agent'
  return named(s.assignment)?s.assignment:named(s.title)?s.title:''
}
function load(file,workspace,task){
  const stat=lstatSync(file,{throwIfNoEntry:false})
  if(!stat)return null
  if(!stat.isFile()||stat.nlink!==1||stat.size>8388608)throw Error('invalid graph')
  const g=JSON.parse(readFileSync(file,'utf8'))
  if(task){
    if(g.format!=='weave-task-1'||g.workspace!==workspace||!clock(g.started)||!clock(g.updated)||
      !/^[a-f0-9]{24}$/.test(g.id)||!known(g.state)||typeof g.title!=='string'||
      (g.owner!==null&&!key(g.owner))||(g.signal!==null&&!/^[a-f0-9]{32}$/.test(g.signal)))throw Error('invalid task')
    return g
  }
  if(g.format!=='weave-stages-1'||g.workspace!==workspace||!key(g.lead)||!key(g.worker)||
    !/^[a-f0-9]{24}$/.test(g.id)||!clock(g.updated)||!Array.isArray(g.stages)||!g.stages.length||
    !g.stages.every(n=>n&&/^[a-f0-9]{24}$/.test(n.id)&&typeof n.task==='string'&&known(n.state)))throw Error('invalid graph')
  return g
}
function save(file,g){
  const tmp=file+'.'+nowId()+'.tmp'
  const fd=openSync(tmp,'wx',0o600)
  try{
    try{writeFileSync(fd,JSON.stringify(g),'utf8')}finally{closeSync(fd)}
    renameSync(tmp,file)
  }finally{try{unlinkSync(tmp)}catch{}}
}
const memory=new Map()
function track(previous,rows,workspace,selected,now){
  let g=previous,lead=rows.find(r=>r.key===g?.lead),worker=rows.find(r=>r.key===g?.worker)
  // Only stable, distinct host IDs may carry a link across polls.
  if(rows.some(r=>!r.key)||new Set(rows.map(r=>r.key)).size!==rows.length)return g
  const activeRows=rows.filter(active)
  const running=activeRows.filter(r=>r.name&&(r.number!==null||r.assignment))
  const next=running.length===1?running[0]:null
  const previousStage=g?.stages.at(-1)
  const lastPhase=previousStage&&phase(previousStage.task)
  // Select a new worker only when there is one plausible lead. A tab title
  // or two instances of the same provider alone cannot establish a call.
  if(next&&(!worker||next!==worker)&&next!==lead&&!active(worker)){
    const candidates=rows.filter(r=>r!==next&&['working','waiting','done'].includes(r.state))
    const chosen=candidates.find(r=>r.id===selected)
    const parent=chosen||lead||(candidates.length===1?candidates[0]:null)
    if(parent&&parent!==next&&(!parent.name||parent.id===selected||active(parent)&&!parent.assignment)){
      const sameFlow=g&&parent.key===g.lead&&next.number!==null&&lastPhase!==null&&next.number>lastPhase
      if(!sameFlow)g=null
      lead=parent;worker=next
    }
  }
  // The lead can disappear before the worker reports completion.
  if(!lead&&g&&worker&&worker.key===g.worker)lead={key:g.lead,agent:g.agent}
  if(!lead||!worker||!worker.key||!lead.key||worker.key===lead.key)return g
  const previousNode=g?.stages.at(-1)
  if(!active(worker)&&!ended(worker))return g
  // Assignment often disappears at completion and the reused tab gets its
  // previous title back. A terminal observation belongs to the displayed run.
  let task=worker.name
  if(previousNode&&!worker.assignment){
    const unchanged=g.tab===hash(worker.title)
    const higher=worker.number!==null&&lastPhase!==null&&worker.number>lastPhase
    // A reused worker can briefly report the old tab without its new task.
    if(active(worker)&&ended(previousNode)&&(!task||unchanged||worker.number===null))return g
    if(!task||unchanged||(!higher&&(ended(worker)||!ended(previousNode))))task=previousNode.task
  }
  if(!task)return g
  const number=phase(task)
  const nextStage=previousNode&&task!==previousNode.task&&number!==null&&lastPhase!=null&&number>lastPhase
  const changed=previousNode&&previousNode.task!==task
  const fresh=previousNode&&active(worker)&&ended(previousNode)
  const finish=/^(?:final\s+(?:review|check|verification|audit)|终检|最终(?:核验|检查|验证|验收))/i.test(task)
  if(g&&active(worker)&&!nextStage&&!finish&&(
      (fresh&&(!changed||number===null||lastPhase===null||number<=lastPhase))||
      (changed&&number!==null&&lastPhase!==null&&number<lastPhase)))g=null
  if(!g){
    if(!active(worker)||(!worker.assignment&&number===null))return null
    g={format:'weave-stages-1',workspace,id:nowId(),lead:lead.key,agent:lead.agent,stages:[]}
  }
  const last=g.stages.at(-1)
  if(last&&ended(last)&&!active(worker)&&!nextStage&&!(finish&&changed))return g
  const advancing=last&&(nextStage||(finish&&changed)||g.worker!==worker.key)
  if(advancing&&!ended(last)){
    last.state='unknown'
    last.advanced=true
  }
  let item=last
  if(!item||advancing||(changed&&ended(item))){
    item={id:nowId(),agent:worker.agent,started:worker.time||now}
    g.stages.push(item)
  }
  // A label refinement on an in-progress phase is not another dispatch.
  item.task=task
  item.state=worker.state
  if(ended(worker))item.ended=worker.time&&worker.time>=item.started?worker.time:now
  g.worker=worker.key
  if(active(worker)||advancing)g.tab=hash(worker.title)
  return g
}

// One record per workspace and channel. A failed write keeps the same
// projection in memory without redirecting to another directory.
function projection(folder,workspace,update){
  const base=join(homedir(),'.agent-weave'),dir=join(base,folder)
  const file=join(dir,workspace+'.json')
  let graph=null,disk=true
  try{
    for(const p of [base,dir]){
      const st=lstatSync(p,{throwIfNoEntry:false})
      if(st&&!st.isDirectory())throw Error('unsafe directory')
    }
    graph=load(file,workspace,folder==='task-v1')
  }catch{disk=false}
  const fallback=memory.get(file)
  if(fallback&&(!graph||fallback.updated>=graph.updated))graph=fallback
  const old=JSON.stringify(graph)
  graph=update(graph)
  if(!graph)return {graph:null,disk}
  const changed=old!==JSON.stringify(graph)
  if(changed||fallback){
    if(changed)graph.updated=Date.now()
    try{
      if(!disk)throw Error('no storage')
      for(const p of [base,dir]){
        mkdirSync(p,{recursive:true,mode:0o700})
        if(!lstatSync(p).isDirectory())throw Error('unsafe directory')
      }
      save(file,graph)
      memory.delete(file)
    }catch{memory.set(file,graph);disk=false}
  }
  return {graph,disk}
}

function mainTask(result,rows,workspace,report,stages,now){
  const runs=result.liveRuns||[]
  if(runs.some(r=>active(r.node))||(active(stages?.stages.at(-1))&&
    rows.some(r=>r.key===stages.worker&&active(r))))return
  const boundary=Math.max(stages?.updated||0,...runs.map(r=>r.node.ended||r.node.started||0),
    ...runs.map(r=>r.resume?.at||0))
  const live=rows.filter(active)
  const leaders=rows.filter(s=>s.agent==='antigravity')
  const reporting=leaders.filter(active)
  const source=reporting.length===1?reporting[0]:leaders.length===1?leaders[0]:null
  const selected=rows.find(s=>s.id===result.selectedId)
  let transient
  const {graph,disk}=projection('task-v1',workspace,old=>{
    const prev=old&&old.started>boundary?old:null
    // A new standalone session can have only a provider and a state clock.
    // Preserve the previous flow separately; do not relabel a delegated run.
    const solo=live.length===1?live[0]:null
    const retainedLead=prev?.agent||(runs.length?'antigravity':stages?.agent)
    const different=solo&&retainedLead&&solo.agent!==retainedLead
    const restarted=solo&&boundary&&prev&&(ended(prev)||prev.owner!==solo.key)
    const switched=(different||restarted)&&solo.agent!=='agent'&&!solo.assignment&&
      (!solo.key||solo.key!==stages?.worker)&&
      solo.time>Math.max(boundary,prev?.ended||prev?.started||0,report?.at||0)&&solo.time<=now+2000
    if(switched){
      const title=solo.brief||solo.name||solo.agent
      // No persistent ownership or inferred relationship from a row index.
      if(!solo.key){
        transient={id:'active:'+solo.id,sessionId:solo.id,agent:solo.agent,title,
          started:solo.time,state:solo.state,reported:false,volatile:true}
        return old
      }
      return {format:'weave-task-1',workspace,id:nowId(),owner:solo.key,
        agent:solo.agent,title,started:solo.time,state:solo.state,signal:null}
    }
    const fresh=report&&report.at>boundary&&report.at>=(prev?.started||0)&&report.id!==prev?.signal
    // Never copy a workspace announcement into multiple Antigravity sessions.
    const usable=source||!leaders.length
    if(fresh&&usable&&(!source||!active(source)||!source.time||source.time<=report.at+2000)){
      const priorEnd=ended(source)&&source.time&&source.time<report.at-2000
      const refine=source?.key&&prev?.owner===source.key&&active(prev)&&!prev.signal
      return {format:'weave-task-1',workspace,id:refine?prev.id:nowId(),agent:'antigravity',
        owner:source?.key||null,signal:report.id,started:report.at,
        title:report.title,state:priorEnd?'unknown':source?.state||'unknown'}
    }
    const owner=prev?.owner?rows.find(r=>r.key===prev.owner):prev?.signal?source:null
    const row=live.length===1?live[0]:owner
    if(!row||(!row.key&&!prev?.signal)||live.length>1)return old
    const same=prev&&row===owner
    const newer=active(row)&&row.time>boundary&&row.time<=now+2000
    const start=active(row)&&(!same||ended(prev)||
      (row.state==='working'&&prev.state==='working'&&row.time>prev.started+2000&&
       row.assignment&&row.assignment!==prev.title))
    if(start){
      // A lead waking up to check a finished worker is not a new instruction.
      if(boundary&&(!newer||!row.assignment||row.key===stages?.worker))return old
      if(!row.name&&!row.brief&&!same)return old
      return {format:'weave-task-1',workspace,id:nowId(),owner:row.key,
        agent:row.agent,title:row.brief||row.name,started:newer?row.time:now,state:row.state,
        signal:null}
    }
    if(!same)return old
    if(!prev.signal&&prev.title===row.agent&&(row.brief||row.name))
      prev.title=row.brief||row.name
    if(!prev.owner)prev.owner=row.key
    if(prev.signal&&ended(row)&&row.time&&row.time<prev.started-2000)return prev
    if(!ended(prev)&&known(row.state)&&row.state!=='unknown'){
      prev.state=row.state
      if(ended(row))prev.ended=row.time>=prev.started?row.time:now
      if(!prev.signal&&row.brief)prev.title=row.brief
    }
    return prev
  })
  if(transient){result.mainTask=transient;return}
  if(!graph||graph.started<=boundary||!graph.title||(graph.signal&&graph.signal!==report?.id))return
  const owner=graph.owner?rows.find(r=>r.key===graph.owner):source
  if(selected&&owner&&owner!==selected&&active(selected))return
  if(owner&&owner.agent!==graph.agent)return
  if(!owner&&rows.length&&(!graph.signal||leaders.length>1||live.length))return
  if(active(owner)&&ended(graph))return
  result.mainTask={id:'main:'+graph.id,sessionId:owner?.id,agent:agentKey(graph.agent),
    state:active(graph)&&(!owner||!active(owner))?'unknown':graph.state,
    title:clean(graph.title,135),started:clock(graph.started),ended:clock(graph.ended),
    reported:!!graph.signal,volatile:!disk}
}

export function retainStages(result,id,agents,input,report){
  if(!id||!result.statusOnly||result.workspaceChanged||input?.detailed===true)return result
  const workspace=hash('weave-v1',id)
  const now=Date.now()
  const rows=result.sessions.length===agents.length?result.sessions.map((s,i)=>{
    const a=agents[i]
    const ref=typeof a?.sessionId==='string'&&a.sessionId?a.sessionId.replace(/^orca_session_id:/,''):a?.terminalId
    const name=labels(s)
    const brief=[s.assignment,a?.task?.summary].map(v=>clean(v,135))
      .find(v=>v&&agentKey(v)!==s.agent&&v.toLowerCase()!=='agent')||''
    if(brief&&brief!==s.assignment)s.brief=brief
    return {...s,name,brief,number:phase(name),time:clock(s.stateAt),
      key:typeof ref==='string'&&ref?hash(workspace,s.agent,ref):null}
  }):[]
  const {graph,disk}=projection('status-v2',workspace,old=>{
    if(report&&!old&&rows.every(r=>r.agent==='antigravity'||!active(r)))return null
    return track(old,rows,workspace,input?.sessionId,now)
  })
  // A continuation explicitly identifies this flow. Never let a stale
  // continuation replace an unrelated task or invent a finished lead.
  if(report?.resume){
    const matching=(result.liveRuns||[]).filter(f=>f.flow===report.resume)
    const last=matching.at(-1)
    const leads=rows.filter(r=>r.agent==='antigravity')
    if(last&&matching.every(f=>f.node.state==='done'&&f.node.ended<=report.at)&&leads.length===1){
      const lead=leads[0]
      if(!(lead.time&&lead.time<report.at-2000&&ended(lead))){
        last.resume={id:report.id,title:report.title,at:report.at,state:lead.state}
      }
    }
    report=null
  }
  mainTask(result,rows,workspace,report,graph,now)
  if(!graph)return result
  const parent=rows.find(r=>r.key===graph.lead),worker=rows.find(r=>r.key===graph.worker)
  const stages=graph.stages.map(n=>({
    id:'stage-'+n.id,agent:agentKey(n.agent),task:clean(n.task,135),state:n.state,
    started:clock(n.started),ended:clock(n.ended),advanced:n.advanced===true,
    children:[],steps:[],subagent:false
  }))
  const last=stages.at(-1)
  if(active(last)&&(!worker||!active(worker)))last.state='unknown'
  result.statusTrace={id:'stages:'+graph.id,agent:agentKey(graph.agent),parentId:parent?.id,
    workerId:worker?.id,state:parent?.state||'unknown',updated:graph.updated,
    parentTitle:parent?.name||'',children:stages,volatile:!disk}
  return result
}
