// Orca native chat (1.4.x). Isolate all knowledge of the private journal schema
// here. A missing/changed schema falls back to the host's public agent API.
import { basename } from 'node:path'
import { readLocal } from '../paths.mjs'
import { clean, namedAssignment, parseDelegation, taskLabel } from './delegate.mjs'
import { branchBrief } from './brief.mjs'

const MAX_STEPS = 96
const trim = (s, n = 120) => typeof s === 'string' ? clean(s, n) : ''
function json(s) { try { return JSON.parse(s) } catch { return null } }
const at = value => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
const firstText = (blocks) => Array.isArray(blocks)
  ? trim(blocks.find(b => b?.type === 'text' && typeof b.text === 'string' && b.text.trim())?.text, 180) : ''

function stateOf(status, outcome) {
  for (const value of [outcome, status]) {
    switch (String(value ?? '').toLowerCase()) {
      case 'success': case 'done': case 'completed': case 'succeeded': case 'finished': return 'done'
      case 'working': case 'running': case 'active': case 'in_progress': case 'pending': case 'starting': case 'started': case 'queued': return 'working'
      case 'needs-input': case 'waiting': case 'blocked': case 'waiting_for_user': case 'approval': return 'waiting'
      case 'failure': case 'failed': case 'error': case 'errored': case 'denied': case 'timed_out': return 'failed'
      case 'aborted': case 'cancelled': case 'canceled': case 'cancellation': case 'superseded':
      case 'stopped': case 'interrupted': case 'interruption': return 'cancelled'
      case 'unconfirmed': return 'unknown'
    }
  }
  return 'unknown'
}
const settled = s => ['done', 'failed', 'cancelled'].includes(s)
const metadata = `
  SELECT j.session_id id, j.workspace_id workspaceId, j.epoch, j.last_sequence revision, j.last_activity_at updatedAt,
    t.tab_id tabId, json_extract(r.record_json,'$.location.workspaceId') owner, json_extract(r.record_json,'$.provider') agent,
    json_extract(r.record_json,'$.location.executionHostId') hostId,
    substr(json_extract(r.record_json,'$.conversationName'),1,256) title,
    substr(json_extract(r.record_json,'$.lastTurn.prompt'),1,16000) prompt,
    json_extract(r.record_json,'$.lastTurn.at') lastAt,
    json_extract(r.record_json,'$.providerHandleChain[#-1].handle') providerHandle,
    json_extract(r.record_json,'$.lastTurn.state') lastState,
    json_extract(r.record_json,'$.lastTurn.outcome') lastOutcome
  FROM journal_chat_state j INNER JOIN agent_session_records r USING(session_id)
    LEFT JOIN agent_session_tabs t USING(session_id)`
function brief(row) {
  if (!row || !row.workspaceId || (row.owner && row.owner!==row.workspaceId) || (row.hostId && row.hostId !== 'local')) return null
  const agent = trim(row.agent, 48).toLowerCase()
  if (!agent) return null
  const handle = json(row.providerHandle)
  const identifier = handle?.nativeId || handle?.threadId || handle?.sessionId
  return {
    id: row.id, workspaceId: row.workspaceId, tabId: row.tabId || undefined, agent,
    title: trim(row.title, 72) || agent, state: row.lastState==='open'?'working':stateOf(row.lastState, row.lastOutcome),
    updatedAt: at(row.updatedAt),
    threadId: typeof identifier === 'string' && /^[\w.:-]{1,160}$/.test(identifier) ? identifier : undefined
  }
}
// Never expose shell strings, tool output, or reasoning blocks in the panel.
function toolInfo(body,english) {
  const t=(en,zh)=>english?en:zh
  const name = trim(body.name, 56) || t('tool','工具')
  const input = body.input && typeof body.input === 'object' ? body.input : {}
  const command = input.command ?? input.cmd ?? input.CommandLine ?? input.commandLine
  if (typeof command === 'string' && command.length <= 16000) {
    const delegated = parseDelegation(command)
    if (delegated) return { text: t('Delegate to ','分派给 ') + delegated.agent, delegated }
  }
  const action = name.toLowerCase().replace(/[-_ ]/g, '')
  const file = trim(input.file_path || input.path || input.filePath || input.TargetFile, 300)
  const suffix = file ? ' ' + basename(file) : ''
  if (/^(read|readfile|viewfile|openfile)$/.test(action)) return { text: t('Read file','读取文件') + suffix }
  if (/^(applypatch|edit|write|writefile|editfile|replacefilecontent|writetofile)$/.test(action)) return {text:t('Edit file','修改文件') + suffix}
  if (/^(glob|grep|search|listdir|listfiles|findbyname)$/.test(action)) return {text:t('Search project files','检索项目文件')}
  if (/^(websearch|webfetch|searchweb)$/.test(action)) return {text:t('Search the web','查询网页资料')}
  if (/^(bash|shell|execcommand|runcommand|commandexecution|runterminalcmd|powershell)$/.test(action)) {
    const tool = typeof command === 'string' && command.trim().match(/^(git|npm|pnpm|yarn|node|python3?|pytest|cargo|dotnet|go|rg|cmake|bun|tsc|npx)\b/i)
    return {text: tool ? t('Run '+tool[1],'执行 '+tool[1]+' 命令') : t('Run a command','执行终端命令')}
  }
  return {text: t('Use ','调用 ') + name}
}

