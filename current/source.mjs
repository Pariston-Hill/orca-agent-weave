import {activeProfile,readLocal} from '../paths.mjs'
import {agentKey,clean} from './delegate.mjs'

const raw=s=>typeof s==='string'?s.replace(/^orca_session_id:/,''):''
function parse(x){try{return JSON.parse(x)}catch{return null}}
export const dateNum=v=>{
  const n=Number(v)||Date.parse(v)
  return Number.isFinite(n)&&n>0?(n<1e11?n*1000:n):undefined
}
export function status(value){
  if(/^(done|ok|success|succeeded|complete|completed|settled|finished|reported)$/i.test(value))return 'done'
  if(/^(blocked|waiting|permission|needs_input|needs-you|question|waiting_for_user)$/i.test(value))return 'waiting'
  if(/^(working|busy|running|active|in.progress|pending|queued|started|launching|dispatching|dispatched|assigned|starting)$/i.test(value))return 'working'
  if(/^(error|failed|failure|denied|timed_out|lost|crashed)$/i.test(value))return 'failed'
  if(/^(cancelled|canceled|cancellation|interrupted|interruption|superseded|stopped|terminated|aborted|abandoned)$/i.test(value))return 'cancelled'
  return 'unknown'
}
// Native Orca task dispatches can span worktrees. Require a direct creator
// reference or a top-level dispatch owned by the session. Never infer edges by time alone.
export function dispatches(session,from,until){
  const id=raw(session)
  if(!id||!from)return []
  return readLocal(['orchestration.db'],[],db=>{
    const records=db.prepare(
      "SELECT d.id,d.assignee_orca_session_id receiver,d.created_at created,d.dispatched_at sent,d.completed_at ended,"+
      "d.status phase,d.termination_reason reason,t.task_title title,t.status taskState,"+
      "CASE WHEN json_valid(w.start_options) THEN coalesce(json_extract(w.start_options,'$.agent'),json_extract(w.start_options,'$.agentType'),json_extract(w.start_options,'$.launch.agent')) END who,f.state workerState "+
      "FROM dispatch_contexts d JOIN runs r ON r.id=d.run_id "+
      "LEFT JOIN tasks t ON t.id=d.task_id AND t.run_id=d.run_id "+
      "LEFT JOIN worker_dispatches w ON w.dispatch_id=d.id LEFT JOIN worker_dock_facts f ON f.dispatch_id=d.id "+
      "WHERE d.created_at>=?3 AND (d.creator_orca_session_id IN (?1,?2) OR (d.creator_orca_session_id IS NULL AND d.creator_dispatch_id IS NULL "+
      "AND r.coordinator_orca_session_id IN (?1,?2))) ORDER BY d.created_at DESC LIMIT 64"
    ).all({'?1':id,'?2':'orca_session_id:'+id,'?3':from-1000})
    const items=[]
    for(const r of records){
      const started=dateNum(r.sent)||dateNum(r.created)
      if(!started||started<from-1000||(until&&started>until+1000))continue
      const final=[r.reason,r.phase,r.workerState,r.taskState].map(status)
      const end=final.find(x=>['cancelled','failed','done'].includes(x))
      const state=end||final.find(x=>x!=='unknown')||'unknown'
      items.push({id:'dispatch:'+r.id,orcaId:raw(r.receiver),agent:agentKey(r.who),started,ended:dateNum(r.ended),
        task:clean(r.title,140)||'协作任务',state,steps:[],children:[]})
    }
    return items.reverse()
  })
}

// A group only counts as visible if it is a leaf of this workspace's live split.
// Ignore recentTabIds, inactive tabs, stale groups and foreign execution hosts.
export function visibleLayout({tabs,groups,layout,activeGroup,activeTab},workspace,english=false){
  if(!Array.isArray(tabs)||!Array.isArray(groups))return null
  const valid=g=>g?.id&&(!g.worktreeId||g.worktreeId===workspace)
  const focused=groups.find(g=>valid(g)&&g.id===activeGroup)
  const selected=focused?.activeTabId||activeTab
  const ids=[]
  function visit(tree,depth=0){
    if(!tree||depth>32||ids.length>=16)return
    if(tree.type==='leaf'&&typeof tree.groupId==='string')ids.push(tree.groupId)
    if(tree.type==='split'){visit(tree.first,depth+1);visit(tree.second,depth+1)}
  }
  visit(layout)
  const split=ids.length>1&&(!focused||ids.includes(focused.id))
  const visible=split?ids.map(id=>groups.find(g=>valid(g)&&g.id===id)):[focused||{activeTabId:selected}]
  const matches=[],seen=new Set()
  for(const [index,g] of visible.entries()){
    const id=g?.activeTabId
    if(!id)continue
    const t=tabs.find(t=>t&&(t.id===id||t.entityId===id)&&t.worktreeId===workspace&&(!g.id||!t.groupId||t.groupId===g.id))
    if(!t?.id||seen.has(t.id)||t.executionHostId&&t.executionHostId!=='local')continue
    if(!['agent-session','terminal'].includes(t.contentType))continue
    seen.add(t.id)
    const vertical=layout.direction==='vertical'
    const labels=english?(vertical?['Top','Bottom']:['Left','Right']):(vertical?['上方','下方']:['左侧','右侧'])
    const position=split&&ids.length===2?labels[index]:''
    matches.push({id:t.id,entityId:t.entityId,kind:t.contentType,agent:agentKey(t.agentSessionAgent),
      title:clean(t.customLabel||t.label,72),focused:selected===t.id||selected===t.entityId,position})
  }
  return {workspace,tabs:matches,chatCount:tabs.filter(t=>t?.contentType==='agent-session'&&t.worktreeId===workspace).length}
}

export function currentLayout(ids,diag={},english=false){
  const profile=activeProfile()
  if(!profile){diag.code=english?'Profile unavailable':'配置目录不可用';return null}
  const result=readLocal(['profiles',profile,'profile-state.db'],null,db=>{
    const stmt=db.prepare("SELECT payload FROM profile_state_document_parts WHERE domain='workspaceSession' AND part_key=? AND length(payload)<=2097152 LIMIT 1")
    for(const workspace of ids){
      const field=key=>parse(stmt.get(JSON.stringify([key,workspace]))?.payload)
      const tabs=field('unifiedTabs')
      if(!tabs)continue
      return visibleLayout({tabs,groups:field('tabGroups')||[],layout:field('tabGroupLayouts'),
        activeGroup:field('activeGroupIdByWorktree'),activeTab:field('activeTabIdByWorktree')},workspace,english)
    }
    diag.code=english?'No matching layout':'尚无匹配布局'
    return null
  })
  if(!result&&!diag.code)diag.code=english?'Layout unavailable':'布局读取失败'
  return result
}
