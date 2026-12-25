import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { tmpdir } from 'node:os'
import { readTranscript, getRecentTurns, clearTranscriptCache } from '../transcripts.mjs'
import { clean, setAdapterLocale, parseDelegation } from '../delegate.mjs'

test('Codex and Claude fixtures with isolated provider homes', (t)=>{
  const base=fs.realpathSync(tmpdir())
  const root=fs.mkdtempSync(path.join(base,'weave-adapter-'))
  const env={HOME:root,USERPROFILE:root,APPDATA:root,XDG_CONFIG_HOME:root,
    CLAUDE_CONFIG_DIR:path.join(root,'claude'),CODEX_HOME:path.join(root,'codex')}
  const restore=Object.keys(env).map(k=>[k,process.env[k]])
  t.after(()=>{
    clearTranscriptCache()
    setAdapterLocale('en')
    for(const [k,v] of restore)if(v===undefined)delete process.env[k];else process.env[k]=v
    if(path.dirname(root)===base && path.basename(root).startsWith('weave-adapter-'))
      fs.rmSync(root,{recursive:true,force:true})
  })
  Object.assign(process.env,env)
  setAdapterLocale('en')
  const now=new Date(), n=x=>String(x).padStart(2,'0')
  const day=path.join(process.env.CODEX_HOME,'sessions',String(now.getFullYear()),n(now.getMonth()+1),n(now.getDate()))
  fs.mkdirSync(day,{recursive:true})
  const toFile=id=>path.join(day,'rollout-2026-08-19T06-00-00-'+id+'.jsonl')
  const at=Date.now(), stamp=new Date(at).toISOString()
  const record=(type,payload)=>JSON.stringify({type,payload,timestamp:stamp})
  const evt=(type,obj={})=>record('event_msg',{type,...obj})
  const resp=(type,obj={})=>record('response_item',{type,...obj})
  const init=(id,parent_thread_id)=>record('session_meta',{id,parent_thread_id})
  const spawn=(id,agent_thread_id)=>[resp('function_call',{call_id:id,name:'spawn_agent',arguments:JSON.stringify({message:'review login'})}),evt('item_completed',{item:{type:'SubAgentActivity',kind:'started',id,agent_thread_id}})]
  const read=()=>readTranscript('codex','parent-id',root,at)
  const file=toFile('parent-id')
  const write=(file,rows)=>fs.writeFileSync(file,rows.join('\n')+'\n')
  write(file,[init('parent-id'),evt('task_started',{turn_id:'first'}),...spawn('call1','worker-id')])
  write(toFile('worker-id'),[record('session_meta',{id:'worker-id',parent_thread_id:'parent-id',subagent_history_start_ordinal:3}),init('parent-id'),evt('task_started'),evt('task_started'),...spawn('call2','worker-nested')])
  write(toFile('worker-nested'),[init('worker-nested','worker-id'),evt('task_started'),evt('turn_aborted')])
  let a=read()
  assert.equal(a.children[0].task,'review login')
  assert.equal(a.children[0].children[0].state,'cancelled')
  assert.equal(a.children[0].children[0].threadId,'worker-nested')
  assert.equal(a.children[0].state,'working')
  a.children[0].task='edited'
  assert.equal(read().children[0].task,'review login')
  fs.appendFileSync(file,evt('item_completed',{item:{type:'SubAgentActivity',kind:'completed',id:'other',agent_thread_id:'worker-id'}})+'\n')
  assert.equal(read().children[0].state,'done')
  const shell=evt('item_completed',{item:{type:'CommandExecution',id:'cli',command:['pwsh','-c','gemini -p "summarize"'],status:'completed',exit_code:0}})
  fs.appendFileSync(file,resp('custom_tool_call',{name:'exec',call_id:'wrapper',input:'text(await tools.exec_command({cmd:"gemini -p \\"summarize\\""}))'})+'\n')
  assert.equal(read().children[1].state,'working')
  fs.appendFileSync(file,shell.slice(0,50))
  assert.equal(read().children.length,2)
  fs.appendFileSync(file,shell.slice(50)+'\n')
  assert.equal(read().children.length,2)
  assert.equal(read().children[1].agent,'gemini')
  assert.equal(read().children[1].state,'done')
  fs.appendFileSync(file,evt('task_complete',{last_agent_message:'password=never-leak'})+'\n')
  assert.ok(!JSON.stringify(read()).includes('never-leak'))
  assert.equal(read().state,'done')
  assert.equal(readTranscript('codex','parent-id',root,at+300000),null)
  fs.appendFileSync(file,evt('task_started')+'\n')
  assert.equal(read().children.length,0)
  assert.equal(getRecentTurns('codex','parent-id',root).length,2)
  assert.equal(getRecentTurns('codex','parent-id',root)[1].childCount,2)
  assert.equal(readTranscript('codex','parent-id',root,null,'first').children[1].agent,'gemini')
  assert.equal(readTranscript('codex','parent-id',root,null,'not-here'),null)
  const session='12345678-aaaa-bbbb-cccc-000000000001'
  const receipt=JSON.stringify({ok:true,result:{orcaSessionId:session}})
  fs.appendFileSync(file,evt('item_completed',{item:{id:'detached',type:'CommandExecution',command:['orca','agent','launch','--agent','gemini','--prompt','test data'],status:'completed',aggregated_output:receipt}})+'\n')
  assert.equal(read().children[0].state,'unknown')
  assert.equal(read().children[0].detached,true)
  assert.equal(read().children[0].orcaId,session)
  write(file,[evt('task_started'),resp('function_call',{name:'spawn_agent',call_id:'other',arguments:'{"message":"verify"}'}),resp('function_call_output',{call_id:'other',output:'{"agent_id":"agent-123"}'}),resp('function_call_output',{call_id:'foo',output:'{"status":{"agent-123":{"errored":"error"}}}'})])
  assert.equal(read().children[0].state,'failed')
  const demo=[evt('task_started',{turn_id:'demo'})]
  for(let i=1;i<=3;i++){
    const cmd="agy --model gemini-4-neon-low -p 'round "+i+"'"
    demo.push(resp('function_call',{call_id:'wrapper'+i,name:'exec_command',arguments:JSON.stringify({cmd})}))
    demo.push(evt('exec_command_begin',{call_id:'runner'+i,command:['powershell.exe','-Command',cmd]}))
    demo.push(evt('exec_command_end',{call_id:'runner'+i,exit_code:0}))
  }
  fs.appendFileSync(file,demo.join('\n')+'\n')
  assert.deepEqual(read().children.map(c=>[c.agent,c.task,c.state]),[1,2,3].map(i=>['gemini','round '+i,'done']))
  const claudeProject=path.join(process.env.CLAUDE_CONFIG_DIR,'projects',root.replace(/[^a-zA-Z0-9]/g,'-'))
  const claudeDir=path.join(claudeProject,'claude-id','subagents')
  fs.mkdirSync(claudeDir,{recursive:true})
  const cl=(type,content,other={})=>JSON.stringify({type,timestamp:stamp,message:{content},...other})
  write(path.join(claudeDir,'agent-sub-123.jsonl'),[cl('user','review login'),cl('assistant',[{type:'text',text:'Checked 3 paths'}]),cl('system',[],{subtype:'turn_duration'})])
  const cFile=path.join(claudeProject,'claude-id.jsonl')
  write(cFile,[cl('user','bug fix'),cl('assistant',[{type:'tool_use',name:'Task',id:'child',input:{prompt:'review login'}}]),cl('user',[{type:'tool_result',tool_use_id:'child'}],{toolUseResult:{agentId:'sub-123',status:'completed'}})])
  const c=readTranscript('claude','claude-id',root,at)
  assert.equal(c.children[0].summary,'Checked 3 paths')
  assert.equal(c.children[0].state,'done')
  assert.equal(readTranscript('claude','../claude-id',root),null)
  assert.equal(readTranscript('claude','claude-id','\\\\server\\share'),null)

  // If the path is valid but metadata belongs to another session, omit the content.
  const mismatch=toFile('different-thread')
  write(mismatch,[init('some-other-thread'),evt('task_started')])
  assert.equal(readTranscript('codex','different-thread',root),null)
  const wrong=path.join(claudeProject,'unrelated.jsonl')
  write(wrong,[cl('user','another session',{sessionId:'not-mine'})])
  assert.equal(readTranscript('claude','unrelated',root),null)
  assert.equal(readTranscript('codex','../parent-id',root),null)

  const safeFile=toFile('privacy-check')
  write(safeFile,[
    init('privacy-check'),evt('task_started'),
    resp('message',{role:'assistant',phase:'analysis',content:[{text:'DO-NOT-EXPOSE-1'}]}),
    evt('item_completed',{item:{type:'AgentMessage',phase:'analysis',content:[{text:'DO-NOT-EXPOSE-2'}]}}),
    evt('item_completed',{item:{type:'CommandExecution',id:'run1',command:['bash','-c','echo DO-NOT-EXPOSE-3'],aggregated_output:'DO-NOT-EXPOSE-4',exit_code:0}}),
    evt('task_complete',{last_agent_message:'Authorization: Bearer DO-NOT-EXPOSE-5'})
  ])
  const safe=()=>readTranscript('codex','privacy-check',root)
  assert(!JSON.stringify(safe()).includes('DO-NOT-EXPOSE'))
  assert.equal(safe().steps.at(-1).text,'Ran a command')
  setAdapterLocale('zh')
  assert.equal(safe().steps.at(-1).text,'执行命令')
  setAdapterLocale('en')
  const linked=toFile('linked-file')
  try{
    fs.symlinkSync(safeFile,linked,'file')
    assert.equal(readTranscript('codex','linked-file',root),null)
  }catch(err){
    if(!['EPERM','ENOSYS'].includes(err.code))throw err
  }
  const unrelated=toFile('other-worker')
  write(unrelated,[init('other-worker','not-this-parent'),evt('task_started'),evt('agent_message',{message:'WRONG CHILD'})])
  fs.appendFileSync(file,[...spawn('different-call','other-worker')].join('\n')+'\n')
  assert(!JSON.stringify(read()).includes('WRONG CHILD'))
  assert.equal(getRecentTurns('codex','parent-id',root)[0].childCount,4)
  clearTranscriptCache()
  assert.equal(read().children.length,4)
})