function childProvider(b, provider) {
  // A role such as "worker" can precede the only usable hint, the model.
  for (const name of [b.provider, b.agentType, b.agent, b.model]) {
    if (typeof name !== 'string') continue
    const match = name.toLowerCase().match(/(?:^|[/:.\s-])(claude|codex|gpt|gemini|deepseek|qwen|grok|kimi|copilot|antigravity|glm|mistral)(?=$|[\d.:\s/-])/)
    if (match) return match[1] === 'gpt' ? 'codex' : match[1]
  }
  return provider
}

const turnSelect = `
  SELECT item_id, provider_turn_id, lifecycle_state, turn_completed_at, payload_json
  FROM journal_items WHERE session_id=? AND epoch=? AND hidden=0 AND turn_marker=1 AND root=1`
const newest = ' ORDER BY sequence DESC,sequence_index DESC,ordinal DESC'
function promptOf(db, row, turn) {
  if (typeof turn.userItemId !== 'string') return row.prompt
  const p = db.prepare(`SELECT payload_json FROM journal_items
    WHERE session_id=? AND epoch=? AND item_id=? AND hidden=0 AND message_role='user'
    AND length(payload_json)<262144 LIMIT 1`).get(row.id, row.epoch, turn.userItemId)
  const blocks=json(p?.payload_json)?.body?.blocks
  const text=Array.isArray(blocks)?blocks.filter(b=>b?.type==='text'&&typeof b.text==='string').map(b=>b.text).join('\n'):''
  return text||row.prompt
}
function readCurrent(db, row, info, detailed, english) {
  const args = [row.id, row.epoch]
  const turnRow = db.prepare(turnSelect+newest+' LIMIT 1').get(...args)
  const turn = json(turnRow?.payload_json)?.body || {}
  const state = stateOf(turn.state || turnRow?.lifecycle_state, turn.outcome)
  const request = promptOf(db,row,turn)
  const root = {
    id: info.id, agent: info.agent, threadId: info.threadId,
    turnId: turnRow?.item_id, providerTurnId: turnRow?.provider_turn_id || turn.turnId || undefined,
    task: taskLabel(request), started: at(turn.startedAt) || at(turn.requestedAt),
    ended: at(turn.completedAt) || at(turnRow?.turn_completed_at),
    state: state === 'unknown' ? info.state : state, steps: [], children: []
  }
  if (!turnRow) return root
  // Only the selected visible turn. Prefer earlier subagent cards so
  // a long series of tools won't drop the originating branch.
  const data = db.prepare(`
    SELECT item_id, ordinal, kind, message_role, producer_agent_id, producer_parent_ref,
      lifecycle_state, subagent_row,
      CASE WHEN kind='tool-call' THEN json_object(
        'observedAt',json_extract(payload_json,'$.observedAt'),
        'body',json_object('name',json_extract(payload_json,'$.body.name'),
          'input',json_extract(payload_json,'$.body.input'),
          'durationMs',json_extract(payload_json,'$.body.durationMs'),
          'state',json_extract(payload_json,'$.body.state')))
      ELSE payload_json END AS payload_json
    FROM journal_items WHERE session_id=? AND epoch=? AND turn_item_id=? AND hidden=0
      AND (kind='tool-call' OR (kind='message' AND ((?=1 AND message_role='assistant') OR subagent_row=1)))
      AND length(payload_json)<262144
    ORDER BY subagent_row DESC, ordinal DESC LIMIT 160`).all(...args, turnRow.item_id, +detailed)
  data.sort((l,r) => l.ordinal - r.ordinal)
  const children = new Map(), parents = new Map(), hints = new Map()
  for (const item of data) {
    const payload = json(item.payload_json)
    item.body = payload?.body || {}
    item.at = at(payload?.observedAt)
    if (!item.subagent_row || !Array.isArray(item.body.blocks)) continue
    for (const b of item.body.blocks) {
      if (b?.type !== 'subagent' || !b.id || typeof b.id !== 'string' || b.id.length>256 || b.id === root.id) continue
      if (children.size >= 80 && !children.has(b.id)) continue
      // Updates may carry only status. Keep the original task and parent
      // even when a later message is produced by the child itself.
      const child = children.get(b.id) || {subagent:true, id:b.id, children:[], steps:[]}
      child.agent = childProvider(b, child.agent)
      const agent = child.agent || root.agent
      const captions = [b.task?.title, b.title, b.description, b.task?.description, b.task?.summary, b.task]
      // A card may repeat its model or role as the label instead of a brief.
      const label = [b.model, b.agentType, b.agent, b.provider].includes(b.label) ? '' : b.label
      const hint = hints.get(b.id) || {}
      const title = captions.map(value=>taskLabel(value,agent)).find(Boolean)
      if (title && (!hint.title || /\p{Script=Han}/u.test(title))) hint.title = title
      if (label && (!hint.label || /\p{Script=Han}/u.test(label))) hint.label = label
      if (typeof b.prompt==='string' && b.prompt) hint.prompt = b.prompt
      hints.set(b.id,hint)
      child.started = at(b.startedAt) || child.started || item.at
      const state = stateOf(b.state,b.outcome)
      if (!settled(child.state) || settled(state)) {
        if (!child.state || state!=='unknown') child.state = state
        child.ended = at(b.settledAt) || child.ended
        if(detailed)child.summary = trim(b.lastMessage,160) || child.summary || ''
      }
      if (typeof b.threadId==='string' && /^[\w.:-]{1,160}$/.test(b.threadId)) child.threadId = b.threadId
      else if (!child.threadId && /^[0-9a-f-]{36}$/i.test(b.id)) child.threadId = b.id
      children.set(b.id,child)
      const parentId=b.parentAgentId||b.parentId
      if (typeof parentId==='string' && parentId && parentId!==b.id) parents.set(b.id,parentId)
      else if (!parents.has(b.id)) {
        const parent = [item.producer_agent_id,item.producer_parent_ref].find(id=>id && id!==b.id)
        if (parent) parents.set(b.id,parent)
      }
    }
  }
  // Producer references may use the provider's thread ID instead of the
  // card ID. Do not guess between cards that claim the same thread.
  const threads = new Map()
  for (const child of children.values()) {
    if (child.threadId) threads.set(child.threadId,threads.has(child.threadId) ? null : child)
  }
  const lookup = id => children.get(id) || threads.get(id)
  // Spawn calls and cards can arrive out of order. Bind only recipients
  // explicitly identified by Orca, never by arrival time or sibling index.
  for(const item of data){
    const {name,input}=item.body
    if(item.kind!=='tool-call'||!['spawn_agent','spawnAgent'].includes(name)||!Array.isArray(input?.agents))continue
    for(const id of input.agents.slice(0,80)){
      if(typeof id!=='string'||!id)continue
      const recipient=lookup(id)||lookup('codex-agent:'+id)
      if(!recipient)continue
      const hint=hints.get(recipient.id)
      if(typeof input.prompt==='string'&&input.prompt)hint.prompt=input.prompt
      if(!hint.title&&typeof input.description==='string')hint.title=taskLabel(input.description)
    }
  }
  const assignment=children.size===1?namedAssignment(request):''
  for (const child of children.values()) {
    let parent = lookup(parents.get(child.id))
    const chain = new Set([child.id])
    let inherited
    for (let p = parent; p; p = lookup(parents.get(p.id))) {
      if (chain.has(p.id) || chain.size>=10) { parent = null; break }
      chain.add(p.id)
      inherited ||= p.agent
    }
    child.agent ||= (parent && inherited) || root.agent
    ;(parent || root).children.push(child)
    if (settled(root.state) && child.state === 'working') child.state = 'unknown'
  }
  // Only the reduced title survives this read. A nested helper can draw
  // context from its direct parent's task, never from another branch.
  function describe(node,context){
    for(const child of node.children){
      Object.assign(child,branchBrief({...hints.get(child.id),agent:child.agent,
        request:context,assignment,english,multiple:node.children.length>1}))
      describe(child,child.task)
    }
  }
  describe(root,request)
  for (const item of data) {
    const {body} = item
    const node = lookup(item.producer_agent_id) || (!item.producer_agent_id ? root : null)
    if (!node || item.subagent_row) continue
    if (item.kind === 'tool-call') {
      const action = toolInfo(body,english)
      const status = stateOf(body.state || item.lifecycle_state)
      if (action.delegated) {
        const {agent,task,detached} = action.delegated
        const duration = Number.isFinite(body.durationMs) ? Math.max(0,body.durationMs) : 0
        // Orca keeps the initial observedAt when a Codex shell call finishes.
        // Shifting the start back by its duration would create a second branch
        // when joining the native row with the provider's execution event.
        const codexCall = info.agent==='codex' && item.at && /^orca:codex-item/i.test(item.item_id)
        const end = settled(status) ? (codexCall ? item.at+duration : item.at) : undefined
        node.children.push({
          id: 'tool:'+item.item_id, agent, task: taskLabel(task)||root.task,
          state: detached && status==='done' || settled(root.state) && status==='working' ? 'unknown' : status,
          started: !codexCall && end && duration && end-duration >= (root.started || 0) ? end-duration : item.at,
          ended: detached && status==='done' ? undefined : end, children: [], steps: [],
          ...(detached ? {detached:true} : {})
        })
      }
      if(detailed)node.steps.push({text:action.text,at:item.at,state:status})
      if (!settled(node.state)) node.summary = action.text
    } else if (item.message_role === 'assistant') {
      const text = firstText(body.blocks)
      if (text) {
        node.steps.push({text,at:item.at,state:'done'})
        if (node === root || !node.summary) node.summary = text
      }
    }
  }
  if (root.steps.length > MAX_STEPS) root.steps = root.steps.slice(-MAX_STEPS)
  root.children.sort((a,b)=>(a.started||0)-(b.started||0))
  return root
}

// A physical tab ID and the workspace must agree. No previous-turn list,
// transcript adapters, other tabs, or provider-side session files are opened.
export function visibleChat(tab,workspaceIds,detailed=false,english=false) {
  if(!tab?.id||!workspaceIds.length||tab.kind!=='agent-session')return null
  return readLocal(['agent-session-domain.db'],null,db=>{
    const row=db.prepare(metadata+' WHERE t.tab_id=? AND j.workspace_id IN ('+workspaceIds.map(()=>'?').join(',')+') LIMIT 1').get(tab.id,...workspaceIds)
    const info=brief(row)
    if(!info||tab.entityId&&tab.entityId!==info.id&&tab.entityId!==tab.id)return null
    let root
    try {root=readCurrent(db,row,info,detailed,english)}
    catch {root={id:info.id,agent:info.agent,state:info.state,task:taskLabel(row.prompt),steps:[],children:[]}}
    // The submitted request can be available before its turn marker. Only
    // use that label when it is newer than the completed marker on screen.
    const lastAt=at(row.lastAt)
    const submitted=settled(root.state)&&lastAt>root.ended&&
      (info.state==='working'||info.state==='waiting')?taskLabel(row.prompt):''
    return {...info,root,lastAt,submitted}
  })
}
