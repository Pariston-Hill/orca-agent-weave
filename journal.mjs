// Orca native chat (1.4.x). Isolate all knowledge of the private journal schema
// here. A missing/changed schema falls back to the host's public agent API.
import { basename } from 'node:path'
import { agentKey, clean, parseDelegation, parseReceipt } from './delegate.mjs'
import { readLocal, localized as tr } from './paths.mjs'
export { setJournalLocale } from './paths.mjs'

const MAX_STEPS = 96
const trim = (s, n = 120) => typeof s === 'string' ? clean(s, n) : ''
function json(s) { try { return JSON.parse(s) } catch { return null } }
const at = value => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
const rawId = value => typeof value === 'string' ? value.replace(/^orca_session_id:/, '') : ''
const firstText = (blocks) => Array.isArray(blocks)
  ? trim(blocks.find(b => b?.type === 'text' && typeof b.text === 'string' && b.text.trim())?.text, 180) : ''

const inspect = (fallback,fn) => readLocal(['agent-session-domain.db'],fallback,fn)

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
    json_extract(r.record_json,'$.providerHandleChain[#-1].handle') providerHandle,
    json_extract(r.record_json,'$.lastTurn.state') lastState,
    json_extract(r.record_json,'$.lastTurn.outcome') lastOutcome
  FROM journal_chat_state j INNER JOIN agent_session_records r USING(session_id)
    LEFT JOIN agent_session_tabs t USING(session_id)`
function brief(row) {
  if (!row || !row.workspaceId || (row.owner && row.owner!==row.workspaceId) || (row.hostId && row.hostId !== 'local')) return null
  const agent = row.agent && agentKey(row.agent)
  if (!agent) return null
  const handle = json(row.providerHandle)
  const identifier = handle?.threadId || handle?.sessionId || handle?.nativeId
  return {
    id: row.id, workspaceId: row.workspaceId, tabId: row.tabId || undefined, agent,
    title: trim(row.title, 72) || agent, state: stateOf(row.lastState, row.lastOutcome),
    updatedAt: at(row.updatedAt),
    threadId: typeof identifier === 'string' && /^[\w.:-]{1,160}$/.test(identifier) ? identifier : undefined
  }
}
export function listChats(workspaceId) {
  if (typeof workspaceId !== 'string' || !workspaceId || workspaceId.length>8192) return []
  return inspect([], db => {
    const rows = db.prepare(metadata + `
      WHERE j.workspace_id=? AND length(r.record_json)<524288 ORDER BY (t.tab_id IS NOT NULL) DESC, j.last_activity_at DESC LIMIT 64`)
      .all(workspaceId)
    return rows.map(brief).filter(Boolean)
  })
}

// Never expose shell strings, tool output, or reasoning blocks in the panel.
function toolInfo(body) {
  const name = trim(body.name, 56) || tr('工具','Tool')
  const input = body.input && typeof body.input === 'object' ? body.input : {}
  const command = input.command ?? input.cmd ?? input.CommandLine ?? input.commandLine
  if (typeof command === 'string' && command.length <= 16000) {
    const delegated = parseDelegation(command)
    if (delegated) return { text: tr('分派给 ','Assigned to ') + delegated.agent, delegated }
  }
  const action = name.toLowerCase().replace(/[-_ ]/g, '')
  const file = trim(input.file_path || input.path || input.filePath || input.TargetFile, 300)
  const suffix = file ? ' ' + basename(file) : ''
  if (/^(read|readfile|viewfile|openfile)$/.test(action)) return { text: tr('读取文件','Read file') + suffix }
  if (/^(applypatch|edit|write|writefile|editfile|replacefilecontent|writetofile)$/.test(action)) return {text:tr('修改文件','Edit file') + suffix}
  if (/^(glob|grep|search|listdir|listfiles|findbyname)$/.test(action)) return {text: tr('检索项目文件','Search project files')}
  if (/^(websearch|webfetch|searchweb)$/.test(action)) return {text: tr('查询网页资料','Search the web')}
  if (/^(bash|shell|execcommand|runcommand|commandexecution|runterminalcmd|powershell)$/.test(action)) {
    const tool = typeof command === 'string' && command.trim().match(/^(git|npm|pnpm|yarn|node|python3?|pytest|cargo|dotnet|go|rg|cmake|bun|tsc|npx)\b/i)
    return {text: tool ? tr('执行 ' + tool[1] + ' 命令','Run ' + tool[1]) : tr('执行终端命令','Run terminal command')}
  }
  return {text: tr('调用 ','Call ') + name}
}

function childProvider(b, provider) {
  const name = b.provider || b.agentType || b.agent || b.model
  if (typeof name !== 'string') return provider
  const match = name.toLowerCase().match(/(?:^|[/:.\s-])(claude|codex|gemini|deepseek|qwen|grok|kimi|copilot|antigravity|glm|mistral)(?=$|[\d.:\s/-])/)
  return match ? agentKey(match[1]) : (b.provider ? agentKey(b.provider) : provider)
}

const turnSelect = `
  SELECT item_id, provider_turn_id, lifecycle_state, turn_completed_at, payload_json
  FROM journal_items WHERE session_id=? AND epoch=? AND hidden=0 AND turn_marker=1 AND root=1 AND length(payload_json)<262144`
const newest = ' ORDER BY sequence DESC,sequence_index DESC,ordinal DESC'
function promptOf(db, row, turn, fallback) {
  if (typeof turn.userItemId !== 'string') return fallback
  const p = db.prepare(`SELECT payload_json FROM journal_items
    WHERE session_id=? AND epoch=? AND item_id=? AND hidden=0 AND message_role='user'
    AND length(payload_json)<262144 LIMIT 1`).get(row.id, row.epoch, turn.userItemId)
  return firstText(json(p?.payload_json)?.body?.blocks) || fallback
}
function turnInfo(db,row,info,turnRow,isLatest) {
  const turn = json(turnRow?.payload_json)?.body || {}
  const state = stateOf(turn.state || turnRow?.lifecycle_state, turn.outcome)
  return {
    turnId: turnRow?.item_id, providerTurnId: turnRow?.provider_turn_id || turn.turnId || undefined,
    task: promptOf(db, row, turn, info.title),
    started: at(turn.startedAt) || at(turn.requestedAt),
    ended: at(turn.completedAt) || at(turnRow?.turn_completed_at),
    state: state === 'unknown' && isLatest ? info.state : state
  }
}
const historyCache = new Map()
export function clearJournalCache() { historyCache.clear() }
export function listTurns(id, workspaceId) {
  if (!rawId(id)) return []
  return inspect([], (db,home) => {
    const row = db.prepare(metadata+' WHERE j.session_id=? AND length(r.record_json)<524288 LIMIT 1').get(rawId(id))
    const info = brief(row)
    if (!info || (workspaceId !== undefined && row.workspaceId !== workspaceId)) return []
    const key = JSON.stringify([home,row.workspaceId,row.id,row.epoch,row.revision,row.updatedAt])
    const cached = historyCache.get(key)
    if (cached && Date.now() < cached.until) return cached.data.map(t=>({...t}))
    const rows = db.prepare(turnSelect+newest+' LIMIT 12').all(row.id,row.epoch)
    const branchData = db.prepare(`
      SELECT subagent_row, CASE WHEN subagent_row=1 THEN payload_json
        ELSE substr(coalesce(json_extract(payload_json,'$.body.input.command'),
          json_extract(payload_json,'$.body.input.cmd'),json_extract(payload_json,'$.body.input.CommandLine'),
          json_extract(payload_json,'$.body.input.commandLine')),1,16001) END AS data
      FROM journal_items WHERE session_id=? AND epoch=? AND turn_item_id=? AND hidden=0
        AND (kind='tool-call' OR subagent_row=1) AND length(payload_json)<262144
      ORDER BY subagent_row DESC,ordinal DESC LIMIT 160`)
    const data = rows.map((t,i)=>{
      const sub = new Set()
      let extra = 0
      for (const entry of branchData.all(row.id,row.epoch,t.item_id)) {
        if (entry.subagent_row) {
          const item = json(entry.data)
          const blocks = item?.body?.blocks
          if (Array.isArray(blocks)) for (const b of blocks.slice(0,128)) if (b?.type==='subagent' && b.id) sub.add(b.id)
        } else {
          const cmd = entry.data
          if (typeof cmd === 'string' && cmd.length <= 16000 && parseDelegation(cmd)) extra++
        }
      }
      return {...turnInfo(db,row,info,t,i===0),childCount:sub.size+extra}
    })
    if (historyCache.size>=8) historyCache.delete(historyCache.keys().next().value)
    historyCache.set(key,{data,until:Date.now()+15000})
    return data.map(t=>({...t}))
  })
}

function readCurrent(db, row, info, turnId) {
  const args = [row.id, row.epoch]
  const turnRow = turnId
    ? db.prepare(turnSelect+' AND item_id=? LIMIT 1').get(...args,turnId)
    : db.prepare(turnSelect+newest+' LIMIT 1').get(...args)
  if (turnId && !turnRow) return null
  const root = {
    id: info.id, agent: info.agent, threadId: info.threadId,
    ...turnInfo(db,row,info,turnRow,!turnId), steps: [], children: []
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
      AND (kind='tool-call' OR (kind='message' AND (message_role='assistant' OR subagent_row=1)))
      AND length(payload_json)<262144
    ORDER BY subagent_row DESC, ordinal DESC LIMIT 160`).all(...args, turnRow.item_id)
  data.sort((l,r) => l.ordinal - r.ordinal)
  const children = new Map(), parents = new Map()
  for (const item of data) {
    const payload = json(item.payload_json)
    item.body = payload?.body || {}
    item.at = at(payload?.observedAt)
    if (!item.subagent_row || !Array.isArray(item.body.blocks)) continue
    for (const b of item.body.blocks.slice(0,128)) {
      if (b?.type !== 'subagent' || !b.id || typeof b.id !== 'string' || b.id.length>256 || b.id === root.id) continue
      if (children.size >= 80 && !children.has(b.id)) continue
      // Updates may carry only status. Keep the original task and parent
      // even when a later message is produced by the child itself.
      const child = children.get(b.id) || {subagent:true, id:b.id, children:[], steps:[]}
      child.agent = childProvider(b, child.agent)
      child.task = trim(b.label,140) || child.task || tr('子任务','Subtask')
      child.started = at(b.startedAt) || child.started || item.at
      const state = stateOf(b.state,b.outcome)
      if (!settled(child.state) || settled(state)) {
        if (!child.state || state!=='unknown') child.state = state
        child.ended = at(b.settledAt) || child.ended
        child.summary = trim(b.lastMessage,160) || child.summary || ''
      }
      if (typeof b.threadId==='string' && /^[\w.:-]{1,160}$/.test(b.threadId)) child.threadId = b.threadId
      else if (!child.threadId && /^[0-9a-f-]{36}$/i.test(b.id)) child.threadId = b.id
      children.set(b.id,child)
      if (typeof b.parentAgentId==='string' && b.parentAgentId && b.parentAgentId!==b.id) parents.set(b.id,b.parentAgentId)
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
  for (const item of data) {
    const {body} = item
    const node = lookup(item.producer_agent_id) || (!item.producer_agent_id ? root : null)
    if (!node || item.subagent_row) continue
    if (item.kind === 'tool-call') {
      const action = toolInfo(body)
      const status = stateOf(body.state || item.lifecycle_state)
      if (action.delegated) {
        const {agent,task,detached} = action.delegated
        let orcaId
        if (detached) {
          const receipt = db.prepare(`SELECT substr(coalesce(
            json_extract(payload_json,'$.body.output.head'),
            json_extract(payload_json,'$.body.output')),1,16000) AS txt
            FROM journal_items WHERE session_id=? AND epoch=? AND item_id=? AND hidden=0
            AND kind='tool-call' LIMIT 1`).get(...args,item.item_id)
          orcaId = parseReceipt(receipt?.txt || '') || undefined
        }
        const duration = Number.isFinite(body.durationMs) ? Math.max(0,body.durationMs) : 0
        // Orca keeps the initial observedAt when a Codex shell call finishes.
        // Shifting the start back by its duration would create a second branch
        // when joining the native row with the provider's execution event.
        const codexCall = info.agent==='codex' && item.at && /^orca:codex-item/i.test(item.item_id)
        const end = settled(status) ? (codexCall ? item.at+duration : item.at) : undefined
        node.children.push({
          id: 'tool:'+item.item_id, agent, task: trim(task,140) || tr('协作任务','Delegated task'),
          state: detached && status==='done' || settled(root.state) && status==='working' ? 'unknown' : status,
          started: !codexCall && end && duration && end-duration >= (root.started || 0) ? end-duration : item.at,
          ended: detached && status==='done' ? undefined : end, children: [], steps: [],
          ...(detached ? {detached:true,orcaId} : {})
        })
      }
      node.steps.push({text:action.text,at:item.at,state:status})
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
export function readChat(id,turnId,workspaceId) {
  if (!rawId(id)) return null
  return inspect(null, db => {
    const row = db.prepare(metadata+' WHERE j.session_id=? AND length(r.record_json)<524288 LIMIT 1').get(rawId(id))
    const info = brief(row)
    return info && (workspaceId === undefined || row.workspaceId === workspaceId) ? readCurrent(db, row, info, turnId) : null
  })
}