test('local command recognition stays conservative',()=>{
  for(const cmd of ['cat examples/gemini.md','git log --grep "gemini -p test"','echo agy -p nope','gemini --version','gemini auth login','codex --token SECRET','claude -p "unterminated'])
    assert.equal(parseDelegation(cmd),null,cmd)
  assert.deepEqual(parseDelegation("agy --model=gemini-4-neon-low -p 'Look for regressions'"),{agent:'gemini',task:'Look for regressions'})
  assert.deepEqual(parseDelegation('NODE_ENV=test npx -y @google/gemini-cli@latest -p "List options"'),{agent:'gemini',task:'List options'})
  assert.deepEqual(parseDelegation("cd repo && claude --print 'Review search'"),{agent:'claude',task:'Review search'})
  assert.equal(parseDelegation("agy --model=claude-x -p 'Check tests'").agent,'claude')
  assert.equal(parseDelegation("codex exec --json 'Check tests'").task,'Check tests')
  assert.equal(parseDelegation("orca agent launch --agent claude --prompt 'Review tests'").detached,true)
  assert.equal(parseDelegation("claude -p 'password=never-expose'").task,'[hidden]')
  assert.equal(clean('cookie: never-expose'), '[hidden]')
  assert.equal(clean('git clone https://example.invalid/path'), '[hidden]')
  assert.equal(clean('text <thinking>private</thinking>'), '[hidden]')
})
