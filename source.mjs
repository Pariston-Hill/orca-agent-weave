import {agentKey,clean} from './delegate.mjs'
import {readLocal,activeProfile,localized} from './paths.mjs'

const raw=s=>typeof s==='string'?s.replace(/^orca_session_id:/,''):''
function parse(x){try{return JSON.parse(x)}catch{return null}}
// The public workspace event only identifies the active workspace. Never
// infer the selected chat by comparing timestamps across unrelated tabs.
export function focusedTab(workspace){
  if(typeof workspace!=='string'||!workspace||workspace.length>8192)return null
  const profile=activeProfile()
  if(!profile)return null
  return readLocal(['profiles',profile,'profile-state.db'],null,db=>{
    const stmt=db.prepare("SELECT payload FROM profile_state_document_parts WHERE domain='workspaceSession' AND part_key=? AND length(payload)<=524288 LIMIT 1")
    function field(key){return parse(stmt.get(JSON.stringify([key,workspace]))?.payload)}
    const tabs=field('unifiedTabs')||[], groups=field('tabGroups')||[]
    const groupId=field('activeGroupIdByWorktree')
    const group=groupId && groups.find(g=>g?.id===groupId && (!g.worktreeId || g.worktreeId===workspace))
    const id=group?.activeTabId||field('activeTabIdByWorktree')
    if(!id)return null
    const tab=tabs.find(t=>t && (t.id===id||t.entityId===id))
    if(!tab||tab.worktreeId!==workspace||(tab.executionHostId&&tab.executionHostId!=='local'))return null
    return {id:tab.id,entityId:tab.entityId,kind:tab.contentType,agent:tab.agentSessionAgent}
  })
}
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
// Reverse lookup only for the selected worker. A shared run or coordinator
// is insufficient to change the automatic selection.
export function incomingDispatches(session){
  const id=raw(session)
  if(!id||id.length>256)return []
  return readLocal(['orchestration.db'],[],db=>{
    const rows=db.prepare(
      "SELECT id,creator_orca_session_id creator,created_at created,dispatched_at sent,completed_at ended "+
      "FROM dispatch_contexts WHERE assignee_orca_session_id IN (?,?) LIMIT 65"
    ).all(id,'orca_session_id:'+id)
    if(rows.length>64)return [] // A partial set cannot establish uniqueness.
    return rows.map(r=>({id:'dispatch:'+r.id,creator:raw(r.creator),
      started:dateNum(r.sent)||dateNum(r.created),ended:dateNum(r.ended)}))
  })
}
// Match an explicit creator only. Neither a common run nor the timing proves parentage.
export function dispatches(session,from,until){
  const id=raw(session)
  if(!id||id.length>256||!Number.isFinite(from)||from<=0)return []
  return readLocal(['orchestration.db'],[],db=>{
    const records=db.prepare(
      "SELECT d.id,d.assignee_orca_session_id receiver,d.created_at created,d.dispatched_at sent,d.completed_at ended,"+
      "d.status phase,substr(d.progress_note,1,1200) note,substr(d.termination_reason,1,96) reason,substr(t.task_title,1,1200) title,t.status taskState,"+
      "substr(w.start_options,1,32768) options,substr(f.settlement,1,8192) outcome,f.state workerState "+
      "FROM dispatch_contexts d "+
      "LEFT JOIN tasks t ON t.id=d.task_id AND t.run_id=d.run_id "+
      "LEFT JOIN worker_dispatches w ON w.dispatch_id=d.id LEFT JOIN worker_dock_facts f ON f.dispatch_id=d.id "+
      "WHERE d.creator_orca_session_id IN (?,?) ORDER BY d.created_at DESC LIMIT 64"
    ).all(id,'orca_session_id:'+id)
    const items=[]
    for(const r of records){
      const started=dateNum(r.sent)||dateNum(r.created)
      if(!started||started<from||(until&&started>until)||raw(r.receiver)===id)continue
      const opts=parse(r.options)||{}
      const who=opts.agent||opts.agentType||opts.options?.agent||opts.launch?.agent
      const outcome=parse(r.outcome)
      const final=[outcome?.outcome,outcome?.kind,r.outcome,r.reason,r.phase,r.workerState,r.taskState].map(status)
      const end=final.find(x=>['cancelled','failed','done'].includes(x))
      const state=end||final.find(x=>x!=='unknown')||'unknown'
      items.push({verifiedDispatch:true,id:'dispatch:'+r.id,orcaId:raw(r.receiver),agent:agentKey(who),started,ended:dateNum(r.ended),
        task:clean(r.title,140)||localized('协作任务','Delegated task'),summary:clean(r.note,125),state,steps:[],children:[]})
    }
    return items.reverse()
  })
}
