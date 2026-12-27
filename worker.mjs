import {snapshot as currentSnapshot} from './current/worker.mjs'
import {createHmac,randomBytes} from 'node:crypto'
import {resolveRequest} from './workspace.mjs'
import {liveFrames} from './live.mjs'
import {retainStages} from './phase-state.mjs'
import {agentKey,clean,setAdapterLocale} from './delegate.mjs'
import {listChats,listTurns,readChat,setJournalLocale,clearJournalCache} from './journal.mjs'
import {getRecentTurns,readTranscript,clearTranscriptCache} from './transcripts.mjs'
import {dateNum,dispatches,incomingDispatches,focusedTab,status} from './source.mjs'

// Ephemeral, opaque selection keys keep local identifiers out of the frame.
// Inputs from the panel are never used to choose a file or query a database.
const salt=randomBytes(32)
const token=(...parts)=>createHmac('sha256',salt).update(JSON.stringify(parts)).digest('hex').slice(0,32)
let lastScope=''
let expires
function dropCache(){
  forgetDetails()
  clearTimeout(expires)
  clearTranscriptCache()
  clearJournalCache()
  lastScope=''
}
function scope(key,locale){
  if(key!==lastScope){
    dropCache()
    lastScope=key
  }
  clearTimeout(expires)
  if(key)expires=setTimeout(dropCache,30000).unref()
  setJournalLocale(locale)
  setAdapterLocale(locale)
}
const ended=s=>['done','failed','cancelled'].includes(s)
const asText=(v,n=120)=>clean(v,n).replace(/(\*\*|__|^#+\s*|^[-*]\s+)/g,'').trim()
const timeLabel=x=>{
  if(!x)return ''
  const time=new Date(x)
  const p=n=>String(n).padStart(2,'0')
  return p(time.getMonth()+1)+'/'+p(time.getDate())+' '+p(time.getHours())+':'+p(time.getMinutes())+' '
}
function stableKeys(n){
  return [n.id,n.threadId,n.orcaId].filter(x=>x&&x!=='agent')
}
function same(a,b){
  // Only an explicit ID can tie a native card to the corresponding provider call.
  // Parallel agents may be sent identical instructions at the same instant.
  const native=a.subagent===true
  if(native!==(b.subagent===true))return false
  if(a.dispatchId&&b.dispatchId)return a.dispatchId===b.dispatchId
  if(native&&a.threadId&&b.threadId)return a.threadId===b.threadId
  const ids=stableKeys(a)
  if(stableKeys(b).some(k=>ids.includes(k)))return true
  if(native)return false
  // Only reconcile duplicate representations of a command, never separate sessions.
  if((a.threadId&&b.threadId)||(a.orcaId&&b.orcaId))return false
  if(a.agent!==b.agent||!a.task||!b.task||!a.started||!b.started)return false
  return Math.abs(a.started-b.started)<2500 && a.task.slice(0,70)===b.task.slice(0,70)
}
function merge(a,b,depth=0){
  if(!b||depth>6)return a
  if(!a)return b
  const out={...a}
  if(b.subagent===true)out.subagent=true
  if(b.dispatchId){
    out.dispatchId=b.dispatchId
    // A launch receipt may predate the dispatch. Use the verified clock for turn matching.
    if(b.started)out.started=b.started
  }
  if((!a.agent||a.agent==='agent')&&b.agent)out.agent=b.agent
  if(!a.task||a.task==='子任务'||a.task==='协作任务'||a.task==='Subtask'||a.task==='Delegated task')out.task=b.task||a.task
  if(!out.summary)out.summary=b.summary
  if(!out.started)out.started=b.started
  if(!out.threadId)out.threadId=b.threadId
  if(!out.orcaId)out.orcaId=b.orcaId
  if((!a.state||a.state==='unknown'||(!ended(a.state)&&ended(b.state)))&&b.state){
    out.state=b.state
    if(b.summary)out.summary=b.summary
  }
  if(ended(out.state)&&!out.ended)out.ended=b.ended
  if(!out.steps?.length||((b.steps?.length||0)>out.steps.length && depth>0))out.steps=b.steps||[]
  const children=[...(a.children||[])]
  const used=new Set()
  for(const child of b.children||[]){
    const index=children.findIndex((node,i)=>!used.has(i)&&same(node,child))
    if(index===-1){used.add(children.length);children.push(child)}
    else{used.add(index);children[index]=merge(children[index],child,depth+1)}
  }
  out.children=children.sort((l,r)=>(l.started||0)-(r.started||0))
  return out
}
// A matching provider turn ID is the boundary. An older child from a previous
// request must not appear on the current graph even when the session is reused.
function readNative(session,turn,workspacePath,limits){
  let n=readChat(session.id,turn?.turnId,session.workspaceId)
  if(!n)return null
  const ref=n.providerTurnId||turn?.providerTurnId
  if(n.threadId && (n.started||ref)){
    const tx=readTranscript(n.agent,n.threadId,workspacePath,n.started,ref,limits)
    if(tx&&((ref&&tx.turnId===ref)||(!ref&&tx.started&&Math.abs(n.started-tx.started)<10000)))n=merge(n,tx)
  }
  return n
}
// Both directions must bind the first submission after launch. Later turns
// in a reused worker tab belong to their own session.
function firstSubmission(turns,dispatch){
  if(!dispatch.started)return
  const until=Math.min(dispatch.ended||Infinity,dispatch.started+300000)
  // Allow for clock skew, but never bind a previous, already completed turn.
  return turns.findLast(x=>x.started && x.started>=dispatch.started-2500 &&
    x.started<=until && (!x.ended || x.ended>dispatch.started || x.started>=dispatch.started))
}
function dispatchParent(selected,rows,known,cwd,limits){
  if(rows.length<2)return
  // A standalone worker may be listed by the host without a tab of its own.
  const worker=selected.kind==='native'?selected:known.find(c=>c.id===selected.threadId&&agentKey(c.agent)===selected.agent)
  if(!worker)return
  const incoming=incomingDispatches(worker.id)
  if(!incoming.length)return
  const turns=listTurns(worker.id,worker.workspaceId)
  if(!turns[0]?.started)return
  const matches=incoming.filter(d=>firstSubmission(turns,d)===turns[0])
  if(matches.length!==1)return
  const edge=matches[0]
  if(turns[0].ended&&turns[0].ended<edge.started)return
  const parent=rows.find(r=>r.kind==='native'&&r.id!==worker.id&&r.id===edge.creator&&r.workspaceId===worker.workspaceId)
  if(!parent)return
  const turn=listTurns(parent.id,parent.workspaceId)[0]
  if(!turn?.started||edge.started<turn.started||(turn.ended&&edge.started>turn.ended))return
  const routes=dispatches(parent.id,turn.started,turn.ended)
  const direct=routes.filter(c=>c.orcaId===worker.id&&c.id===edge.id)
  if(direct.length!==1)return
  const root=readNative(parent,null,cwd,limits)
  if(!root||root.turnId!==turn.turnId)return
  root.orcaId=parent.id
  linkChildren(root,known,{cwd,limits,routes,left:64,checked:0,visited:new Set([parent.id])})
  // Never switch to a graph where the worker is missing or outside the display budget.
  const index=root.children.findIndex(c=>!c.subagent&&c.orcaId===worker.id&&
    c.dispatchId===edge.id&&c.linkedTurnId===turns[0].turnId)
  if(index>=0&&publicNode(root).children[index])return {parent,root}
}
function linkChildren(parent,known,scope,depth=0){
  if(!parent||depth>4||scope.left<=0)return
  if(parent.orcaId&&parent.started&&scope.checked<12){
    scope.checked++
    const routed=(depth===0&&scope.routes||dispatches(parent.orcaId,parent.started,parent.ended))
      .filter(child=>child.verifiedDispatch&&known.some(k=>k.id===child.orcaId))
      .map(child=>({...child,dispatchId:child.id}))
    if(routed.length)parent.children=merge(parent,{children:routed}).children
  }
  // The same receiver can be dispatched repeatedly. Keep the previous
  // dispatches intact and spend its single detail lookup on the latest one.
  const latest=new Map()
  for(const c of parent.children)if(c.dispatchId&&c.orcaId)latest.set(c.orcaId,c)
  for(let i=0;i<parent.children.length&&scope.left>0;i++){
    scope.left--
    let c=parent.children[i]
    if(latest.has(c.orcaId)&&latest.get(c.orcaId)!==c)continue
    const target=c.orcaId&&known.find(r=>r.id===c.orcaId)
    if(target&&!scope.visited.has(c.orcaId)&&scope.checked<12){
      scope.checked++
      scope.visited.add(c.orcaId)
      const rows=listTurns(c.orcaId,target.workspaceId)
      const first=firstSubmission(rows,c)
      // A directly linked session can itself spawn agents. Keep the same
      // workspace/turn checks and share the entire snapshot's read budget.
      const info=first?readNative(target,first,scope.cwd,scope.limits):null
      if(info){
        c=merge(c,info)
        c.linkedTurnId=first.turnId
        if(info.state!=='unknown'&&!ended(c.state))c.state=info.state
        if(info.summary)c.summary=info.summary
      }else if(target && c.agent==='agent')c.agent=target.agent
    }
    parent.children[i]=c
    if(!c.orcaId||target)linkChildren(c,known,scope,depth+1)
  }
}
// Explicit fields only. IDs, times and bounded display text, never a raw tool
// payload or a path to the user's journal. Budget below the host RPC limit.
function publicNode(n,depth=0,budget={nodes:64,steps:240}){
  if(!n||depth>6||budget.nodes--<=0)return null
  const count=Math.min(budget.steps,depth===0?65:24,n.steps?.length||0)
  budget.steps-=count
  const steps=count?n.steps.slice(-count).map(s=>({text:asText(s.text,150),at:dateNum(s.at),state:status(s.state)})).filter(s=>s.text):[]
  const children=[]
  for(const c of n.children||[]){
    if(budget.nodes<=0)break
    const out=publicNode(c,depth+1,budget)
    if(out)children.push(out)
  }
  const id=n.dispatchId?token('dispatch',[n.dispatchId,n.orcaId]):token(n.subagent===true?'subagent':'node',n.id)
  return {id,agent:agentKey(n.agent),task:asText(n.task,156),summary:asText(n.summary,190),
    subagent:depth>0&&n.subagent===true,
    started:dateNum(n.started),ended:dateNum(n.ended),state:status(n.state),steps,children}
}

// Retain only the already redacted tree for one authorized turn. A reused
// worker no longer supplies its former subtree after a new dispatch arrives.
let detailTree,detailExpiry,detailPoll=0
function forgetDetails(){
  clearTimeout(detailExpiry)
  detailTree=undefined
}
function beginPoll(input){
  if(input?.detailed!==true&&!input?.focusOnly)forgetDetails()
  return ++detailPoll
}
// A late parent reference can move a native card. Avoid restoring a duplicate
// at the old position. Each ordinary dispatch owns a separate ID namespace.
function nativeIds(node,ids=new Set()){
  for(const c of node.children)if(c.subagent){
    ids.add(c.id)
    nativeIds(c,ids)
  }
  return ids
}
// Give all current siblings priority over restored nodes. A missing update
// never proves that an active task succeeded or that it is still running.
function restoreChildren(node,old,budget,seen=nativeIds(node)){
  const before=new Map(old.children.map(c=>[c.id,c]))
  for(const child of node.children){
    const prev=before.get(child.id)
    if(!prev)continue
    before.delete(child.id)
    restoreChildren(child,prev,budget,child.subagent?seen:nativeIds(child))
  }
  for(const prev of before.values()){
    if(budget.nodes<=0)break
    // Ordinary handoffs still need a currently verified route. Never create
    // an edge from a stale receiver or a shared provider name.
    if(!prev.subagent||seen.has(prev.id))continue
    seen.add(prev.id)
    budget.nodes--
    const steps=prev.steps.slice(0,budget.steps)
    budget.steps-=steps.length
    const child={...prev,state:ended(prev.state)?prev.state:'unknown',steps,children:[]}
    restoreChildren(child,prev,budget,seen)
    node.children.push(child)
  }
  if(before.size)node.children.sort((a,b)=>(a.started||0)-(b.started||0))
}
function visibleTree(root,local,selection,poll){
  const budget={nodes:64,steps:240}
  const tree=publicNode(root,0,budget)
  if(poll!==detailPoll)return tree
  if(!local||!tree||!root.turnId){
    forgetDetails()
    return tree
  }
  tree.id=token('detail-turn',[local.ids,selection,root.turnId])
  if(detailTree?.id===tree.id)restoreChildren(tree,detailTree,budget)
  detailTree=tree
  clearTimeout(detailExpiry)
  detailExpiry=setTimeout(forgetDetails,30000).unref()
  return tree
}
const blank=notice=>{
  forgetDetails()
  return {sessions:[],selectedId:null,follow:true,notice,root:null}
}

function sessionsFor(id,agents,chats){
  const rows=chats.map(r=>({...r,key:token(id,'chat',r.id),kind:'native'}))
  for(const [index,a] of agents.entries()){
    if(!a)continue
    const threadId=typeof a.sessionId==='string'?a.sessionId.replace(/^orca_session_id:/,''):null
    const agent=agentKey(a.agent)
    const matched=threadId&&rows.find(r=>r.id===threadId||(r.threadId===threadId&&agent===r.agent))
    if(matched){
      if(matched.state==='unknown')matched.state=status(a.state)
      continue
    }
    const key=token(id,'host',threadId||a.terminalId||index,agent)
    const assignment=asText(a.task?.title,135)
    rows.push({id:key,key,threadId,stable:!!(threadId||a.terminalId),agent,kind:'host',terminalId:a.terminalId,
      assignment,title:asText(a.title,72)||assignment||agent,
      updatedAt:dateNum(a.stateStartedAt),state:status(a.state)})
  }
  return rows
}
function hostNode(s,turn,cwd,limits){
  const tx=cwd&&s.threadId?readTranscript(s.agent,s.threadId,cwd,null,turn?.turnId,limits):null
  if(turn)return tx
  let root=tx
  const current=s.state==='working'||s.state==='waiting'
  if(current&&root?.ended&&s.updatedAt&&root.ended<s.updatedAt-1500)root=null
  if(!root)root={id:s.id,agent:s.agent,steps:[],children:[],started:current?s.updatedAt:undefined}
  if(s.state!=='unknown'&&(current||!ended(root.state)))root.state=s.state
  if(current)delete root.ended
  root.task=s.assignment||root.task||s.title
  return root
}

function project(id,agents,local,input,locale,poll){
  const zh=locale==='zh'
  const detailed=!!local
  scope(detailed?token(id,locale):'',locale)
  let tab
  const known=new Map()
  if(local){
    for(const key of local.ids){
      tab??=focusedTab(key)
      for(const c of listChats(key))if(!known.has(c.id))known.set(c.id,c)
    }
  }
  const chats=[...known.values()].filter(c=>c.tabId)
  const rows=sessionsFor(id,agents,chats)
  let notice=''
  if(input.detailed===true&&!detailed){
    notice=zh?'无法确认本地工作区，仅显示 Orca 状态。':'Could not confirm a local workspace. Showing Orca status only.'
  }
  if(!rows.length)return {...blank(notice),statusOnly:!detailed}
  const explicit=typeof input.sessionId==='string'&&input.sessionId.length<=80?input.sessionId:''
  const focused=tab&&rows.find(r=>r.kind==='native'?(r.tabId===tab.id||r.id===tab.entityId):
    r.terminalId&&(r.terminalId===tab.id||r.terminalId===tab.entityId))
  const order=r=>(['working','waiting'].includes(r.state)?1e14:0)+(r.updatedAt||0)
  const fallback=focused||[...rows].sort((a,b)=>order(b)-order(a))[0]
  const limits={bytes:10*1024*1024,count:0,seen:new Set()}
  const upstream=local&&!tab&&!explicit&&dispatchParent(fallback,rows,[...known.values()],local.cwd,limits)
  const chosen=rows.find(r=>explicit===r.key||explicit.startsWith(r.key+'/turn/'))||upstream?.parent||fallback
  const native=chosen.kind==='native'
  const recent=!detailed?[]:native?listTurns(chosen.id,chosen.workspaceId):
    getRecentTurns(chosen.agent,chosen.threadId,local.cwd)
  const older=recent.slice(1,12).map(t=>({...t,key:chosen.key+'/turn/'+token(id,chosen.key,t.turnId)}))
  const turn=older.find(t=>t.key===explicit)
  const follow=!turn&&chosen.key!==explicit
  limits.seen.clear()
  const root=upstream?.root||(native?readNative(chosen,turn,local.cwd,limits):hostNode(chosen,turn,local?.cwd,limits))
  if(detailed&&root&&!upstream){
    if(native)root.orcaId=chosen.id
    linkChildren(root,[...known.values()],{cwd:local.cwd,limits,left:64,checked:0,visited:new Set([root.orcaId])})
  }
  // The public API's assigned task can change while the tab keeps its old title.
  // Preserve that distinction for status-only layout without exposing real IDs.
  const sessions=rows.map(s=>({id:s.key,agent:agentKey(s.agent),state:s.state,title:clean(s.title,72),
    ...(!local&&id?{assignment:asText(s.assignment,135),stable:s.stable===true,stateAt:s.updatedAt}:{})}))
  for(const t of older){
    const label=zh?'历史':'History'
    const children=t.childCount?(zh?'协作':'Branches')+' ×'+t.childCount+' · ':''
    sessions.push({id:t.key,agent:chosen.agent,state:t.state,title:label+' · '+children+timeLabel(t.started)+asText(t.task,42)})
  }
  if(!notice&&!focused&&follow&&rows.length>1){
    if(upstream)notice=zh?'已跟随本次分派的发起方。':'Following the agent that assigned this task.'
    else if(!local)notice=zh?'按最近活动显示，可在上方选择主线。':'Showing recent activity. Choose a lead above.'
    else notice=zh?'按最近活动显示，可在上方选择会话。':'Showing recent activity. Choose another session above.'
  }
  if(root?.children?.some(c=>c.detached&&c.state==='unknown')){
    notice=zh?'已分派，尚未收到可核实的返回记录。':'Dispatched. No confirmed return yet.'
  }
  const tree=visibleTree(root,local,chosen.key,poll)
  return JSON.parse(JSON.stringify({statusOnly:!detailed,sessions,selectedId:turn?.key||chosen.key,follow,notice,root:tree}))
}

export async function snapshot(orca,input={},context={}){
  const poll=beginPoll(input)
  // Basic mode and workspace history have separate access paths. A chat
  // request must be explicitly selected and pinned to the focused workspace.
  if(input?.currentChat===true){
    dropCache()
    if(!input.workspaceId||input.focusOnly)return {...blank(''),workspaceChanged:true}
    return currentSnapshot(orca,input,context)
  }
  const locale=input?.locale==='zh'?'zh':'en'
  const switched=()=>({...blank(locale==='zh'?'正在切换工作区':'Workspace changed'),workspaceChanged:true})
  const {response,id,agents,local,focus}=await resolveRequest(orca,input,context,switched)
  if(response){
    if(response.workspaceChanged)dropCache()
    return response
  }
  // Do not reuse any manual selection when even the worker lacks an ID.
  const report=input.detailed===true?null:{}
  const liveRuns=await liveFrames(orca,focus,context.signal,locale==='zh',report)
  if(liveRuns===null){dropCache();return switched()}
  const result=project(id,agents,local,id?input:{},locale,poll)
  if(liveRuns.length)result.liveRuns=liveRuns
  if(!id)result.notice=locale==='zh'?'无法确认工作区标识，仅显示当前状态。':'Workspace ID unavailable. Showing current status only.'
  return retainStages(result,id,agents,input,report?.value)
}

export default function activate(orca){
  orca.panels.handle('snapshot',(input,context)=>snapshot(orca,input,context))
}
